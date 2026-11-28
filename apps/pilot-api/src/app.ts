import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';

import { parseWebAuthDeployment } from '@parenting-assistant/config/web-auth-deployment';
import { LocalPilotRuntimeDatabaseBundle } from '@parenting-assistant/db';
import type { OcrProvider, RawDocumentProvider } from '@parenting-assistant/providers';

import { LocalAlphaProviderAdmin } from './local-provider-admin.js';
import {
  HmacLocalPilotRequestIdDeriver,
  type LocalPilotRequestIdDeriver,
} from './request-id-deriver.js';
import { DbBackedLocalPilotProofConsumer } from './login-proof.js';
import { HmacLocalPilotSessionCodec } from './session-codec.js';
import {
  claimExactLocalPilotHttpsHost,
  claimExactLocalPilotSyntheticHttpsHost,
  isExactLocalPilotTlsSocket,
  type LocalPilotHttpsHost,
  type LocalPilotSyntheticHttpsHost,
} from './synthetic-https-host.js';

import { rewritePilotApiUrl } from './http/api-path.js';
import { PilotApiError, mapError } from './http/errors.js';
import { createRequestLoggingOptions, recordRequestError } from './http/request-logging.js';
import { requireExactTransportBoundary } from './http/transport.js';
import { webRateLimitKey } from './http/session.js';
import { exactPlainDataRecord } from './http/request.js';

import { registerLocalAlphaProviderAdminRoutes } from './routes/admin/index.js';
import type {
  BuildLocalPilotAppOptions,
  LocalPilotTurnRepositoryPort,
  ValidLocalPilotAppComposition,
} from './routes/composition.js';
import { registerLocalAlphaAsq3ReportRoutes } from './routes/asq3-reports.js';
import { registerLocalAlphaBookRoutes } from './routes/books.js';
import { registerLocalAlphaChildGrowthJournalRoutes } from './routes/child-growth-journals.js';
import { registerLocalAlphaChildProfileRoutes } from './routes/child-profile.js';
import {
  publicLocalAsq3OcrProvider,
  publicLocalRawDocumentProvider,
} from './routes/document-providers.js';
import { registerLocalAlphaHealthExamRoutes } from './routes/health-exams.js';
import { registerLocalPilotHealthRoutes } from './routes/health.js';
import { registerAdminPrivateReview } from './routes/admin/private-review.js';
import { registerMemberGovernanceRoutes } from './routes/member-governance.js';
import { registerLocalAlphaReviewInboxRoutes } from './routes/review-inbox.js';
import { registerLocalAlphaToyRoutes } from './routes/toys.js';
import { isPasskeyHost, registerWebPasskeys, resolveWebSession } from './routes/web-passkeys.js';
import { registerLocalAlphaSessionRoutes, registerLocalPilotLoginRoute } from './routes/auth.js';
import {
  registerLocalAlphaConversationWorkspaceRoutes,
  registerLocalPilotPrivateTurnReadRoute,
  registerLocalPilotPrivateTurnWriteRoute,
} from './routes/conversations.js';
import { registerLocalPilotHouseholdRoutes } from './routes/household.js';
import { registerLocalPilotSyntheticReadinessRoute } from './routes/synthetic-readiness.js';

export type { BuildLocalPilotAppOptions, LocalPilotTurnRepositoryPort };

type LocalPilotAppMode =
  'unlistened' | 'synthetic_https' | 'real_text_alpha_unlistened' | 'real_text_alpha_https';

export async function buildLocalPilotApp(
  options: BuildLocalPilotAppOptions,
): Promise<FastifyInstance> {
  const app = Fastify({
    ...createRequestLoggingOptions(),
    rewriteUrl: rewritePilotApiUrl,
    ajv: { customOptions: { removeAdditional: false } },
    requestTimeout: 15_000,
    bodyLimit: 17 * 1_024,
    trustProxy: false,
    exposeHeadRoutes: false,
  });
  return await registerLocalPilotApp(app, options, 'unlistened');
}

/**
 * Internal application kernel used only by the reviewed real-text Alpha root.
 * The Alpha wrapper must brand-check that `turns` wraps this same runtime
 * database before calling this function. Keeping that check in the separate
 * Alpha module prevents the synthetic runtime from importing provider code.
 */
