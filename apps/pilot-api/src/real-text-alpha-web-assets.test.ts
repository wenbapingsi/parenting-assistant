import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';

import { describe, expect, it } from 'vitest';

const ASSET_ROOT = new URL('../public/real-text-alpha/', import.meta.url);

async function asset(name: 'app.js' | 'index.html' | 'styles.css'): Promise<string> {
  return await readFile(new URL(name, ASSET_ROOT), 'utf8');
}

describe('local real-text Alpha browser assets', () => {
  it('provides a self-contained same-origin page with every required DOM coordinate', async () => {
    const [html, script] = await Promise.all([asset('index.html'), asset('app.js')]);
    const requiredIds = [...script.matchAll(/requiredElement\('([^']+)'\)/gu)].map(
      (match) => match[1],
    );

    expect(requiredIds.length).toBeGreaterThan(10);
    expect(new Set(requiredIds).size).toBe(requiredIds.length);
    for (const id of requiredIds) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('href="/assets/styles.css"');
    expect(html).toContain('src="/app.js"');
    expect(html).not.toMatch(/<(?:script|style)(?:\s[^>]*)?>\s*[^<\s]/u);
    expect(html).not.toMatch(/https?:\/\/(?!127\.0\.0\.1)/u);
  });

  it('keeps proof out of browser persistence and avoids markup injection sinks', async () => {
    const script = await asset('app.js');

    expect(script).toContain('file.text()');
    expect(script).toContain('body: JSON.stringify({ proof })');
    expect(script).toContain("elements.proofFile.value = ''");
    expect(script).toContain("proof = ''");
    expect(script).toContain('sessionStorage');
    expect(script).not.toContain('localStorage');
    expect(script).not.toMatch(/sessionStorage\.(?:setItem|getItem)\([^\n]*proof/iu);
    expect(script).not.toContain('.innerHTML');
    expect(script).not.toContain('insertAdjacentHTML');
    expect(script).not.toContain('document.write');
    expect(script).not.toMatch(/\bconsole\./u);
  });

  it('offers explicit loopback quick login while retaining proof as the advanced path', async () => {
    const [html, script] = await Promise.all([asset('index.html'), asset('app.js')]);

    expect(html).toContain('id="quick-login-panel"');
    expect(html).toContain('id="quick-login-husband"');
    expect(html).toContain('id="quick-login-wife"');
    expect(html).toContain('<details class="proof-login-details" id="proof-login-details" open>');
    expect(html).toContain('高级：使用一次性成员 proof');
    expect(html).toContain('任何能访问本机服务的进程都可能选择丈夫管理员或妻子身份');
    expect(script).toContain("'/pilot/v1/auth/login-options'");
    expect(script).toContain("'/pilot/v1/auth/local-identity-sessions'");
    expect(script).toContain('body: JSON.stringify({ identity })');
    expect(script).toContain("handleQuickLogin('husband')");
    expect(script).toContain("handleQuickLogin('wife')");
    expect(script).toContain('elements.proofLoginDetails.open = !quickLoginEnabled');
    expect(script).toContain('applyLoginOptions(false)');
    expect(script).toContain('elements.quickLoginHusband.disabled = quickLoginDisabled');
    expect(script).toContain('elements.quickLoginWife.disabled = quickLoginDisabled');
    expect(script).toContain('body: JSON.stringify({ proof })');
  });

  it('supports session recovery, idempotent retry and exact reply-source disclosure', async () => {
    const script = await asset('app.js');

    expect(script).toContain("'/pilot/v1/auth/session'");
    expect(script).toContain("'/pilot/v1/auth/sessions'");
    expect(script).toContain("'/pilot/v1/private-turns'");
    expect(script).toContain("method: 'DELETE'");
    expect(script).toContain("payload.status !== 'cookie_cleared'");
    expect(script).toContain("'x-csrf-token': csrfToken");
    expect(script).toContain("'idempotency-key': idempotencyKey");
    expect(script).toContain('clientState.retry.idempotencyKey');
    for (const source of [
      'provider',
      'local_safety',
      'local_policy',
      'provider_fallback',
      'stored_replay',
    ]) {
      expect(script).toContain(`${source}: Object.freeze`);
    }
    expect(script).toContain("label: '来源未确认'");
  });

  it('supports an encrypted draft-and-confirm baby profile without browser persistence', async () => {
    const [html, script] = await Promise.all([asset('index.html'), asset('app.js')]);

    for (const id of [
      'child-profile-section',
      'child-profile-form',
      'child-profile-nickname',
      'child-profile-birth-date',
      'child-profile-interests',
      'child-profile-routine-notes',
      'child-profile-save-button',
      'child-profile-confirm-button',
      'child-profile-reload-button',
      'child-profile-confirmed-summary',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('夫妻双方都可以保存草稿；只有妻子确认后');
    expect(html).toContain('只有这里显示的确认版本会提供给育儿助手');
    expect(html).toContain('本页不会把资料写入 localStorage 或 sessionStorage');
    expect(html).toContain('本阶段只支持手工录入，不支持');
    expect(html).toContain('出生日期留在本机，模型只会收到本机换算出的月龄');
    expect(html).toContain('aria-describedby="child-profile-nickname-help"');
    expect(html).toContain('aria-describedby="child-profile-interests-help"');
    expect(html).toContain('aria-describedby="child-profile-routine-count"');
    expect(html.match(/type="file"/gu)).toHaveLength(1);

    expect(script).toContain("requestJson('/pilot/v1/child-profile', { method: 'GET' })");
    expect(script).toContain("requestJson('/pilot/v1/child-profile/draft'");
    expect(script).toContain("requestJson('/pilot/v1/child-profile/confirm'");
    expect(script).toContain("method: 'PUT'");
    expect(script).toContain("method: 'POST'");
    expect(script).toContain('expectedVersion: clientState.childProfileVersion');
    expect(script).toContain('profile: formValue.profile');
    expect(script).toContain('state.canConfirm');
    expect(script).toContain('value.status !== expectedStatus');
    expect(script).toContain("expectedStatus === 'draft' && confirmedAt !== null");
    expect(script).toContain('state.draft?.profile ?? state.confirmed?.profile');
    expect(script).toContain('clientState.childProfileDirty');
    expect(script).toContain('当前输入仍保留在表单中');
    expect(script).toContain('function utf8ByteLength(value)');
    expect(script).toContain('CHILD_PROFILE_NICKNAME_MAX_BYTES');
    expect(script).toContain('CHILD_PROFILE_INTEREST_MAX_BYTES');
    expect(script).toContain('CHILD_PROFILE_ROUTINE_MAX_BYTES');
    expect(script).toContain('currentUtcDateString()');
    expect(script).toContain('void loadChildProfile()');
    expect(script).toContain('clearChildProfile();');
    expect(script).not.toMatch(
      /(?:localStorage|sessionStorage)[\s\S]{0,120}childProfile|childProfile[\s\S]{0,120}(?:localStorage|sessionStorage)/u,
    );
  });

  it('presents allowlisted provider fallbacks without replaying their idempotency key', async () => {
    const script = await asset('app.js');

    for (const code of [
      'provider_authentication_failed',
      'provider_rate_limited',
      'provider_timeout',
      'provider_configuration_invalid',
      'provider_request_rejected',
      'provider_response_invalid',
      'provider_upstream_error',
      'intent_mismatch',
      'post_safety_rejected',
    ]) {
      expect(script).toContain(`${code}: Object.freeze`);
    }
    expect(script).toContain(
      'const providerFailureCode = normalizeProviderFailureCode(payload.providerFailureCode, source)',
    );
    expect(script).toContain("source !== 'provider_fallback'");
    expect(script).toContain('!Object.hasOwn(providerFailurePresentations, value)');
    expect(script).toContain('const fallbackPresentation = providerFallbackPresentation(turn)');
    expect(script).toContain('fallbackPresentation?.assistantMessage ?? turn.reply');
    expect(script).toContain('clientState.retry = undefined');
    expect(script).toContain('elements.messageInput.value = text');
    expect(script).toContain('showToast(fallbackPresentation.toast, true)');
    expect(script).toContain('本次本地回退已保存');
  });

  it('supports five-provider administration, selection and synthetic connection tests', async () => {
    const [html, script] = await Promise.all([asset('index.html'), asset('app.js')]);

    expect(html).toContain('配置并选择模型供应商');
    for (const label of ['OpenAI', 'MiniMax', 'Qwen', 'GLM', 'Kimi K3']) {
      expect(`${html}\n${script}`).toContain(label);
    }
    expect(script).toContain("'/pilot/v1/admin/generation-providers'");
    expect(script).toContain("'/pilot/v1/admin/generation-provider-selection'");
    expect(script).toContain(
      '`/pilot/v1/admin/generation-providers/${encodeURIComponent(provider.id)}`',
    );
    expect(script).toContain(
      '`/pilot/v1/admin/generation-providers/${encodeURIComponent(provider.id)}/test`',
    );
    expect(script).toContain("method: 'PUT'");
    expect(script).toContain("method: 'POST'");
    expect(script).toContain('body: JSON.stringify({ providerId: provider.id })');
    expect(script).toContain('body: JSON.stringify({})');
    expect(script).toContain("'x-csrf-token': csrfToken");
    expect(script).toContain('selectedProvider() === undefined');
    expect(script).toContain("retentionSelect.value = provider.retention ?? 'none'");
    expect(script).toContain("workspaceInput.value = provider.workspaceId ?? ''");
    expect(script).toContain('!clientState.providerCanManage');
    expect(script).toContain('Workspace ID（可选）');
    expect(script).not.toContain('workspaceInput.required');
    expect(script).toContain(
      'modelInput.disabled = !clientState.providerCanManage || !provider.modelEditable',
    );
    expect(script).toContain("provider.modelEditable ? '模型名称' : '模型名称（固定）'");
    expect(script).toContain('modelInput.value = provider.model || provider.defaultModel');
    expect(script).toContain('modelEditable: value.modelEditable');
    for (const code of [
      'provider_authentication_failed',
      'provider_rate_limited',
      'provider_timeout',
      'provider_configuration_invalid',
      'provider_response_invalid',
      'provider_upstream_error',
    ]) {
      expect(script).toContain(code);
    }
  });

  it('explains the conversation gate and reserves progress cursors for real busy state', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);

    for (const id of [
      'conversation-gate',
      'conversation-gate-title',
      'conversation-gate-description',
      'conversation-gate-action',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('id="message-form" aria-busy="false"');
    expect(html).toContain('id="provider-section"');
    expect(script).toContain("clientState.providerLoadState = 'loading'");
    expect(script).toContain("clientState.providerLoadState = 'ready'");
    expect(script).toContain("clientState.providerLoadState = 'error'");
    expect(script).toContain("'正在读取模型配置…'");
    expect(script).toContain("'尚未配置模型供应商'");
    expect(script).toContain('`使用 ${presentation.label} 开始对话`');
    expect(script).toContain('configuredProviders.length === 1');
    expect(script).toContain("showConversationGateAction('前往选择模型', 'scroll')");
    expect(script).toContain("'等待管理员选择模型'");
    expect(script).toContain("if (action !== 'select' || !clientState.providerCanManage) return;");
    expect(script).toContain('elements.conversationGate.hidden = true');
    expect(script).toContain(
      'void handleProviderSelection(providerId, elements.conversationGateAction)',
    );
    expect(styles).toMatch(/button:disabled,[\s\S]*?cursor:\s*not-allowed;/u);
    expect(styles).toContain("[aria-busy='true'] button:disabled");
    expect(styles).toMatch(/\[aria-busy='true'\][\s\S]*?cursor:\s*progress;/u);

    const saveHandler = script.slice(
      script.indexOf('async function handleProviderSave'),
      script.indexOf('async function handleProviderSelection'),
    );
    expect(saveHandler).not.toContain('/pilot/v1/admin/generation-provider-selection');
  });

  it('never persists or re-displays provider credentials and clears the key input', async () => {
    const [html, script] = await Promise.all([asset('index.html'), asset('app.js')]);

    expect(html).toMatch(/API Key\s+只随本次保存请求发送到本机后端/u);
    expect(script).toContain("keyInput.type = 'password'");
    expect(script).toContain("keyInput.autocomplete = 'new-password'");
    expect(script).toContain("keyInput.value = ''");
    expect(script).toContain("apiKey = ''");
    expect(script).not.toMatch(/(?:localStorage|sessionStorage)[\s\S]{0,120}apiKey/iu);
    expect(script).not.toMatch(/apiKey[\s\S]{0,120}(?:localStorage|sessionStorage)/iu);
    expect(script).not.toMatch(/\bconsole\./u);
  });

  it('makes real-data persistence and current Alpha limitations visible', async () => {
    const html = await asset('index.html');

    expect(html).toMatch(/加密写入本地\s+PostgreSQL/u);
    expect(html).toContain('无备份保证');
    expect(html).toContain('没有自动 retention 或受支持 teardown');
    expect(html).toContain('productionReady=false');
    expect(html).toContain('不是医疗或紧急服务');
  });

  it('contains syntactically valid standalone JavaScript and non-empty responsive CSS', async () => {
    const [script, styles] = await Promise.all([asset('app.js'), asset('styles.css')]);

    expect(() => new Script(script)).not.toThrow();
    expect(styles).toContain('@media (max-width: 780px)');
    expect(styles).toContain('@media (prefers-reduced-motion: reduce)');
    expect(styles.length).toBeGreaterThan(5_000);
  });
});
