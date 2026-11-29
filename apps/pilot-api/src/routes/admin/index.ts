import type { FastifyInstance } from 'fastify';
import type { RawDocumentProvider } from '@parenting-assistant/providers';
import type { LocalAlphaProviderAdmin } from '../../local-provider-admin.js';

import { registerLocalAlphaCatalogRoutes } from './catalog.js';
import { registerLocalAlphaKnowledgeRoutes } from './knowledge.js';
import { registerLocalAlphaGenerationProviderRoutes } from './providers.js';
import { registerLocalAlphaQualityRoutes } from './quality.js';
import { registerLocalAlphaRuntimeStatusRoutes } from './runtime-status.js';
import type { ValidLocalPilotAppComposition } from '../composition.js';
import { requireConversationWorkspace } from '../conversation-workspace.js';

export function registerLocalAlphaProviderAdminRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  providerAdmin: LocalAlphaProviderAdmin,
  rawDocumentProvider?: RawDocumentProvider,
): void {
  const workspace = requireConversationWorkspace(composition.turns);
  registerLocalAlphaRuntimeStatusRoutes(app, composition, providerAdmin.sidecarEndpoints);
  registerLocalAlphaQualityRoutes(app, composition, providerAdmin, workspace);
  registerLocalAlphaGenerationProviderRoutes(app, composition, providerAdmin);
  registerLocalAlphaCatalogRoutes(app, composition, providerAdmin);
  registerLocalAlphaKnowledgeRoutes(app, composition, providerAdmin, rawDocumentProvider);
}
