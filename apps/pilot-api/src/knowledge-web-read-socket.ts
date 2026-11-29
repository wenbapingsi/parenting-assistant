import { createHash } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { request, type IncomingMessage } from 'node:http';
import { dirname } from 'node:path';
import {
  assertKnowledgeWebBinding,
  type KnowledgeWebReadBinding,
} from '@parenting-assistant/config';
import { createKnowledgeReadView } from './knowledge-catalog-read-view.js';
import { decodeTransferCatalog } from './knowledge-catalog-transfer-source.js';
import {
  assertSourceBytes,
  type BeginLocalAlphaKnowledgePublicationInput,
  type CompleteLocalAlphaKnowledgePublicationInput,
  type CreateLocalAlphaKnowledgeSourceDraftInput,
  type LocalAlphaKnowledgeVersionMutationInput,
  LocalAlphaKnowledgeSourceCatalogError,
  MAX_CATALOG_BYTES,
  prepareKnowledgePublication,
  knowledgeBindingOrigin,
  publicationMaterialForPending,
  publicationPreflightFor,
} from './local-knowledge-source-catalog.js';

export const KNOWLEDGE_WEB_READER_UNAVAILABLE = 'KNOWLEDGE_WEB_READER_UNAVAILABLE';
function unavailable(): never {
  throw Object.assign(new Error(KNOWLEDGE_WEB_READER_UNAVAILABLE), {
    code: KNOWLEDGE_WEB_READER_UNAVAILABLE,
  });
}

async function socketIdentity(socketPath: string) {
  const parent = dirname(socketPath);
  const directory = await lstat(parent, { bigint: true });
  const uid = process.geteuid?.();
  if (
    uid === undefined ||
    uid !== process.getuid?.() ||
    !directory.isDirectory() ||
    Number(directory.uid) !== uid ||
    (directory.mode & 0o7777n) !== 0o700n ||
    (await realpath(parent)) !== parent
  )
    unavailable();
  const node = await lstat(socketPath, { bigint: true });
  if (!node.isSocket() || Number(node.uid) !== uid || (node.mode & 0o7777n) !== 0o600n)
    unavailable();
  return node;
}

