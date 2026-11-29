import type { FastifyInstance, FastifyRequest } from 'fastify';
import type {
  LocalAlphaProviderAdmin,
  ConfigureLocalAlphaProviderInput,
} from '../../local-provider-admin.js';
import {
  LOCAL_ALPHA_DOCUMENT_PARSERS,
  LOCAL_ALPHA_GENERATION_PROVIDERS,
  type LocalAlphaDocumentParser,
  type LocalAlphaGenerationProvider,
} from '../../local-provider-vault.js';
import { beginLocalPilotOperation } from '../../operation-signal.js';
import { PilotApiError } from '../../http/errors.js';
import { strictObjectSchema, errorResponseSchemas } from '../../http/schema.js';
import {
  optionalBodyString,
  requestParameter,
  requiredBodyString,
  requiredBodyTrue,
} from '../../http/request.js';
import { requireCsrf, requireSession } from '../../http/session.js';

import { mapProviderConfigurationError, mapProviderTestError } from './provider-errors.js';
import {
  documentParserSelectionBodySchema,
  providerAdminStateResponseSchema,
  providerConfigurationBodySchema,
  providerIdParamsSchema,
  providerSelectionBodySchema,
  providerTestResponseSchema,
} from './provider-schemas.js';
import type { ValidLocalPilotAppComposition } from '../composition.js';
import { requireFamilyMemberAuthority, requireProviderAdministrator } from '../member-access.js';

export function registerLocalAlphaGenerationProviderRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin: LocalAlphaProviderAdmin,
): void {
  app.get(
    '/pilot/v1/admin/generation-providers',
    {
      schema: {
        response: { 200: providerAdminStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        const member = await requireFamilyMemberAuthority(composition, session, operation.signal);
        return providerAdmin.publicState(member.systemAdmin);
      } finally {
        operation.dispose();
      }
    },
  );

  app.put(
    '/pilot/v1/admin/generation-providers/:providerId',
    {
      schema: {
        params: providerIdParamsSchema,
        body: providerConfigurationBodySchema,
        response: { 200: providerAdminStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        const providerId = requiredProviderId(request);
        const workspaceId = optionalBodyString(request, 'workspaceId', 1, 63);
        const configuration: ConfigureLocalAlphaProviderInput = Object.freeze({
          providerId,
          apiKey: requiredBodyString(request, 'apiKey', 1, 4_096),
          model: requiredBodyString(request, 'model', 1, 256),
          ...(workspaceId === undefined ? {} : { workspaceId }),
          retention: requiredProviderRetention(request),
          approvedForFamilyData: requiredBodyTrue(request, 'approvedForFamilyData'),
        });
        try {
          await providerAdmin.configure(configuration);
        } catch (error) {
          throw mapProviderConfigurationError(error);
        }
        return providerAdmin.publicState(true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/generation-provider-selection',
    {
      schema: {
        body: providerSelectionBodySchema,
        response: { 200: providerAdminStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        const providerId = requiredBodyProviderId(request, 'providerId');
        try {
          await providerAdmin.select(providerId);
        } catch (error) {
          throw mapProviderConfigurationError(error);
        }
        return providerAdmin.publicState(true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/document-parser-selection',
    {
      schema: {
        body: documentParserSelectionBodySchema,
        response: { 200: providerAdminStateResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        try {
          await providerAdmin.selectDocumentParser(requiredBodyDocumentParser(request, 'parserId'));
        } catch (error) {
          throw mapProviderConfigurationError(error);
        }
        return providerAdmin.publicState(true);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/admin/generation-providers/:providerId/test',
    {
      schema: {
        params: providerIdParamsSchema,
        body: strictObjectSchema([], { mode: { type: 'string', enum: ['conclusion_preview'] } }),
        response: { 200: providerTestResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireProviderAdministrator(composition, session, operation.signal);
        const id = requiredProviderId(request);
        const preview = optionalBodyString(request, 'mode', 1, 32) === 'conclusion_preview';
        if (preview && (id !== 'qwen' || !composition.conversationStreamingEnabled)) {
          throw new PilotApiError(400, 'invalid_request', 'Preview verification unavailable');
        }
        try {
          if (preview) await providerAdmin.testConclusionPreview(operation.signal);
          else await providerAdmin.test(id, operation.signal);
        } catch (error) {
          throw mapProviderTestError(error);
        }
        return { status: 'ok' as const };
      } finally {
        operation.dispose();
      }
    },
  );
}

function requiredProviderId(request: FastifyRequest): LocalAlphaGenerationProvider {
  return validLocalAlphaProviderId(requestParameter(request, 'providerId'));
}

function requiredBodyProviderId(
  request: FastifyRequest,
  key: string,
): LocalAlphaGenerationProvider {
  return validLocalAlphaProviderId(requiredBodyString(request, key, 3, 16));
}

function validLocalAlphaProviderId(value: string): LocalAlphaGenerationProvider {
  if (!LOCAL_ALPHA_GENERATION_PROVIDERS.includes(value as LocalAlphaGenerationProvider)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value as LocalAlphaGenerationProvider;
}

function requiredBodyDocumentParser(
  request: FastifyRequest,
  key: string,
): LocalAlphaDocumentParser {
  const value = requiredBodyString(request, key, 8, 32);
  if (!LOCAL_ALPHA_DOCUMENT_PARSERS.includes(value as LocalAlphaDocumentParser)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value as LocalAlphaDocumentParser;
}

function requiredProviderRetention(request: FastifyRequest): 'none' | 'contractual' {
  const value = requiredBodyString(request, 'retention', 4, 11);
  if (value !== 'none' && value !== 'contractual') {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value;
}
