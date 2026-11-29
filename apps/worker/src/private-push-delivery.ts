import { isPaf2Envelope, type FieldProtector } from '@parenting-assistant/db';
import {
  pushTokenContext,
  type PushChannel,
  type PushInstallation,
} from '@parenting-assistant/db/push-subscriptions';
import { sendReportReviewReminder, type ApnsSender, type PushSendResult } from './mock-push.js';

export interface PushAttempt {
  readonly jobId: string;
  readonly attempt: number;
  readonly leaseToken: string;
  readonly operationId: string;
  readonly sourceVersion: number;
  readonly targetId: string;
}

export interface PrivatePushRoute {
  readonly installation: PushInstallation;
  readonly channel: PushChannel;
  readonly generation: string;
  readonly ciphertext: Uint8Array;
}

export interface PrivatePushAttemptStore {
  /** Commit the send marker once, after checking every attempt coordinate and current authority.
   * A replay, expired lease, stale source or inactive subscription returns null. */
  begin(attempt: PushAttempt): Promise<PrivatePushRoute | null>;
  /** Recheck the committed attempt, consent and review deadline using database time. */
  authorizeSend(attempt: PushAttempt): Promise<boolean>;
  /** Record the outcome on this attempt. Invalid addresses retire only this target generation. */
  settle(attempt: PushAttempt, outcome: PushSendResult): Promise<void>;
}

interface PrivatePushDependencies {
  readonly store: PrivatePushAttemptStore;
  readonly protector: Pick<FieldProtector, 'revealString'>;
  readonly sender: ApnsSender;
  readonly channel: PushChannel;
}

// The sender may already have handed off a request when its caller stops waiting.
async function settleSenderReceipt(
  store: PrivatePushAttemptStore,
  attempt: PushAttempt,
  receipt: Promise<PushSendResult>,
  signal: AbortSignal,
) {
  let onAbort!: () => void;
  const interrupted = new Promise<null>((resolve) => {
    onAbort = () => resolve(null);
  });
  signal.addEventListener('abort', onAbort, { once: true });
  if (signal.aborted) onAbort();
  const first = await Promise.race([interrupted, receipt]).finally(() =>
    signal.removeEventListener('abort', onAbort),
  );
  try {
    await store.settle(attempt, first ?? 'unknown');
  } finally {
    if (first === null) {
      // Preserve the original receipt even if recording the interruption failed.
      void receipt
        .then(async (late) => {
          if (late !== 'unknown') await store.settle(attempt, late);
        })
        .catch(() => {
          // The committed start remains available for reconciliation if storage is offline.
        });
    }
  }
}

/** Private key-holder entry point. Only delivery coordinates cross the worker socket. */
export async function deliverPrivatePush(
  { store, protector, sender, channel }: PrivatePushDependencies,
  request: PushAttempt,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return;
  const attempt = { ...request };
  try {
    const route = await store.begin(attempt);
    if (!route) return;

    if (
      !signal.aborted &&
      route.generation === attempt.targetId &&
      route.channel.environment === channel.environment &&
      route.channel.topic === channel.topic &&
      isPaf2Envelope(Buffer.from(route.ciphertext))
    ) {
      const context = pushTokenContext(route.installation, channel, attempt.targetId);
      const token = await protector.revealString(route.ciphertext, context).catch(() => null);
      if (
        token !== null &&
        token.length <= 2048 &&
        /^(?:[0-9a-f]{2})+$/u.test(token) &&
        !signal.aborted &&
        (await store.authorizeSend(attempt)) &&
        !signal.aborted
      ) {
        const receipt = sendReportReviewReminder(sender, {
          ...channel,
          operationId: attempt.operationId,
          deviceToken: token,
        });
        await settleSenderReceipt(store, attempt, receipt, signal);
        return;
      }
    }
    // A failed write leaves the committed start marker in place for reconciliation.
    await store.settle(attempt, 'not_performed');
  } catch {
    throw new Error('PUSH_ATTEMPT_UNAVAILABLE');
  }
}