async function fetchBytes(
  binding: KnowledgeWebReadBinding,
  path: string,
  maxBytes: number,
  type: string,
  revision: 'current' | number,
  signal?: AbortSignal,
  payload?: Buffer,
) {
  const { access } = binding;
  let body: Buffer | undefined;
  let response: IncomingMessage | undefined;
  try {
    const before = await socketIdentity(binding.socketPath);
    const timeout = AbortSignal.timeout(30_000);
    response = await new Promise<IncomingMessage>((accept, reject) => {
      const req = request(
        {
          socketPath: binding.socketPath,
          path,
          method: payload ? 'POST' : 'GET',
          agent: false,
          maxHeaderSize: 4096,
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          headers: {
            'x-knowledge-catalog': binding.catalogId,
            'x-knowledge-revision': String(revision),
            ...(access
              ? {
                  'x-knowledge-access': access,
                  'x-knowledge-base-revision': String(binding.expectedRevision),
                }
              : {}),
            ...(payload
              ? { 'content-type': 'application/json', 'content-length': payload.length }
              : {}),
          },
        },
        accept,
      );
      req.once('error', reject);
      req.end(payload);
    });
    const { headers, statusCode } = response;
    const rejected =
      payload !== undefined && (statusCode === 400 || statusCode === 409 || statusCode === 404);
    const length = headers['content-length'];
    const replyRevision = headers['x-knowledge-revision'];
    if (
      (!rejected && statusCode !== (payload ? 201 : 200)) ||
      headers['content-type'] !== type ||
      headers['x-knowledge-catalog'] !== binding.catalogId ||
      headers['x-knowledge-access'] !== access ||
      headers['x-knowledge-base-revision'] !==
        (access ? String(binding.expectedRevision) : undefined) ||
      typeof replyRevision !== 'string' ||
      !/^(0|[1-9][0-9]*)$/u.test(replyRevision) ||
      !Number.isSafeInteger(Number(replyRevision)) ||
      Number(replyRevision) < binding.expectedRevision ||
      (revision !== 'current' &&
        Number(replyRevision) !== revision + (payload && !rejected ? 1 : 0)) ||
      headers['transfer-encoding'] !== undefined ||
      !length ||
      !/^[1-9][0-9]{0,6}$/u.test(length) ||
      Number(length) > maxBytes
    )
      unavailable();
    body = Buffer.alloc(Number(length));
    let offset = 0;
    for await (const chunk of response) {
      const bytes = chunk as Buffer;
      if (offset + bytes.length > body.length) unavailable();
      bytes.copy(body, offset);
      offset += bytes.length;
    }
    const after = await socketIdentity(binding.socketPath);
    if (
      !response.complete ||
      offset !== body.length ||
      before.ino !== after.ino ||
      before.dev !== after.dev
    )
      unavailable();
    if (rejected) {
      const failure: unknown = JSON.parse(body.toString('utf8'));
      if (failure && typeof failure === 'object' && 'code' in failure) {
        const code = failure.code;
        if (statusCode === 400 && code === 'invalid')
          throw new LocalAlphaKnowledgeSourceCatalogError(code);
        if (statusCode === 404 && code === 'not_found')
          throw new LocalAlphaKnowledgeSourceCatalogError(code);
        if (
          statusCode === 409 &&
          (code === 'duplicate_version' || code === 'stale_revision' || code === 'not_allowed')
        )
          throw new LocalAlphaKnowledgeSourceCatalogError(code);
      }
      unavailable();
    }
    return { body, revision: Number(replyRevision) };
  } catch (error) {
    body?.fill(0);
    if (error instanceof LocalAlphaKnowledgeSourceCatalogError) throw error;
    return unavailable();
  } finally {
    response?.destroy();
  }
}

