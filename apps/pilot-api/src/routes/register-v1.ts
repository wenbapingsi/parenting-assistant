import type { FastifyInstance } from 'fastify';
import type { OcrProvider, RawDocumentProvider } from '@parenting-assistant/providers';
import type { LocalAlphaProviderAdmin } from '../local-provider-admin.js';
import { registerLocalAlphaProviderAdminRoutes } from './admin/index.js';
import type { ValidLocalPilotAppComposition } from './composition.js';
import { registerLocalAlphaAsq3ReportRoutes } from './asq3-reports.js';
import { registerLocalAlphaBookRoutes } from './books.js';
import { registerLocalAlphaChildGrowthJournalRoutes } from './child-growth-journals.js';
import { registerLocalAlphaChildProfileRoutes } from './child-profile.js';
import { registerReportUploads } from './report-uploads.js';
import { registerClientOcrPreviewRoute } from './client-ocr-preview.js';
import { registerLocalAlphaHealthExamRoutes } from './health-exams.js';
import { registerAdminPrivateReview } from './admin/private-review.js';
import { registerMemberGovernanceRoutes } from './member-governance.js';
import { registerLocalAlphaReviewInboxRoutes } from './review-inbox.js';
import { registerLocalAlphaToyRoutes } from './toys.js';
import { registerWebPasskeys } from './web-passkeys.js';
import { registerLocalAlphaSessionRoutes, registerLocalPilotLoginRoute } from './auth.js';
import {
  registerLocalAlphaConversationWorkspaceRoutes,
  registerLocalPilotPrivateTurnReadRoute,
  registerLocalPilotPrivateTurnWriteRoute,
} from './conversations.js';
import { registerLocalPilotHouseholdRoutes } from './household.js';
import { registerLocalPilotSyntheticReadinessRoute } from './synthetic-readiness.js';

interface RouteOptions {
  syntheticHttps: boolean;
  realTextAlpha: boolean;
  passkeyOrigin: URL;
  quickLoginEnabled: boolean;
  healthAnswersEnabled: boolean;
  providerAdmin?: LocalAlphaProviderAdmin | undefined;
  ocrProvider?: OcrProvider | undefined;
  localOcrFallbackProvider?: OcrProvider | undefined;
  rawDocumentProvider?: RawDocumentProvider | undefined;
}

/** Called after the Web kernel has installed its transport, authorization and error hooks. */
export function registerPilotV1Routes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  {
    syntheticHttps,
    realTextAlpha,
    passkeyOrigin,
    quickLoginEnabled,
    healthAnswersEnabled,
    providerAdmin,
    ocrProvider,
    localOcrFallbackProvider,
    rawDocumentProvider,
  }: RouteOptions,
): void {
  if (syntheticHttps) {
    registerLocalPilotSyntheticReadinessRoute(app);
  }

  if (!composition.webAuthDeployment)
    registerLocalPilotLoginRoute(app, composition, syntheticHttps);

  if (realTextAlpha) {
    registerWebPasskeys(
      app,
      composition.runtimeDatabase,
      passkeyOrigin,
      composition.webAuthDeployment?.rpId,
    );
    registerLocalAlphaSessionRoutes(
      app,
      composition,
      !composition.webAuthDeployment && quickLoginEnabled,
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
    registerClientOcrPreviewRoute(app, composition);
    registerReportUploads(app, composition, providerAdmin);
    registerLocalAlphaAsq3ReportRoutes(
      app,
      composition,
      ocrProvider,
      providerAdmin,
      localOcrFallbackProvider,
      rawDocumentProvider,
    );
    registerLocalAlphaHealthExamRoutes(app, composition);
    registerLocalAlphaToyRoutes(app, composition, composition.runtimeDatabase.toys);
    registerLocalAlphaBookRoutes(app, composition, composition.runtimeDatabase.books);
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
}
