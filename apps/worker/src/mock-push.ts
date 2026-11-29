import type { PushChannel } from '@parenting-assistant/db/push-subscriptions';

const payload = Object.freeze({
  aps: Object.freeze({ alert: '有一项待办，请登录查看。' as const }),
});

interface ReportReminderRoute extends PushChannel {
  readonly operationId: string;
  readonly deviceToken: string;
}

interface ApnsRequest extends ReportReminderRoute {
  readonly payload: typeof payload;
}

export type PushSendResult = 'accepted' | 'invalid_address' | 'not_performed' | 'unknown';
export type ApnsSender = (request: ApnsRequest) => Promise<PushSendResult>;

type MockResponse = Exclude<PushSendResult, 'unknown'> | 'receipt_lost';
type MockObservation = {
  readonly operationId: string;
  readonly outcome: Exclude<MockResponse, 'receipt_lost'>;
};

/** Called by the key-holding service after it commits the attempt's send marker. */
export async function sendReportReviewReminder(
  send: ApnsSender,
  { deviceToken, environment, topic, operationId }: ReportReminderRoute,
): Promise<PushSendResult> {
  try {
    return await send({ deviceToken, environment, topic, operationId, payload });
  } catch {
    // A transport error cannot prove the recipient rejected or never received the request.
    return 'unknown';
  }
}

/** In-process synthetic receiver. It retains no routing data and performs no network I/O. */
export function createMockApnsSender(
  env: NodeJS.ProcessEnv,
  responseFor: (operationId: string) => MockResponse | Promise<MockResponse> = () => 'accepted',
  observe?: (observation: MockObservation) => void,
): ApnsSender | null {
  if (env['NODE_ENV'] !== 'test' || env['PA_REPORT_REVIEW_PUSH_MOCK'] !== 'true') return null;
  return async function receiveMockPush({ operationId }) {
    const response = await responseFor(operationId);
    // In this scenario the receiver accepted the request before the caller lost the reply.
    const outcome = response === 'receipt_lost' ? 'accepted' : response;
    observe?.({ operationId, outcome });
    return response === 'receipt_lost' ? 'unknown' : outcome;
  };
}