export async function buildLocalPilotRealTextAlphaKernel(
  options: BuildLocalPilotAppOptions,
  turns: LocalPilotTurnRepositoryPort,
  providerAdmin?: LocalAlphaProviderAdmin,
  ocrProvider?: OcrProvider,
  localOcrFallbackProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
  healthAnswersEnabled = false,
): Promise<FastifyInstance> {
  const app = Fastify({
    ...createRequestLoggingOptions(),
    rewriteUrl: rewritePilotApiUrl,
    ajv: { customOptions: { removeAdditional: false } },
    requestTimeout: 15_000,
    bodyLimit: 17 * 1_024,
    trustProxy: false,
    exposeHeadRoutes: false,
  });
  return await registerLocalPilotApp(
    app,
    options,
    'real_text_alpha_unlistened',
    turns,
    providerAdmin,
    false,
    ocrProvider,
    localOcrFallbackProvider,
    rawDocumentProvider,
    healthAnswersEnabled,
  );
}

/** Registers the Alpha routes onto a TLS host that has not been claimed. */
export async function buildLocalPilotRealTextAlphaHttpsKernel(
  host: LocalPilotHttpsHost,
  options: BuildLocalPilotAppOptions,
  turns: LocalPilotTurnRepositoryPort,
  providerAdmin?: LocalAlphaProviderAdmin,
  quickLoginEnabled = false,
  ocrProvider?: OcrProvider,
  localOcrFallbackProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
  healthAnswersEnabled = false,
): Promise<FastifyInstance> {
  const app = claimExactLocalPilotHttpsHost(host);
  if (app === undefined) throw new TypeError('Local pilot real-text Alpha HTTPS host is invalid');
  return await registerLocalPilotApp(
    app,
    options,
    'real_text_alpha_https',
    turns,
    providerAdmin,
    quickLoginEnabled,
    ocrProvider,
    localOcrFallbackProvider,
    rawDocumentProvider,
    healthAnswersEnabled,
  );
}

/** Composes routes only onto the one-shot exact TLS host created from the active bundle. */
export async function buildLocalPilotSyntheticHttpsApp(
  host: LocalPilotSyntheticHttpsHost,
  options: BuildLocalPilotAppOptions,
): Promise<FastifyInstance> {
  const app = claimExactLocalPilotSyntheticHttpsHost(host);
  if (app === undefined) {
    throw new TypeError('Local pilot synthetic HTTPS host is invalid');
  }
  return await registerLocalPilotApp(app, options, 'synthetic_https');
}

