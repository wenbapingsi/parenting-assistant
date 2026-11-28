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
import { assertSourceBytes, MAX_CATALOG_BYTES } from './local-knowledge-source-catalog.js';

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
  signal?: AbortSignal,
) {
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
          method: 'GET',
          agent: false,
          maxHeaderSize: 4096,
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          headers: {
            'x-knowledge-catalog': binding.catalogId,
            'x-knowledge-revision': String(binding.expectedRevision),
          },
        },
        accept,
      );
      req.once('error', reject);
      req.end();
    });
    const length = response.headers['content-length'];
    if (
      response.statusCode !== 200 ||
      response.headers['content-type'] !== type ||
      response.headers['x-knowledge-catalog'] !== binding.catalogId ||
      response.headers['x-knowledge-revision'] !== String(binding.expectedRevision) ||
      response.headers['transfer-encoding'] !== undefined ||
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
    return body;
  } catch {
    body?.fill(0);
    return unavailable();
  } finally {
    response?.destroy();
  }
}

/** Every operation uses the explicitly selected catalog and revision. Only the reader process owns database credentials. */
export function createUnixKnowledgeWebReader(options: KnowledgeWebReadBinding) {
  assertKnowledgeWebBinding(options);
  const binding = Object.freeze({ ...options });
  return {
    async snapshot(signal?: AbortSignal) {
      const body = await fetchBytes(
        binding,
        '/v1/catalog',
        MAX_CATALOG_BYTES,
        'application/json',
        signal,
      );
      try {
        const catalog = decodeTransferCatalog(body);
        if (catalog.catalogRevision !== binding.expectedRevision) unavailable();
        return createKnowledgeReadView(catalog, async (row) => {
          const raw = await fetchBytes(
            binding,
            '/v1/original/' + row.versionId,
            row.sizeBytes,
            'application/octet-stream',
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
      } catch {
        return unavailable();
      } finally {
        body.fill(0);
      }
    },
  };
}
