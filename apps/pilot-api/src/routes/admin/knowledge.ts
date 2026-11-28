import { TextDecoder } from 'node:util';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES,
  ProviderOperationError,
  type RawDocumentProvider,
} from '@parenting-assistant/providers';
import { localRawDocumentResultEvidenceLines } from '../../local-raw-document-analysis.js';
import {
  type LocalAlphaProviderAdmin,
  LocalKnowledgeReadUnavailableError,
  LOCAL_ALPHA_KNOWLEDGE_LIFECYCLE_TIMEOUT_MS,
  LocalAlphaKnowledgeSourceExternalIncompleteError,
  LocalAlphaKnowledgeSourceRemoteAmbiguousError,
  type ConfigureLocalAlphaKnowledgeEngineInput,
  type RetargetLocalAlphaKnowledgeEngineInput,
} from '../../local-provider-admin.js';
import {
  LocalPilotOperationCancelledError,
  beginLocalPilotOperation,
} from '../../operation-signal.js';
import {
  LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES,
  LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES,
  LocalAlphaKnowledgeSourceCatalogError,
  type CreateLocalAlphaKnowledgeSourceDraftInput,
  type LocalAlphaKnowledgeMimeType,
  type LocalAlphaKnowledgeSourceType,
} from '../../local-knowledge-source-catalog.js';
import { analyzeLocalKnowledgeSourceMetadata } from '../../local-knowledge-source-metadata.js';
import { PilotApiError } from '../../http/errors.js';
import { KNOWLEDGE_WEB_READER_UNAVAILABLE } from '../../knowledge-web-read-socket.js';
import { emptyBodySchema, errorResponseSchemas } from '../../http/schema.js';
import {
  optionalBodyString,
  requestParameter,
  requiredBodyInteger,
  requiredBodyString,
  requiredBodyTrue,
} from '../../http/request.js';
import { requireCsrf, requireSession } from '../../http/session.js';

import {
  LOCAL_ALPHA_KNOWLEDGE_BASE64_MAX_LENGTH,
  knowledgeEngineConfigurationBodySchema,
  knowledgeEngineStateResponseSchema,
  knowledgeEngineTargetBodySchema,
  knowledgeRetrievalPreviewBodySchema,
  knowledgeRetrievalPreviewResponseSchema,
  knowledgeSourceCleanupRetryBodySchema,
  knowledgeSourceCollectionResponseSchema,
  knowledgeSourceDraftBodySchema,
  knowledgeSourceDraftDeleteBodySchema,
  knowledgeSourceMetadataPreviewBodySchema,
  knowledgeSourceMetadataPreviewResponseSchema,
  knowledgeSourcePublishBodySchema,
  knowledgeSourceRebuildBodySchema,
  knowledgeSourceRevisionBodySchema,
  knowledgeSourceVersionParamsSchema,
  knowledgeSourceWithdrawBodySchema,
} from './knowledge-schemas.js';
import { mapProviderConfigurationError, mapProviderTestError } from './provider-errors.js';
import { providerTestResponseSchema } from './provider-schemas.js';
import type { ValidLocalPilotAppComposition } from '../composition.js';
import {
  LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
  LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
  encodeRfc5987FileName,
  mapAsq3OcrError,
} from '../document-input.js';
import {
  requireFamilyMemberAuthority,
  requireActiveAlphaMember,
  requireFamilyMemberAction,
} from '../member-access.js';

const LOCAL_PILOT_KNOWLEDGE_METADATA_LAST_PAGE = 4;

// Docling may consume the full 90 s parser budget before the optional 25 s
// semantic pass. Keep this below the browser's 155 s bound and do not widen
// the default deadline used by unrelated API operations.
const LOCAL_PILOT_KNOWLEDGE_METADATA_OPERATION_TIMEOUT_MS = 125_000;

const LOCAL_PILOT_KNOWLEDGE_LIFECYCLE_OPERATION_TIMEOUT_MS =
  LOCAL_ALPHA_KNOWLEDGE_LIFECYCLE_TIMEOUT_MS + 5_000;

export function registerLocalAlphaKnowledgeRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin: LocalAlphaProviderAdmin,
  rawDocumentProvider?: RawDocumentProvider,
): void {
  app.get(
    '/pilot/v1/admin/knowledge-engine',
    {
      schema: {
        response: { 200: knowledgeEngineStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        const member = await requireFamilyMemberAuthority(composition, session, operation.signal);
        return providerAdmin.publicKnowledgeState(member.systemAdmin);
      } finally {
        operation.dispose();
      }
    },
  );

  app.put(
    '/pilot/v1/admin/knowledge-engine',
    {
      schema: {
        body: knowledgeEngineConfigurationBodySchema,
        response: { 200: knowledgeEngineStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireFamilyMemberAction(
          composition,
          session,
          'knowledge_engine:configure',
          operation.signal,
        );
        const configuration: ConfigureLocalAlphaKnowledgeEngineInput = Object.freeze({
          engineId: requiredBodyString(request, 'engineId', 1, 32) as 'anythingllm' | 'ragflow',
          apiKey: requiredBodyString(request, 'apiKey', 1, 4_096),
          targetId: requiredBodyString(request, 'targetId', 1, 128),
          approvedForLocalKnowledge: requiredBodyTrue(request, 'approvedForLocalKnowledge'),
        });
        try {
          await providerAdmin.configureKnowledgeEngine(configuration, operation.signal);
        } catch (error) {
          throw mapProviderConfigurationError(error);
        }
        return providerAdmin.publicKnowledgeState(true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/admin/knowledge-engine/target',
    {
      schema: {
        body: knowledgeEngineTargetBodySchema,
        response: { 200: knowledgeEngineStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireFamilyMemberAction(
          composition,
          session,
          'knowledge_engine:configure',
          operation.signal,
        );
        const target: RetargetLocalAlphaKnowledgeEngineInput = Object.freeze({
          engineId: requiredBodyString(request, 'engineId', 1, 32) as 'anythingllm' | 'ragflow',
          targetId: requiredBodyString(request, 'targetId', 1, 128),
          approvedForLocalKnowledge: requiredBodyTrue(request, 'approvedForLocalKnowledge'),
        });
        try {
          await providerAdmin.retargetKnowledgeEngine(target, operation.signal);
        } catch (error) {
          throw mapProviderConfigurationError(error);
        }
        return providerAdmin.publicKnowledgeState(true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-engine/test',
    {
      schema: {
        body: emptyBodySchema,
        response: { 200: providerTestResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireFamilyMemberAction(
          composition,
          session,
          'knowledge_engine:configure',
          operation.signal,
        );
        try {
          await providerAdmin.testKnowledgeEngine(operation.signal);
        } catch (error) {
          throw mapProviderTestError(error);
        }
        return { status: 'ok' as const };
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-retrieval-preview',
    {
      schema: {
        body: knowledgeRetrievalPreviewBodySchema,
        response: { 200: knowledgeRetrievalPreviewResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        let result;
        try {
          result = await providerAdmin.previewKnowledge(
            requiredBodyString(request, 'query', 1, 4_000),
            operation.signal,
          );
        } catch (error) {
          if (error instanceof LocalKnowledgeReadUnavailableError)
            throw mapKnowledgeSourceError(error);
          throw mapProviderTestError(error);
        }
        return {
          engine: result.provider,
          targetId: result.scopeId,
          total: result.total,
          chunks: result.chunks.map((chunk) => ({
            id: chunk.id,
            documentId: chunk.documentId,
            documentName: chunk.documentName,
            content: chunk.content,
            similarity: chunk.similarity,
          })),
        };
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/admin/knowledge-sources',
    {
      schema: {
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        const member = await requireFamilyMemberAuthority(composition, session, operation.signal);
        return await knowledgeSourceCollection(providerAdmin, member.systemAdmin, operation.signal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-source-metadata-preview',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        body: knowledgeSourceMetadataPreviewBodySchema,
        response: { 200: knowledgeSourceMetadataPreviewResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        LOCAL_PILOT_KNOWLEDGE_METADATA_OPERATION_TIMEOUT_MS,
      );
      let source: ReturnType<typeof requiredKnowledgeSourceMetadataPreview>['source'] | undefined;
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireFamilyMemberAction(
          composition,
          session,
          'reference_knowledge:manage',
          operation.signal,
        );
        if (providerAdmin.knowledgeCatalogAccess === 'read') {
          throw mapKnowledgeSourceError(new LocalAlphaKnowledgeSourceCatalogError('not_allowed'));
        }
        const preview = requiredKnowledgeSourceMetadataPreview(request);
        source = preview.source;
        let evidenceLines: readonly Readonly<{ text: string; page: number | null }>[];
        let extractionProvider: 'docling_local' | 'local_text';
        if (source.mimeType === 'application/pdf') {
          if (rawDocumentProvider === undefined) {
            throw new PilotApiError(
              503,
              'knowledge_metadata_unavailable',
              'Knowledge metadata recognition is unavailable',
            );
          }
          const providerBytes = Uint8Array.from(source.bytes);
          try {
            const parsed = await rawDocumentProvider.parse({
              source: Object.freeze({
                kind: 'inline_pdf' as const,
                bytes: providerBytes,
                mimeType: 'application/pdf' as const,
              }),
              classification: 'family_sensitive',
              correlationId: `knowledge-metadata-docling-${request.id}`.slice(0, 128),
              timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
              signal: operation.signal,
              processing: Object.freeze({
                pageRange: [1, LOCAL_PILOT_KNOWLEDGE_METADATA_LAST_PAGE] as [number, number],
                tableStructure: 'disabled' as const,
              }),
            });
            evidenceLines = localRawDocumentResultEvidenceLines(parsed).map((line) =>
              Object.freeze({
                text: line.text,
                page: line.locations[0]?.page ?? null,
              }),
            );
          } catch (error) {
            if (
              operation.signal.aborted &&
              operation.signal.reason instanceof LocalPilotOperationCancelledError
            ) {
              throw new PilotApiError(
                504,
                'knowledge_metadata_timeout',
                'Knowledge metadata recognition timed out',
              );
            }
            throw mapAsq3OcrError(error, source.mimeType, 'local');
          } finally {
            providerBytes.fill(0);
          }
          extractionProvider = 'docling_local';
        } else {
          let text: string;
          try {
            text = new TextDecoder('utf-8', { fatal: true }).decode(source.bytes);
          } catch {
            throw new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
          }
          evidenceLines = text
            .split(/\r?\n/u)
            .map((line) => Object.freeze({ text: line, page: null }));
          extractionProvider = 'local_text';
        }
        const generationProvider =
          preview.semanticAnalysisConsent && (await providerAdmin.readyForGeneration())
            ? providerAdmin
            : undefined;
        const analyzed = await analyzeLocalKnowledgeSourceMetadata({
          fileName: source.fileName,
          evidenceLines,
          ...(generationProvider === undefined ? {} : { generationProvider }),
          semanticAnalysisConsent: preview.semanticAnalysisConsent,
          correlationId: `knowledge-metadata-${request.id}`.slice(0, 128),
          signal: operation.signal,
        });
        return Object.freeze({
          extractionProvider,
          ...analyzed,
        });
      } finally {
        source?.bytes.fill(0);
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-sources',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        body: knowledgeSourceDraftBodySchema,
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      let bytes: Uint8Array | undefined;
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireFamilyMemberAction(
          composition,
          session,
          'reference_knowledge:manage',
          operation.signal,
        );
        const draft = requiredKnowledgeSourceDraft(request);
        bytes = draft.bytes;
        let versionId: string;
        try {
          versionId = await providerAdmin.createKnowledgeSourceDraft(draft, operation.signal);
        } catch (error) {
          throw mapKnowledgeSourceError(error);
        }
        return await knowledgeSourceCollection(providerAdmin, true, operation.signal, versionId);
      } finally {
        bytes?.fill(0);
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-sources/:versionId/publish',
    {
      schema: {
        params: knowledgeSourceVersionParamsSchema,
        body: knowledgeSourcePublishBodySchema,
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        LOCAL_PILOT_KNOWLEDGE_LIFECYCLE_OPERATION_TIMEOUT_MS,
      );
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireFamilyMemberAction(
          composition,
          session,
          'reference_knowledge:publish',
          operation.signal,
        );
        requiredBodyTrue(request, 'approvedForPublication');
        try {
          await providerAdmin.publishKnowledgeSource(
            requiredKnowledgeSourceVersionId(request),
            requiredKnowledgeSourceRevision(request),
            operation.signal,
          );
        } catch (error) {
          if (error instanceof LocalAlphaKnowledgeSourceCatalogError) {
            throw mapKnowledgeSourceError(error);
          }
          if (
            error instanceof Error &&
            'code' in error &&
            error.code === KNOWLEDGE_WEB_READER_UNAVAILABLE
          ) {
            throw mapKnowledgeSourceError(error);
          }
          if (error instanceof LocalAlphaKnowledgeSourceRemoteAmbiguousError) {
            throw mapKnowledgeSourceLifecycleError(error);
          }
          if (
            error instanceof ProviderOperationError &&
            error.code === 'PROVIDER_CONFIGURATION_INVALID'
          ) {
            throw mapKnowledgeSourceError(error);
          }
          throw mapProviderTestError(error);
        }
        return await knowledgeSourceCollection(providerAdmin, true, operation.signal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/admin/knowledge-sources/:versionId/source',
    {
      schema: {
        params: knowledgeSourceVersionParamsSchema,
        response: { ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      let source:
        Awaited<ReturnType<LocalAlphaProviderAdmin['knowledgeSourceMaterial']>> | undefined;
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        try {
          source = await providerAdmin.knowledgeSourceMaterial(
            requiredKnowledgeSourceVersionId(request),
            operation.signal,
          );
        } catch (error) {
          throw mapKnowledgeSourceSourceError(error);
        }
        reply.header(
          'content-disposition',
          `attachment; filename="knowledge-source.${knowledgeSourceExtension(source.mimeType)}"; filename*=UTF-8''${encodeRfc5987FileName(source.fileName)}`,
        );
        reply.header('x-content-type-options', 'nosniff');
        return reply.type(source.mimeType).send(Buffer.from(source.bytes));
      } finally {
        source?.bytes.fill(0);
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/admin/knowledge-sources/:versionId',
    {
      schema: {
        params: knowledgeSourceVersionParamsSchema,
        body: knowledgeSourceDraftDeleteBodySchema,
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireFamilyMemberAction(
          composition,
          session,
          'reference_knowledge:manage',
          operation.signal,
        );
        requireKnowledgeSourceConfirmation(request, '永久删除知识资料草稿');
        try {
          await providerAdmin.deleteKnowledgeSourceDraft(
            requiredKnowledgeSourceVersionId(request),
            requiredKnowledgeSourceRevision(request),
          );
        } catch (error) {
          throw mapKnowledgeSourceLifecycleError(error);
        }
        return await knowledgeSourceCollection(providerAdmin, true, operation.signal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-sources/:versionId/withdraw',
    {
      schema: {
        params: knowledgeSourceVersionParamsSchema,
        body: knowledgeSourceWithdrawBodySchema,
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        LOCAL_PILOT_KNOWLEDGE_LIFECYCLE_OPERATION_TIMEOUT_MS,
      );
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireFamilyMemberAction(
          composition,
          session,
          'reference_knowledge:manage',
          operation.signal,
        );
        requireKnowledgeSourceConfirmation(request, '撤回并清理知识资料');
        try {
          await providerAdmin.withdrawKnowledgeSource(
            requiredKnowledgeSourceVersionId(request),
            requiredKnowledgeSourceRevision(request),
            operation.signal,
          );
        } catch (error) {
          throw mapKnowledgeSourceLifecycleError(error);
        }
        return await knowledgeSourceCollection(providerAdmin, true, operation.signal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-sources/:versionId/cleanup-retry',
    {
      schema: {
        params: knowledgeSourceVersionParamsSchema,
        body: knowledgeSourceCleanupRetryBodySchema,
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        LOCAL_PILOT_KNOWLEDGE_LIFECYCLE_OPERATION_TIMEOUT_MS,
      );
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireFamilyMemberAction(
          composition,
          session,
          'reference_knowledge:manage',
          operation.signal,
        );
        requireKnowledgeSourceConfirmation(request, '重试并清理知识资料');
        try {
          await providerAdmin.retryKnowledgeSourceCleanup(
            requiredKnowledgeSourceVersionId(request),
            requiredKnowledgeSourceRevision(request),
            operation.signal,
          );
        } catch (error) {
          throw mapKnowledgeSourceLifecycleError(error);
        }
        return await knowledgeSourceCollection(providerAdmin, true, operation.signal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-sources/:versionId/sync-check',
    {
      schema: {
        params: knowledgeSourceVersionParamsSchema,
        body: knowledgeSourceRevisionBodySchema,
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        LOCAL_PILOT_KNOWLEDGE_LIFECYCLE_OPERATION_TIMEOUT_MS,
      );
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireFamilyMemberAction(
          composition,
          session,
          'reference_knowledge:manage',
          operation.signal,
        );
        try {
          await providerAdmin.checkKnowledgeSourceSync(
            requiredKnowledgeSourceVersionId(request),
            requiredKnowledgeSourceRevision(request),
            operation.signal,
          );
        } catch (error) {
          throw mapKnowledgeSourceSyncLifecycleError(error);
        }
        return await knowledgeSourceCollection(providerAdmin, true, operation.signal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/knowledge-sources/:versionId/rebuild',
    {
      schema: {
        params: knowledgeSourceVersionParamsSchema,
        body: knowledgeSourceRebuildBodySchema,
        response: { 200: knowledgeSourceCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(
        request.raw,
        reply.raw,
        LOCAL_PILOT_KNOWLEDGE_LIFECYCLE_OPERATION_TIMEOUT_MS,
      );
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireFamilyMemberAction(
          composition,
          session,
          'reference_knowledge:manage',
          operation.signal,
        );
        requiredBodyTrue(request, 'approvedForRebuild');
        try {
          await providerAdmin.rebuildKnowledgeSource(
            requiredKnowledgeSourceVersionId(request),
            requiredKnowledgeSourceRevision(request),
            operation.signal,
          );
        } catch (error) {
          throw mapKnowledgeSourceSyncLifecycleError(error);
        }
        return await knowledgeSourceCollection(providerAdmin, true, operation.signal);
      } finally {
        operation.dispose();
      }
    },
  );
}

function requiredKnowledgeSourceVersionId(request: FastifyRequest): string {
  const value = requestParameter(request, 'versionId');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value;
}

function requiredKnowledgeSourceMetadataPreview(request: FastifyRequest): Readonly<{
  source: Readonly<{
    fileName: string;
    mimeType: LocalAlphaKnowledgeMimeType;
    bytes: Uint8Array;
  }>;
  semanticAnalysisConsent: boolean;
}> {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const body = request.body as Record<string, unknown>;
  const source = body['source'];
  if (typeof source !== 'object' || source === null || Array.isArray(source)) {
    throw new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
  }
  if (
    body['approvedForKnowledge'] !== true ||
    typeof body['semanticAnalysisConsent'] !== 'boolean'
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    source: decodeKnowledgeSourceFile(source as Record<string, unknown>),
    semanticAnalysisConsent: body['semanticAnalysisConsent'],
  });
}

function decodeKnowledgeSourceFile(source: Record<string, unknown>): Readonly<{
  fileName: string;
  mimeType: LocalAlphaKnowledgeMimeType;
  bytes: Uint8Array;
}> {
  const fileName = requiredNestedString(source, 'fileName', 1, 255);
  const mimeType = source['mimeType'];
  const dataBase64 = source['dataBase64'];
  if (
    typeof mimeType !== 'string' ||
    !LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES.includes(mimeType as LocalAlphaKnowledgeMimeType) ||
    typeof dataBase64 !== 'string' ||
    dataBase64.length < 1 ||
    dataBase64.length > LOCAL_ALPHA_KNOWLEDGE_BASE64_MAX_LENGTH ||
    dataBase64.length % 4 !== 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(dataBase64)
  ) {
    throw new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
  }
  const decoded = Buffer.from(dataBase64, 'base64');
  if (
    decoded.byteLength < 1 ||
    decoded.byteLength > MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES ||
    decoded.toString('base64') !== dataBase64
  ) {
    decoded.fill(0);
    throw new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
  }
  const bytes = Uint8Array.from(decoded);
  decoded.fill(0);
  return Object.freeze({
    fileName,
    mimeType: mimeType as LocalAlphaKnowledgeMimeType,
    bytes,
  });
}

function requiredKnowledgeSourceDraft(
  request: FastifyRequest,
): CreateLocalAlphaKnowledgeSourceDraftInput {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const body = request.body as Record<string, unknown>;
  const source = body['source'];
  if (typeof source !== 'object' || source === null || Array.isArray(source)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const sourceRecord = source as Record<string, unknown>;
  const sourceType = body['sourceType'];
  const mimeType = sourceRecord['mimeType'];
  const dataBase64 = sourceRecord['dataBase64'];
  if (
    typeof sourceType !== 'string' ||
    !LOCAL_ALPHA_KNOWLEDGE_SOURCE_TYPES.includes(sourceType as LocalAlphaKnowledgeSourceType) ||
    typeof mimeType !== 'string' ||
    !LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES.includes(mimeType as LocalAlphaKnowledgeMimeType) ||
    typeof dataBase64 !== 'string' ||
    dataBase64.length < 1 ||
    dataBase64.length > LOCAL_ALPHA_KNOWLEDGE_BASE64_MAX_LENGTH ||
    dataBase64.length % 4 !== 0 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(dataBase64)
  ) {
    throw new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
  }
  const sourceKey = requiredBodyString(request, 'sourceKey', 1, 64);
  const title = requiredBodyString(request, 'title', 1, 512);
  const versionLabel = requiredBodyString(request, 'versionLabel', 1, 128);
  const publisher = requiredBodyString(request, 'publisher', 1, 256);
  const documentNumber = optionalBodyString(request, 'documentNumber', 1, 128);
  const publishedOn = optionalBodyString(request, 'publishedOn', 10, 10);
  const effectiveOn = optionalBodyString(request, 'effectiveOn', 10, 10);
  const sourceUrl = optionalBodyString(request, 'sourceUrl', 1, 2_048);
  const fileName = requiredNestedString(sourceRecord, 'fileName', 1, 255);
  requiredBodyTrue(request, 'approvedForKnowledge');
  const decoded = Buffer.from(dataBase64, 'base64');
  if (
    decoded.byteLength < 1 ||
    decoded.byteLength > MAX_ANYTHINGLLM_KNOWLEDGE_DOCUMENT_BYTES ||
    decoded.toString('base64') !== dataBase64
  ) {
    decoded.fill(0);
    throw new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
  }
  const bytes = Uint8Array.from(decoded);
  decoded.fill(0);
  return Object.freeze({
    sourceKey,
    sourceType: sourceType as LocalAlphaKnowledgeSourceType,
    title,
    versionLabel,
    publisher,
    ...(documentNumber === undefined ? {} : { documentNumber }),
    ...(publishedOn === undefined ? {} : { publishedOn }),
    ...(effectiveOn === undefined ? {} : { effectiveOn }),
    ...(sourceUrl === undefined ? {} : { sourceUrl }),
    fileName,
    mimeType: mimeType as LocalAlphaKnowledgeMimeType,
    bytes,
    approvedForKnowledge: true,
  });
}

function requiredKnowledgeSourceRevision(request: FastifyRequest): number {
  return requiredBodyInteger(request, 'expectedRevision', 1, 2_147_483_647);
}

function requireKnowledgeSourceConfirmation(request: FastifyRequest, expected: string): void {
  if (requiredBodyString(request, 'confirmation', expected.length, expected.length) !== expected) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
}

function knowledgeSourceExtension(mimeType: LocalAlphaKnowledgeMimeType): 'pdf' | 'md' | 'txt' {
  return mimeType === 'application/pdf' ? 'pdf' : mimeType === 'text/markdown' ? 'md' : 'txt';
}

function requiredNestedString(
  record: Record<string, unknown>,
  key: string,
  minimum: number,
  maximum: number,
): string {
  const value = record[key];
  if (typeof value !== 'string' || value.length < minimum || value.length > maximum) {
    throw new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
  }
  return value;
}

async function knowledgeSourceCollection(
  providerAdmin: LocalAlphaProviderAdmin,
  canManage: boolean,
  signal: AbortSignal,
  createdVersionId?: string,
): Promise<Readonly<Record<string, unknown>>> {
  const engine = providerAdmin.publicKnowledgeState(canManage);
  const access = providerAdmin.knowledgeCatalogAccess;
  try {
    const collection = await providerAdmin.readKnowledgeCollection(signal);
    if (createdVersionId && !collection.sources.some((row) => row.versionId === createdVersionId))
      throw new LocalKnowledgeReadUnavailableError();
    return Object.freeze({
      canManage: canManage && access === 'full',
      engineConfigured: engine.configured,
      publishSupported:
        (access === 'full' || (access === 'publish' && canManage)) &&
        engine.configured &&
        engine.engineId === 'anythingllm',
      ...(access === 'read' ? { readOnly: true } : {}),
      ...(access === 'drafts' ? { draftOnly: true, canCreateDraft: canManage } : {}),
      ...(access === 'publish' ? { firstPublishOnly: true, canCreateDraft: canManage } : {}),
      ...collection,
    });
  } catch (error) {
    if (error instanceof LocalKnowledgeReadUnavailableError) throw mapKnowledgeSourceError(error);
    throw error;
  }
}

function mapKnowledgeSourceError(error: unknown): PilotApiError {
  if (error instanceof LocalAlphaKnowledgeSourceCatalogError) {
    if (error.reason === 'duplicate_version') {
      return new PilotApiError(
        409,
        'knowledge_source_version_exists',
        'Knowledge source version already exists',
      );
    }
    if (error.reason === 'not_found') {
      return new PilotApiError(404, 'not_found', 'Resource not found');
    }
    if (error.reason === 'stale_revision') {
      return new PilotApiError(
        409,
        'knowledge_source_version_conflict',
        'Knowledge source changed; reload before continuing',
      );
    }
    if (error.reason === 'not_allowed') {
      return new PilotApiError(
        409,
        'knowledge_source_action_invalid',
        'Knowledge source action is no longer available',
      );
    }
    return new PilotApiError(400, 'knowledge_source_invalid', 'Knowledge source is invalid');
  }
  if (error instanceof ProviderOperationError && error.code === 'PROVIDER_CONFIGURATION_INVALID') {
    return new PilotApiError(
      400,
      'knowledge_source_target_invalid',
      'Knowledge source publication target is invalid',
    );
  }
  return new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
}

function mapKnowledgeSourceLifecycleError(error: unknown): PilotApiError {
  if (error instanceof LocalAlphaKnowledgeSourceRemoteAmbiguousError) {
    return new PilotApiError(
      409,
      'knowledge_source_remote_ambiguous',
      'Managed knowledge document identity is ambiguous',
    );
  }
  if (error instanceof LocalAlphaKnowledgeSourceExternalIncompleteError) {
    return new PilotApiError(
      503,
      'knowledge_source_cleanup_incomplete',
      'Knowledge source is safe locally, but external synchronization is incomplete',
    );
  }
  return mapKnowledgeSourceError(error);
}

function mapKnowledgeSourceSyncLifecycleError(error: unknown): PilotApiError {
  if (error instanceof LocalAlphaKnowledgeSourceRemoteAmbiguousError) {
    return new PilotApiError(
      409,
      'knowledge_source_remote_ambiguous',
      'Managed knowledge document identity is ambiguous',
    );
  }
  if (error instanceof LocalAlphaKnowledgeSourceExternalIncompleteError) {
    return new PilotApiError(
      503,
      'knowledge_source_sync_incomplete',
      'Knowledge source synchronization could not be confirmed',
    );
  }
  return mapKnowledgeSourceError(error);
}

function mapKnowledgeSourceSourceError(error: unknown): PilotApiError {
  if (error instanceof LocalAlphaKnowledgeSourceCatalogError && error.reason === 'not_allowed') {
    return new PilotApiError(
      409,
      'knowledge_source_source_unavailable',
      'Knowledge source original is unavailable',
    );
  }
  return mapKnowledgeSourceError(error);
}