async function registerLocalPilotApp(
  app: FastifyInstance,
  options: BuildLocalPilotAppOptions,
  mode: LocalPilotAppMode,
  turnHandler?: LocalPilotTurnRepositoryPort,
  providerAdmin?: LocalAlphaProviderAdmin,
  quickLoginEnabled = false,
  ocrProvider?: OcrProvider,
  localOcrFallbackProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
  healthAnswersEnabled = false,
): Promise<FastifyInstance> {
  const composition = validComposition(options, turnHandler);
  const deployment = composition.webAuthDeployment;
  if (deployment && mode !== 'real_text_alpha_https') {
    throw new TypeError('A configured Web origin requires the real-text HTTPS kernel');
  }
  const syntheticHttps = mode === 'synthetic_https';
  const realTextAlpha = mode === 'real_text_alpha_unlistened' || mode === 'real_text_alpha_https';
  if (
    typeof quickLoginEnabled !== 'boolean' ||
    typeof healthAnswersEnabled !== 'boolean' ||
    (quickLoginEnabled && mode !== 'real_text_alpha_https')
  ) {
    throw new TypeError('Local quick login composition is invalid');
  }
  if (
    providerAdmin !== undefined &&
    (!realTextAlpha || !LocalAlphaProviderAdmin.isRuntimeInstance(providerAdmin))
  ) {
    throw new TypeError('Local provider administration composition is invalid');
  }
  if (ocrProvider !== undefined && (!realTextAlpha || !isOcrProvider(ocrProvider))) {
    throw new TypeError('Local OCR composition is invalid');
  }
  if (
    localOcrFallbackProvider !== undefined &&
    (!realTextAlpha ||
      !isOcrProvider(localOcrFallbackProvider) ||
      localOcrFallbackProvider.capabilities.execution !== 'local' ||
      localOcrFallbackProvider.capabilities.sourceLeavesDevice)
  ) {
    throw new TypeError('Local OCR fallback composition is invalid');
  }
  if (
    rawDocumentProvider !== undefined &&
    (!realTextAlpha || !isLocalRawDocumentProvider(rawDocumentProvider))
  ) {
    throw new TypeError('Local raw document composition is invalid');
  }
  const listenedHttps = syntheticHttps || mode === 'real_text_alpha_https';
  const listenerOrigin = new URL(composition.audience);
  const passkeyOrigin = new URL(deployment?.origin ?? 'https://localhost:' + listenerOrigin.port);
  // The socket port belongs to the listener, independent of the public HTTPS port.
  const expectedPort = Number(listenerOrigin.port || 443);

  let compositionDisposed = false;
  const disposeComposition = async () => {
    if (compositionDisposed) return;
    compositionDisposed = true;
    let failed = false;
    try {
      await providerAdmin?.close();
    } catch {
      failed = true;
    }
    try {
      composition.proofConsumer.dispose();
    } catch {
      failed = true;
    }
    try {
      composition.requestIdDeriver.dispose();
    } catch {
      failed = true;
    }
    try {
      composition.sessionCodec.dispose?.();
    } catch {
      failed = true;
    }
    try {
      await composition.runtimeDatabase?.dispose();
    } catch {
      failed = true;
    }
    if (failed) throw new Error('Local pilot composition disposal failed');
  };
  app.addHook('onClose', async () => {
    try {
      await disposeComposition();
    } catch {
      throw new Error('Local pilot composition disposal failed');
    }
  });
  try {
    await app.register(helmet, { global: true });
    await app.register(rateLimit, {
      global: true,
      max: 60,
      timeWindow: '1 minute',
      keyGenerator: webRateLimitKey,
      errorResponseBuilder: () => new PilotApiError(429, 'rate_limited', 'Request rejected'),
    });
  } catch (error) {
    try {
      await app.close();
    } catch {
      try {
        await disposeComposition();
      } catch {
        // The original fixed plugin-registration failure remains authoritative.
      }
    }
    throw error;
  }
  app.addHook('onRequest', async (request) => {
    if (listenedHttps && !isExactLocalPilotTlsSocket(request.raw.socket, expectedPort)) {
      throw new PilotApiError(403, 'forbidden', 'Request forbidden');
    }
    const usesPasskeys = realTextAlpha && isPasskeyHost(request, passkeyOrigin.host);
    const acceptedOrigin =
      deployment || usesPasskeys ? passkeyOrigin.origin : listenerOrigin.origin;
    requireExactTransportBoundary(
      request,
      acceptedOrigin.slice('https://'.length),
      acceptedOrigin,
      mode === 'real_text_alpha_https',
      deployment !== undefined,
    );
    if (usesPasskeys) {
      if (
        request.routeOptions.url === '/pilot/v1/auth/sessions' ||
        request.routeOptions.url === '/pilot/v1/auth/local-identity-sessions'
      ) {
        throw new PilotApiError(404, 'not_found', 'Resource not found');
      }
      await resolveWebSession(request, composition.runtimeDatabase, passkeyOrigin);
    }
  });
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('cache-control', 'no-store');
    reply.header('pragma', 'no-cache');
    return payload;
  });

  app.setErrorHandler(async (error, request, reply) => {
    const mapped = mapError(error);
    recordRequestError(reply, mapped.payload.code);
    return reply.status(mapped.statusCode).send({ ...mapped.payload, requestId: request.id });
  });

  if (syntheticHttps) {
    registerLocalPilotSyntheticReadinessRoute(app);
  }

  if (!deployment) registerLocalPilotLoginRoute(app, composition, syntheticHttps);

  if (realTextAlpha) {
    registerWebPasskeys(app, composition.runtimeDatabase, passkeyOrigin, deployment?.rpId);
    registerLocalAlphaSessionRoutes(
      app,
      composition,
      !deployment && quickLoginEnabled,
      healthAnswersEnabled,
      passkeyOrigin,
    );

    if (providerAdmin !== undefined) {
      registerLocalAlphaProviderAdminRoutes(app, composition, providerAdmin, rawDocumentProvider);
      registerLocalAlphaConversationWorkspaceRoutes(app, composition, providerAdmin);
    }
    registerMemberGovernanceRoutes(app, composition);
    registerAdminPrivateReview(app, composition);
    registerLocalAlphaReviewInboxRoutes(app, composition, providerAdmin);
    registerLocalAlphaChildProfileRoutes(app, composition);
    registerLocalAlphaChildGrowthJournalRoutes(app, composition);
    registerLocalAlphaAsq3ReportRoutes(
      app,
      composition,
      ocrProvider,
      providerAdmin,
      localOcrFallbackProvider,
      rawDocumentProvider,
    );
    registerLocalAlphaHealthExamRoutes(app, composition);
    registerLocalAlphaToyAndBookRoutes(app, composition);
  }

  registerLocalPilotPrivateTurnWriteRoute(
    app,
    composition,
    syntheticHttps,
    realTextAlpha,
    providerAdmin,
  );

  registerLocalPilotHouseholdRoutes(app, composition, syntheticHttps);

  registerLocalPilotPrivateTurnReadRoute(app, composition, syntheticHttps);
  registerLocalPilotHealthRoutes(app, composition.runtimeDatabase);

  app.setNotFoundHandler(async (request, reply) => {
    return reply.status(404).send({
      code: 'not_found',
      message: 'Resource not found',
      requestId: request.id,
    });
  });
  return app;
}

function registerLocalAlphaToyAndBookRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  const toys = composition.runtimeDatabase.toys;
  const books = composition.runtimeDatabase.books;
  registerLocalAlphaToyRoutes(app, composition, toys);
  registerLocalAlphaBookRoutes(app, composition, books);
}

function validComposition(
  options: BuildLocalPilotAppOptions,
  turnHandler?: LocalPilotTurnRepositoryPort,
): ValidLocalPilotAppComposition {
  const candidate = exactPlainDataRecord(options, [
    'audience',
    'proofConsumer',
    'sessionCodec',
    'requestIdDeriver',
    'runtimeDatabase',
    'webAuthDeployment',
  ]);
  if (
    !Object.hasOwn(candidate, 'audience') ||
    !Object.hasOwn(candidate, 'proofConsumer') ||
    !Object.hasOwn(candidate, 'sessionCodec') ||
    !Object.hasOwn(candidate, 'requestIdDeriver') ||
    !Object.hasOwn(candidate, 'runtimeDatabase')
  ) {
    throw new TypeError('Local pilot API composition is invalid');
  }
  let webAuthDeployment;
  if (Object.hasOwn(candidate, 'webAuthDeployment')) {
    const site = exactPlainDataRecord(candidate['webAuthDeployment'], ['origin', 'rpId']);
    if (typeof site['origin'] !== 'string' || typeof site['rpId'] !== 'string') {
      throw new TypeError('Invalid configured Web origin');
    }
    webAuthDeployment = parseWebAuthDeployment(site['origin'], site['rpId']);
    if (!webAuthDeployment) throw new TypeError('Invalid configured Web origin');
  }
  const audience = candidate['audience'];
  const proofConsumer = candidate['proofConsumer'];
  const sessionCodec = candidate['sessionCodec'];
  const requestIdDeriver = candidate['requestIdDeriver'];
  const runtimeDatabase = candidate['runtimeDatabase'];
  if (
    typeof audience !== 'string' ||
    !isAudience(audience) ||
    !isExactProofConsumer(proofConsumer) ||
    !isExactRequestIdDeriver(requestIdDeriver) ||
    !HmacLocalPilotSessionCodec.isRuntimeInstance(sessionCodec) ||
    !LocalPilotRuntimeDatabaseBundle.isRuntimeInstance(runtimeDatabase) ||
    !DbBackedLocalPilotProofConsumer.isBoundToRuntimeDatabase(proofConsumer, runtimeDatabase)
  ) {
    throw new TypeError('Local pilot API composition is invalid');
  }
  const turns = turnHandler ?? runtimeDatabase.turns;
  if (!isTurnRepositoryPort(turns)) {
    throw new TypeError('Local pilot API composition is invalid');
  }
  return Object.freeze({
    audience,
    proofConsumer,
    sessionCodec,
    requestIdDeriver,
    runtimeDatabase,
    ...(webAuthDeployment && { webAuthDeployment }),
    turns,
  });
}

function isTurnRepositoryPort(value: unknown): value is LocalPilotTurnRepositoryPort {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as LocalPilotTurnRepositoryPort).store === 'function' &&
    typeof (value as LocalPilotTurnRepositoryPort).findExact === 'function'
  );
}

