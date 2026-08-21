import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { LogController, type FastifyInstance, type FastifyReply } from 'fastify';
import rawBody from 'fastify-raw-body';

import {
  assertChannelAdapterAllowed,
  ChannelError,
  ChannelInternalIdSchema,
  type ChannelAdapter,
  type StandardTextInboundEvent,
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

const READINESS_NAME_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/u;
const READINESS_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/u;
const RUNTIME_READINESS_CACHE_MS = 1_000;
const WEBHOOK_SECURITY_EVENT_TIMEOUT_MS = 1_000;

export type RuntimeDependencyCheck = (signal: AbortSignal) => boolean | Promise<boolean>;

export type BuildAppOptions = Readonly<{
  config?: RuntimeConfig;
  /**
   * Optional exact HTTP Host allowlist for loopback-only compositions.
   * The ordinary API leaves this unset; callers which set it must include the
   * port exactly as it will appear on the wire.
   */
  allowedHost?: string;
  webhook?: Readonly<{
    adapter: ChannelAdapter;
    ingress: TextWebhookIngressPort;
    durability?: 'memory' | 'postgresql';
    securityRecorder?: ChannelWebhookSecurityEventRecorderPort;
    securityEventDurability?: 'memory' | 'postgresql';
  }>;
  governance?: GovernanceApiComposition;
  readiness?: readonly RuntimeReadinessProbe[];
  runtimeDependencies?: Readonly<{
    database: RuntimeDependencyCheck;
    fieldProtection: RuntimeDependencyCheck;
  }>;
}>;

/**
 * Production ingress is deliberately a small asynchronous port. The in-memory
 * runtime implements it for tests, while PostgreSQL can commit the authenticated
 * event, encrypted message, and transactional outbox before the API acknowledges.
 */
export interface TextWebhookIngressPort {
  acceptInbound(
    event: StandardTextInboundEvent,
  ): TextWebhookAcceptResult | Promise<TextWebhookAcceptResult>;
}

export type TextWebhookAcceptResult = Readonly<{
  duplicate: boolean;
  inboundEventId: string;
}>;

export type ChannelWebhookSecurityReason =
  'INVALID_SIGNATURE' | 'REPLAY_WINDOW_EXCEEDED' | 'INBOUND_EVENT_CONFLICT';

export type ChannelWebhookSecurityEventInput = Readonly<{
  channel: string;
  adapterId: string;
  reasonCode: ChannelWebhookSecurityReason;
}>;

/**
 * Body-free security telemetry port. Implementations must commit independently
 * of the failed ingress transaction before this promise resolves.
 */
export interface ChannelWebhookSecurityEventRecorderPort {
  recordRejected(input: ChannelWebhookSecurityEventInput, signal?: AbortSignal): Promise<void>;
}

export type RuntimeReadinessProbe = Readonly<{
  name: string;
  failureCode: string;
  check: RuntimeDependencyCheck;
  timeoutMs?: number;
}>;

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();
  const allowedHost = validateAllowedHost(options.allowedHost);
  const staticReadiness = evaluateStaticReadiness(config);
  const webhookComposition = evaluateWebhookComposition(
    config,
    options.webhook?.adapter,
    options.webhook?.durability,
    options.webhook?.securityRecorder,
    options.webhook?.securityEventDurability,
  );
  const governanceComposition = evaluateGovernanceComposition(config, options.governance);
  const runtimeDependencyGateRequired =
    config.NODE_ENV === 'production' || config.PA_PERSISTENT_SYNTHETIC || config.PA_LOCAL_DURABLE;
  const runtimeReadiness = new RuntimeReadinessEvaluator(
    config.PA_PERSISTENT_SYNTHETIC || config.PA_LOCAL_DURABLE ? 0 : RUNTIME_READINESS_CACHE_MS,
  );
  const requiredRuntimeProbes = requiredRuntimeDependencyProbes(
    runtimeDependencyGateRequired,
    options.runtimeDependencies,
  );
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
  app.addHook('onClose', async () => runtimeReadiness.close());
  app.addHook('onRequest', async (request, reply) => {
    if (allowedHost !== undefined && request.headers.host !== allowedHost) {
      return reply.status(403).send({
        code: 'invalid_host',
        message: 'Request host is not allowed',
      });
    }
  });

  // Install the parent error boundary before creating encapsulated route
  // scopes so governance errors inherit the same disclosure-safe mapping.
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

  const governance = options.governance;
  if (governance !== undefined) {
    await app.register(async (governanceScope) => {
      governanceScope.addHook('onRequest', async (_request, reply) => {
        if (!runtimeDependencyGateRequired) return;
        const runtimeGateReady =
          staticReadiness.ready &&
          governanceComposition.ready &&
          (await runtimeReadiness.evaluate(requiredRuntimeProbes.governance)).every(
            (check) => check.ready,
          );
        if (!runtimeGateReady) {
          return reply.status(503).send({
            code: 'governance_unavailable',
            message: 'Governance is unavailable',
          });
        }
      });
      await registerGovernanceRoutes(governanceScope, governance);
    });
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
          409: errorResponseSchema,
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
      const runtimeGateReady =
        !runtimeDependencyGateRequired ||
        (staticReadiness.ready &&
          (await runtimeReadiness.evaluate(requiredRuntimeProbes.webhook)).every(
            (check) => check.ready,
          ));
      if (!runtimeGateReady) {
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
        const accepted = parseWebhookAcceptResult(
          await options.webhook.ingress.acceptInbound(event),
        );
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
          const inboundConflict = error.code === 'INBOUND_EVENT_CONFLICT';
          if (
            (authenticationFailure || inboundConflict) &&
            !(await recordWebhookSecurityRejection(
              options.webhook.securityRecorder,
              options.webhook.adapter,
              error.code,
            ))
          ) {
            request.log.error({
              event: 'channel.webhook.security_event_failed',
              errorCode: 'WEBHOOK_SECURITY_EVENT_PERSISTENCE_FAILED',
            });
            return channelUnavailable(reply);
          }
          return reply.status(authenticationFailure ? 401 : inboundConflict ? 409 : 400).send({
            code: authenticationFailure
              ? 'invalid_callback_authentication'
              : inboundConflict
                ? 'inbound_event_conflict'
                : 'invalid_inbound_payload',
            message: 'Callback rejected',
          });
        }
        const ingressErrorCode = safeInternalErrorCode(error);
        if (
          ingressErrorCode === 'INBOUND_EVENT_CONFLICT' ||
          ingressErrorCode === 'INVALID_INBOUND_EVENT'
        ) {
          request.log.warn({
            event: 'channel.webhook.rejected',
            errorCode: ingressErrorCode,
          });
          if (
            ingressErrorCode === 'INBOUND_EVENT_CONFLICT' &&
            !(await recordWebhookSecurityRejection(
              options.webhook.securityRecorder,
              options.webhook.adapter,
              ingressErrorCode,
            ))
          ) {
            request.log.error({
              event: 'channel.webhook.security_event_failed',
              errorCode: 'WEBHOOK_SECURITY_EVENT_PERSISTENCE_FAILED',
            });
            return channelUnavailable(reply);
          }
          return reply.status(ingressErrorCode === 'INBOUND_EVENT_CONFLICT' ? 409 : 400).send({
            code:
              ingressErrorCode === 'INBOUND_EVENT_CONFLICT'
                ? 'inbound_event_conflict'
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
      const runtimeChecks = await runtimeReadiness.evaluate([
        ...requiredRuntimeProbes.api,
        ...(options.readiness ?? []),
      ]);
      const readiness = {
        ready:
          staticReadiness.ready &&
          webhookComposition.ready &&
          governanceComposition.ready &&
          runtimeChecks.every((check) => check.ready),
        checks: [
          ...staticReadiness.checks,
          {
            name: 'webhook_composition',
            ready: webhookComposition.ready,
            ...(webhookComposition.code === undefined ? {} : { code: webhookComposition.code }),
          },
          {
            name: 'governance_composition',
            ready: governanceComposition.ready,
            ...(governanceComposition.code === undefined
              ? {}
              : { code: governanceComposition.code }),
          },
          ...runtimeChecks,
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

  return app;
}

function validateAllowedHost(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (value.length < 1 || value.length > 255 || hasInvalidAllowedHostCharacter(value)) {
    throw new TypeError('allowedHost is invalid');
  }
  return value;
}

function hasInvalidAllowedHostCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (
      codePoint === undefined ||
      codePoint <= 0x20 ||
      codePoint === 0x7f ||
      character === '/' ||
      character === '\\' ||
      character === '@'
    ) {
      return true;
    }
  }
  return false;
}

type RuntimeReadinessResult = Readonly<{ name: string; ready: boolean; code?: string }>;

type ProbeExecution = {
  readonly controller: AbortController;
  readonly response: Promise<RuntimeReadinessResult>;
  readonly lifecycle: {
    underlyingSettled: boolean;
    cacheUntil: number;
  };
};

/**
 * Coalesces concurrent health probes and propagates cancellation on timeout.
 * A driver that ignores AbortSignal remains represented by one failed in-flight
 * check instead of spawning an unbounded probe on every readiness request.
 */
class RuntimeReadinessEvaluator {
  readonly #executions = new Map<RuntimeReadinessProbe, ProbeExecution>();

  constructor(private readonly cacheMs = RUNTIME_READINESS_CACHE_MS) {}

  evaluate(probes: readonly RuntimeReadinessProbe[]): Promise<readonly RuntimeReadinessResult[]> {
    return Promise.all(probes.map((probe) => this.#evaluateOne(probe)));
  }

  close(): void {
    for (const execution of this.#executions.values()) execution.controller.abort();
    this.#executions.clear();
  }

  #evaluateOne(probe: RuntimeReadinessProbe): Promise<RuntimeReadinessResult> {
    if (
      !READINESS_NAME_PATTERN.test(probe.name) ||
      !READINESS_CODE_PATTERN.test(probe.failureCode)
    ) {
      return Promise.resolve({
        name: 'runtime_dependency',
        ready: false,
        code: 'RUNTIME_DEPENDENCY_UNAVAILABLE',
      });
    }
    const timeoutMs = probe.timeoutMs ?? 2_000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30_000) {
      return Promise.resolve({ name: probe.name, ready: false, code: probe.failureCode });
    }

    const existing = this.#executions.get(probe);
    if (
      existing !== undefined &&
      (!existing.lifecycle.underlyingSettled || Date.now() < existing.lifecycle.cacheUntil)
    ) {
      return existing.response;
    }

    existing?.controller.abort();
    const controller = new AbortController();
    const lifecycle = {
      underlyingSettled: false,
      cacheUntil: Number.POSITIVE_INFINITY,
    };
    const underlying = Promise.resolve()
      .then(() => probe.check(controller.signal))
      .then(
        (value) => value === true,
        () => false,
      )
      .finally(() => {
        lifecycle.underlyingSettled = true;
      });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
      timer.unref();
    });
    const response = Promise.race([underlying, timeout])
      .then((outcome): RuntimeReadinessResult => {
        if (outcome === 'timeout') controller.abort();
        const ready = outcome === true;
        lifecycle.cacheUntil = Date.now() + this.cacheMs;
        return {
          name: probe.name,
          ready,
          ...(ready ? {} : { code: probe.failureCode }),
        };
      })
      .finally(() => {
        if (timer !== undefined) clearTimeout(timer);
      });
    const execution: ProbeExecution = {
      controller,
      response,
      lifecycle,
    };
    this.#executions.set(probe, execution);
    return response;
  }
}

type RequiredRuntimeDependencyProbes = Readonly<{
  api: readonly RuntimeReadinessProbe[];
  webhook: readonly RuntimeReadinessProbe[];
  governance: readonly RuntimeReadinessProbe[];
}>;

function requiredRuntimeDependencyProbes(
  required: boolean,
  dependencies: BuildAppOptions['runtimeDependencies'],
): RequiredRuntimeDependencyProbes {
  if (!required) return { api: [], webhook: [], governance: [] };
  const database = Object.freeze({
    name: 'database_connectivity',
    failureCode: 'DATABASE_UNAVAILABLE',
    check: dependencies?.database ?? (() => false),
  });
  const fieldProtection = Object.freeze({
    name: 'field_protection',
    failureCode: 'FIELD_PROTECTION_UNAVAILABLE',
    check: dependencies?.fieldProtection ?? (() => false),
  });
  const ingress = Object.freeze([database, fieldProtection]);
  return Object.freeze({
    api: ingress,
    webhook: ingress,
    governance: ingress,
  });
}

function parseWebhookAcceptResult(value: unknown): TextWebhookAcceptResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Webhook ingress returned an invalid acceptance result');
  }
  const candidate = value as Readonly<Record<string, unknown>>;
  const inboundEventId = candidate['inboundEventId'];
  if (
    typeof candidate['duplicate'] !== 'boolean' ||
    typeof inboundEventId !== 'string' ||
    !ChannelInternalIdSchema.safeParse(inboundEventId).success
  ) {
    throw new TypeError('Webhook ingress returned an invalid acceptance result');
  }
  return {
    duplicate: candidate['duplicate'],
    inboundEventId,
  };
}

function isBadRequestParserError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as Readonly<{ statusCode?: unknown }>;
  return candidate.statusCode === 400;
}

function safeInternalErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as Readonly<{ code?: unknown }>).code;
  return typeof code === 'string' ? code : undefined;
}

function evaluateWebhookComposition(
  config: RuntimeConfig,
  adapter: ChannelAdapter | undefined,
  durability: 'memory' | 'postgresql' | undefined,
  securityRecorder: ChannelWebhookSecurityEventRecorderPort | undefined,
  securityEventDurability: 'memory' | 'postgresql' | undefined,
): Readonly<{ ready: boolean; code?: string }> {
  const production = config.NODE_ENV === 'production';
  const durableWebhookRequired =
    production || config.PA_PERSISTENT_SYNTHETIC || config.PA_LOCAL_DURABLE;
  if (!durableWebhookRequired) return { ready: true };
  if (production && (config.WECHAT_ADAPTER !== 'official' || !config.WECHAT_PRODUCTION_VERIFIED)) {
    return { ready: false, code: 'WECHAT_PRODUCTION_NOT_VERIFIED' };
  }
  if (adapter === undefined) {
    return { ready: false, code: 'WEBHOOK_COMPOSITION_MISSING' };
  }
  if (production && adapter.channel !== 'wechat') {
    return { ready: false, code: 'WEBHOOK_ADAPTER_CHANNEL_MISMATCH' };
  }
  if (
    (config.PA_PERSISTENT_SYNTHETIC || config.PA_LOCAL_DURABLE) &&
    adapter.deployment.kind !== 'mock'
  ) {
    return {
      ready: false,
      code: config.PA_LOCAL_DURABLE
        ? 'LOCAL_DURABLE_WEBHOOK_ADAPTER_NOT_MOCK'
        : 'PERSISTENT_SYNTHETIC_WEBHOOK_ADAPTER_NOT_MOCK',
    };
  }
  try {
    if (production) assertChannelAdapterAllowed(adapter, 'production');
    if (durability !== 'postgresql') {
      return { ready: false, code: 'DURABLE_WEBHOOK_INGRESS_MISSING' };
    }
    if (
      securityRecorder === undefined ||
      typeof securityRecorder.recordRejected !== 'function' ||
      securityEventDurability !== 'postgresql'
    ) {
      return { ready: false, code: 'DURABLE_WEBHOOK_SECURITY_RECORDER_MISSING' };
    }
    return { ready: true };
  } catch {
    return { ready: false, code: 'WEBHOOK_ADAPTER_NOT_ALLOWED' };
  }
}

