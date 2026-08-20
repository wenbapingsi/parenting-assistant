import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { z } from 'zod';

import { loadConfig, type RuntimeConfig } from '@parenting-assistant/config';

import {
  DEMO_ACTORS,
  DemoEventConflictError,
  LocalSyntheticDemo,
  type DemoActorId,
  type DemoState,
} from './demo-runtime.js';

export const DEMO_HOST = '127.0.0.1';
export const DEMO_SESSION_COOKIE = 'pa_demo_session';
export const DEMO_METADATA = Object.freeze({
  name: '育儿助手本地合成体验台',
  mode: 'synthetic_only' as const,
  channel: 'mock-wechat' as const,
  persistence: 'in_memory' as const,
  productionReady: false as const,
  notice: '仅可输入虚构内容；刷新服务、重置或进程退出都会清除当前会话。',
});

const BODY_LIMIT_BYTES = 16 * 1024;
const SESSION_TTL_MS = 4 * 60 * 60 * 1_000;
const MAX_SESSIONS = 64;
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const CSRF_HEADER = 'x-demo-csrf';

const DemoActorSchema = z.enum(DEMO_ACTORS);
const ActorQuerySchema = z.object({ actor: DemoActorSchema }).strict();
const MessageBodySchema = z
  .object({
    actor: DemoActorSchema,
    text: z.string().trim().min(1).max(500),
    eventId: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u)
      .optional(),
    providerMode: z.enum(['normal', 'failure']).optional(),
  })
  .strict();
const EmptyBodySchema = z.object({}).strict();

export type BuildDemoAppOptions = Readonly<{
  config?: RuntimeConfig;
  now?: () => Date;
}>;

export class DemoConfigurationError extends Error {
  readonly code = 'LOCAL_DEMO_CONFIGURATION_REJECTED';

  constructor() {
    super('Local synthetic demo configuration is not allowed');
    this.name = 'DemoConfigurationError';
  }
}

class DemoHttpError extends Error {
  constructor(
    readonly statusCode: 400 | 401 | 403 | 409 | 503,
    readonly code: string,
    readonly publicMessage: string,
  ) {
    super(publicMessage);
    this.name = 'DemoHttpError';
  }
}

