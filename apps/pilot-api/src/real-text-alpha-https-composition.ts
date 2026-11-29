import type { FastifyInstance } from 'fastify';

import {
  assertLocalRealTextAlphaConfiguration,
  parseKnowledgeWebReadDeployment,
  parseReportBlobReadDeployment,
  parseServerConfig,
  assertServerDatabaseUrl,
  isLocalRealTextPilotSecretFiles,
  LOCAL_REAL_TEXT_ALPHA_PRINCIPALS,
  type LocalRealTextPilotSecretFiles,
  type RuntimeConfig,
} from '@parenting-assistant/config';
import {
  createLocalPilotRuntimeDatabaseBundle,
  LocalPilotRuntimeDatabaseBundle,
  NodeAes256GcmKeyringFieldProtector,
} from '@parenting-assistant/db';
import { LocalFsBlobStore, ReportSourceBlobReader } from '@parenting-assistant/db/blob-store';
import {
  readReportUploadSettings,
  separateUploadRoot,
} from '@parenting-assistant/config/report-upload-settings';
import { ReportUploadGateway } from '@parenting-assistant/db/report-upload-transport';
import { UnixReportObjectWriter } from '@parenting-assistant/db/report-object-socket';
import {
  createOpenAIAlphaConversationFromConfig,
  LocalRealTextAlphaConversation,
} from '@parenting-assistant/local-alpha-core';
import type { SidecarEndpoints } from '@parenting-assistant/config/sidecar-endpoints';
import { DoclingRawDocumentProvider } from '@parenting-assistant/providers';

