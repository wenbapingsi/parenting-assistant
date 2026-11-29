import { isIP } from 'node:net';
import { z } from 'zod';
import { parseSidecarEndpoints } from './sidecar-endpoints.ts';
import { parseWebAuthDeployment } from './web-auth-deployment.ts';

export const LOCAL_ALPHA_SERVER_DEFAULTS = Object.freeze({
  listen: Object.freeze({ host: '127.0.0.1' as const, port: 3444 as const }),
  deployment: Object.freeze({
    host: '127.0.0.1' as const,
    port: 5432 as const,
    databaseName: 'parenting_alpha_v1' as const,
  }),
  coordinates: Object.freeze({
    issuerRole: 'parenting_alpha_issuer_v1' as const,
    maintenanceRole: 'parenting_alpha_maintenance_v1' as const,
    runtimeRole: 'parenting_alpha_runtime_v1' as const,
    schemaName: 'local_real_text_alpha_v1' as const,
  }),
});

const optional = z.string().optional();
export const serverEnvironmentFields = {
  PA_LISTEN_HOST: optional,
  PA_LISTEN_PORT: optional,
  PA_PUBLIC_ORIGIN: optional,
  PA_DATABASE_URL: optional,
  PA_DB_HOST: optional,
  PA_DB_PORT: optional,
  PA_DB_NAME: optional,
  PA_DB_SCHEMA: optional,
  PA_DB_RUNTIME_ROLE: optional,
  PA_DB_ISSUER_ROLE: optional,
  PA_DB_MAINTENANCE_ROLE: optional,
  PA_TRUSTED_PROXIES: optional,
  PA_DOCLING_ORIGIN: optional,
  PA_ANYTHINGLLM_ORIGIN: optional,
  PA_RAGFLOW_ORIGIN: optional,
  PA_WEB_RATE_LIMIT_STORE: z.enum(['memory', 'postgres']).optional(),
  PA_CONVERSATION_STREAM_ENABLED: z.enum(['true', 'false']).optional(),
  PA_LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
  PA_WEB_AUTH_ORIGIN: optional,
  PA_WEB_AUTH_RP_ID: optional,
};

const identifier = /^[a-z][a-z0-9_]{0,62}$/u;
const hostname =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/u;
const invalid = (setting: string): never => {
  throw new TypeError('Invalid deployment setting ' + setting);
};

function port(value: string | undefined, fallback: number, setting: string) {
  if (value === undefined) return fallback;
  if (!/^[1-9][0-9]{0,4}$/u.test(value) || Number(value) > 65535) return invalid(setting);
  return Number(value);
}

function parseTrustedProxies(value: string | undefined) {
  if (value === undefined || value === '') return Object.freeze([] as string[]);
  const entries = value.split(',').map((entry) => entry.trim());
  for (const entry of entries) {
    const [ip = '', prefix, ...extra] = entry.split('/');
    const family = isIP(ip);
    if (
      !family ||
      ip.includes('%') ||
      ip === '0.0.0.0' ||
      ip === '::' ||
      extra.length ||
      (prefix !== undefined &&
        (!/^[1-9][0-9]{0,2}$/u.test(prefix) || Number(prefix) > (family === 4 ? 32 : 128)))
    )
      invalid('PA_TRUSTED_PROXIES');
  }
  return Object.freeze(entries);
}

type DatabaseBinding = {
  deployment: { host: string; port: number; databaseName: string };
  coordinates: { runtimeRole: string };
};

/** Validate independently declared role, host, port and database before opening a connection. */
export function assertServerDatabaseUrl(
  value: unknown,
  server: DatabaseBinding,
): asserts value is string {
  if (typeof value !== 'string' || Buffer.byteLength(value) > 2048)
    return invalid('PA_DATABASE_URL');
  const db = URL.parse(value);
  if (
    !db ||
    db.href !== value ||
    db.protocol !== 'postgresql:' ||
    db.hostname !== server.deployment.host ||
    db.port !== String(server.deployment.port) ||
    db.pathname !== '/' + server.deployment.databaseName ||
    db.username !== server.coordinates.runtimeRole ||
    !db.password ||
    value.includes('#') ||
    !(
      db.search === '?sslmode=verify-full' ||
      (!value.includes('?') && isIP(db.hostname) === 4 && db.hostname.startsWith('127.'))
    )
  )
    return invalid('PA_DATABASE_URL');
  try {
    if (/\p{Cc}/u.test(decodeURIComponent(db.password))) return invalid('PA_DATABASE_URL');
  } catch {
    return invalid('PA_DATABASE_URL');
  }
}

