import {
  LocalPilotTurnPersistenceError,
  type DeleteLocalPilotConversationInput,
  type GetLocalPilotConversationInput,
  type ListLocalPilotConversationTurnsInput,
  type ListLocalPilotConversationsInput,
  type LocalPilotConversation,
  type LocalPilotTurn,
  type LocalPilotTurnFeedbackState,
  type SetLocalPilotTurnFeedbackInput,
} from '@parenting-assistant/db';
import type {
  LocalRealTextAlphaBoundGenerationProvider,
  LocalRealTextAlphaConversationDetail,
  LocalRealTextAlphaTurnHooks,
  StoreLocalRealTextAlphaFirstInput,
  StoreLocalRealTextAlphaContinuationInput,
  StoredLocalRealTextAlphaTurn,
} from '@parenting-assistant/local-alpha-core';
import { LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY } from '../local-reply-policy.js';
import type { LocalPilotPrincipal } from '../session-codec.js';
import { LOCAL_PILOT_SYNTHETIC_TURN_CORPUS_TEXT } from '../synthetic-admission.js';

import type { LocalPilotTurnRepositoryPort } from './composition.js';

export interface LocalPilotConversationWorkspacePort extends LocalPilotTurnRepositoryPort {
  storeFirst(
    input: StoreLocalRealTextAlphaFirstInput,
    boundProvider: LocalRealTextAlphaBoundGenerationProvider,
    signal?: AbortSignal,
    hooks?: LocalRealTextAlphaTurnHooks,
  ): Promise<StoredLocalRealTextAlphaTurn>;
  storeContinuation(
    input: StoreLocalRealTextAlphaContinuationInput,
    boundProvider: LocalRealTextAlphaBoundGenerationProvider,
    signal?: AbortSignal,
    hooks?: LocalRealTextAlphaTurnHooks,
  ): Promise<StoredLocalRealTextAlphaTurn>;
  listConversations(
    input: ListLocalPilotConversationsInput,
    signal?: AbortSignal,
  ): Promise<readonly LocalPilotConversation[]>;
  getConversation(
    input: GetLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotConversation | undefined>;
  getConversationFirstTurn(
    input: GetLocalPilotConversationInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurn | undefined>;
  getConversationDetail(
    input: ListLocalPilotConversationTurnsInput,
    signal?: AbortSignal,
  ): Promise<LocalRealTextAlphaConversationDetail | undefined>;
  setTurnFeedback(
    input: SetLocalPilotTurnFeedbackInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotTurnFeedbackState | undefined>;
  deleteConversation(
    input: DeleteLocalPilotConversationInput,
    signal?: AbortSignal,
    hooks?: Pick<LocalRealTextAlphaTurnHooks, 'webSessionDigest' | 'assertActive'>,
  ): Promise<boolean>;
}

export function requireConversationWorkspace(
  value: LocalPilotTurnRepositoryPort,
): LocalPilotConversationWorkspacePort {
  const candidate = value as Partial<LocalPilotConversationWorkspacePort>;
  if (
    typeof candidate.storeFirst !== 'function' ||
    typeof candidate.storeContinuation !== 'function' ||
    typeof candidate.listConversations !== 'function' ||
    typeof candidate.getConversation !== 'function' ||
    typeof candidate.getConversationFirstTurn !== 'function' ||
    typeof candidate.getConversationDetail !== 'function' ||
    typeof candidate.setTurnFeedback !== 'function' ||
    typeof candidate.deleteConversation !== 'function'
  ) {
    throw new TypeError('Local conversation workspace composition is invalid');
  }
  return candidate as LocalPilotConversationWorkspacePort;
}

export function assertPulledTurn(
  turn: LocalPilotTurn,
  principal: LocalPilotPrincipal,
  requestId: string,
  syntheticHttps = false,
): void {
  if (
    turn.requestId !== requestId ||
    turn.householdId !== principal.householdId ||
    turn.memberId !== principal.memberId ||
    turn.visibility !== 'member_private' ||
    typeof turn.request !== 'string' ||
    typeof turn.reply !== 'string' ||
    typeof turn.createdAt !== 'string' ||
    (syntheticHttps &&
      (turn.request !== LOCAL_PILOT_SYNTHETIC_TURN_CORPUS_TEXT ||
        turn.reply !== LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY))
  ) {
    throw new LocalPilotTurnPersistenceError();
  }
}