import {
  SameHostRedeploymentError,
  verifySameHostRedeploymentBinding,
} from './same-host-redeployment.js';
import { createWebRateLimitCounter } from './http/shared-rate-limit.js';
import { createPilotFieldProtector } from './field-protector-composition.js';
import { DbBackedLocalPilotProofConsumer, HmacLocalPilotLoginProofCodec } from './login-proof.js';
import {
  createLocalPilotLocalReplyPolicy,
  LocalPilotLocalReplyPolicy,
} from './local-reply-policy.js';
import { LocalAlphaProviderAdmin } from './local-provider-admin.js';
import { createUnixKnowledgeWebReader } from './knowledge-web-read-socket.js';
import { openLocalAlphaKnowledgeSourceCatalog } from './local-knowledge-source-catalog.js';
import { openLocalAlphaProviderVault } from './local-provider-vault.js';
import { buildLocalPilotRealTextAlphaHttpsApp } from './real-text-alpha-app.js';
import { createLocalRealTextAlphaOcrProvider } from './local-ocr-provider.js';
import { HmacLocalPilotRequestIdDeriver } from './request-id-deriver.js';
import { HmacLocalPilotSessionCodec } from './session-codec.js';
import {
  createExactLocalPilotHttpsHost,
  type LocalPilotHttpsHost,
} from './synthetic-https-host.js';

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
 * Composes authenticated loopback HTTPS with the exact PAF2 PostgreSQL
 * repository. The normal browser profile opens a separate local provider vault
 * and resolves its selected provider per request; the legacy environment-bound
 * OpenAI mode remains available for compatibility.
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
  let providerAdmin: LocalAlphaProviderAdmin | undefined;

  try {
    assertLocalRealTextAlphaConfiguration(options.config);
    await verifySameHostRedeploymentBinding(options.config, secrets);
    const server = parseServerConfig(options.config);
    const { webAuthDeployment, coordinates, deployment } = server;
    // Only the development proof/HMAC flow uses this audience. Formal Web sessions
    // are bound to the configured public origin by the passkey repository.
    const developmentAudience = `https://127.0.0.1:${server.listen.port}`;
    let databaseUrl: string;
    let replyPolicy: LocalPilotLocalReplyPolicy;
    try {
      databaseUrl = options.config.PA_DATABASE_URL ?? secrets.databaseUrl;
      if (databaseUrl !== options.config.DATABASE_URL) fail();
      assertServerDatabaseUrl(databaseUrl, server);
      host = createExactLocalPilotHttpsHost(secrets, server);
      replyPolicy = createLocalPilotLocalReplyPolicy();
      if (!LocalPilotLocalReplyPolicy.isRuntimeInstance(replyPolicy)) fail();

      fieldProtector = createPilotFieldProtector(secrets.paf2Keyring);
      proofCodec = new HmacLocalPilotLoginProofCodec({ signingKey: secrets.proofSigningKey });
      sessionCodec = new HmacLocalPilotSessionCodec({
        signingKey: secrets.sessionSigningKey,
        audience: developmentAudience,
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

    const blobDeployment = parseReportBlobReadDeployment(options.config);
    const reportSourceBlobReader = blobDeployment
      ? new ReportSourceBlobReader([
          {
            householdId: LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId,
            store: await LocalFsBlobStore.open(blobDeployment.root, {
              backendId: blobDeployment.backendId,
              namespaceId: blobDeployment.namespaceId,
            }),
          },
        ])
      : undefined;
    const reportSourceObjectWriter = blobDeployment?.socketPath
      ? await UnixReportObjectWriter.connect({
          socketPath: blobDeployment.socketPath,
          root: blobDeployment.root,
          householdId: LOCAL_REAL_TEXT_ALPHA_PRINCIPALS.householdId,
          backendId: blobDeployment.backendId,
          namespaceId: blobDeployment.namespaceId,
          fieldProtector,
          databaseHost: deployment.host,
          databasePort: deployment.port,
          databaseName: deployment.databaseName,
          schemaName: coordinates.schemaName,
        })
      : undefined;
    const uploadSettings = options.config.PA_REPORT_UPLOAD_CONFIG
      ? await readReportUploadSettings(options.config.PA_REPORT_UPLOAD_CONFIG)
      : undefined;
    if (uploadSettings) {
      if (
        !blobDeployment?.socketPath ||
        uploadSettings.namespaceId !== blobDeployment.namespaceId ||
        uploadSettings.webOrigin !== server.publicOrigin
      )
        fail();
      separateUploadRoot(uploadSettings.root, [
        blobDeployment.root,
        options.config.PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT,
      ]);
    }
    runtimeDatabase = await createLocalPilotRuntimeDatabaseBundle({
      ...(uploadSettings && {
        reportUploadGateway: await ReportUploadGateway.open(uploadSettings),
      }),
      ...(reportSourceObjectWriter && { reportSourceObjectWriter }),
      ...(reportSourceBlobReader && { reportSourceBlobReader }),
      databaseUrl,
      coordinates,
      deployment,
      fieldProtector,
      replyPolicy,
    });
    if (!LocalPilotRuntimeDatabaseBundle.isRuntimeInstance(runtimeDatabase)) fail();
    proofConsumer = new DbBackedLocalPilotProofConsumer({ codec: proofCodec, runtimeDatabase });
    if (!DbBackedLocalPilotProofConsumer.isRuntimeInstance(proofConsumer)) fail();

    const ocrProvider = createLocalRealTextAlphaOcrProvider(options.config);
    const providerComposition =
      options.config.GENERATION_PROVIDER === 'local_admin'
        ? await createProviderAdminConversation(
            runtimeDatabase,
            `${options.config.PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT}-provider-vault`,
            `${options.config.PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT}-knowledge-catalog`,
            options.config.PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED,
            parseKnowledgeWebReadDeployment(options.config),
            options.config.PA_REDEPLOYMENT_BINDING !== undefined,
            ocrProvider?.capabilities.execution ?? null,
            server.sidecarEndpoints,
          )
        : Object.freeze({
            conversation: createOpenAIAlphaConversationFromConfig({
              turns: runtimeDatabase.turns,
              childProfiles: runtimeDatabase.childProfiles,
              asq3Reports: runtimeDatabase.asq3Reports,
              healthExams: runtimeDatabase.healthExams,
              toys: runtimeDatabase.toys,
              books: runtimeDatabase.books,
              growthJournals: runtimeDatabase.childGrowthJournals,
              config: options.config,
            }),
            providerAdmin: undefined,
          });
    providerAdmin = providerComposition.providerAdmin;
    const localOcrFallbackProvider =
      ocrProvider?.capabilities.execution === 'local' ? ocrProvider : undefined;
    const app = await buildLocalPilotRealTextAlphaHttpsApp(
      host,
      {
        audience: developmentAudience,
        ...(webAuthDeployment && { webAuthDeployment }),
        ...(server.conversationStreamingEnabled && { conversationStreamingEnabled: true }),
        ...(server.webRateLimitStore === 'postgres' && {
          webRateLimitCounter: createWebRateLimitCounter(
            server.publicOrigin,
            fieldProtector,
            runtimeDatabase.consumeWebRateLimit.bind(runtimeDatabase),
          ),
        }),
        proofConsumer,
        sessionCodec,
        requestIdDeriver,
        runtimeDatabase,
      },
      providerComposition.conversation,
      providerAdmin,
      options.config.PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN,
      ocrProvider,
      localOcrFallbackProvider,
      new DoclingRawDocumentProvider({
        endpoint: server.sidecarEndpoints.docling + '/v1/convert/file',
      }),
      options.config.PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED,
    );

    host = undefined;
    fieldProtector = undefined;
    proofCodec = undefined;
    proofConsumer = undefined;
    sessionCodec = undefined;
    requestIdDeriver = undefined;
    runtimeDatabase = undefined;
    providerAdmin = undefined;
    return app;
  } catch (error) {
    await disposePartial({
      host,
      fieldProtector,
      proofCodec,
      proofConsumer,
      sessionCodec,
      requestIdDeriver,
      runtimeDatabase,
      providerAdmin,
    });
    if (error instanceof SameHostRedeploymentError) throw error;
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
  providerAdmin: LocalAlphaProviderAdmin | undefined;
}): Promise<void> {
  try {
    await input.providerAdmin?.close();
  } catch {
    // Continue clearing independently owned capabilities.
  }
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

async function createProviderAdminConversation(
  runtimeDatabase: LocalPilotRuntimeDatabaseBundle,
  vaultRoot: string,
  knowledgeCatalogRoot: string,
  healthAnswersEnabled: boolean,
  binding: ReturnType<typeof parseKnowledgeWebReadDeployment>,
  existingOnly: boolean,
  baseOcrExecution: 'local' | 'cloud' | null,
  sidecarEndpoints: SidecarEndpoints,
): Promise<
  Readonly<{
    conversation: LocalRealTextAlphaConversation;
    providerAdmin: LocalAlphaProviderAdmin;
  }>
> {
  const vault = await openLocalAlphaProviderVault({ root: vaultRoot }, existingOnly);
  let knowledgeCatalog:
    Awaited<ReturnType<typeof openLocalAlphaKnowledgeSourceCatalog>> | undefined;
  let providerAdmin: LocalAlphaProviderAdmin | undefined;
  try {
    const reader = binding && createUnixKnowledgeWebReader(binding);
    if (!reader)
      knowledgeCatalog = await openLocalAlphaKnowledgeSourceCatalog(
        { root: knowledgeCatalogRoot },
        existingOnly,
      );
    providerAdmin = new LocalAlphaProviderAdmin(
      vault,
      knowledgeCatalog,
      reader,
      baseOcrExecution,
      sidecarEndpoints,
    );
    const conversation = new LocalRealTextAlphaConversation({
      turns: runtimeDatabase.turns,
      childProfiles: runtimeDatabase.childProfiles,
      asq3Reports: runtimeDatabase.asq3Reports,
      healthExams: runtimeDatabase.healthExams,
      toys: runtimeDatabase.toys,
      books: runtimeDatabase.books,
      growthJournals: runtimeDatabase.childGrowthJournals,
      generationProvider: providerAdmin,
      knowledgeProvider: providerAdmin,
      healthAnswersEnabled,
      includeRecentProviderContext: false,
    });
    return Object.freeze({ conversation, providerAdmin });
  } catch (error) {
    if (providerAdmin !== undefined) await providerAdmin.close().catch(() => undefined);
    else {
      vault.dispose();
      knowledgeCatalog?.dispose();
    }
    throw error;
  }
}

function fail(): never {
  throw new LocalPilotRealTextAlphaHttpsCompositionError();
}
