import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';

import { MOCK_SIGNATURE_HEADERS, createMockWebhookSignature } from '@parenting-assistant/channels';
import {
  assertLocalDurableConfiguration,
  loadConfig,
  type RuntimeConfig,
} from '@parenting-assistant/config';
import { LOCAL_DURABLE_SYNTHETIC_PROFILE } from '@parenting-assistant/testkit';

const DELIVERY_TIMEOUT_MS = 20_000;
const POLL_INTERVAL_MS = 200;
const FIXED_SYNTHETIC_TEXT = '本地持久合成链路测试消息，请勿替换为真实家庭资料。';

type MockChannelState = Readonly<{
  schemaVersion: '1';
  deliveryAttempts: number;
  businessDeliveries: number;
  idempotencyKeys: number;
  bodyDigests: readonly string[];
}>;

type WebhookResult = Readonly<{
  accepted: true;
  duplicate: boolean;
  inboundEventId: string;
}>;

export type LocalDurableSmokeResult = Readonly<{
  status: 'ok';
  firstDuplicate: false;
  replayDuplicate: true;
  deliveryAttemptsDelta: 1;
  businessDeliveriesDelta: 1;
}>;

export async function runLocalDurableSmoke(
  config: RuntimeConfig = loadConfig(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<LocalDurableSmokeResult> {
  assertLocalDurableConfiguration(config);
  const operatorToken = requiredToken(env['PA_MOCK_CHANNEL_OPERATOR_TOKEN']);
  const deployment = config.PA_LOCAL_DURABLE_DEPLOYMENT;
  const before = await readMockChannelState(operatorToken, deployment);
  const callback = createSyntheticCallback(config.MOCK_CHANNEL_SECRET);
  const first = await postWebhook(callback, deployment);
  if (first.duplicate) throw new Error('LOCAL_DURABLE_SMOKE_EVENT_ALREADY_EXISTED');

  const delivered = await waitForDelivery(before, operatorToken, deployment);
  const replay = await postWebhook(callback, deployment);
  if (!replay.duplicate || replay.inboundEventId !== first.inboundEventId) {
    throw new Error('LOCAL_DURABLE_SMOKE_REPLAY_NOT_DEDUPLICATED');
  }

  await delay(500);
  const afterReplay = await readMockChannelState(operatorToken, deployment);
  if (!sameState(delivered, afterReplay)) {
    throw new Error('LOCAL_DURABLE_SMOKE_REPLAY_CREATED_AN_EFFECT');
  }

  return Object.freeze({
    status: 'ok',
    firstDuplicate: false,
    replayDuplicate: true,
    deliveryAttemptsDelta: 1,
    businessDeliveriesDelta: 1,
  });
}

type SyntheticCallback = Readonly<{
  rawBody: string;
  timestamp: string;
  nonce: string;
  signature: string;
}>;

function createSyntheticCallback(secret: string): SyntheticCallback {
  const now = new Date();
  const timestamp = String(Math.floor(now.valueOf() / 1_000));
  const nonce = randomBytes(12).toString('base64url');
  const rawBody = JSON.stringify({
    event_id: `local-durable-smoke-${now.valueOf()}-${randomBytes(6).toString('hex')}`,
    account_id: LOCAL_DURABLE_SYNTHETIC_PROFILE.members[0].accountId,
    user_id: LOCAL_DURABLE_SYNTHETIC_PROFILE.members[0].externalUserId,
    type: 'text',
    text: FIXED_SYNTHETIC_TEXT,
    sent_at: now.toISOString(),
  });
  return Object.freeze({
    rawBody,
    timestamp,
    nonce,
    signature: createMockWebhookSignature(secret, timestamp, nonce, rawBody),
  });
}

async function postWebhook(
  callback: SyntheticCallback,
  deployment: RuntimeConfig['PA_LOCAL_DURABLE_DEPLOYMENT'],
): Promise<WebhookResult> {
  const response = await requestJson({
    hostname: deployment === 'host' ? '127.0.0.1' : 'api',
    port: 3000,
    path: '/webhooks/wechat/mock',
    method: 'POST',
    hostHeader: '127.0.0.1:3000',
    headers: {
      'content-type': 'application/json',
      [MOCK_SIGNATURE_HEADERS.timestamp]: callback.timestamp,
      [MOCK_SIGNATURE_HEADERS.nonce]: callback.nonce,
      [MOCK_SIGNATURE_HEADERS.signature]: callback.signature,
    },
    body: callback.rawBody,
  });
  if (response.status !== 202) throw new Error('LOCAL_DURABLE_SMOKE_WEBHOOK_REJECTED');
  return parseWebhookResult(response.body);
}

async function readMockChannelState(
  operatorToken: string,
  deployment: RuntimeConfig['PA_LOCAL_DURABLE_DEPLOYMENT'],
): Promise<MockChannelState> {
  const response = await requestJson({
    hostname: deployment === 'host' ? '127.0.0.1' : 'mock-channel',
    port: 3213,
    path: '/state',
    method: 'GET',
    hostHeader: deployment === 'host' ? '127.0.0.1:3213' : 'mock-channel:3213',
    headers: { authorization: `Bearer ${operatorToken}` },
  });
  if (response.status !== 200) throw new Error('LOCAL_DURABLE_SMOKE_STATE_UNAVAILABLE');
  return parseMockChannelState(response.body);
}

async function waitForDelivery(
  before: MockChannelState,
  operatorToken: string,
  deployment: RuntimeConfig['PA_LOCAL_DURABLE_DEPLOYMENT'],
): Promise<MockChannelState> {
  const deadline = Date.now() + DELIVERY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const current = await readMockChannelState(operatorToken, deployment);
    if (
      current.deliveryAttempts === before.deliveryAttempts + 1 &&
      current.businessDeliveries === before.businessDeliveries + 1 &&
      current.idempotencyKeys === before.idempotencyKeys + 1 &&
      current.bodyDigests.length === before.bodyDigests.length + 1
    ) {
      return current;
    }
    if (
      current.deliveryAttempts > before.deliveryAttempts + 1 ||
      current.businessDeliveries > before.businessDeliveries + 1
    ) {
      throw new Error('LOCAL_DURABLE_SMOKE_UNEXPECTED_DELIVERY_COUNT');
    }
    await delay(POLL_INTERVAL_MS);
  }
  throw new Error('LOCAL_DURABLE_SMOKE_DELIVERY_TIMEOUT');
}

type JsonRequest = Readonly<{
  hostname: string;
  port: number;
  path: string;
  method: 'GET' | 'POST';
  hostHeader: string;
  headers: Readonly<Record<string, string>>;
  body?: string;
}>;

function requestJson(input: JsonRequest): Promise<Readonly<{ status: number; body: unknown }>> {
  return new Promise((resolve, reject) => {
    const bodyBytes = input.body === undefined ? undefined : Buffer.from(input.body, 'utf8');
    const request = httpRequest(
      {
        hostname: input.hostname,
        port: input.port,
        path: input.path,
        method: input.method,
        headers: {
          ...input.headers,
          host: input.hostHeader,
          accept: 'application/json',
          connection: 'close',
          ...(bodyBytes === undefined ? {} : { 'content-length': String(bodyBytes.byteLength) }),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        let total = 0;
        response.on('data', (chunk: Buffer | string) => {
          const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
          total += buffer.byteLength;
          if (total > 16 * 1024) {
            response.destroy(new Error('LOCAL_DURABLE_SMOKE_RESPONSE_TOO_LARGE'));
            return;
          }
          chunks.push(buffer);
        });
        response.once('error', reject);
        response.once('end', () => {
          const status = response.statusCode;
          if (status === undefined) {
            reject(new Error('LOCAL_DURABLE_SMOKE_RESPONSE_INVALID'));
            return;
          }
          try {
            resolve(
              Object.freeze({
                status,
                body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown,
              }),
            );
          } catch {
            reject(new Error('LOCAL_DURABLE_SMOKE_RESPONSE_INVALID'));
          }
        });
      },
    );
    const timeout = setTimeout(() => {
      request.destroy(new Error('LOCAL_DURABLE_SMOKE_REQUEST_TIMEOUT'));
    }, 5_000);
    request.once('error', reject);
    request.once('close', () => clearTimeout(timeout));
    if (bodyBytes !== undefined) request.write(bodyBytes);
    request.end();
  });
}

function parseWebhookResult(value: unknown): WebhookResult {
  if (!isRecord(value)) throw new Error('LOCAL_DURABLE_SMOKE_INVALID_WEBHOOK_RESPONSE');
  const keys = Object.keys(value).sort();
  if (
    keys.join(',') !== 'accepted,duplicate,inboundEventId' ||
    value['accepted'] !== true ||
    typeof value['duplicate'] !== 'boolean' ||
    typeof value['inboundEventId'] !== 'string' ||
    value['inboundEventId'].length === 0
  ) {
    throw new Error('LOCAL_DURABLE_SMOKE_INVALID_WEBHOOK_RESPONSE');
  }
  return Object.freeze({
    accepted: true,
    duplicate: value['duplicate'],
    inboundEventId: value['inboundEventId'],
  });
}

function parseMockChannelState(value: unknown): MockChannelState {
  if (!isRecord(value)) throw new Error('LOCAL_DURABLE_SMOKE_INVALID_STATE');
  const keys = Object.keys(value).sort();
  const bodyDigests = value['bodyDigests'];
  if (
    keys.join(',') !==
      'bodyDigests,businessDeliveries,deliveryAttempts,idempotencyKeys,schemaVersion' ||
    value['schemaVersion'] !== '1' ||
    !safeCount(value['deliveryAttempts']) ||
    !safeCount(value['businessDeliveries']) ||
    !safeCount(value['idempotencyKeys']) ||
    !isBodyDigestList(bodyDigests)
  ) {
    throw new Error('LOCAL_DURABLE_SMOKE_INVALID_STATE');
  }
  return Object.freeze({
    schemaVersion: '1',
    deliveryAttempts: value['deliveryAttempts'],
    businessDeliveries: value['businessDeliveries'],
    idempotencyKeys: value['idempotencyKeys'],
    bodyDigests: Object.freeze([...bodyDigests]),
  });
}

function isBodyDigestList(value: unknown): value is string[] {
  if (!Array.isArray(value)) return false;
  const entries: unknown[] = value;
  return entries.every((digest) => typeof digest === 'string' && /^[0-9a-f]{64}$/u.test(digest));
}

function safeCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && typeof value === 'number' && value >= 0;
}

function sameState(left: MockChannelState, right: MockChannelState): boolean {
  return (
    left.deliveryAttempts === right.deliveryAttempts &&
    left.businessDeliveries === right.businessDeliveries &&
    left.idempotencyKeys === right.idempotencyKeys &&
    left.bodyDigests.length === right.bodyDigests.length &&
    left.bodyDigests.every((digest, index) => digest === right.bodyDigests[index])
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredToken(value: string | undefined): string {
  if (value === undefined || !/^[A-Za-z0-9_-]{32,128}$/u.test(value)) {
    throw new Error('LOCAL_DURABLE_OPERATOR_TOKEN_INVALID');
  }
  return value;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