async function recordWebhookSecurityRejection(
  recorder: ChannelWebhookSecurityEventRecorderPort | undefined,
  adapter: ChannelAdapter,
  reasonCode: ChannelWebhookSecurityReason,
): Promise<boolean> {
  if (recorder === undefined) return true;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    const commit = Promise.resolve()
      .then(() =>
        recorder.recordRejected(
          {
            channel: adapter.channel,
            adapterId: adapter.id,
            reasonCode,
          },
          controller.signal,
        ),
      )
      .then(
        () => !timedOut,
        () => false,
      );
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        resolve(false);
      }, WEBHOOK_SECURITY_EVENT_TIMEOUT_MS);
      timer.unref();
    });
    return await Promise.race([commit, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function channelUnavailable(reply: FastifyReply): FastifyReply {
  return reply.status(503).send({
    code: 'channel_unavailable',
    message: 'Channel is not configured',
  });
}

function evaluateGovernanceComposition(
  config: RuntimeConfig,
  governance: GovernanceApiComposition | undefined,
): Readonly<{ ready: boolean; code?: string }> {
  if (config.NODE_ENV !== 'production') return { ready: true };
  if (governance === undefined) {
    return { ready: false, code: 'GOVERNANCE_COMPOSITION_MISSING' };
  }
  if (governance.durability !== 'postgresql') {
    return { ready: false, code: 'DURABLE_GOVERNANCE_COMPOSITION_MISSING' };
  }
  return { ready: true };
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