const serverEnvironment = z.object(serverEnvironmentFields);
function resolveServer(env: z.output<typeof serverEnvironment>) {
  const defaults = LOCAL_ALPHA_SERVER_DEFAULTS;
  const host = env.PA_LISTEN_HOST ?? defaults.listen.host;
  const ipVersion = isIP(host);
  if (!ipVersion || host.includes('%')) invalid('PA_LISTEN_HOST');
  const listen = Object.freeze({
    host: ipVersion === 6 ? new URL('http://[' + host + ']').hostname.slice(1, -1) : host,
    port: port(env.PA_LISTEN_PORT, defaults.listen.port, 'PA_LISTEN_PORT'),
  });
  const trustedProxies = parseTrustedProxies(env.PA_TRUSTED_PROXIES);
  let webAuthDeployment = parseWebAuthDeployment(env.PA_WEB_AUTH_ORIGIN, env.PA_WEB_AUTH_RP_ID);
  const localOrigin = new URL('https://127.0.0.1:' + String(listen.port)).origin;
  const publicOrigin = env.PA_PUBLIC_ORIGIN ?? webAuthDeployment?.origin ?? localOrigin;
  if (webAuthDeployment && webAuthDeployment.origin !== publicOrigin) invalid('PA_PUBLIC_ORIGIN');
  if (!webAuthDeployment && publicOrigin !== localOrigin) {
    webAuthDeployment = parseWebAuthDeployment(publicOrigin, URL.parse(publicOrigin)?.hostname);
  }
  if (!webAuthDeployment && (trustedProxies.length || listen.host !== defaults.listen.host)) {
    invalid('PA_PUBLIC_ORIGIN');
  }

  const url = env.PA_DATABASE_URL === undefined ? null : URL.parse(env.PA_DATABASE_URL);
  const deployment = Object.freeze({
    host: env.PA_DB_HOST ?? url?.hostname ?? defaults.deployment.host,
    databaseName: env.PA_DB_NAME ?? url?.pathname.slice(1) ?? defaults.deployment.databaseName,
    port: port(env.PA_DB_PORT ?? url?.port, defaults.deployment.port, 'PA_DB_PORT'),
  });
  const coordinates = Object.freeze({
    runtimeRole: env.PA_DB_RUNTIME_ROLE ?? defaults.coordinates.runtimeRole,
    issuerRole: env.PA_DB_ISSUER_ROLE ?? defaults.coordinates.issuerRole,
    maintenanceRole: env.PA_DB_MAINTENANCE_ROLE ?? defaults.coordinates.maintenanceRole,
    schemaName: env.PA_DB_SCHEMA ?? defaults.coordinates.schemaName,
  });
  if (
    !hostname.test(deployment.host) ||
    deployment.host === 'localhost' ||
    deployment.host.endsWith('.localhost')
  )
    invalid('PA_DB_HOST');
  if (!identifier.test(deployment.databaseName)) invalid('PA_DB_NAME');
  if (
    !Object.values(coordinates).every(
      (name) => identifier.test(name) && name !== 'public' && !name.startsWith('pg_'),
    ) ||
    coordinates.schemaName === 'information_schema' ||
    new Set([coordinates.issuerRole, coordinates.maintenanceRole, coordinates.runtimeRole]).size !==
      3
  )
    invalid('database schema or roles');
  if (env.PA_DATABASE_URL !== undefined)
    assertServerDatabaseUrl(env.PA_DATABASE_URL, { coordinates, deployment });

  return Object.freeze({
    listen,
    publicOrigin,
    webAuthDeployment,
    deployment,
    coordinates,
    trustedProxies,
    sidecarEndpoints: parseSidecarEndpoints(env),
    conversationStreamingEnabled: env.PA_CONVERSATION_STREAM_ENABLED === 'true',
    webRateLimitStore: env.PA_WEB_RATE_LIMIT_STORE ?? 'memory',
    logLevel: env.PA_LOG_LEVEL ?? 'info',
  });
}

export const ServerConfigSchema = serverEnvironment.transform((env, ctx) => {
  try {
    return resolveServer(env);
  } catch (error) {
    ctx.addIssue({
      code: 'custom',
      message: error instanceof TypeError ? error.message : 'Invalid server configuration',
    });
    return z.NEVER;
  }
});

export type ServerConfig = z.output<typeof ServerConfigSchema>;

export function parseServerConfig(environment: unknown): ServerConfig {
  return ServerConfigSchema.parse(environment);
}
