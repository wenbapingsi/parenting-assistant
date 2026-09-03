import {
  LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
  type LocalPilotTurnReplyPolicy,
} from '@parenting-assistant/db';
import { evaluateSafety, type SafetyEvaluationResult } from '@parenting-assistant/safety';

export const LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY =
  '这条文字已仅保存在本地。当前试点未接入生成模型，暂不提供普通内容回答。';
const MAX_REPLY_BYTES = 16_320;

/**
 * Code-owned local-only reply policy for the standalone pilot.
 *
 * The database repository calls this object only after locking active
 * household/member authority. It exposes no provider, channel, network,
 * filesystem, queue, database, principal, or secret capability.
 */
export function createLocalPilotLocalReplyPolicy(): LocalPilotLocalReplyPolicy {
  return new LocalPilotLocalReplyPolicy();
}

/** Exact, code-owned policy admitted by the unlistened pilot composition. */
export class LocalPilotLocalReplyPolicy implements LocalPilotTurnReplyPolicy {
  readonly #brand = true;
  readonly purpose = LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE;

  constructor() {
    Object.freeze(this);
  }

  async evaluate(input: Readonly<{ request: string; signal?: AbortSignal }>): Promise<string> {
    input.signal?.throwIfAborted();
    const evaluation = await evaluateSafety(
      { text: input.request },
      { healthAnswersEnabled: false },
    );
    input.signal?.throwIfAborted();
    return localPilotReplyForSafety(evaluation);
  }

  static isRuntimeInstance(value: unknown): value is LocalPilotLocalReplyPolicy {
    try {
      return (
        typeof value === 'object' &&
        value !== null &&
        Object.getPrototypeOf(value) === LocalPilotLocalReplyPolicy.prototype &&
        #brand in value &&
        value.#brand === true &&
        Object.isFrozen(value)
      );
    } catch {
      return false;
    }
  }
}

export function localPilotReplyForSafety(evaluation: SafetyEvaluationResult): string {
  if (evaluation.route === 'continue') {
    if (evaluation.response !== undefined) throw new LocalPilotReplyPolicyError();
    return LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY;
  }
  const response = evaluation.response;
  if (
    response === undefined ||
    response.route !== evaluation.route ||
    typeof response.text !== 'string' ||
    Buffer.byteLength(response.text, 'utf8') < 1 ||
    Buffer.byteLength(response.text, 'utf8') > MAX_REPLY_BYTES
  ) {
    throw new LocalPilotReplyPolicyError();
  }
  return response.text;
}

class LocalPilotReplyPolicyError extends Error {
  constructor() {
    super('LOCAL_PILOT_LOCAL_REPLY_FAILED');
    this.name = 'LocalPilotReplyPolicyError';
  }
}
