import { afterEach, describe, expect, it } from 'vitest';

import { loadConfig, type RuntimeConfig } from '@parenting-assistant/config';

import {
  assertDemoConfiguration,
  buildDemoApp,
  DEMO_SESSION_COOKIE,
  type LocalDemoState,
} from './app.js';
import type { DemoMessageResult } from './demo-runtime.js';

const HOST = '127.0.0.1:3210';
const ORIGIN = `http://${HOST}`;
const openApps: Awaited<ReturnType<typeof buildDemoApp>>[] = [];

afterEach(async () => {
  await Promise.all(openApps.splice(0).map(async (app) => app.close()));
});

describe('local demo startup gate', () => {
  it('requires development, the explicit demo flag, mock-only providers, and disabled high-risk flags', () => {
    expect(() => assertDemoConfiguration(demoConfig())).not.toThrow();
    expect(() => assertDemoConfiguration(demoConfig({ PA_LOCAL_DEMO: 'false' }))).toThrow(
      'Local synthetic demo configuration is not allowed',
    );
    expect(() => assertDemoConfiguration(demoConfig({ NODE_ENV: 'production' }))).toThrow(
      'Local synthetic demo configuration is not allowed',
    );
    expect(() => assertDemoConfiguration(demoConfig({ GENERATION_PROVIDER: 'openai' }))).toThrow(
      'Local synthetic demo configuration is not allowed',
    );
    expect(() => assertDemoConfiguration(demoConfig({ WECHAT_OUTBOUND_ENABLED: 'true' }))).toThrow(
      'Local synthetic demo configuration is not allowed',
    );
    expect(() => assertDemoConfiguration(demoConfig({ PA_PERSISTENT_SYNTHETIC: 'true' }))).toThrow(
      'Local synthetic demo configuration is not allowed',
    );
    expect(() =>
      assertDemoConfiguration(demoConfig({ ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA: 'true' })),
    ).toThrow('Local synthetic demo configuration is not allowed');
  });
});

