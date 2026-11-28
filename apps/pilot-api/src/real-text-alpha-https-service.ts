import type { FastifyInstance } from 'fastify';

import {
  assertLocalRealTextAlphaConfiguration,
  loadConfig,
  parseServerConfig,
  loadLocalRealTextPilotSecretFiles,
  LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE,
  type LocalRealTextPilotSecretFiles,
  type RuntimeConfig,
} from '@parenting-assistant/config';

import { SameHostRedeploymentError } from './same-host-redeployment.js';
import { buildExactLocalPilotRealTextAlphaHttpsApp } from './real-text-alpha-https-composition.js';

const PROFILE = LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE;
const SERVICE_STATES = new WeakMap<
  LocalPilotRealTextAlphaHttpsService,
  Readonly<{ app: FastifyInstance; closePromise: Promise<void> | undefined }>
>();

export class LocalPilotRealTextAlphaHttpsServiceError extends Error {
  readonly code = 'LOCAL_PILOT_REAL_TEXT_ALPHA_HTTPS_SERVICE_FAILED';

  constructor() {
    super('Local pilot real-text Alpha HTTPS service failed');
    this.name = 'LocalPilotRealTextAlphaHttpsServiceError';
  }
}

export type LocalPilotRealTextAlphaHttpsService = Readonly<{
  close(): Promise<void>;
}>;

export type StartLocalPilotRealTextAlphaHttpsServiceOptions = Readonly<{
  config?: RuntimeConfig;
}>;

/** Loads one local secret bundle, composes the Alpha, then listens on its validated bind address. */
export async function startLocalPilotRealTextAlphaHttpsService(
  options: StartLocalPilotRealTextAlphaHttpsServiceOptions = {},
): Promise<LocalPilotRealTextAlphaHttpsService> {
  let secrets: LocalRealTextPilotSecretFiles | undefined;
  let app: FastifyInstance | undefined;
  try {
    const config = options.config ?? loadConfig();
    assertLocalRealTextAlphaConfiguration(config);
    const { listen } = parseServerConfig(config);
    try {
      secrets = await loadLocalRealTextPilotSecretFiles({
        secretRoot: config.PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT,
      });
    } catch (error) {
      if (config.PA_REDEPLOYMENT_BINDING !== undefined) throw new SameHostRedeploymentError('KEYS');
      throw error;
    }
    app = await buildExactLocalPilotRealTextAlphaHttpsApp({ config, secrets });
    secrets = undefined;
    await app.listen({
      host: listen.host,
      port: listen.port,
      listenTextResolver: () => '',
    });
    const address = app.server.address();
    if (
      typeof address !== 'object' ||
      address === null ||
      address.address !== listen.host ||
      address.port !== listen.port
    ) {
      fail();
    }
    return exposeService(app);
  } catch (error) {
    try {
      await app?.close();
    } catch {
      // Preserve the fixed startup failure.
    }
    try {
      secrets?.dispose();
    } catch {
      // Preserve the fixed startup failure.
    }
    if (error instanceof SameHostRedeploymentError) throw error;
    throw new LocalPilotRealTextAlphaHttpsServiceError();
  }
}

function exposeService(app: FastifyInstance): LocalPilotRealTextAlphaHttpsService {
  const service = {} as LocalPilotRealTextAlphaHttpsService;
  let closePromise: Promise<void> | undefined;
  Object.defineProperty(service, 'close', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: (): Promise<void> => {
      closePromise ??= closeWithinDeadline(app).catch(() => {
        throw new LocalPilotRealTextAlphaHttpsServiceError();
      });
      SERVICE_STATES.set(service, Object.freeze({ app, closePromise }));
      return closePromise;
    },
  });
  Object.freeze(service);
  SERVICE_STATES.set(service, Object.freeze({ app, closePromise }));
  return service;
}

async function closeWithinDeadline(app: FastifyInstance): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new LocalPilotRealTextAlphaHttpsServiceError()),
      PROFILE.shutdownDeadlineMs,
    );
  });
  try {
    await Promise.race([app.close(), deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function fail(): never {
  throw new LocalPilotRealTextAlphaHttpsServiceError();
}