function isOcrProvider(value: unknown): value is OcrProvider {
  try {
    if (typeof value !== 'object' || value === null) return false;
    const provider = value as Partial<OcrProvider>;
    const capabilities = provider.capabilities;
    if (
      typeof provider.provider !== 'string' ||
      !/^[a-z][a-z0-9-]{1,63}$/u.test(provider.provider) ||
      typeof provider.approvedForSensitiveData !== 'boolean' ||
      typeof provider.recognize !== 'function' ||
      typeof capabilities !== 'object' ||
      capabilities === null ||
      (capabilities.execution !== 'local' && capabilities.execution !== 'cloud') ||
      !Array.isArray(capabilities.supportedMimeTypes) ||
      capabilities.supportedMimeTypes.some(
        (mimeType) =>
          mimeType !== 'application/pdf' &&
          mimeType !== 'image/jpeg' &&
          mimeType !== 'image/png' &&
          mimeType !== 'image/bmp',
      ) ||
      !Number.isSafeInteger(capabilities.maxInputBytes) ||
      capabilities.maxInputBytes < 1 ||
      capabilities.maxInputBytes > 100 * 1_024 * 1_024 ||
      !Number.isSafeInteger(capabilities.maxPages) ||
      capabilities.maxPages < 1 ||
      capabilities.maxPages > 1_000 ||
      (capabilities.coordinateSpace !== 'normalized-top-left' &&
        capabilities.coordinateSpace !== 'pixel-top-left') ||
      typeof capabilities.requiresCredentials !== 'boolean' ||
      typeof capabilities.sourceLeavesDevice !== 'boolean' ||
      (capabilities.execution === 'local' && capabilities.sourceLeavesDevice) ||
      (capabilities.execution === 'cloud' && !capabilities.sourceLeavesDevice) ||
      (capabilities.pdfRasterDpi !== undefined &&
        (!Number.isSafeInteger(capabilities.pdfRasterDpi) ||
          capabilities.pdfRasterDpi < 72 ||
          capabilities.pdfRasterDpi > 600))
    ) {
      return false;
    }
    publicLocalAsq3OcrProvider(provider as OcrProvider);
    return true;
  } catch {
    return false;
  }
}

function isLocalRawDocumentProvider(value: unknown): value is RawDocumentProvider {
  try {
    if (typeof value !== 'object' || value === null) return false;
    const provider = value as Partial<RawDocumentProvider>;
    const capabilities = provider.capabilities;
    if (
      typeof provider.provider !== 'string' ||
      !/^[a-z][a-z0-9-]{1,63}$/u.test(provider.provider) ||
      typeof provider.approvedForSensitiveData !== 'boolean' ||
      typeof provider.parse !== 'function' ||
      typeof capabilities !== 'object' ||
      capabilities === null ||
      capabilities.execution !== 'local' ||
      !Array.isArray(capabilities.supportedMimeTypes) ||
      capabilities.supportedMimeTypes.length < 1 ||
      capabilities.supportedMimeTypes.some(
        (mimeType) =>
          mimeType !== 'application/pdf' && mimeType !== 'image/jpeg' && mimeType !== 'image/png',
      ) ||
      !Number.isSafeInteger(capabilities.maxInputBytes) ||
      capabilities.maxInputBytes < 1 ||
      capabilities.maxInputBytes > 100 * 1_024 * 1_024 ||
      !Number.isSafeInteger(capabilities.maxPages) ||
      capabilities.maxPages < 1 ||
      capabilities.maxPages > 1_000 ||
      capabilities.coordinateSpace !== 'normalized-top-left' ||
      capabilities.requiresCredentials ||
      capabilities.sourceLeavesDevice
    ) {
      return false;
    }
    publicLocalRawDocumentProvider(provider as RawDocumentProvider);
    return true;
  } catch {
    return false;
  }
}

function isAudience(value: string): boolean {
  if (typeof value !== 'string' || !/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/u.test(value)) {
    return false;
  }
  const port = Number(value.slice(value.lastIndexOf(':') + 1));
  return Number.isSafeInteger(port) && port <= 65_535;
}

function isExactProofConsumer(value: unknown): value is DbBackedLocalPilotProofConsumer {
  return DbBackedLocalPilotProofConsumer.isRuntimeInstance(value);
}

function isExactRequestIdDeriver(value: unknown): value is LocalPilotRequestIdDeriver {
  return HmacLocalPilotRequestIdDeriver.isRuntimeInstance(value);
}
