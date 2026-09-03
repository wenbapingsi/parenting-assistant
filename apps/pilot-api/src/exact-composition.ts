import type { FastifyInstance } from 'fastify';

import {
  isLocalRealTextPilotSecretFiles,
  type LocalRealTextPilotSecretFiles,
} from '@parenting-assistant/config';
import {
  createLocalPilotRuntimeDatabaseBundle,
  LocalPilotRuntimeDatabaseBundle,
  NodeAes256GcmKeyringFieldProtector,
  type LocalPilotDatabaseCoordinates,
  type LocalPilotRuntimeDatabaseDeploymentCoordinates,
} from '@parenting-assistant/db';

import { buildLocalPilotApp } from './app.js';
import { DbBackedLocalPilotProofConsumer, HmacLocalPilotLoginProofCodec } from './login-proof.js';
import {
  createLocalPilotLocalReplyPolicy,
  LocalPilotLocalReplyPolicy,
} from './local-reply-policy.js';
import { HmacLocalPilotRequestIdDeriver } from './request-id-deriver.js';
import { HmacLocalPilotSessionCodec } from './session-codec.js';

const DATABASE_IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/u;
const IPV4_PATTERN = /^(?:0|[1-9][0-9]{0,2})(?:\.(?:0|[1-9][0-9]{0,2})){3}$/u;
const DNS_HOST_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/u;

export type BuildExactUnlistenedLocalPilotAppOptions = Readonly<{
  audience: string;
  coordinates: LocalPilotDatabaseCoordinates;
  deployment: LocalPilotRuntimeDatabaseDeploymentCoordinates;
  /**
   * Ownership transfers to this call once the exact active bundle is found in
   * an own data property. It is disposed before this function settles.
   */
  secrets: LocalRealTextPilotSecretFiles;
}>;

export class LocalPilotExactCompositionError extends Error {
  readonly code = 'LOCAL_PILOT_EXACT_COMPOSITION_FAILED';

  constructor() {
    super('Local pilot exact composition failed');
    this.name = 'LocalPilotExactCompositionError';
  }
}

/**
 * Builds the exact credential-bound pilot application without opening a
 * listener. The returned Fastify instance can be exercised only by its caller
 * (for example through `inject`) and owns every derived runtime capability.
 *
 * This root intentionally does not read a filesystem or environment, retain
 * TLS material, load a provider, bind/listen, or open a listening/server socket. The source secret
 * bundle is cleared as soon as every reviewed constructor has copied the bytes
 * it needs; app close clears those copies and closes the direct runtime pool.
 */
