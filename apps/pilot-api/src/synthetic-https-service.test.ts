import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  LocalPilotSyntheticSecretCustody,
  LocalRealTextPilotSecretFiles,
} from '@parenting-assistant/config';

const serviceMocks = vi.hoisted(() => ({
  bootstrap: vi.fn(),
  build: vi.fn(),
  isCustody: vi.fn(),
  load: vi.fn(),
}));

vi.mock('@parenting-assistant/config', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    bootstrapLocalPilotSyntheticDockerSecrets: serviceMocks.bootstrap,
    isLocalPilotSyntheticSecretCustody: serviceMocks.isCustody,
    loadLocalRealTextPilotSecretFiles: serviceMocks.load,
  };
});

vi.mock('./synthetic-https-composition.js', () => ({
  buildExactLocalPilotSyntheticHttpsApp: serviceMocks.build,
}));

import {
  isLocalPilotSyntheticHttpsService,
  LocalPilotSyntheticHttpsServiceError,
  startLocalPilotSyntheticHttpsService,
} from './synthetic-https-service.js';

describe('synthetic HTTPS service lifecycle', () => {
  let harness: ServiceHarness;

  beforeEach(() => {
    harness = createServiceHarness();
    serviceMocks.bootstrap.mockReset().mockImplementation(async () => harness.custody);
    serviceMocks.isCustody.mockReset().mockReturnValue(true);
    serviceMocks.load.mockReset().mockImplementation(async () => {
      harness.events.push('load');
      return harness.secrets;
    });
    serviceMocks.build.mockReset().mockImplementation(async (secrets) => {
      harness.events.push('compose');
      (secrets as LocalRealTextPilotSecretFiles).dispose();
      return harness.app;
    });
  });

  it('clears tmpfs copies before listen and closes the exact service once', async () => {
    const service = await startLocalPilotSyntheticHttpsService();

    expect(isLocalPilotSyntheticHttpsService(service)).toBe(true);
    expect(harness.events).toEqual([
      'load',
      'compose',
      'source-bundle-dispose',
      'custody-dispose',
      'listen',
    ]);
    expect(harness.listen).toHaveBeenCalledTimes(1);
    expect(harness.listen.mock.calls[0]?.[0]).toMatchObject({ host: '0.0.0.0', port: 3443 });
    expect(typeof harness.listen.mock.calls[0]?.[0].listenTextResolver).toBe('function');
    expect(harness.custodyActive).toBe(false);

    await expect(Promise.all([service.close(), service.close()])).resolves.toEqual([
      undefined,
      undefined,
    ]);
    expect(harness.close).toHaveBeenCalledTimes(1);
    expect(isLocalPilotSyntheticHttpsService(service)).toBe(false);
  });

  it('never listens when tmpfs cleanup fails and still closes app/DB/TLS ownership', async () => {
    harness.custodyDisposeFailure = true;

    await expect(startLocalPilotSyntheticHttpsService()).rejects.toEqual(
      new LocalPilotSyntheticHttpsServiceError(),
    );

    expect(harness.listen).not.toHaveBeenCalled();
    expect(harness.close).toHaveBeenCalledTimes(1);
    expect(harness.events).toEqual([
      'load',
      'compose',
      'source-bundle-dispose',
      'custody-dispose',
      'app-close',
      'custody-dispose',
    ]);
  });

  it('has already cleared target copies when listen fails, then closes every app owner', async () => {
    harness.listen.mockImplementationOnce(async () => {
      harness.events.push('listen');
      throw new Error('injected bind failure');
    });

    await expect(startLocalPilotSyntheticHttpsService()).rejects.toEqual(
      new LocalPilotSyntheticHttpsServiceError(),
    );

    expect(harness.events).toEqual([
      'load',
      'compose',
      'source-bundle-dispose',
      'custody-dispose',
      'listen',
      'app-close',
    ]);
    expect(harness.custodyActive).toBe(false);
    expect(harness.close).toHaveBeenCalledTimes(1);
  });

  it('bounds shutdown below the container grace period when cleanup cannot settle', async () => {
    vi.useFakeTimers();
    try {
      harness.close.mockImplementationOnce(async () => await new Promise<void>(() => undefined));
      const service = await startLocalPilotSyntheticHttpsService();

      const closing = service.close();
      const rejected = expect(closing).rejects.toEqual(new LocalPilotSyntheticHttpsServiceError());
      await vi.advanceTimersByTimeAsync(8_000);

      await rejected;
      expect(isLocalPilotSyntheticHttpsService(service)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('contains no environment activation or generic/runtime-capability input', async () => {
    const servicePath = fileURLToPath(new URL('./synthetic-https-service.ts', import.meta.url));
    const indexPath = fileURLToPath(new URL('./synthetic-https-index.ts', import.meta.url));
    const compositionPath = fileURLToPath(
      new URL('./synthetic-https-composition.ts', import.meta.url),
    );
    const [serviceSource, indexSource, compositionSource] = await Promise.all([
      readFile(servicePath, 'utf8'),
      readFile(indexPath, 'utf8'),
      readFile(compositionPath, 'utf8'),
    ]);

    expect(`${serviceSource}\n${indexSource}\n${compositionSource}`).not.toMatch(
      /process\.env|PA_LOCAL_REAL_TEXT_PILOT|@parenting-assistant\/(?:agent|channels|providers|queue)|\bfetch\s*\(|outbox|redis|bullmq|worker|model|skill/iu,
    );
    expect(serviceSource).not.toContain('buildLocalPilotApp');
    expect(compositionSource).not.toContain('BuildExactUnlistenedLocalPilotAppOptions');
    expect(compositionSource).toContain('LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE');
    expect(indexSource).not.toContain('.listen(');
    expect(indexSource).toContain("process.on('SIGTERM', requestShutdown)");
    expect(indexSource).toContain('await service?.close()');
    expect(indexSource).not.toContain('process.exit(');
  });
});

type ServiceHarness = ReturnType<typeof createServiceHarness>;

function createServiceHarness() {
  const events: string[] = [];
  let custodyActive = true;
  let custodyDisposeFailure = false;
  let secretActive = true;
  const custody = Object.freeze({
    secretRoot: '/run/parenting-pilot/secrets',
    dispose: vi.fn(async () => {
      events.push('custody-dispose');
      if (custodyDisposeFailure) throw new Error('injected custody failure');
      custodyActive = false;
    }),
  }) as unknown as LocalPilotSyntheticSecretCustody;
  const secrets = Object.freeze({
    dispose: vi.fn(() => {
      if (!secretActive) return;
      secretActive = false;
      events.push('source-bundle-dispose');
    }),
  }) as unknown as LocalRealTextPilotSecretFiles;
  const listen = vi.fn(
    async (options: { host: string; port: number; listenTextResolver: () => string }) => {
      void options;
      events.push('listen');
      return 'https://0.0.0.0:3443';
    },
  );
  const close = vi.fn(async () => {
    events.push('app-close');
  });
  const app = {
    listen,
    close,
    server: {
      address: () => ({ address: '0.0.0.0', family: 'IPv4', port: 3443 }),
    },
  } as unknown as FastifyInstance;
  serviceMocks.load.mockImplementation(async () => {
    events.push('load');
    return secrets;
  });
  return {
    app,
    close,
    custody,
    events,
    listen,
    secrets,
    get custodyActive() {
      return custodyActive;
    },
    get custodyDisposeFailure() {
      return custodyDisposeFailure;
    },
    set custodyDisposeFailure(value: boolean) {
      custodyDisposeFailure = value;
    },
  };
}