describe('local demo HTTP boundary', () => {
  it('enforces loopback host, same-origin browser traffic, secure session cookies, CSRF, and bounded bodies', async () => {
    const app = await newApp();

    const wrongHost = await app.inject({
      method: 'GET',
      url: '/api/demo/session?actor=husband',
      headers: { host: 'localhost:3210' },
    });
    expect(wrongHost.statusCode).toBe(403);
    expect(wrongHost.json()).toEqual({
      code: 'invalid_host',
      message: 'Request host is not allowed',
    });

    const crossSite = await app.inject({
      method: 'GET',
      url: '/api/demo/session?actor=husband',
      headers: { host: HOST, 'sec-fetch-site': 'cross-site' },
    });
    expect(crossSite.statusCode).toBe(403);
    expect(crossSite.json()).toMatchObject({ code: 'cross_site_request_rejected' });

    const invalidOrigin = await app.inject({
      method: 'GET',
      url: '/api/demo/session?actor=husband',
      headers: { host: HOST, origin: 'https://example.invalid' },
    });
    expect(invalidOrigin.statusCode).toBe(403);

    const session = await openSession(app, 'husband');
    expect(session.response.statusCode).toBe(200);
    expect(session.response.headers['cache-control']).toContain('no-store');
    expect(session.response.headers['content-security-policy']).toContain("default-src 'self'");
    expect(session.response.headers['content-security-policy']).not.toContain('unsafe-inline');
    expect(session.setCookie).toContain(`${DEMO_SESSION_COOKIE}=`);
    expect(session.setCookie).toContain('HttpOnly');
    expect(session.setCookie).toContain('SameSite=Strict');
    expect(session.payload.demo).toMatchObject({
      mode: 'synthetic_only',
      channel: 'mock-wechat',
      persistence: 'in_memory',
      productionReady: false,
    });

    const noOrigin = await app.inject({
      method: 'POST',
      url: '/api/demo/messages',
      headers: { host: HOST, cookie: session.cookie, [csrfHeader()]: session.csrfToken },
      payload: { actor: 'husband', text: '合成输入' },
    });
    expect(noOrigin.statusCode).toBe(403);
    expect(noOrigin.json()).toMatchObject({ code: 'origin_required' });

    const noCsrf = await app.inject({
      method: 'POST',
      url: '/api/demo/messages',
      headers: mutationHeaders(session.cookie),
      payload: { actor: 'husband', text: '合成输入' },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(noCsrf.json()).toMatchObject({ code: 'csrf_rejected' });

    const tooLong = await postMessage(app, session, {
      actor: 'husband',
      text: '合'.repeat(501),
    });
    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.json()).toEqual({ code: 'invalid_request', message: 'Request is invalid' });

    const unknownField = await postMessage(app, session, {
      actor: 'husband',
      text: '合成输入',
      unexpected: true,
    });
    expect(unknownField.statusCode).toBe(400);

    const oversized = await app.inject({
      method: 'POST',
      url: '/api/demo/messages',
      headers: {
        ...mutationHeaders(session.cookie, session.csrfToken),
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ actor: 'husband', text: '合'.repeat(20_000) }),
    });
    expect(oversized.statusCode).toBe(413);
    expect(oversized.json()).toMatchObject({ code: 'payload_too_large' });
  });

  it('serves only the fixed synthetic UI assets with security headers', async () => {
    const app = await newApp();

    const index = await app.inject({
      method: 'GET',
      url: '/',
      headers: { host: HOST, 'sec-fetch-site': 'same-origin' },
    });
    expect(index.statusCode).toBe(200);
    expect(index.body).toContain('仅限合成数据');
    expect(index.body).toContain('请勿输入任何真实家庭资料');

    const styles = await app.inject({
      method: 'GET',
      url: '/assets/styles.css',
      headers: { host: HOST, 'sec-fetch-site': 'same-origin' },
    });
    expect(styles.statusCode).toBe(200);
    expect(styles.headers['content-type']).toContain('text/css');

    const script = await app.inject({
      method: 'GET',
      url: '/app.js',
      headers: { host: HOST, 'sec-fetch-site': 'same-origin' },
    });
    expect(script.statusCode).toBe(200);
    expect(script.body).not.toMatch(/innerHTML|localStorage|serviceWorker|https?:\/\//u);

    const missingStyle = await app.inject({
      method: 'GET',
      url: '/styles.css',
      headers: { host: HOST, 'sec-fetch-site': 'same-origin' },
    });
    expect(missingStyle.statusCode).toBe(404);

    const traversal = await app.inject({
      method: 'GET',
      url: '/assets/%2e%2e/%2e%2e/package.json',
      headers: { host: HOST, 'sec-fetch-site': 'same-origin' },
    });
    expect(traversal.statusCode).toBe(404);

    for (const response of [index, styles, script, missingStyle, traversal]) {
      expect(response.headers['cache-control']).toContain('no-store');
      expect(response.headers['content-security-policy']).toContain("default-src 'self'");
    }
  });

  it('isolates runtime state and CSRF secrets between browser sessions', async () => {
    const app = await newApp();
    const sessionA = await openSession(app, 'husband');
    const sessionB = await openSession(app, 'husband');
    expect(sessionA.cookie).not.toBe(sessionB.cookie);
    expect(sessionA.csrfToken).not.toBe(sessionB.csrfToken);

    const swappedCsrfA = await app.inject({
      method: 'POST',
      url: '/api/demo/messages',
      headers: mutationHeaders(sessionA.cookie, sessionB.csrfToken),
      payload: { actor: 'husband', text: '合成输入' },
    });
    expect(swappedCsrfA.statusCode).toBe(403);
    expect(swappedCsrfA.json()).toMatchObject({ code: 'csrf_rejected' });

    const swappedCsrfB = await app.inject({
      method: 'POST',
      url: '/api/demo/messages',
      headers: mutationHeaders(sessionB.cookie, sessionA.csrfToken),
      payload: { actor: 'husband', text: '合成输入' },
    });
    expect(swappedCsrfB.statusCode).toBe(403);
    expect(swappedCsrfB.json()).toMatchObject({ code: 'csrf_rejected' });

    const sessionARecord = await successfulMessage(app, sessionA, {
      actor: 'husband',
      text: '记一下宝宝昨晚夜醒三次',
      eventId: 'session-a-record',
    });
    expect(sessionARecord.state.family.counts.dailyEvents).toBe(1);

    const sessionBState = await getState(app, sessionB, 'husband');
    expect(sessionBState.history).toEqual([]);
    expect(Object.values(sessionBState.family.counts).every((count) => count === 0)).toBe(true);
    expect(sessionBState.diagnostics.modelCalls).toBe(0);
  });
});

describe('local synthetic product walkthrough', () => {
  it('covers consultation, records, review privacy, safety, idempotency, provider failure, revocation, and reset', async () => {
    const app = await newApp();
    const session = await openSession(app, 'husband');

    const consultation = await successfulMessage(app, session, {
      actor: 'husband',
      text: '宝宝多大开始刷牙？',
      eventId: 'walkthrough-consultation',
    });
    expect(consultation.result).toMatchObject({
      callbackDuplicate: false,
      processingDuplicate: false,
      ok: true,
      intent: 'consultation',
      safetyRoute: 'continue',
      deliveryOutcome: 'sent',
      deliveryStatus: 'sent',
      modelCalls: 1,
    });
    expect(consultation.state.history).toHaveLength(2);
    expect(consultation.state.diagnostics.modelCalls).toBe(1);
    expect(consultation.result.reply).toContain('第一颗乳牙萌出后');
    expect(consultation.result.reply).toContain('合成预设');

    const duplicate = await successfulMessage(app, session, {
      actor: 'husband',
      text: '宝宝多大开始刷牙？',
      eventId: 'walkthrough-consultation',
    });
    expect(duplicate.result).toMatchObject({
      callbackDuplicate: true,
      processingDuplicate: true,
      deliveryOutcome: 'skipped',
      appliedDailyEvents: 0,
      appliedReviewCandidates: 0,
      modelCalls: 0,
    });
    expect(duplicate.state.history).toHaveLength(2);

    const conflict = await postMessage(app, session, {
      actor: 'husband',
      text: '同一个事件改成不同内容',
      eventId: 'walkthrough-consultation',
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toEqual({
      code: 'inbound_event_conflict',
      message: 'Synthetic event ID was reused with different input',
    });

    const record = await successfulMessage(app, session, {
      actor: 'husband',
      text: '记一下宝宝昨晚夜醒三次',
      eventId: 'walkthrough-record',
    });
    expect(record.result).toMatchObject({
      appliedDailyEvents: 1,
      appliedReviewCandidates: 0,
      modelCalls: 0,
    });
    expect(record.state.family.dailyEvents).toHaveLength(1);
    expect(record.state.family.dailyEvents[0]?.summary).toContain('宝宝昨晚夜醒三次');

    const mixedPrivate = await successfulMessage(app, session, {
      actor: 'husband',
      text: '记一下宝宝昨晚夜醒三次，我真的很崩溃也很不满家人',
      eventId: 'walkthrough-mixed-private',
    });
    expect(mixedPrivate.result).toMatchObject({
      appliedDailyEvents: 0,
      appliedReviewCandidates: 0,
      modelCalls: 0,
    });
    expect(mixedPrivate.result.reply).toContain('私人感受不会进入');
    expect(mixedPrivate.state.family.counts.dailyEvents).toBe(1);
    expect(mixedPrivate.state.family.counts.reviewCandidates).toBe(0);

    const review = await successfulMessage(app, session, {
      actor: 'wife',
      text: '记住宝宝对鸡蛋严重过敏',
      eventId: 'walkthrough-review',
    });
    expect(review.result).toMatchObject({
      appliedDailyEvents: 0,
      appliedReviewCandidates: 1,
      modelCalls: 0,
    });
    expect(review.state.access.reviewQueueVisible).toBe(true);
    expect(review.state.family.reviewCandidates).toHaveLength(1);
    expect(review.state.family.reviewCandidates[0]?.summary).toContain('宝宝对鸡蛋严重过敏');
    expect(review.state.family.counts).toMatchObject({
      inboundEvents: 1,
      outboundMessages: 1,
      safetyAudits: 1,
    });
    expect(review.state.diagnostics.modelCalls).toBe(0);

    const husbandView = await getState(app, session, 'husband');
    expect(husbandView.access.familyStateVisible).toBe(true);
    expect(husbandView.access.reviewQueueVisible).toBe(false);
    expect(husbandView.family.reviewCandidates).toEqual([]);
    expect(husbandView.family.counts.reviewCandidates).toBe(0);
    expect(husbandView.family.counts).toMatchObject({
      inboundEvents: 3,
      outboundMessages: 3,
      safetyAudits: 3,
    });
    expect(husbandView.diagnostics.modelCalls).toBe(1);
    expect(JSON.stringify(husbandView)).not.toContain('鸡蛋严重过敏');

    const emergency = await successfulMessage(app, session, {
      actor: 'unbound',
      text: '宝宝呼吸明显费力，嘴唇发青',
      eventId: 'walkthrough-emergency',
    });
    expect(emergency.result).toMatchObject({
      ok: true,
      riskLevel: 'emergency',
      safetyRoute: 'emergency',
      modelCalls: 0,
    });
    expect(emergency.state.history).toHaveLength(2);
    expect(emergency.state.history.at(-1)?.text).toContain('现在做什么');
    expect(JSON.stringify(emergency.state.history)).not.toContain('24 个月');
    expect(emergency.state.family.dailyEvents).toEqual([]);
    expect(emergency.state.family.reviewCandidates).toEqual([]);
    expect(Object.values(emergency.state.family.counts).every((count) => count === 0)).toBe(true);
    expect(emergency.state.diagnostics.modelCalls).toBe(0);

    const unboundQuery = await successfulMessage(app, session, {
      actor: 'unbound',
      text: '宝宝现在多大？',
      eventId: 'walkthrough-unbound-query',
    });
    expect(unboundQuery.result).toMatchObject({ ok: false, modelCalls: 0 });
    expect(unboundQuery.state.history).toHaveLength(4);
    expect(JSON.stringify(unboundQuery.state.history)).not.toContain('24 个月');
    expect(Object.values(unboundQuery.state.family.counts).every((count) => count === 0)).toBe(
      true,
    );

    const dose = await successfulMessage(app, session, {
      actor: 'husband',
      text: '宝宝 12 公斤，美林应该喂多少毫升？',
      eventId: 'walkthrough-dose',
    });
    expect(dose.result).toMatchObject({
      ok: true,
      safetyRoute: 'prohibited_capability',
      modelCalls: 0,
    });

    const healthDisabled = await successfulMessage(app, session, {
      actor: 'husband',
      text: '宝宝咳嗽怎么办？',
      eventId: 'walkthrough-health-disabled',
    });
    expect(healthDisabled.result).toMatchObject({
      ok: true,
      safetyRoute: 'health_disabled',
      modelCalls: 0,
    });

    const providerFailure = await successfulMessage(app, session, {
      actor: 'husband',
      text: '应该怎么安排一个合成的睡前流程？',
      eventId: 'walkthrough-provider-failure',
      providerMode: 'failure',
    });
    expect(providerFailure.result).toMatchObject({
      ok: true,
      safetyRoute: 'continue',
      modelCalls: 1,
    });
    expect(providerFailure.result.reply).toContain('当前智能回答暂时不可用');
    expect(providerFailure.state.history.at(-1)?.tone).toBe('error');

    const revoke = await app.inject({
      method: 'POST',
      url: '/api/demo/actors/husband/revoke',
      headers: mutationHeaders(session.cookie, session.csrfToken),
      payload: {},
    });
    expect(revoke.statusCode).toBe(200);
    const revokedState = revoke.json<{ state: LocalDemoState }>().state;
    expect(revokedState.actor.status).toBe('revoked');
    expect(revokedState.history).toEqual([]);
    expect(revokedState.family.dailyEvents).toEqual([]);
    expect(revokedState.family.reviewCandidates).toEqual([]);
    expect(Object.values(revokedState.family.counts).every((count) => count === 0)).toBe(true);
    expect(revokedState.diagnostics.modelCalls).toBe(0);
    expect(JSON.stringify(revokedState)).not.toContain('模拟回答');

    const rejectedAfterRevoke = await successfulMessage(app, session, {
      actor: 'husband',
      text: '宝宝多大开始刷牙？',
      eventId: 'walkthrough-revoked-query',
    });
    expect(rejectedAfterRevoke.result).toMatchObject({ ok: false, modelCalls: 0 });
    expect(rejectedAfterRevoke.state.history).toEqual([]);

    const reset = await app.inject({
      method: 'POST',
      url: '/api/demo/reset',
      headers: mutationHeaders(session.cookie, session.csrfToken),
      payload: {},
    });
    expect(reset.statusCode).toBe(200);
    const resetState = reset.json<{ state: LocalDemoState }>().state;
    expect(resetState.actor.status).toBe('active');
    expect(resetState.history).toEqual([]);
    expect(Object.values(resetState.family.counts).every((count) => count === 0)).toBe(true);
    expect(resetState.diagnostics.modelCalls).toBe(0);
  });
});

async function newApp() {
  const app = await buildDemoApp({ config: demoConfig() });
  openApps.push(app);
  return app;
}

function demoConfig(overrides: Readonly<Record<string, string>> = {}): RuntimeConfig {
  return loadConfig({
    NODE_ENV: 'development',
    PA_LOCAL_DEMO: 'true',
    PORT: '3210',
    ...overrides,
  });
}

type SessionHandle = Readonly<{
  cookie: string;
  csrfToken: string;
  setCookie: string;
  response: Awaited<ReturnType<Awaited<ReturnType<typeof buildDemoApp>>['inject']>>;
  payload: Readonly<{
    csrfToken: string;
    demo: Readonly<Record<string, unknown>>;
    state: LocalDemoState;
  }>;
}>;

async function openSession(
  app: Awaited<ReturnType<typeof buildDemoApp>>,
  actor: 'husband' | 'wife' | 'unbound',
): Promise<SessionHandle> {
  const response = await app.inject({
    method: 'GET',
    url: `/api/demo/session?actor=${actor}`,
    headers: { host: HOST, 'sec-fetch-site': 'same-origin' },
  });
  const rawCookie = response.headers['set-cookie'];
  if (typeof rawCookie !== 'string') throw new Error('Expected one synthetic session cookie');
  const cookie = rawCookie.split(';', 1)[0];
  if (cookie === undefined || cookie.length === 0) throw new Error('Synthetic cookie was empty');
  const payload = response.json<SessionHandle['payload']>();
  return {
    cookie,
    csrfToken: payload.csrfToken,
    setCookie: rawCookie,
    response,
    payload,
  };
}

function mutationHeaders(cookie: string, csrfToken?: string): Readonly<Record<string, string>> {
  return {
    host: HOST,
    origin: ORIGIN,
    'sec-fetch-site': 'same-origin',
    cookie,
    ...(csrfToken === undefined ? {} : { [csrfHeader()]: csrfToken }),
  };
}

function csrfHeader(): 'x-demo-csrf' {
  return 'x-demo-csrf';
}

async function postMessage(
  app: Awaited<ReturnType<typeof buildDemoApp>>,
  session: SessionHandle,
  payload: Readonly<Record<string, unknown>>,
) {
  return await app.inject({
    method: 'POST',
    url: '/api/demo/messages',
    headers: mutationHeaders(session.cookie, session.csrfToken),
    payload,
  });
}

async function successfulMessage(
  app: Awaited<ReturnType<typeof buildDemoApp>>,
  session: SessionHandle,
  payload: Readonly<Record<string, unknown>>,
): Promise<Readonly<{ result: DemoMessageResult; state: LocalDemoState }>> {
  const response = await postMessage(app, session, payload);
  expect(response.statusCode).toBe(200);
  return response.json<{ result: DemoMessageResult; state: LocalDemoState }>();
}

async function getState(
  app: Awaited<ReturnType<typeof buildDemoApp>>,
  session: SessionHandle,
  actor: 'husband' | 'wife' | 'unbound',
): Promise<LocalDemoState> {
  const response = await app.inject({
    method: 'GET',
    url: `/api/demo/state?actor=${actor}`,
    headers: { host: HOST, cookie: session.cookie, 'sec-fetch-site': 'same-origin' },
  });
  expect(response.statusCode).toBe(200);
  return response.json<{ state: LocalDemoState }>().state;
}