export async function buildExactUnlistenedLocalPilotApp(
  input: BuildExactUnlistenedLocalPilotAppOptions,
): Promise<FastifyInstance> {
  const ownedSecrets = exactOwnedSecrets(input);
  let ownedSecretsDisposed = false;
  const disposeOwnedSecrets = (): void => {
    if (ownedSecretsDisposed) return;
    ownedSecretsDisposed = true;
    ownedSecrets.dispose();
  };
  let fieldProtector: NodeAes256GcmKeyringFieldProtector | undefined;
  let proofCodec: HmacLocalPilotLoginProofCodec | undefined;
  let proofConsumer: DbBackedLocalPilotProofConsumer | undefined;
  let sessionCodec: HmacLocalPilotSessionCodec | undefined;
  let requestIdDeriver: HmacLocalPilotRequestIdDeriver | undefined;
  let runtimeDatabase: LocalPilotRuntimeDatabaseBundle | undefined;

  try {
    let options: NormalizedOptions;
    let replyPolicy: LocalPilotLocalReplyPolicy;
    let databaseUrl: string;
    try {
      options = normalizeOptions(input, ownedSecrets);
      replyPolicy = createLocalPilotLocalReplyPolicy();
      if (!LocalPilotLocalReplyPolicy.isRuntimeInstance(replyPolicy)) fail();

      // Every constructor below synchronously copies/derives its borrowed key
      // bytes. TLS getters are deliberately never touched in this unlistened root.
      const borrowedKeyring = options.secrets.paf2Keyring;
      fieldProtector = new NodeAes256GcmKeyringFieldProtector({
        activeKeyId: borrowedKeyring.activeKeyId,
        fingerprintKeyId: borrowedKeyring.fingerprintKeyId,
        keys: borrowedKeyring.keys.map((entry) => ({
          keyId: entry.keyId,
          masterKey: entry.masterKey,
        })),
      });
      proofCodec = new HmacLocalPilotLoginProofCodec({
        signingKey: options.secrets.proofSigningKey,
      });
      sessionCodec = new HmacLocalPilotSessionCodec({
        signingKey: options.secrets.sessionSigningKey,
        audience: options.audience,
      });
      requestIdDeriver = new HmacLocalPilotRequestIdDeriver({
        derivationKey: options.secrets.requestIdDerivationKey,
      });

      if (
        !NodeAes256GcmKeyringFieldProtector.isRuntimeInstance(fieldProtector) ||
        !HmacLocalPilotLoginProofCodec.isRuntimeInstance(proofCodec) ||
        !HmacLocalPilotSessionCodec.isRuntimeInstance(sessionCodec) ||
        !HmacLocalPilotRequestIdDeriver.isRuntimeInstance(requestIdDeriver)
      ) {
        fail();
      }

      // A database URL must be a string for node-postgres. The exact DB factory
      // validates it against the separately supplied deployment coordinates and
      // direct runtime role before admitting the pool.
      databaseUrl = options.secrets.databaseUrl;
    } finally {
      // No borrowed byte view remains live across the first asynchronous DB
      // operation, including when a synchronous constructor fails.
      disposeOwnedSecrets();
    }

    runtimeDatabase = await createLocalPilotRuntimeDatabaseBundle({
      databaseUrl,
      coordinates: options.coordinates,
      deployment: options.deployment,
      fieldProtector,
      replyPolicy,
    });
    if (!LocalPilotRuntimeDatabaseBundle.isRuntimeInstance(runtimeDatabase)) fail();

    proofConsumer = new DbBackedLocalPilotProofConsumer({
      codec: proofCodec,
      runtimeDatabase,
    });
    if (!DbBackedLocalPilotProofConsumer.isRuntimeInstance(proofConsumer)) fail();

    const app = await buildLocalPilotApp({
      audience: options.audience,
      proofConsumer,
      sessionCodec,
      requestIdDeriver,
      runtimeDatabase,
    });

    // Ownership of every active object has transferred to the application's
    // one close chain. Do not retain a second composition-side owner.
    fieldProtector = undefined;
    proofCodec = undefined;
    proofConsumer = undefined;
    sessionCodec = undefined;
    requestIdDeriver = undefined;
    runtimeDatabase = undefined;
    return app;
  } catch {
    await disposePartialComposition({
      fieldProtector,
      proofCodec,
      proofConsumer,
      sessionCodec,
      requestIdDeriver,
      runtimeDatabase,
    });
    throw new LocalPilotExactCompositionError();
  } finally {
    // Idempotent and mandatory on success, validation failure, constructor
    // failure, startup attestation failure, and Fastify registration failure.
    disposeOwnedSecrets();
  }
}

type NormalizedOptions = Readonly<{
  audience: string;
  coordinates: LocalPilotDatabaseCoordinates;
  deployment: LocalPilotRuntimeDatabaseDeploymentCoordinates;
  secrets: LocalRealTextPilotSecretFiles;
}>;

function normalizeOptions(
  input: BuildExactUnlistenedLocalPilotAppOptions,
  ownedSecrets: LocalRealTextPilotSecretFiles,
): NormalizedOptions {
  const candidate = exactPlainDataRecord(input, [
    'audience',
    'coordinates',
    'deployment',
    'secrets',
  ]);
  for (const property of ['audience', 'coordinates', 'deployment', 'secrets']) {
    if (!Object.hasOwn(candidate, property)) fail();
  }
  if (candidate['secrets'] !== ownedSecrets || !isLocalRealTextPilotSecretFiles(ownedSecrets)) {
    fail();
  }
  return Object.freeze({
    audience: validAudience(candidate['audience']),
    coordinates: validCoordinates(candidate['coordinates']),
    deployment: validDeployment(candidate['deployment']),
    secrets: ownedSecrets,
  });
}

/** Captures ownership without invoking a getter on malformed outer input. */
function exactOwnedSecrets(input: unknown): LocalRealTextPilotSecretFiles {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) fail();
  const descriptor = Object.getOwnPropertyDescriptor(input, 'secrets');
  if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) fail();
  const value: unknown = descriptor.value;
  if (!isLocalRealTextPilotSecretFiles(value)) fail();
  return value;
}

function validAudience(value: unknown): string {
  if (typeof value !== 'string' || !/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/u.test(value)) {
    fail();
  }
  const port = Number(value.slice(value.lastIndexOf(':') + 1));
  if (!Number.isSafeInteger(port) || port > 65_535) fail();
  return value;
}

