import { constants as cryptoConstants, X509Certificate } from 'node:crypto';
import { TLSSocket } from 'node:tls';

import Fastify, { type FastifyInstance } from 'fastify';

import { rewritePilotApiUrl } from './http/api-path.js';
import { createRequestLoggingOptions } from './http/request-logging.js';

import {
  isLocalRealTextPilotSecretFiles,
  LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE,
  type LocalRealTextPilotSecretFiles,
  type ServerConfig,
} from '@parenting-assistant/config';

export type LocalPilotSyntheticHttpsHost = Readonly<{ dispose(): Promise<void> }>;
export type LocalPilotHttpsHost = LocalPilotSyntheticHttpsHost;

type HostState = {
  readonly realTextAlpha: boolean;
  active: boolean;
  composed: boolean;
  readonly app: FastifyInstance;
};

const HOST_STATES = new WeakMap<LocalPilotSyntheticHttpsHost, HostState>();
const SERVER_AUTH_OID = '1.3.6.1.5.5.7.3.1';
const MAX_CERTIFICATE_LIFETIME_MS = 397 * 24 * 60 * 60 * 1_000;
const MIN_CERTIFICATE_LIFETIME_MS = 24 * 60 * 60 * 1_000;
const MIN_REMAINING_VALIDITY_MS = 60 * 60 * 1_000;
const ALLOWED_SIGNATURE_OIDS = new Set([
  '1.2.840.113549.1.1.11',
  '1.2.840.113549.1.1.12',
  '1.2.840.10045.4.3.2',
  '1.2.840.10045.4.3.3',
]);

export class LocalPilotSyntheticHttpsHostError extends Error {
  readonly code = 'LOCAL_PILOT_SYNTHETIC_HTTPS_HOST_FAILED';

  constructor() {
    super('Local pilot synthetic HTTPS host failed');
    this.name = 'LocalPilotSyntheticHttpsHostError';
  }
}

/**
 * Synchronously creates the reviewed TLS 1.3 Fastify server while the exact
 * source bundle is active. Node copies the keypair into its native secure
 * context during construction; the temporary JavaScript copies are zeroed
 * before this call returns.
 */
export function createExactLocalPilotSyntheticHttpsHost(
  secrets: LocalRealTextPilotSecretFiles,
): LocalPilotSyntheticHttpsHost {
  return createHttpsHost(secrets, false);
}

function createHttpsHost(
  secrets: LocalRealTextPilotSecretFiles,
  allowLocalhost: boolean,
  server?: ServerConfig,
): LocalPilotSyntheticHttpsHost {
  if (!isLocalRealTextPilotSecretFiles(secrets)) fail();
  let certificate: Buffer | undefined;
  let privateKey: Buffer | undefined;
  let app: FastifyInstance | undefined;
  try {
    certificate = Buffer.from(secrets.tlsCertificate);
    privateKey = Buffer.from(secrets.tlsPrivateKey);
    attestCertificate(certificate, allowLocalhost, server);
    app = Fastify({
      ...createRequestLoggingOptions(undefined, server?.logLevel),
      rewriteUrl: rewritePilotApiUrl,
      ajv: { customOptions: { removeAdditional: false } },
      requestTimeout: 15_000,
      bodyLimit: 17 * 1_024,
      trustProxy: server?.trustedProxies.length ? [...server.trustedProxies] : false,
      exposeHeadRoutes: false,
      forceCloseConnections: true,
      https: {
        cert: certificate,
        key: privateKey,
        minVersion: 'TLSv1.3',
        maxVersion: 'TLSv1.3',
        honorCipherOrder: true,
        requestCert: false,
        secureOptions: cryptoConstants.SSL_OP_NO_TICKET,
      },
    });
    const host = {} as LocalPilotSyntheticHttpsHost;
    const state: HostState = { realTextAlpha: allowLocalhost, active: true, composed: false, app };
    Object.defineProperty(host, 'dispose', {
      configurable: false,
      enumerable: false,
      writable: false,
      value: async () => {
        if (!state.active) return;
        state.active = false;
        HOST_STATES.delete(host);
        await state.app.close();
      },
    });
    Object.freeze(host);
    HOST_STATES.set(host, state);
    app.addHook('onClose', async () => {
      state.active = false;
      HOST_STATES.delete(host);
    });
    return host;
  } catch {
    if (app !== undefined) {
      void app.close().catch(() => undefined);
    }
    throw new LocalPilotSyntheticHttpsHostError();
  } finally {
    certificate?.fill(0);
    privateKey?.fill(0);
  }
}