export async function buildDemoApp(options: BuildDemoAppOptions = {}): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();
  assertDemoConfiguration(config);
  const now = options.now ?? (() => new Date());
  const sessions = new DemoSessionStore(now);
  const allowedHost = `${DEMO_HOST}:${config.PORT}`;
  const app = Fastify({
    logger: false,
    bodyLimit: BODY_LIMIT_BYTES,
    requestTimeout: 12_000,
    trustProxy: false,
    ajv: { customOptions: { removeAdditional: false } },
  });

  app.addHook('onRequest', async (request, reply) => {
    setSecurityHeaders(reply);
    const host = normalizedHost(request.headers.host);
    if (host !== allowedHost) {
      throw new DemoHttpError(403, 'invalid_host', 'Request host is not allowed');
    }
    const fetchSite = scalarHeader(request.headers['sec-fetch-site']);
    if (fetchSite !== undefined && fetchSite !== 'same-origin' && fetchSite !== 'none') {
      throw new DemoHttpError(
        403,
        'cross_site_request_rejected',
        'Cross-site request is not allowed',
      );
    }
    const origin = scalarHeader(request.headers.origin);
    if (origin !== undefined && origin !== `http://${host}`) {
      throw new DemoHttpError(403, 'invalid_origin', 'Request origin is not allowed');
    }
    if (request.method === 'POST' && origin === undefined) {
      throw new DemoHttpError(403, 'origin_required', 'Request origin is required');
    }
  });

  app.setErrorHandler(async (error, _request, reply) => {
    if (error instanceof DemoHttpError) {
      return reply.status(error.statusCode).send({
        code: error.code,
        message: error.publicMessage,
      });
    }
    if (error instanceof DemoEventConflictError) {
      return reply.status(409).send({
        code: 'inbound_event_conflict',
        message: 'Synthetic event ID was reused with different input',
      });
    }
    if (isFastifyValidationError(error)) {
      return reply.status(400).send({
        code: 'invalid_request',
        message: 'Request is invalid',
      });
    }
    if (httpStatusCode(error) === 413) {
      return reply.status(413).send({
        code: 'payload_too_large',
        message: 'Request payload is too large',
      });
    }
    if (httpStatusCode(error) === 400) {
      return reply.status(400).send({
        code: 'invalid_request',
        message: 'Request is invalid',
      });
    }
    return reply.status(500).send({
      code: 'internal_error',
      message: 'Synthetic demo request failed',
    });
  });

  app.get('/', async (_request, reply) =>
    sendStatic(reply, 'index.html', 'text/html; charset=utf-8'),
  );
  app.get('/assets/styles.css', async (_request, reply) =>
    sendStatic(reply, 'styles.css', 'text/css; charset=utf-8'),
  );
  app.get('/app.js', async (_request, reply) =>
    sendStatic(reply, 'app.js', 'text/javascript; charset=utf-8'),
  );

  app.get(
    '/api/demo/session',
    {
      schema: {
        querystring: actorQueryJsonSchema,
        response: { 200: sessionResponseJsonSchema, 400: errorJsonSchema, 403: errorJsonSchema },
      },
    },
    async (request, reply) => {
      const query = parseActorQuery(request.query);
      const suppliedToken = readSessionToken(request);
      const resolved = sessions.resolveOrCreate(suppliedToken);
      setSessionCookie(reply, resolved.session.id);
      const state = await resolved.session.serial.run(() => {
        resolved.session.lastActor = query.actor;
        return resolved.session.demo.state(query.actor);
      });
      return { csrfToken: resolved.session.csrfToken, demo: DEMO_METADATA, state };
    },
  );

  app.get(
    '/api/demo/state',
    {
      schema: {
        querystring: actorQueryJsonSchema,
        response: {
          200: stateResponseJsonSchema,
          400: errorJsonSchema,
          401: errorJsonSchema,
          403: errorJsonSchema,
        },
      },
    },
    async (request) => {
      const query = parseActorQuery(request.query);
      const session = requireSession(sessions, request);
      return await session.serial.run(() => {
        session.lastActor = query.actor;
        return { state: session.demo.state(query.actor) };
      });
    },
  );

  app.post(
    '/api/demo/messages',
    {
      schema: {
        body: messageBodyJsonSchema,
        response: {
          200: messageResponseJsonSchema,
          400: errorJsonSchema,
          401: errorJsonSchema,
          403: errorJsonSchema,
          409: errorJsonSchema,
          413: errorJsonSchema,
        },
      },
    },
    async (request) => {
      const session = requireMutationSession(sessions, request);
      const body = parseMessageBody(request.body);
      return await session.serial.run(async () => {
        session.lastActor = body.actor;
        const result = await session.demo.submit({
          actor: body.actor,
          text: body.text,
          ...(body.eventId === undefined ? {} : { eventId: body.eventId }),
          ...(body.providerMode === undefined ? {} : { providerMode: body.providerMode }),
        });
        return { result, state: session.demo.state(body.actor) };
      });
    },
  );

  app.post(
    '/api/demo/reset',
    {
      schema: {
        body: emptyBodyJsonSchema,
        response: {
          200: stateResponseJsonSchema,
          400: errorJsonSchema,
          401: errorJsonSchema,
          403: errorJsonSchema,
        },
      },
    },
    async (request) => {
      const session = requireMutationSession(sessions, request);
      parseEmptyBody(request.body);
      return await session.serial.run(() => {
        session.demo = new LocalSyntheticDemo({ now });
        return { state: session.demo.state(session.lastActor) };
      });
    },
  );

  app.post(
    '/api/demo/actors/husband/revoke',
    {
      schema: {
        body: emptyBodyJsonSchema,
        response: {
          200: stateResponseJsonSchema,
          400: errorJsonSchema,
          401: errorJsonSchema,
          403: errorJsonSchema,
        },
      },
    },
    async (request) => {
      const session = requireMutationSession(sessions, request);
      parseEmptyBody(request.body);
      return await session.serial.run(() => {
        session.lastActor = 'husband';
        session.demo.revokeHusband();
        return { state: session.demo.state('husband') };
      });
    },
  );

  app.setNotFoundHandler(async (_request, reply) =>
    reply.status(404).send({ code: 'not_found', message: 'Resource not found' }),
  );

  return app;
}