function validCoordinates(value: unknown): LocalPilotDatabaseCoordinates {
  const candidate = exactPlainDataRecord(value, [
    'issuerRole',
    'maintenanceRole',
    'runtimeRole',
    'schemaName',
  ]);
  for (const property of ['issuerRole', 'maintenanceRole', 'runtimeRole', 'schemaName']) {
    if (!Object.hasOwn(candidate, property)) fail();
  }
  const issuerRole = validDatabaseIdentifier(candidate['issuerRole']);
  const maintenanceRole = validDatabaseIdentifier(candidate['maintenanceRole']);
  const runtimeRole = validDatabaseIdentifier(candidate['runtimeRole']);
  const schemaName = validDatabaseIdentifier(candidate['schemaName']);
  if (
    new Set([issuerRole, maintenanceRole, runtimeRole, schemaName]).size !== 4 ||
    [issuerRole, maintenanceRole, runtimeRole, schemaName].some(
      (identifier) => identifier === 'public' || identifier.startsWith('pg_'),
    )
  ) {
    fail();
  }
  return Object.freeze({ issuerRole, maintenanceRole, runtimeRole, schemaName });
}

function validDeployment(value: unknown): LocalPilotRuntimeDatabaseDeploymentCoordinates {
  const candidate = exactPlainDataRecord(value, ['host', 'port', 'databaseName']);
  for (const property of ['host', 'port', 'databaseName']) {
    if (!Object.hasOwn(candidate, property)) fail();
  }
  const host = candidate['host'];
  const port = candidate['port'];
  const databaseName = validDatabaseIdentifier(candidate['databaseName']);
  if (
    typeof host !== 'string' ||
    host !== host.toLowerCase() ||
    host === 'localhost' ||
    host.length > 253 ||
    !validHost(host) ||
    typeof port !== 'number' ||
    !Number.isSafeInteger(port) ||
    port < 1 ||
    port > 65_535
  ) {
    fail();
  }
  return Object.freeze({ host, port, databaseName });
}

function validHost(value: string): boolean {
  return /^[0-9.]+$/u.test(value) ? validIpv4(value) : DNS_HOST_PATTERN.test(value);
}

function validIpv4(value: string): boolean {
  if (!IPV4_PATTERN.test(value)) return false;
  return value.split('.').every((part) => Number(part) <= 255);
}

function validDatabaseIdentifier(value: unknown): string {
  if (typeof value !== 'string' || !DATABASE_IDENTIFIER.test(value)) fail();
  return value;
}

function exactPlainDataRecord(
  value: unknown,
  allowedKeys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail();
  const prototype = Object.getPrototypeOf(value) as unknown;
  const keys = Reflect.ownKeys(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    keys.some(
      (key) =>
        typeof key !== 'string' || !allowedKeys.includes(key) || !hasOwnDataProperty(value, key),
    )
  ) {
    fail();
  }
  return value as Record<string, unknown>;
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value');
}

async function disposePartialComposition(input: {
  fieldProtector: NodeAes256GcmKeyringFieldProtector | undefined;
  proofCodec: HmacLocalPilotLoginProofCodec | undefined;
  proofConsumer: DbBackedLocalPilotProofConsumer | undefined;
  sessionCodec: HmacLocalPilotSessionCodec | undefined;
  requestIdDeriver: HmacLocalPilotRequestIdDeriver | undefined;
  runtimeDatabase: LocalPilotRuntimeDatabaseBundle | undefined;
}): Promise<void> {
  try {
    input.proofConsumer?.dispose();
  } catch {
    // Continue clearing independent capabilities.
  }
  if (input.proofConsumer === undefined) {
    try {
      input.proofCodec?.dispose();
    } catch {
      // Continue clearing independent capabilities.
    }
  }
  try {
    input.requestIdDeriver?.dispose();
  } catch {
    // Continue clearing independent capabilities.
  }
  try {
    input.sessionCodec?.dispose();
  } catch {
    // Continue clearing independent capabilities.
  }
  try {
    await input.runtimeDatabase?.dispose();
  } catch {
    // Continue clearing the protector even if pool teardown reports failure.
  }
  try {
    input.fieldProtector?.dispose();
  } catch {
    // The public boundary always returns one fixed composition error.
  }
}

function fail(): never {
  throw new LocalPilotExactCompositionError();
}