export function claimExactLocalPilotSyntheticHttpsHost(
  value: unknown,
): FastifyInstance | undefined {
  return claimLoopbackHttpsHost(value, false);
}

function claimLoopbackHttpsHost(
  value: unknown,
  realTextAlpha: boolean,
): FastifyInstance | undefined {
  try {
    if (typeof value !== 'object' || value === null) return undefined;
    const state = HOST_STATES.get(value as LocalPilotSyntheticHttpsHost);
    if (state?.active !== true || state.realTextAlpha !== realTextAlpha || state.composed)
      return undefined;
    state.composed = true;
    return state.app;
  } catch {
    return undefined;
  }
}

/** Constructs the TLS host used by the configured Alpha Web deployment. */
export function createExactLocalPilotHttpsHost(
  secrets: LocalRealTextPilotSecretFiles,
  server?: ServerConfig,
): LocalPilotHttpsHost {
  return createHttpsHost(secrets, true, server);
}

export function claimExactLocalPilotHttpsHost(value: unknown): FastifyInstance | undefined {
  return claimLoopbackHttpsHost(value, true);
}

export function isExactLocalPilotTlsSocket(value: unknown, port: number): boolean {
  return (
    Number.isSafeInteger(port) &&
    port >= 1 &&
    port <= 65_535 &&
    value instanceof TLSSocket &&
    value.encrypted === true &&
    value.localPort === port
  );
}

export function isExactLocalPilotSyntheticTlsSocket(value: unknown): boolean {
  return isExactLocalPilotTlsSocket(value, LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.listen.port);
}

function attestCertificate(
  certificateBytes: Buffer,
  allowLocalhost: boolean,
  server?: ServerConfig,
): void {
  const certificate = new X509Certificate(certificateBytes);
  const validFrom = certificate.validFromDate.getTime();
  const validTo = certificate.validToDate.getTime();
  const now = Date.now();
  const lifetime = validTo - validFrom;
  if (
    !Number.isSafeInteger(validFrom) ||
    !Number.isSafeInteger(validTo) ||
    now < validFrom ||
    now >= validTo ||
    lifetime < MIN_CERTIFICATE_LIFETIME_MS ||
    lifetime > MAX_CERTIFICATE_LIFETIME_MS ||
    validTo - now < MIN_REMAINING_VALIDITY_MS ||
    certificate.ca ||
    !matchesServerCertificate(certificate, allowLocalhost, server) ||
    certificate.keyUsage.length !== 1 ||
    certificate.keyUsage[0] !== SERVER_AUTH_OID ||
    !ALLOWED_SIGNATURE_OIDS.has(certificate.signatureAlgorithmOid) ||
    !isAllowedPublicKey(certificate)
  ) {
    fail();
  }
}

function matchesServerCertificate(
  certificate: X509Certificate,
  allowLocalhost: boolean,
  server?: ServerConfig,
): boolean {
  const san = certificate.subjectAltName;
  if (
    (san === 'IP Address:127.0.0.1' ||
      (allowLocalhost &&
        san === 'IP Address:127.0.0.1, DNS:localhost' &&
        certificate.checkHost('localhost', { subject: 'never' }) === 'localhost')) &&
    certificate.checkIP('127.0.0.1') === '127.0.0.1'
  )
    return true;

  if (!server?.webAuthDeployment) return false;
  const { rpId } = server.webAuthDeployment;
  if (san === 'DNS:' + rpId && certificate.checkHost(rpId, { subject: 'never' }) === rpId)
    return true;
  return (
    !!san &&
    san.startsWith('IP Address:') &&
    !san.includes(',') &&
    certificate.checkIP(server.listen.host) !== undefined
  );
}

function isAllowedPublicKey(certificate: X509Certificate): boolean {
  const publicKey = certificate.publicKey;
  const details = publicKey.asymmetricKeyDetails;
  if (publicKey.asymmetricKeyType === 'rsa') {
    return details?.modulusLength === 3_072 || details?.modulusLength === 4_096;
  }
  if (publicKey.asymmetricKeyType === 'ec') {
    return details?.namedCurve === 'prime256v1' || details?.namedCurve === 'secp384r1';
  }
  return false;
}

function fail(): never {
  throw new LocalPilotSyntheticHttpsHostError();
}
