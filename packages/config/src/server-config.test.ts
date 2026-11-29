import { DEFAULT_SIDECAR_ENDPOINTS } from './sidecar-endpoints.js';
import { describe, expect, it } from 'vitest';
import { assertServerDatabaseUrl, parseServerConfig, ServerConfigSchema } from './server-config.js';

describe('Alpha server deployment', () => {
  const site = 'https://family.example.test:9443';
  const database =
    'postgresql://ci_runtime:synthetic@db.example.test:5544/test_family?sslmode=verify-full';
  const settings = {
    PA_LISTEN_HOST: '0.0.0.0',
    PA_LISTEN_PORT: '8443',
    PA_PUBLIC_ORIGIN: site,
    PA_TRUSTED_PROXIES: '192.0.2.17, 2001:db8:1::/64',
    PA_DATABASE_URL: database,
    PA_DB_SCHEMA: 'ci_family',
    PA_DB_RUNTIME_ROLE: 'ci_runtime',
    PA_DB_ISSUER_ROLE: 'ci_issuer',
    PA_DB_MAINTENANCE_ROLE: 'ci_maintenance',
    PA_LOG_LEVEL: 'warn',
    PA_CONVERSATION_STREAM_ENABLED: 'true',
    PA_WEB_RATE_LIMIT_STORE: 'postgres',
  };

  it('retains the existing listener, database names, access summary level and local sign-in', () => {
    expect(parseServerConfig({})).toEqual({
      listen: { host: '127.0.0.1', port: 3444 },
      publicOrigin: 'https://127.0.0.1:3444',
      webAuthDeployment: undefined,
      deployment: { host: '127.0.0.1', port: 5432, databaseName: 'parenting_alpha_v1' },
      coordinates: {
        schemaName: 'local_real_text_alpha_v1',
        runtimeRole: 'parenting_alpha_runtime_v1',
        issuerRole: 'parenting_alpha_issuer_v1',
        maintenanceRole: 'parenting_alpha_maintenance_v1',
      },
      sidecarEndpoints: DEFAULT_SIDECAR_ENDPOINTS,
      trustedProxies: [],
      logLevel: 'info',
      conversationStreamingEnabled: false,
      webRateLimitStore: 'memory',
    });
    expect(parseServerConfig({ PA_LISTEN_PORT: '8443' }).publicOrigin).toBe(
      'https://127.0.0.1:8443',
    );
    expect(parseServerConfig({ PA_LISTEN_PORT: '443' }).publicOrigin).toBe('https://127.0.0.1');
  });

  it('binds a second environment to its HTTPS origin, explicit proxies and runtime database', () => {
    const server = parseServerConfig(settings);
    expect(server).toEqual({
      listen: { host: '0.0.0.0', port: 8443 },
      publicOrigin: site,
      webAuthDeployment: { origin: site, rpId: 'family.example.test' },
      deployment: { host: 'db.example.test', port: 5544, databaseName: 'test_family' },
      coordinates: {
        runtimeRole: 'ci_runtime',
        issuerRole: 'ci_issuer',
        maintenanceRole: 'ci_maintenance',
        schemaName: 'ci_family',
      },
      sidecarEndpoints: DEFAULT_SIDECAR_ENDPOINTS,
      trustedProxies: ['192.0.2.17', '2001:db8:1::/64'],
      logLevel: 'warn',
      conversationStreamingEnabled: true,
      webRateLimitStore: 'postgres',
    });
    expect(
      parseServerConfig({
        ...settings,
        PA_WEB_AUTH_ORIGIN: site,
        PA_WEB_AUTH_RP_ID: 'family.example.test',
      }),
    ).toEqual(server);
    expect(parseServerConfig({ ...settings, PA_LISTEN_HOST: '0:0:0:0:0:0:0:1' }).listen.host).toBe(
      '::1',
    );
    expect(() => assertServerDatabaseUrl(database, server)).not.toThrow();
    expect(() =>
      assertServerDatabaseUrl(database.replace('?sslmode=verify-full', ''), server),
    ).toThrow();
  });

  it('rejects conflicting database or authentication coordinates and ambiguous proxy settings', () => {
    for (const change of [
      { PA_PUBLIC_ORIGIN: 'https://127.0.0.1:8443' },
      { PA_PUBLIC_ORIGIN: undefined },
      { PA_PUBLIC_ORIGIN: 'https://localhost:8443' },
      { PA_PUBLIC_ORIGIN: 'http://family.example.test' },
      { PA_PUBLIC_ORIGIN: 'https://family.example.test/path' },
      { PA_WEB_AUTH_ORIGIN: 'https://other.example.test', PA_WEB_AUTH_RP_ID: 'other.example.test' },
      { PA_LISTEN_HOST: 'example.test:443' },
      { PA_LISTEN_PORT: '0' },
      { PA_TRUSTED_PROXIES: 'true' },
      { PA_TRUSTED_PROXIES: '127.0.0.1,' },
      { PA_TRUSTED_PROXIES: '0.0.0.0/0' },
      { PA_TRUSTED_PROXIES: '192.0.2.0/33' },
      { PA_TRUSTED_PROXIES: '::1/129' },
      { PA_LOG_LEVEL: 'verbose' },
      { PA_CONVERSATION_STREAM_ENABLED: 'on' },
      { PA_WEB_RATE_LIMIT_STORE: '' },
      { PA_WEB_RATE_LIMIT_STORE: 'shared' },
      { PA_DATABASE_URL: database.replace('?sslmode=verify-full', '?sslmode=disable') },
      { PA_DATABASE_URL: database + '&host=other.example.test' },
      { PA_DATABASE_URL: 'invalid' },
      { PA_DB_HOST: 'different.example.test' },
      { PA_DB_NAME: 'different' },
      { PA_DB_PORT: '5543' },
      { PA_DB_RUNTIME_ROLE: 'other' },
      { PA_DB_ISSUER_ROLE: 'ci_runtime' },
      { PA_DB_SCHEMA: 'public' },
      { PA_DB_SCHEMA: 'pg_catalog' },
      { PA_DB_SCHEMA: 'bad-name' },
    ]) {
      expect(
        ServerConfigSchema.safeParse({ ...settings, ...change }).success,
        JSON.stringify(change),
      ).toBe(false);
    }
  });
});
