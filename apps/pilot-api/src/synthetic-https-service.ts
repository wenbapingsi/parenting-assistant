import type { FastifyInstance } from 'fastify';

import {
  bootstrapLocalPilotSyntheticDockerSecrets,
  isLocalPilotSyntheticSecretCustody,
  loadLocalRealTextPilotSecretFiles,
  LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE,
  type LocalPilotSyntheticSecretCustody,
  type LocalRealTextPilotSecretFiles,
} from '@parenting-assistant/config';

import { buildExactLocalPilotSyntheticHttpsApp } from './synthetic-https-composition.js';

type ServiceState = {
  active: boolean;
  closePromise: Promise<void> | undefined;
  readonly app: FastifyInstance;
};

const SERVICE_STATES = new WeakMap<LocalPilotSyntheticHttpsService, ServiceState>();
const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');

export class LocalPilotSyntheticHttpsServiceError extends Error {
  readonly code = 'LOCAL_PILOT_SYNTHETIC_HTTPS_SERVICE_FAILED';

  constructor() {
    super('Local pilot synthetic HTTPS service failed');
    this.name = 'LocalPilotSyntheticHttpsServiceError';
  }

  override toString(): string {
    return `${this.name}: ${this.code}`;
  }

  toJSON(): Readonly<{ name: string; code: string }> {
    return Object.freeze({ name: this.name, code: this.code });
  }

  [INSPECT_CUSTOM](): string {
    return `${this.name}: ${this.code}`;
  }
}

export type LocalPilotSyntheticHttpsService = Readonly<{
  close(): Promise<void>;
}>;

export function isLocalPilotSyntheticHttpsService(
  value: unknown,
): value is LocalPilotSyntheticHttpsService {
  try {
    return (
      typeof value === 'object' &&
      value !== null &&
      Object.isFrozen(value) &&
      SERVICE_STATES.get(value as LocalPilotSyntheticHttpsService)?.active === true &&
      Object.getOwnPropertyDescriptor(value, 'close')?.enumerable === false
    );
  } catch {
    return false;
  }
}

/**
 * Starts the sole synthetic HTTPS service. It intentionally accepts no input:
 * no environment value can select a path, profile, corpus, address, port,
 * provider, repository or deployment coordinate.
 */
export async function startLocalPilotSyntheticHttpsService(): Promise<LocalPilotSyntheticHttpsService> {
  let custody: LocalPilotSyntheticSecretCustody | undefined;
  let secrets: LocalRealTextPilotSecretFiles | undefined;
  let app: FastifyInstance | undefined;
  try {
    custody = await bootstrapLocalPilotSyntheticDockerSecrets();
    if (!isLocalPilotSyntheticSecretCustody(custody)) fail();
    secrets = await loadLocalRealTextPilotSecretFiles({ secretRoot: custody.secretRoot });
    app = await buildExactLocalPilotSyntheticHttpsApp(secrets);
    secrets = undefined;

    // The TLS SecureContext and every reviewed derived capability now own the
    // minimum material they need. Clear all seven app-tmpfs copies before the
    // listening socket can exist. App-owned read-only Docker file-backed
    // sources remain mounted and rotate only with full container replacement.
    await custody.dispose();
    custody = undefined;

    await app.listen({
      host: LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.listen.host,
      port: LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.listen.port,
      listenTextResolver: () => '',
    });
    assertExactListeningAddress(app);
    return exposeService(app);
  } catch {
    let cleanupFailed = false;
    try {
      if (app !== undefined) await closeApplicationWithinDeadline(app);
    } catch {
      cleanupFailed = true;
    }
    try {
      secrets?.dispose();
    } catch {
      cleanupFailed = true;
    }
    try {
      await custody?.dispose();
    } catch {
      cleanupFailed = true;
    }
    void cleanupFailed;
    throw new LocalPilotSyntheticHttpsServiceError();
  }
}

function assertExactListeningAddress(app: FastifyInstance): void {
  const address = app.server.address();
  if (
    typeof address !== 'object' ||
    address === null ||
    address.address !== LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.listen.host ||
    address.port !== LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.listen.port
  ) {
    fail();
  }
}

function exposeService(app: FastifyInstance): LocalPilotSyntheticHttpsService {
  const result = {} as LocalPilotSyntheticHttpsService;
  const state: ServiceState = { active: true, closePromise: undefined, app };
  Object.defineProperties(result, {
    close: {
      configurable: false,
      enumerable: false,
      writable: false,
      value: (): Promise<void> => {
        if (state.closePromise !== undefined) return state.closePromise;
        state.active = false;
        state.closePromise = closeApplicationWithinDeadline(state.app).catch(() => {
          throw new LocalPilotSyntheticHttpsServiceError();
        });
        return state.closePromise;
      },
    },
    toJSON: {
      configurable: false,
      enumerable: false,
      writable: false,
      value: () => Object.freeze({ type: 'LocalPilotSyntheticHttpsService', redacted: true }),
    },
    toString: {
      configurable: false,
      enumerable: false,
      writable: false,
      value: () => '[LocalPilotSyntheticHttpsService redacted]',
    },
    [INSPECT_CUSTOM]: {
      configurable: false,
      enumerable: false,
      writable: false,
      value: () => '[LocalPilotSyntheticHttpsService redacted]',
    },
  });
  Object.freeze(result);
  SERVICE_STATES.set(result, state);
  return result;
}

async function closeApplicationWithinDeadline(app: FastifyInstance): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new LocalPilotSyntheticHttpsServiceError()),
      LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.shutdownDeadlineMs,
    );
  });
  try {
    await Promise.race([app.close(), deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function fail(): never {
  throw new LocalPilotSyntheticHttpsServiceError();
}
