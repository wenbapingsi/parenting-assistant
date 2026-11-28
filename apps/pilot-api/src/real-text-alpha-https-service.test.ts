import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  loadConfig,
  LOCAL_REAL_TEXT_ALPHA_OPENAI_MODEL,
  LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID,
  type LocalRealTextPilotSecretFiles,
} from '@parenting-assistant/config';

const serviceMocks = vi.hoisted(() => ({
  build: vi.fn(),
  loadSecrets: vi.fn(),
}));

vi.mock('@parenting-assistant/config', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, loadLocalRealTextPilotSecretFiles: serviceMocks.loadSecrets };
});

vi.mock('./real-text-alpha-https-composition.js', () => ({
  buildExactLocalPilotRealTextAlphaHttpsApp: serviceMocks.build,
}));

import {
  LocalPilotRealTextAlphaHttpsServiceError,
  startLocalPilotRealTextAlphaHttpsService,
} from './real-text-alpha-https-service.js';

describe('local real-text Alpha HTTPS service', () => {
  let harness: ReturnType<typeof serviceHarness>;

  beforeEach(() => {
    harness = serviceHarness();
    serviceMocks.loadSecrets.mockReset().mockResolvedValue(harness.secrets);
    serviceMocks.build.mockReset().mockResolvedValue(harness.app);
  });

  it('loads the configured bundle, listens only on the fixed loopback port and closes once', async () => {
    const config = alphaConfig();
    const service = await startLocalPilotRealTextAlphaHttpsService({ config });

    expect(serviceMocks.loadSecrets).toHaveBeenCalledWith({
      secretRoot: '/private/tmp/parenting-alpha-secrets',
    });
    expect(serviceMocks.build).toHaveBeenCalledWith({ config, secrets: harness.secrets });
    expect(harness.listen).toHaveBeenCalledTimes(1);
    expect(harness.listen.mock.calls[0]?.[0]).toMatchObject({ host: '127.0.0.1', port: 3444 });
    expect(typeof harness.listen.mock.calls[0]?.[0].listenTextResolver).toBe('function');

    await Promise.all([service.close(), service.close()]);
    expect(harness.close).toHaveBeenCalledTimes(1);
  });

  it('binds and verifies the configured second listener while preserving the default', async () => {
    const config = alphaConfig({ PA_LISTEN_PORT: '7344', PA_LISTEN_HOST: '127.0.0.1' });
    harness.address.mockReturnValue({ address: '127.0.0.1', family: 'IPv4', port: 7344 });
    const service = await startLocalPilotRealTextAlphaHttpsService({ config });
    expect(harness.listen).toHaveBeenCalledWith(
      expect.objectContaining({ host: '127.0.0.1', port: 7344 }),
    );
    await service.close();

    harness.address.mockReturnValue({ address: '127.0.0.1', family: 'IPv4', port: 3444 });
    await expect(startLocalPilotRealTextAlphaHttpsService({ config })).rejects.toEqual(
      new LocalPilotRealTextAlphaHttpsServiceError(),
    );
    expect(harness.close).toHaveBeenCalledTimes(2);
  });

  it('starts the browser-managed profile without an environment provider credential', async () => {
    const config = alphaConfig({
      GENERATION_PROVIDER: 'local_admin',
      GENERATION_PROVIDER_RETENTION: 'unreviewed',
      GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'false',
      OPENAI_API_KEY: undefined,
      OPENAI_MODEL: undefined,
      PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID: undefined,
      PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION: undefined,
    });

    const service = await startLocalPilotRealTextAlphaHttpsService({ config });

    expect(config.OPENAI_API_KEY).toBeUndefined();
    expect(serviceMocks.build).toHaveBeenCalledWith({ config, secrets: harness.secrets });
    expect(harness.listen).toHaveBeenCalledTimes(1);
    await service.close();
  });

  it('fails before reading secrets or listening when the Alpha gate is unsafe', async () => {
    const config = alphaConfig({ PORT: '3443' });

    await expect(startLocalPilotRealTextAlphaHttpsService({ config })).rejects.toEqual(
      new LocalPilotRealTextAlphaHttpsServiceError(),
    );

    expect(serviceMocks.loadSecrets).not.toHaveBeenCalled();
    expect(serviceMocks.build).not.toHaveBeenCalled();
    expect(harness.listen).not.toHaveBeenCalled();
  });

  it('closes the composed application when binding fails', async () => {
    harness.listen.mockRejectedValueOnce(new Error('injected bind failure'));

    await expect(
      startLocalPilotRealTextAlphaHttpsService({ config: alphaConfig() }),
    ).rejects.toEqual(new LocalPilotRealTextAlphaHttpsServiceError());

    expect(harness.close).toHaveBeenCalledTimes(1);
  });
});

function alphaConfig(overrides: NodeJS.ProcessEnv = {}) {
  return loadConfig({
    NODE_ENV: 'development',
    PORT: '3444',
    PA_LOCAL_REAL_TEXT_ALPHA: 'true',
    PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: '/private/tmp/parenting-alpha-secrets',
    PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID:
      LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID,
    PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION: 'eu-west-1',
    DATABASE_URL: 'postgresql://parenting_alpha_runtime_v1:alpha@127.0.0.1:5432/parenting_alpha_v1',
    LOG_LEVEL: 'silent',
    GENERATION_PROVIDER: 'openai',
    GENERATION_PROVIDER_RETENTION: 'none',
    GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'true',
    OPENAI_API_KEY: 'test-only-alpha-key',
    OPENAI_MODEL: LOCAL_REAL_TEXT_ALPHA_OPENAI_MODEL,
    OCR_ENABLED: 'true',
    OCR_PROVIDER: 'local',
    ...overrides,
  });
}

function serviceHarness() {
  const listen = vi.fn(
    async (options: { host: string; port: number; listenTextResolver: () => string }) => {
      void options;
      return 'https://127.0.0.1:3444';
    },
  );
  const close = vi.fn(async () => undefined);
  const address = vi.fn(() => ({ address: '127.0.0.1', family: 'IPv4', port: 3444 }));
  const app = {
    listen,
    close,
    server: { address },
  } as unknown as FastifyInstance;
  const secrets = Object.freeze({ dispose: vi.fn() }) as unknown as LocalRealTextPilotSecretFiles;
  return { app, close, listen, secrets, address };
}