export function assertDemoConfiguration(config: RuntimeConfig): void {
  const mockOnly =
    config.WECHAT_ADAPTER === 'mock' &&
    config.GENERATION_PROVIDER === 'mock' &&
    config.ASR_PROVIDER === 'mock' &&
    config.OCR_PROVIDER === 'mock';
  const highRiskFlagsDisabled = [
    config.PA_PERSISTENT_SYNTHETIC,
    config.WECHAT_PRODUCTION_VERIFIED,
    config.WECHAT_OUTBOUND_ENABLED,
    config.HEALTH_ANSWERS_ENABLED,
    config.PROACTIVE_MESSAGES_ENABLED,
    config.VOICE_ENABLED,
    config.OCR_ENABLED,
    config.WEB_RETRIEVAL_ENABLED,
    config.GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA,
    config.ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA,
    config.ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA,
  ].every((enabled) => !enabled);
  if (
    config.NODE_ENV !== 'development' ||
    !config.PA_LOCAL_DEMO ||
    !mockOnly ||
    !highRiskFlagsDisabled
  ) {
    throw new DemoConfigurationError();
  }
}

type DemoSession = {
  readonly id: string;
  readonly csrfToken: string;
  readonly serial: SerialExecutor;
  demo: LocalSyntheticDemo;
  lastActor: DemoActorId;
  lastSeenAt: number;
};

class DemoSessionStore {
  readonly #sessions = new Map<string, DemoSession>();

  constructor(private readonly now: () => Date) {}

  resolveOrCreate(token: string | undefined): Readonly<{ session: DemoSession }> {
    const existing = token === undefined ? undefined : this.get(token);
    if (existing !== undefined) return { session: existing };
    this.#sweep();
    if (this.#sessions.size >= MAX_SESSIONS) {
      throw new DemoHttpError(
        503,
        'session_capacity_reached',
        'Synthetic session capacity reached',
      );
    }
    const now = validTimestamp(this.now());
    const session: DemoSession = {
      id: randomBytes(32).toString('base64url'),
      csrfToken: randomBytes(32).toString('base64url'),
      serial: new SerialExecutor(),
      demo: new LocalSyntheticDemo({ now: this.now }),
      lastActor: 'husband',
      lastSeenAt: now,
    };
    this.#sessions.set(session.id, session);
    return { session };
  }

  get(token: string): DemoSession | undefined {
    if (!SESSION_TOKEN_PATTERN.test(token)) return undefined;
    const session = this.#sessions.get(token);
    if (session === undefined) return undefined;
    const now = validTimestamp(this.now());
    if (now - session.lastSeenAt > SESSION_TTL_MS) {
      this.#sessions.delete(token);
      return undefined;
    }
    session.lastSeenAt = now;
    return session;
  }

  #sweep(): void {
    const now = validTimestamp(this.now());
    for (const [id, session] of this.#sessions) {
      if (now - session.lastSeenAt > SESSION_TTL_MS) this.#sessions.delete(id);
    }
  }
}

class SerialExecutor {
  #tail: Promise<void> = Promise.resolve();