/** The original is always read at the revision that supplied its metadata. */
export function createUnixKnowledgeWebReader(options: KnowledgeWebReadBinding) {
  assertKnowledgeWebBinding(options);
  const binding = Object.freeze({ ...options });

  async function readCatalog(signal?: AbortSignal) {
    const { body, revision } = await fetchBytes(
      binding,
      '/v1/catalog',
      MAX_CATALOG_BYTES,
      'application/json',
      binding.access ? 'current' : binding.expectedRevision,
      signal,
    );
    try {
      const catalog = decodeTransferCatalog(body);
      if (catalog.catalogRevision !== revision) unavailable();
      const view = createKnowledgeReadView(catalog, async (row) => {
        const { body: raw } = await fetchBytes(
          binding,
          '/v1/original/' + row.versionId,
          row.sizeBytes,
          'application/octet-stream',
          revision,
          signal,
        );
        try {
          if (
            raw.length !== row.sizeBytes ||
            createHash('sha256').update(raw).digest('hex') !== row.contentSha256
          )
            unavailable();
          assertSourceBytes(raw, row.mimeType, row.fileName);
          return raw;
        } catch {
          raw.fill(0);
          return unavailable();
        }
      });
      return { catalog, view };
    } catch {
      return unavailable();
    } finally {
      body.fill(0);
    }
  }

  async function snapshot(signal?: AbortSignal) {
    return (await readCatalog(signal)).view;
  }
  if (!binding.access) return { snapshot };

  async function createDraft(
    input: CreateLocalAlphaKnowledgeSourceDraftInput,
    signal?: AbortSignal,
  ) {
    const before = await snapshot(signal);
    const { bytes, ...metadata } = input;
    const data = Buffer.from(
      JSON.stringify({
        ...metadata,
        bytesBase64: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
          'base64',
        ),
      }),
      'utf8',
    );
    try {
      const { body, revision } = await fetchBytes(
        binding,
        '/v1/drafts',
        256,
        'application/json',
        before.catalogRevision(),
        signal,
        data,
      );
      try {
        const receipt: unknown = JSON.parse(body.toString('utf8'));
        if (
          !receipt ||
          typeof receipt !== 'object' ||
          !('catalogRevision' in receipt) ||
          receipt.catalogRevision !== revision ||
          !('versionId' in receipt) ||
          typeof receipt.versionId !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
            receipt.versionId,
          )
        )
          unavailable();
        return receipt.versionId;
      } finally {
        body.fill(0);
      }
    } finally {
      data.fill(0);
    }
  }
  if (binding.access !== 'publish') return { snapshot, createDraft };

  async function updatePublication(
    action: 'begin' | 'complete',
    input: BeginLocalAlphaKnowledgePublicationInput | CompleteLocalAlphaKnowledgePublicationInput,
    revision: number,
    signal?: AbortSignal,
  ) {
    const payload = Buffer.from(JSON.stringify(input));
    try {
      const { body, revision: updatedRevision } = await fetchBytes(
        binding,
        '/v1/publications/' + action,
        256,
        'application/json',
        revision,
        signal,
        payload,
      );
      try {
        const receipt: unknown = JSON.parse(body.toString('utf8'));
        if (
          !receipt ||
          typeof receipt !== 'object' ||
          !('versionId' in receipt) ||
          receipt.versionId !== input.versionId ||
          !('recordRevision' in receipt) ||
          receipt.recordRevision !== input.expectedRevision + 1 ||
          !('catalogRevision' in receipt) ||
          receipt.catalogRevision !== updatedRevision
        )
          unavailable();
        return receipt.recordRevision;
      } finally {
        body.fill(0);
      }
    } finally {
      payload.fill(0);
    }
  }
  const publication = (signal?: AbortSignal) => ({
    async publicationPreflight(input: LocalAlphaKnowledgeVersionMutationInput) {
      return publicationPreflightFor((await readCatalog(signal)).catalog, input, true);
    },
    async beginPublication(input: BeginLocalAlphaKnowledgePublicationInput) {
      const { catalog, view } = await readCatalog(signal);
      const preflight = publicationPreflightFor(
        catalog,
        { versionId: input.versionId, expectedRevision: input.expectedRevision },
        true,
      );
      if (preflight.workspaceSlug !== null) {
        const row = catalog.sources.find((item) => item.versionId === input.versionId)!;
        if (
          preflight.workspaceSlug !== input.workspaceSlug ||
          knowledgeBindingOrigin(preflight) !== knowledgeBindingOrigin(input)
        )
          unavailable();
        // Reconciliation reads the stored remote identity. It never sends original bytes.
        return publicationMaterialForPending(row, new Uint8Array());
      }
      const { bytes } = await view.sourceMaterial(input.versionId);
      try {
        // Build the stable upload identity before arming the single outbound attempt.
        const { version } = prepareKnowledgePublication(catalog, input, () => new Date(), true);
        const material = publicationMaterialForPending(version, bytes);
        const next = await updatePublication('begin', input, catalog.catalogRevision, signal);
        if (material.version.recordRevision !== next) unavailable();
        return material;
      } catch (error) {
        bytes.fill(0);
        throw error;
      }
    },
    async completePublication(input: CompleteLocalAlphaKnowledgePublicationInput) {
      // Record an already verified external result even if the browser disconnects.
      const before = await snapshot();
      const next = await updatePublication('complete', input, before.catalogRevision());
      const { catalog, view } = await readCatalog();
      const row = catalog.sources.find((item) => item.versionId === input.versionId);
      if (
        !row ||
        row.recordRevision !== next ||
        row.status !== 'published' ||
        row.syncState !== 'indexed' ||
        row.engine?.workspaceSlug !== input.workspaceSlug ||
        knowledgeBindingOrigin(row.engine) !== knowledgeBindingOrigin(input) ||
        row.engine.documentLocation !== input.documentLocation ||
        row.engine.documentName !== input.documentName ||
        row.engine.managedTitle !== input.managedTitle
      )
        unavailable();
      return view.list().find((item) => item.versionId === input.versionId)!;
    },
  });
  return { snapshot, createDraft, publication };
}
