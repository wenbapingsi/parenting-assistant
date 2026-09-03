import type { FastifyInstance } from 'fastify';

import { LocalRealTextAlphaConversation } from '@parenting-assistant/local-alpha-core';

import {
  buildLocalPilotRealTextAlphaHttpsKernel,
  buildLocalPilotRealTextAlphaKernel,
  type BuildLocalPilotAppOptions,
} from './app.js';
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
): Promise<FastifyInstance> {
  try {
    if (
      !LocalRealTextAlphaConversation.isRuntimeInstance(conversation) ||
      !LocalRealTextAlphaConversation.isBoundTo(conversation, options.runtimeDatabase.turns)
    ) {
      throw new LocalPilotRealTextAlphaAppCompositionError();
    }
    return await buildLocalPilotRealTextAlphaKernel(options, conversation);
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
): Promise<FastifyInstance> {
  try {
    if (
      !LocalRealTextAlphaConversation.isRuntimeInstance(conversation) ||
      !LocalRealTextAlphaConversation.isBoundTo(conversation, options.runtimeDatabase.turns)
    ) {
      throw new LocalPilotRealTextAlphaAppCompositionError();
    }
    return await buildLocalPilotRealTextAlphaHttpsKernel(host, options, conversation);
  } catch (error) {
    if (error instanceof LocalPilotRealTextAlphaAppCompositionError) throw error;
    throw new LocalPilotRealTextAlphaAppCompositionError();
  }
}
