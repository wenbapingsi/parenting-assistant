import type { FastifyInstance } from 'fastify';

import {
  assertLocalRealTextAlphaConfiguration,
  isLocalRealTextPilotSecretFiles,
  LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE,
  type LocalRealTextPilotSecretFiles,
  type RuntimeConfig,
} from '@parenting-assistant/config';
import {
  createLocalPilotRuntimeDatabaseBundle,
  LocalPilotRuntimeDatabaseBundle,
  NodeAes256GcmKeyringFieldProtector,
} from '@parenting-assistant/db';
import { createOpenAIAlphaConversationFromConfig } from '@parenting-assistant/local-alpha-core';

import { DbBackedLocalPilotProofConsumer, HmacLocalPilotLoginProofCodec } from './login-proof.js';
import {
  createLocalPilotLocalReplyPolicy,
  LocalPilotLocalReplyPolicy,
} from './local-reply-policy.js';
import { buildLocalPilotRealTextAlphaHttpsApp } from './real-text-alpha-app.js';
import { HmacLocalPilotRequestIdDeriver } from './request-id-deriver.js';
import { HmacLocalPilotSessionCodec } from './session-codec.js';
import {
  createExactLocalPilotHttpsHost,
  type LocalPilotHttpsHost,
} from './synthetic-https-host.js';

const PROFILE = LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE;
const RUNTIME_COORDINATES = Object.freeze({ ...PROFILE.coordinates });

export class LocalPilotRealTextAlphaHttpsCompositionError extends Error {
  readonly code = 'LOCAL_PILOT_REAL_TEXT_ALPHA_HTTPS_COMPOSITION_FAILED';

  constructor() {
    super('Local pilot real-text Alpha HTTPS composition failed');
    this.name = 'LocalPilotRealTextAlphaHttpsCompositionError';
  }
}

export type BuildExactLocalPilotRealTextAlphaHttpsAppOptions = Readonly<{
  config: RuntimeConfig;
  /** Ownership transfers to this call and is always disposed before settlement. */
  secrets: LocalRealTextPilotSecretFiles;
}>;

/**
 * Composes one approved provider with the authenticated loopback HTTPS and the
 * exact PAF2 PostgreSQL repository. The environment DSN and secret-file DSN
 * must be byte-identical so the configuration gate describes the connection
 * that is actually used.
 */
