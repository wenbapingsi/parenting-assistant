import type { FastifyInstance } from 'fastify';

import { LocalRealTextAlphaConversation } from '@parenting-assistant/local-alpha-core';

import {
  buildLocalPilotRealTextAlphaHttpsKernel,
  buildLocalPilotRealTextAlphaKernel,
  type BuildLocalPilotAppOptions,
} from './app.js';
import { LocalAlphaProviderAdmin } from './local-provider-admin.js';
import { registerLocalPilotRealTextAlphaWeb } from './real-text-alpha-web.js';
import type { LocalPilotHttpsHost } from './synthetic-https-host.js';

export class LocalPilotRealTextAlphaAppCompositionError extends Error {
  readonly code = 'LOCAL_PILOT_REAL_TEXT_ALPHA_APP_COMPOSITION_FAILED';

  constructor() {
    super('Local pilot real-text Alpha application composition failed');
    this.name = 'LocalPilotRealTextAlphaAppCompositionError';
  }
}

/**
 * Admits the provider-backed handler only when it wraps the exact turn
 * repository owned by the authenticated runtime database bundle. This keeps
 * proof consumption, principal scope, encrypted persistence and generation on
 * one authority root.
 */
export async function buildLocalPilotRealTextAlphaApp(
  options: BuildLocalPilotAppOptions,
  conversation: LocalRealTextAlphaConversation,
  providerAdmin?: LocalAlphaProviderAdmin,
): Promise<FastifyInstance> {
  try {
    if (
      !LocalRealTextAlphaConversation.isRuntimeInstance(conversation) ||
      !LocalRealTextAlphaConversation.isBoundTo(conversation, options.runtimeDatabase.turns) ||
      !LocalRealTextAlphaConversation.isBoundToChildProfiles(
        conversation,
        options.runtimeDatabase.childProfiles,
      ) ||
      (providerAdmin !== undefined &&
        (!LocalAlphaProviderAdmin.isRuntimeInstance(providerAdmin) ||
          !LocalRealTextAlphaConversation.isBoundToGenerationProvider(conversation, providerAdmin)))
    ) {
      throw new LocalPilotRealTextAlphaAppCompositionError();
    }
    return await buildLocalPilotRealTextAlphaKernel(options, conversation, providerAdmin);
  } catch (error) {
    if (error instanceof LocalPilotRealTextAlphaAppCompositionError) throw error;
    throw new LocalPilotRealTextAlphaAppCompositionError();
  }
}

/** Same binding proof as above, registered onto the reviewed TLS host. */
export async function buildLocalPilotRealTextAlphaHttpsApp(
  host: LocalPilotHttpsHost,
  options: BuildLocalPilotAppOptions,
  conversation: LocalRealTextAlphaConversation,
  providerAdmin?: LocalAlphaProviderAdmin,
  quickLoginEnabled = false,
): Promise<FastifyInstance> {
  let app: FastifyInstance | undefined;
  try {
    if (
      !LocalRealTextAlphaConversation.isRuntimeInstance(conversation) ||
      !LocalRealTextAlphaConversation.isBoundTo(conversation, options.runtimeDatabase.turns) ||
      !LocalRealTextAlphaConversation.isBoundToChildProfiles(
        conversation,
        options.runtimeDatabase.childProfiles,
      ) ||
      (providerAdmin !== undefined &&
        (!LocalAlphaProviderAdmin.isRuntimeInstance(providerAdmin) ||
          !LocalRealTextAlphaConversation.isBoundToGenerationProvider(
            conversation,
            providerAdmin,
          ))) ||
      typeof quickLoginEnabled !== 'boolean'
    ) {
      throw new LocalPilotRealTextAlphaAppCompositionError();
    }
    app = await buildLocalPilotRealTextAlphaHttpsKernel(
      host,
      options,
      conversation,
      providerAdmin,
      quickLoginEnabled,
    );
    await registerLocalPilotRealTextAlphaWeb(app);
    return app;
  } catch (error) {
    await closeAfterCompositionFailure(app);
    if (error instanceof LocalPilotRealTextAlphaAppCompositionError) throw error;
    throw new LocalPilotRealTextAlphaAppCompositionError();
  }
}

async function closeAfterCompositionFailure(app: FastifyInstance | undefined): Promise<void> {
  try {
    await app?.close();
  } catch {
    // Preserve the fixed composition failure.
  }
}
