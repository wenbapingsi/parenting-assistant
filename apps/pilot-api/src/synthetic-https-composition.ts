import type { FastifyInstance } from 'fastify';

import {
  isLocalRealTextPilotSecretFiles,
  LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE,
  type LocalRealTextPilotSecretFiles,
} from '@parenting-assistant/config';
import {
  createLocalPilotRuntimeDatabaseBundle,
  LocalPilotRuntimeDatabaseBundle,
  NodeAes256GcmKeyringFieldProtector,
} from '@parenting-assistant/db';

import { buildLocalPilotSyntheticHttpsApp } from './app.js';
import { DbBackedLocalPilotProofConsumer, HmacLocalPilotLoginProofCodec } from './login-proof.js';
import {
  createLocalPilotLocalReplyPolicy,
  LocalPilotLocalReplyPolicy,
} from './local-reply-policy.js';
import { HmacLocalPilotRequestIdDeriver } from './request-id-deriver.js';
import { HmacLocalPilotSessionCodec } from './session-codec.js';
import {
  createExactLocalPilotSyntheticHttpsHost,
  type LocalPilotSyntheticHttpsHost,
} from './synthetic-https-host.js';

const PROFILE = LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE;
const RUNTIME_COORDINATES = Object.freeze({
  issuerRole: PROFILE.coordinates.issuerRole,
  maintenanceRole: PROFILE.coordinates.maintenanceRole,
  runtimeRole: PROFILE.coordinates.runtimeRole,
  schemaName: PROFILE.coordinates.schemaName,
});

export class LocalPilotSyntheticHttpsCompositionError extends Error {
  readonly code = 'LOCAL_PILOT_SYNTHETIC_HTTPS_COMPOSITION_FAILED';

  constructor() {
    super('Local pilot synthetic HTTPS composition failed');
    this.name = 'LocalPilotSyntheticHttpsCompositionError';
  }
}

/**
 * Builds the sole listened-capable pilot application. The only input is the
 * active exact seven-file bundle; audience, database deployment, roles,
 * schema, TLS policy, local reply policy and synthetic admission are all
 * code-owned. This function constructs the TLS server synchronously before it
 * disposes the source bundle and before the first PostgreSQL await.
 */
export async function buildExactLocalPilotSyntheticHttpsApp(
  secrets: LocalRealTextPilotSecretFiles,
): Promise<FastifyInstance> {
  if (!isLocalRealTextPilotSecretFiles(secrets)) fail();
  let sourceDisposed = false;
  const disposeSource = (): void => {
    if (sourceDisposed) return;
    sourceDisposed = true;
    secrets.dispose();
  };
  let host: LocalPilotSyntheticHttpsHost | undefined;
  let fieldProtector: NodeAes256GcmKeyringFieldProtector | undefined;
  let proofCodec: HmacLocalPilotLoginProofCodec | undefined;
  let proofConsumer: DbBackedLocalPilotProofConsumer | undefined;
  let sessionCodec: HmacLocalPilotSessionCodec | undefined;
  let requestIdDeriver: HmacLocalPilotRequestIdDeriver | undefined;
  let runtimeDatabase: LocalPilotRuntimeDatabaseBundle | undefined;

  try {
    let databaseUrl: string;
    let replyPolicy: LocalPilotLocalReplyPolicy;
    try {
      // This call synchronously copies, attests and installs TLS material into
      // the native SecureContext. It zeroes its temporary JS copies itself.
      host = createExactLocalPilotSyntheticHttpsHost(secrets);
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
      databaseUrl = secrets.databaseUrl;
    } finally {
      // No borrowed secret byte view crosses the first asynchronous DB step.
      disposeSource();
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

    const app = await buildLocalPilotSyntheticHttpsApp(host, {
      audience: PROFILE.audience,
      proofConsumer,
      sessionCodec,
      requestIdDeriver,
      runtimeDatabase,
    });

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
    throw new LocalPilotSyntheticHttpsCompositionError();
  } finally {
    disposeSource();
  }
}

async function disposePartial(input: {
  host: LocalPilotSyntheticHttpsHost | undefined;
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
    // Continue clearing independently owned derived capabilities.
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
    // Continue clearing the protector.
  }
  try {
    input.fieldProtector?.dispose();
  } catch {
    // The public boundary always emits one fixed error.
  }
}

function fail(): never {
  throw new LocalPilotSyntheticHttpsCompositionError();
}
