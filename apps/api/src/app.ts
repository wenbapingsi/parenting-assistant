import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { LogController, type FastifyInstance } from 'fastify';
import rawBody from 'fastify-raw-body';

import type { TrustedTextRuntime } from '@parenting-assistant/agent';
import {
  assertChannelAdapterAllowed,
  ChannelError,
  type ChannelAdapter,
} from '@parenting-assistant/channels';
import {
  evaluateStaticReadiness,
  loadConfig,
  publicFeatureFlags,
  type RuntimeConfig,
} from '@parenting-assistant/config';
import { GovernanceError } from '@parenting-assistant/domain';

import {
  governanceErrorHttpResponse,
  registerGovernanceRoutes,
  type GovernanceApiComposition,
} from './governance-routes.js';

export type BuildAppOptions = Readonly<{
  config?: RuntimeConfig;
  webhook?: Readonly<{
    adapter: ChannelAdapter;
    runtime: TrustedTextRuntime;
  }>;
  governance?: GovernanceApiComposition;
}>;

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();
  const webhookComposition = evaluateWebhookComposition(config, options.webhook?.adapter);
  const app = Fastify({
    logger: false,
    logController: new LogController({ disableRequestLogging: true }),
    ajv: { customOptions: { removeAdditional: false } },
    requestTimeout: 15_000,
    bodyLimit: 256 * 1024,
    trustProxy: false,
  });

  await app.register(helmet, { global: true });
  await app.register(rateLimit, { max: 120, timeWindow: '1 minute' });
  await app.register(rawBody, {
    field: 'rawBody',
    global: false,
    encoding: false,
    runFirst: true,
  });

  if (options.governance !== undefined) {
    await registerGovernanceRoutes(app, options.governance);
  }

  app.post(
    '/webhooks/wechat/mock',
    {
      config: { rawBody: true },
      schema: {
        response: {
          202: {
            type: 'object',
            additionalProperties: false,
            required: ['accepted', 'duplicate', 'inboundEventId'],
            properties: {
              accepted: { type: 'boolean', const: true },
              duplicate: { type: 'boolean' },
              inboundEventId: { type: 'string' },
            },
          },
          400: errorResponseSchema,
          401: errorResponseSchema,
          503: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      if (!options.webhook || !webhookComposition.ready) {
        return reply.status(503).send({
          code: 'channel_unavailable',
          message: 'Channel is not configured',
        });
      }
      const raw = request.rawBody;
      if (!raw) {
        return reply.status(400).send({
          code: 'invalid_inbound_payload',
          message: 'Raw callback body is required',
        });
      }
      try {
        const event = await options.webhook.adapter.verifyAndNormalizeInbound({
          rawBody: raw,
          headers: selectedChannelHeaders(request.headers),
        });
        if (event.kind !== 'text') {
          return reply.status(400).send({
            code: 'unsupported_inbound_event',
            message: 'Only text is enabled in this milestone',
          });
        }
        const accepted = options.webhook.runtime.acceptInbound(event);
        return reply.status(202).send({
          accepted: true,
          duplicate: accepted.duplicate,
          inboundEventId: accepted.inboundEventId,
        });
      } catch (error) {
        if (error instanceof ChannelError) {
          request.log.warn({ event: 'channel.webhook.rejected', errorCode: error.code });
          const authenticationFailure =
            error.code === 'INVALID_SIGNATURE' || error.code === 'REPLAY_WINDOW_EXCEEDED';
          return reply.status(authenticationFailure ? 401 : 400).send({
            code: authenticationFailure
              ? 'invalid_callback_authentication'
              : 'invalid_inbound_payload',
            message: 'Callback rejected',
          });
        }
        throw error;
      }
    },
  );

  app.get(
    '/health/live',
    {
      schema: {
        response: {
          200: {
            type: 'object',
            additionalProperties: false,
            required: ['status'],
            properties: { status: { type: 'string', const: 'ok' } },
          },
        },
      },
    },
    async () => ({ status: 'ok' as const }),
  );

  app.get(
    '/health/ready',
    {
      schema: {
        response: {
          200: {
            type: 'object',
            additionalProperties: false,
            required: ['status', 'features'],
            properties: {
              status: { type: 'string', const: 'ready' },
              features: { type: 'object', additionalProperties: { type: 'boolean' } },
            },
          },
          503: {
            type: 'object',
            additionalProperties: false,
            required: ['status', 'failedChecks'],
            properties: {
              status: { type: 'string', const: 'not_ready' },
              failedChecks: { type: 'array', items: { type: 'string' } },
            },
          },
        },
      },
    },
    async (_request, reply) => {
      const staticReadiness = evaluateStaticReadiness(config);
      const readiness = {
        ready: staticReadiness.ready && webhookComposition.ready,
        checks: [
          ...staticReadiness.checks,
          {
            name: 'webhook_composition',
            ready: webhookComposition.ready,
            ...(webhookComposition.code === undefined ? {} : { code: webhookComposition.code }),
          },
        ],
      };
      if (!readiness.ready) {
        return reply.status(503).send({
          status: 'not_ready',
          failedChecks: readiness.checks
            .filter((check) => !check.ready)
            .map((check) => check.code ?? check.name),
        });
      }
      return { status: 'ready' as const, features: publicFeatureFlags(config) };
    },
  );

  app.setNotFoundHandler(async (_request, reply) => {
    return reply.status(404).send({ code: 'not_found', message: 'Resource not found' });
  });

  app.setErrorHandler(async (error, request, reply) => {
    if (error instanceof GovernanceError) {
      const response = governanceErrorHttpResponse(error);
      request.log.warn({ event: 'api.governance.rejected', errorCode: error.code });
      return reply.status(response.statusCode).send(response.payload);
    }
    if (isBadRequestParserError(error)) {
      request.log.warn({ event: 'api.request.rejected', errorCode: 'INVALID_REQUEST_BODY' });
      return reply.status(400).send({
        code: 'invalid_inbound_payload',
        message: 'Request body is invalid',
      });
    }
    request.log.error({
      event: 'api.request.failed',
      errorCode: 'UNEXPECTED_API_ERROR',
    });
    return reply.status(500).send({ code: 'internal_error', message: 'Request failed' });
  });

  return app;
}

function isBadRequestParserError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as Readonly<{ statusCode?: unknown }>;
  return candidate.statusCode === 400;
}

function evaluateWebhookComposition(
  config: RuntimeConfig,
  adapter: ChannelAdapter | undefined,
): Readonly<{ ready: boolean; code?: string }> {
  if (config.NODE_ENV !== 'production') return { ready: true };
  if (adapter === undefined) {
    return { ready: false, code: 'WEBHOOK_COMPOSITION_MISSING' };
  }
  try {
    assertChannelAdapterAllowed(adapter, 'production');
    return { ready: true };
  } catch {
    return { ready: false, code: 'WEBHOOK_ADAPTER_NOT_ALLOWED' };
  }
}

const errorResponseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['code', 'message'],
  properties: {
    code: { type: 'string' },
    message: { type: 'string' },
  },
} as const;

function selectedChannelHeaders(
  headers: Readonly<Record<string, string | string[] | undefined>>,
): Readonly<Record<string, string | undefined>> {
  const value = (name: string): string | undefined => {
    const header = headers[name];
    return Array.isArray(header) ? header[0] : header;
  };
  return {
    'x-mock-timestamp': value('x-mock-timestamp'),
    'x-mock-nonce': value('x-mock-nonce'),
    'x-mock-signature': value('x-mock-signature'),
  };
}