export async function buildExactLocalPilotRealTextAlphaHttpsApp(
  options: BuildExactLocalPilotRealTextAlphaHttpsAppOptions,
): Promise<FastifyInstance> {
  const secrets = ownedSecrets(options);
  let secretsDisposed = false;
  const disposeSecrets = (): void => {
    if (secretsDisposed) return;
    secretsDisposed = true;
    secrets.dispose();
  };
  let host: LocalPilotHttpsHost | undefined;
  let fieldProtector: NodeAes256GcmKeyringFieldProtector | undefined;
  let proofCodec: HmacLocalPilotLoginProofCodec | undefined;
  let proofConsumer: DbBackedLocalPilotProofConsumer | undefined;
  let sessionCodec: HmacLocalPilotSessionCodec | undefined;
  let requestIdDeriver: HmacLocalPilotRequestIdDeriver | undefined;
  let runtimeDatabase: LocalPilotRuntimeDatabaseBundle | undefined;

  try {
    assertLocalRealTextAlphaConfiguration(options.config);
    let databaseUrl: string;
    let replyPolicy: LocalPilotLocalReplyPolicy;
    try {
      databaseUrl = secrets.databaseUrl;
      if (databaseUrl !== options.config.DATABASE_URL) fail();
      host = createExactLocalPilotHttpsHost(secrets);
      replyPolicy = createLocalPilotLocalReplyPolicy();
      if (!LocalPilotLocalReplyPolicy.isRuntimeInstance(replyPolicy)) fail();

      const borrowedKeyring = secrets.paf2Keyring;
      fieldProtector = new NodeAes256GcmKeyringFieldProtector({
        activeKeyId: borrowedKeyring.activeKeyId,
        fingerprintKeyId: borrowedKeyring.fingerprintKeyId,
        keys: borrowedKeyring.keys.map((entry) => ({
          keyId: entry.keyId,
          masterKey: entry.masterKey,
        })),
      });
      proofCodec = new HmacLocalPilotLoginProofCodec({ signingKey: secrets.proofSigningKey });
      sessionCodec = new HmacLocalPilotSessionCodec({
        signingKey: secrets.sessionSigningKey,
        audience: PROFILE.audience,
      });
      requestIdDeriver = new HmacLocalPilotRequestIdDeriver({
        derivationKey: secrets.requestIdDerivationKey,
      });
      if (
        !NodeAes256GcmKeyringFieldProtector.isRuntimeInstance(fieldProtector) ||
        !HmacLocalPilotLoginProofCodec.isRuntimeInstance(proofCodec) ||
        !HmacLocalPilotSessionCodec.isRuntimeInstance(sessionCodec) ||
        !HmacLocalPilotRequestIdDeriver.isRuntimeInstance(requestIdDeriver)
      ) {
        fail();
      }
    } finally {
      disposeSecrets();
    }

    runtimeDatabase = await createLocalPilotRuntimeDatabaseBundle({
      databaseUrl,
      coordinates: RUNTIME_COORDINATES,
      deployment: PROFILE.deployment,
      fieldProtector,
      replyPolicy,
    });
    if (!LocalPilotRuntimeDatabaseBundle.isRuntimeInstance(runtimeDatabase)) fail();
    proofConsumer = new DbBackedLocalPilotProofConsumer({ codec: proofCodec, runtimeDatabase });
    if (!DbBackedLocalPilotProofConsumer.isRuntimeInstance(proofConsumer)) fail();

    const conversation = createOpenAIAlphaConversationFromConfig({
      turns: runtimeDatabase.turns,
      config: options.config,
    });
    const app = await buildLocalPilotRealTextAlphaHttpsApp(
      host,
      {
        audience: PROFILE.audience,
        proofConsumer,
        sessionCodec,
        requestIdDeriver,
        runtimeDatabase,
      },
      conversation,
    );

    host = undefined;
    fieldProtector = undefined;
    proofCodec = undefined;
    proofConsumer = undefined;
    sessionCodec = undefined;
    requestIdDeriver = undefined;
    runtimeDatabase = undefined;
    return app;
  } catch {
    await disposePartial({
      host,
      fieldProtector,
      proofCodec,
      proofConsumer,
      sessionCodec,
      requestIdDeriver,
      runtimeDatabase,
    });
    throw new LocalPilotRealTextAlphaHttpsCompositionError();
  } finally {
    disposeSecrets();
  }
}

function ownedSecrets(options: unknown): LocalRealTextPilotSecretFiles {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) fail();
  const keys = Reflect.ownKeys(options);
  if (
    keys.length !== 2 ||
    !keys.includes('config') ||
    !keys.includes('secrets') ||
    keys.some((key) => typeof key !== 'string')
  ) {
    fail();
  }
  const descriptor = Object.getOwnPropertyDescriptor(options, 'secrets');
  const value: unknown =
    descriptor !== undefined && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
  if (!isLocalRealTextPilotSecretFiles(value)) fail();
  return value;
}

async function disposePartial(input: {
  host: LocalPilotHttpsHost | undefined;
  fieldProtector: NodeAes256GcmKeyringFieldProtector | undefined;
  proofCodec: HmacLocalPilotLoginProofCodec | undefined;
  proofConsumer: DbBackedLocalPilotProofConsumer | undefined;
  sessionCodec: HmacLocalPilotSessionCodec | undefined;
  requestIdDeriver: HmacLocalPilotRequestIdDeriver | undefined;
  runtimeDatabase: LocalPilotRuntimeDatabaseBundle | undefined;
}): Promise<void> {
  try {
    await input.host?.dispose();
  } catch {
    // Continue clearing independently owned capabilities.
  }
  try {
    input.proofConsumer?.dispose();
  } catch {
    // Continue cleanup.
  }
  if (input.proofConsumer === undefined) {
    try {
      input.proofCodec?.dispose();
    } catch {
      // Continue cleanup.
    }
  }
  try {
    input.requestIdDeriver?.dispose();
  } catch {
    // Continue cleanup.
  }
  try {
    input.sessionCodec?.dispose();
  } catch {
    // Continue cleanup.
  }
  try {
    await input.runtimeDatabase?.dispose();
  } catch {
    // Continue clearing the field protector.
  }
  try {
    input.fieldProtector?.dispose();
  } catch {
    // The public boundary emits only the fixed composition error.
  }
}

function fail(): never {
  throw new LocalPilotRealTextAlphaHttpsCompositionError();
}