  run<T>(operation: () => T | Promise<T>): Promise<T> {
    const result = this.#tail.then(operation, operation);
    this.#tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

function requireSession(store: DemoSessionStore, request: FastifyRequest): DemoSession {
  const token = readSessionToken(request);
  const session = token === undefined ? undefined : store.get(token);
  if (session === undefined) {
    throw new DemoHttpError(401, 'demo_session_required', 'Synthetic demo session is required');
  }
  return session;
}

function requireMutationSession(store: DemoSessionStore, request: FastifyRequest): DemoSession {
  const session = requireSession(store, request);
  const csrfToken = scalarHeader(request.headers[CSRF_HEADER]);
  if (csrfToken === undefined || !safeTokenEqual(csrfToken, session.csrfToken)) {
    throw new DemoHttpError(403, 'csrf_rejected', 'CSRF token is invalid');
  }
  return session;
}

function readSessionToken(request: FastifyRequest): string | undefined {
  const raw = request.headers.cookie;
  if (typeof raw !== 'string' || raw.length > 4_096) return undefined;
  for (const component of raw.split(';')) {
    const separator = component.indexOf('=');
    if (separator < 1) continue;
    const name = component.slice(0, separator).trim();
    const value = component.slice(separator + 1).trim();
    if (name === DEMO_SESSION_COOKIE && SESSION_TOKEN_PATTERN.test(value)) return value;
  }
  return undefined;
}

function safeTokenEqual(left: string, right: string): boolean {
  if (left.length > 256) return false;
  const leftDigest = createHash('sha256').update(left).digest();
  const rightDigest = createHash('sha256').update(right).digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

function setSessionCookie(reply: Parameters<typeof setSecurityHeaders>[0], token: string): void {
  reply.header(
    'set-cookie',
    `${DEMO_SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(
      SESSION_TTL_MS / 1_000,
    )}`,
  );
}

function setSecurityHeaders(reply: { header(name: string, value: string): unknown }): void {
  reply.header('cache-control', 'no-store, max-age=0');
  reply.header('pragma', 'no-cache');
  reply.header('expires', '0');
  reply.header(
    'content-security-policy',
    "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'",
  );
  reply.header('x-content-type-options', 'nosniff');
  reply.header('x-frame-options', 'DENY');
  reply.header('referrer-policy', 'no-referrer');
  reply.header(
    'permissions-policy',
    'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  );
  reply.header('cross-origin-opener-policy', 'same-origin');
  reply.header('cross-origin-resource-policy', 'same-origin');
}

async function sendStatic(
  reply: {
    type(contentType: string): { send(payload: Buffer): unknown };
  },
  filename: 'index.html' | 'styles.css' | 'app.js',
  contentType: string,
): Promise<unknown> {
  const content = await readFile(new URL(`../public/${filename}`, import.meta.url));
  return reply.type(contentType).send(content);
}

function parseActorQuery(value: unknown): Readonly<{ actor: DemoActorId }> {
  const parsed = ActorQuerySchema.safeParse(value);
  if (!parsed.success) throw invalidRequest();
  return parsed.data;
}

function parseMessageBody(value: unknown): z.infer<typeof MessageBodySchema> {
  const parsed = MessageBodySchema.safeParse(value);
  if (!parsed.success) throw invalidRequest();
  return parsed.data;
}

function parseEmptyBody(value: unknown): void {
  if (!EmptyBodySchema.safeParse(value).success) throw invalidRequest();
}

function invalidRequest(): DemoHttpError {
  return new DemoHttpError(400, 'invalid_request', 'Request is invalid');
}

function normalizedHost(value: string | undefined): string | undefined {
  if (value === undefined || value.length === 0 || value.length > 255) return undefined;
  const normalized = value.toLowerCase();
  return /^[a-z0-9.:-]+$/u.test(normalized) ? normalized : undefined;
}

function scalarHeader(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function isFastifyValidationError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  return Array.isArray((error as Readonly<{ validation?: unknown }>).validation);
}

function httpStatusCode(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const statusCode = (error as Readonly<{ statusCode?: unknown }>).statusCode;
  return typeof statusCode === 'number' ? statusCode : undefined;
}

function validTimestamp(value: Date): number {
  const timestamp = value.valueOf();
  if (Number.isNaN(timestamp)) throw new TypeError('Clock returned an invalid date');
  return timestamp;
}

const errorJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['code', 'message'],
  properties: { code: { type: 'string' }, message: { type: 'string' } },
} as const;

const actorQueryJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['actor'],
  properties: { actor: { type: 'string', enum: DEMO_ACTORS } },
} as const;

const emptyBodyJsonSchema = {
  type: 'object',
  additionalProperties: false,
  maxProperties: 0,
} as const;

const messageBodyJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['actor', 'text'],
  properties: {
    actor: { type: 'string', enum: DEMO_ACTORS },
    text: { type: 'string', minLength: 1, maxLength: 500 },
    eventId: {
      type: 'string',
      minLength: 1,
      maxLength: 128,
      pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]*$',
    },
    providerMode: { type: 'string', enum: ['normal', 'failure'] },
  },
} as const;

const stateJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['actor', 'access', 'history', 'family', 'diagnostics'],
  properties: {
    actor: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'label', 'status', 'roles'],
      properties: {
        id: { type: 'string', enum: DEMO_ACTORS },
        label: { type: 'string' },
        status: { type: 'string', enum: ['active', 'revoked', 'unbound'] },
        roles: { type: 'array', maxItems: 4, items: { type: 'string' } },
      },
    },
    access: {
      type: 'object',
      additionalProperties: false,
      required: ['familyStateVisible', 'reviewQueueVisible'],
      properties: {
        familyStateVisible: { type: 'boolean' },
        reviewQueueVisible: { type: 'boolean' },
      },
    },
    history: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'actor', 'direction', 'text', 'tone', 'createdAt'],
        properties: {
          id: { type: 'string' },
          actor: { type: 'string', enum: DEMO_ACTORS },
          direction: { type: 'string', enum: ['user', 'assistant'] },
          text: { type: 'string' },
          tone: { type: 'string', enum: ['normal', 'safety', 'error'] },
          createdAt: { type: 'string' },
        },
      },
    },
    family: {
      type: 'object',
      additionalProperties: false,
      required: ['dailyEvents', 'reviewCandidates', 'counts'],
      properties: {
        dailyEvents: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'summary', 'visibility'],
            properties: {
              id: { type: 'string' },
              summary: { type: 'string' },
              visibility: { type: 'string', const: 'household_shared' },
            },
          },
        },
        reviewCandidates: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'category', 'summary', 'status', 'requiredRole'],
            properties: {
              id: { type: 'string' },
              category: { type: 'string' },
              summary: { type: 'string' },
              status: { type: 'string', const: 'pending' },
              requiredRole: { type: 'string', const: 'family_steward' },
            },
          },
        },
        counts: {
          type: 'object',
          additionalProperties: false,
          required: [
            'dailyEvents',
            'reviewCandidates',
            'safetyAudits',
            'inboundEvents',
            'outboundMessages',
          ],
          properties: {
            dailyEvents: { type: 'integer', minimum: 0 },
            reviewCandidates: { type: 'integer', minimum: 0 },
            safetyAudits: { type: 'integer', minimum: 0 },
            inboundEvents: { type: 'integer', minimum: 0 },
            outboundMessages: { type: 'integer', minimum: 0 },
          },
        },
      },
    },
    diagnostics: {
      type: 'object',
      additionalProperties: false,
      required: ['modelCalls'],
      properties: { modelCalls: { type: 'integer', minimum: 0 } },
    },
  },
} as const;

const demoMetadataJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'mode', 'channel', 'persistence', 'productionReady', 'notice'],
  properties: {
    name: { type: 'string' },
    mode: { type: 'string', const: 'synthetic_only' },
    channel: { type: 'string', const: 'mock-wechat' },
    persistence: { type: 'string', const: 'in_memory' },
    productionReady: { type: 'boolean', const: false },
    notice: { type: 'string' },
  },
} as const;

const stateResponseJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['state'],
  properties: { state: stateJsonSchema },
} as const;

const sessionResponseJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['csrfToken', 'demo', 'state'],
  properties: {
    csrfToken: { type: 'string' },
    demo: demoMetadataJsonSchema,
    state: stateJsonSchema,
  },
} as const;

const messageResultJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'eventId',
    'callbackDuplicate',
    'processingDuplicate',
    'reply',
    'ok',
    'safetyRoute',
    'triggerCodes',
    'deliveryOutcome',
    'deliveryStatus',
    'appliedDailyEvents',
    'appliedReviewCandidates',
    'modelCalls',
  ],
  properties: {
    eventId: { type: 'string' },
    callbackDuplicate: { type: 'boolean' },
    processingDuplicate: { type: 'boolean' },
    reply: { type: 'string' },
    ok: { type: 'boolean' },
    intent: { type: 'string' },
    riskLevel: { type: 'string', enum: ['emergency', 'urgent', 'routine', 'non_health'] },
    safetyRoute: {
      type: 'string',
      enum: [
        'emergency',
        'urgent',
        'prohibited_capability',
        'health_disabled',
        'conservative_fallback',
        'continue',
      ],
    },
    triggerCodes: { type: 'array', items: { type: 'string' } },
    deliveryOutcome: {
      type: 'string',
      enum: ['sent', 'retry_scheduled', 'permanent_failure', 'skipped'],
    },
    deliveryStatus: {
      type: 'string',
      enum: ['pending', 'leased', 'retry_scheduled', 'sent', 'permanent_failure'],
    },
    appliedDailyEvents: { type: 'integer', minimum: 0 },
    appliedReviewCandidates: { type: 'integer', minimum: 0 },
    modelCalls: { type: 'integer', minimum: 0 },
  },
} as const;

const messageResponseJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['result', 'state'],
  properties: { result: messageResultJsonSchema, state: stateJsonSchema },
} as const;

// Retain the exported state type in the declaration surface for the frontend contract.
export type LocalDemoState = DemoState;
