import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';

import { isLocalRealTextAlphaTopicFreeContextualFollowUp } from '@parenting-assistant/local-alpha-core';
import { describe, expect, it, vi } from 'vitest';

import { LOCAL_REAL_TEXT_ALPHA_MAX_SCRIPT_BYTES } from './real-text-alpha-web.js';

const ASSET_ROOT = new URL('../public/real-text-alpha/', import.meta.url);

async function asset(name: 'app.js' | 'index.html' | 'styles.css'): Promise<string> {
  return await readFile(new URL(name, ASSET_ROOT), 'utf8');
}

function sourceSection(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  if (start < 0 || end < 0 || end <= start) {
    throw new Error(`Unable to extract browser production source: ${startMarker}`);
  }
  return source.slice(start, end);
}

function openingTagById(source: string, id: string): string {
  const idPosition = source.indexOf(`id="${id}"`);
  if (idPosition < 0) throw new Error(`Unable to find browser element: ${id}`);
  const start = source.lastIndexOf('<', idPosition);
  const end = source.indexOf('>', idPosition);
  if (start < 0 || end < 0) throw new Error(`Unable to read browser element: ${id}`);
  return source.slice(start, end + 1);
}

describe('local real-text Alpha browser assets', () => {
  it('keeps the reviewed no-build script inside its explicit narrow asset bound', async () => {
    const script = await asset('app.js');
    const bytes = Buffer.byteLength(script, 'utf8');

    expect(LOCAL_REAL_TEXT_ALPHA_MAX_SCRIPT_BYTES).toBe(952 * 1_024);
    expect(bytes).toBeLessThanOrEqual(LOCAL_REAL_TEXT_ALPHA_MAX_SCRIPT_BYTES);
    expect(LOCAL_REAL_TEXT_ALPHA_MAX_SCRIPT_BYTES - bytes).toBeLessThan(64 * 1_024);
  });

  it('binds saved stream and receipt replies to the requested report and resource', async () => {
    const script = await asset('app.js');
    const matches = new Script(
      [
        sourceSection(
          script,
          'function sameAsq3ReportReference(',
          'function validOriginalReplySource(',
        ),
        sourceSection(
          script,
          'function childResourceContextMatchesTarget(',
          'function renderChildResourceTarget(',
        ),
        sourceSection(
          script,
          'function turnMatchesRequestedContext(',
          'async function handleTurn(',
        ),
        'turnMatchesRequestedContext',
      ].join('\n'),
    ).runInNewContext() as (
      turn: object,
      report: object | null,
      target: object | null,
      event: string,
    ) => boolean;
    const report = { id: 'asq', version: 2 };
    const book = { kind: 'book', resourceId: 'book', version: 4 };
    const turn = {
      asq3ReportContext: report,
      childResourceContext: { status: 'retrieved', sources: [book] },
    };
    expect(matches(turn, report, book, 'receipt')).toBe(true);
    expect(matches(turn, { ...report, version: 1 }, book, 'receipt')).toBe(false);
    expect(matches(turn, report, { ...book, version: 3 }, 'receipt')).toBe(false);
    expect(matches(turn, report, book, 'final')).toBe(false);
    expect(
      matches({ ...turn, childResourceTargetDisposition: 'applied' }, report, book, 'final'),
    ).toBe(true);
    expect(matches({ ...turn, childResourceContext: null }, report, book, 'receipt')).toBe(true);
  });

  it('discards late previews, lookups and final replies after leaving a private chat', async () => {
    const script = await asset('app.js');
    const state = {
      adminRoutePath: 'assistant',
      sessionGeneration: 2,
      turnGeneration: 0,
      authenticated: true,
      newConversation: true,
      activeConversation: null,
      newConversationAsq3Report: null,
      childResourceTarget: null,
    };
    const progress = vi.fn();
    const removeBubble = vi.fn();
    const complete = vi.fn();
    type Options = { signal: AbortSignal; onPreview: (text: string) => void; onLookup: () => void };
    let transport!: Options;
    let resolveTurn!: (value: object) => void;
    const pending = new Promise<object>((resolve) => {
      resolveTurn = resolve;
    });
    const controls = new Script(
      [
        sourceSection(
          script,
          'function withdrawPendingConversationMessages(',
          'function clearConversationWorkspace(',
        ),
        sourceSection(
          script,
          'async function handleTurn(event)',
          'async function handleConversationDelete(',
        ),
        sourceSection(script, 'function applyAdminRoute(', 'function writeAdminRouteHistory('),
        '({ send: () => handleTurn({preventDefault() {}}), leave: () => applyAdminRoute({path:"settings",module:"settings"}) })',
      ].join('\n'),
    ).runInNewContext({
      clientState: state,
      elements: { messageInput: { value: '合成提问' } },
      AbortController,
      selectedProvider: () => ({}),
      validTurnText: () => true,
      effectiveOutboundChildResourceTarget: () => null,
      shouldBlockContextualFollowUpAfterVisibleFailure: () => false,
      randomIdempotencyKey: () => 'test-key',
      postHeaders: () => ({}),
      removeEmptyChat: vi.fn(),
      appendMessage: () => ({ remove: removeBubble }),
      showEmptyConversation: vi.fn(),
      setText: vi.fn(),
      ADMIN_ROUTE_DEFINITIONS: {
        assistant: { module: 'assistant' },
        settings: { module: 'settings' },
      },
      document: {
        querySelectorAll: () => [],
        getElementById: () => null,
        documentElement: { dataset: {} },
      },
      setAdminNavigationOpen: vi.fn(),
      loadAdminRouteData: vi.fn(),
      setBusy: vi.fn(),
      conversationStreamEnabled: () => true,
      showTurnProgress: progress,
      completeAssistantMessage: complete,
      sendPrivateConversationTurn: (options: Options) => {
        transport = options;
        return pending;
      },
    }) as { send: () => Promise<void>; leave: () => void };
    const sending = controls.send();
    transport.onPreview('第一段');
    expect(progress).toHaveBeenLastCalledWith(expect.anything(), '生成中', '第一段');
    transport.onLookup();
    expect(progress).toHaveBeenLastCalledWith(expect.anything(), '正在核对是否已保存…', '');
    controls.leave();
    expect(state.adminRoutePath).toBe('settings');
    expect(transport.signal.aborted).toBe(true);
    expect(removeBubble).toHaveBeenCalledTimes(2);
    transport.onPreview('迟到的预览');
    transport.onLookup();
    resolveTurn({ turn: { reply: '迟到的回答' } });
    await sending;
    expect(progress).toHaveBeenCalledTimes(2);
    expect(state.activeConversation).toBeNull();
    expect(complete).not.toHaveBeenCalled();
  });

  it('limits member management choices to the selected member and shows handoff confirmation separately', async () => {
    const script = await asset('app.js');
    const choices = new Script(
      sourceSection(
        script,
        'function availableGovernanceActions(',
        'function clearMemberGovernance(',
      ) + 'availableGovernanceActions',
    ).runInNewContext() as (state: object, member: object) => string[];
    const admin = { canManage: true, actorMemberId: 'admin' };
    const self = { status: 'active', memberId: 'admin', role: 'co_guardian', systemAdmin: true };
    const primary = { ...self, memberId: 'wife', role: 'primary_guardian', systemAdmin: false };
    const caregiver = { ...primary, memberId: 'other', role: 'caregiver' };
    expect(choices(admin, self)).toEqual(['propose_primary']);
    expect(choices(admin, primary)).toEqual(['grant_admin']);
    expect(choices(admin, caregiver)).toEqual(['set_co_guardian', 'revoke', 'propose_primary']);
    expect(choices(admin, { ...self, status: 'revoked' })).toEqual([]);
    expect(choices({ ...admin, canManage: false }, caregiver)).toEqual([]);
    expect(choices({ ...admin, pending: { targetMemberId: 'admin' } }, self)).toEqual([]);
  });

  it.each([true, false])(
    'finishes a pending authorized preview probe only if the first roster confirms admin=%s',
    async (canManage) => {
      const script = await asset('app.js');
      const state = { authenticated: true, providerCanManage: false, providerRequestGeneration: 0 };
      const clearSettings = vi.fn(() => {
        state.providerCanManage = false;
        state.providerRequestGeneration++;
      });
      const reloadSettings = vi.fn();
      const result = vi.fn();
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const send = vi.fn(() => pending);
      const harness = new Script(
        [
          sourceSection(
            script,
            'function applyProviderSettings(',
            'function updateProviderSelectionDisplay(',
          ),
          sourceSection(
            script,
            'function syncMemberAdminAccess(',
            'function renderMemberGovernance(',
          ),
          sourceSection(
            script,
            'async function handleProviderTest(',
            'const runtimeDependencyPresentations =',
          ),
          '({ apply: applyProviderSettings, sync: syncMemberAdminAccess, probe: () => handleProviderTest("qwen", {}, true) })',
        ].join('\n'),
      ).runInNewContext({
        clientState: state,
        elements: { providerAccessState: {}, googleBooksApiKey: { value: '' } },
        renderProviderSettings: vi.fn(),
        setText: vi.fn(),
        updateProviderSelectionDisplay: vi.fn(),
        renderAsqOcrEngineStatus: vi.fn(),
        updateAsqOcrGuidance: vi.fn(),
        clearProviderSettings: clearSettings,
        clearKnowledgeSettings: vi.fn(),
        updateResourceLibraryAvailability: vi.fn(),
        loadProviderSettings: reloadSettings,
        loadKnowledgeSettings: vi.fn(),
        loadKnowledgeSources: vi.fn(),
        loadCatalogLookupStatus: vi.fn(),
        conversationStreamEnabled: () => true,
        providerPresentation: () => ({ label: '千问' }),
        setProviderControlsBusy: vi.fn(),
        setProviderResult: result,
        beginQualityDiagnosticRun: vi.fn(),
        finishQualityDiagnosticRun: vi.fn(),
        postHeaders: vi.fn(),
        requestJson: send,
        showToast: vi.fn(),
      }) as { apply(settings: object): void; sync(value: boolean): void; probe(): Promise<void> };
      harness.apply({ canManage: true, providers: [{ id: 'qwen', configured: true }] });
      const probe = harness.probe();
      expect(send).toHaveBeenCalledOnce();
      harness.sync(canManage);
      finish();
      await probe;
      expect(result.mock.calls.some(([, , status]) => status === 'success')).toBe(canManage);
      const initialResets = canManage ? 0 : 1;
      expect(clearSettings).toHaveBeenCalledTimes(initialResets);
      expect(reloadSettings).toHaveBeenCalledTimes(initialResets);
      expect(state.providerCanManage).toBe(canManage);
      harness.sync(canManage);
      expect(clearSettings).toHaveBeenCalledTimes(initialResets);
      harness.sync(!canManage);
      expect(clearSettings).toHaveBeenCalledTimes(initialResets + 1);
      expect(reloadSettings).toHaveBeenCalledTimes(initialResets + 1);
    },
  );

  it('discards a late administrator roster after the account changes', async () => {
    const script = await asset('app.js');
    let finish!: (value: object) => void;
    const pending = new Promise<object>((done) => {
      finish = done;
    });
    const state = { authenticated: true, adminRoutePath: 'settings', governanceGeneration: 7 };
    const render = vi.fn();
    const load = new Script(
      sourceSection(
        script,
        'async function loadMemberGovernance(',
        'async function submitMemberGovernance(',
      ) + 'loadMemberGovernance',
    ).runInNewContext({
      document: { hidden: false },
      clientState: state,
      elements: { governancePanel: {}, governanceBody: { replaceChildren() {} } },
      setText() {},
      requestJson: () => pending,
      renderMemberGovernance: render,
    }) as () => Promise<void>;
    const first = load();
    state.governanceGeneration++;
    finish({ members: [{ memberId: 'old-account' }] });
    await first;
    expect(render).not.toHaveBeenCalled();
  });

  it('keeps private review in settings, clears drafts and ignores a late detail after demotion', async () => {
    const script = await asset('app.js');
    const html = await asset('index.html');
    expect(html).toContain('本家庭管理员可人工查阅');
    expect(
      sourceSection(script, 'function clearMemberGovernance(', 'function syncMemberAdminAccess('),
    ).toContain('clearPrivateReview()');
    expect(sourceSection(script, 'function activateSession(', 'function clearSession(')).toContain(
      'clearMemberGovernance()',
    );
    expect(sourceSection(script, 'function clearSession(', 'function ')).toContain(
      'clearMemberGovernance()',
    );
    expect(script).toContain("previousRoutePath === 'settings') clearMemberGovernance()");
    expect(script).toContain('if (globalThis.document.hidden) clearMemberGovernance()');
    expect(script).toContain("globalThis.addEventListener('pagehide', clearPrivateReview)");

    class Node {
      hidden = false;
      value = '';
      children: Node[] = [];
      constructor(
        public textContent = '',
        public click = () => {},
      ) {}
      get options() {
        return this.children;
      }
      append(...children: Node[]) {
        this.children.push(...children);
      }
      replaceChildren(...children: Node[]) {
        this.children = children;
      }
    }
    const elements = {
      reviewMember: new Node(),
      reviewKeyword: new Node(),
      reviewStatus: new Node(),
      reviewPanel: new Node(),
      reviewResults: new Node(),
      reviewDetail: new Node(),
      governanceStatus: new Node(),
      governanceBody: new Node(),
      governancePanel: new Node(),
    };
    const roster = {
      actorMemberId: 'admin',
      canManage: true,
      members: [
        { memberId: 'admin', relationship: 'husband' },
        { memberId: 'other', relationship: 'wife' },
      ],
    };
    let resolveDetail!: (value: object) => void;
    let signal!: AbortSignal;
    const requestJson = vi.fn(
      async (path: string, options: { body?: string; signal: AbortSignal }) => {
        if (path.endsWith('/conversations')) {
          expect(JSON.parse(options.body ?? '')).toEqual({ keyword: '仅人工查找' });
          return {
            items: [{ memberId: 'other', conversationId: 'first', title: '合成私聊标题' }],
            nextCursor: 'next',
          };
        }
        if (path.endsWith('/detail')) {
          signal = options.signal;
          return await new Promise<object>((resolve) => {
            resolveDetail = resolve;
          });
        }
        expect(path).toBe('/pilot/v1/member-governance');
        return { ...roster, canManage: false };
      },
    );
    const harness = new Script(
      [
        sourceSection(script, 'const privateReview =', 'function clearProviderSettings('),
        sourceSection(script, 'function clearMemberGovernance(', 'function syncMemberAdminAccess('),
        '({ grant: applyPrivateReviewAccess, read: readPrivateReview, check: verifyPrivateReviewAccess })',
      ].join('\n'),
    ).runInNewContext({
      elements,
      requestJson,
      AbortController,
      document: { hidden: false },
      clientState: { authenticated: true, adminRoutePath: 'settings', governanceGeneration: 0 },
      setText: (node: Node, text: string) => {
        node.textContent = text;
      },
      createElement: (_tag: string, _class: unknown, text: string) => new Node(text),
      actionButton: (text: string, _class: string, handler: () => void) => new Node(text, handler),
      governanceMemberLabel: () => '其他家庭成员',
      syncMemberAdminAccess: vi.fn(),
      postHeaders: () => ({}),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    }) as {
      grant(state: typeof roster): void;
      read(operation: string, body: object): Promise<void>;
      check(): Promise<void>;
    };
    harness.grant(roster);
    expect(elements.reviewMember.options.map((o) => o.value)).toEqual(['', 'other']);
    elements.reviewKeyword.value = '仅人工查找';
    await harness.read('conversations', { keyword: elements.reviewKeyword.value });
    expect(elements.reviewResults.children.map((n) => n.textContent)).toEqual([
      '其他家庭成员 · 合成私聊标题',
      '继续查找下一批',
    ]);
    expect(elements.reviewStatus.textContent).toContain('同一对话可能在多批命中');
    const detail = harness.read('detail', { targetMemberId: 'other', conversationId: 'first' });
    expect(signal.aborted).toBe(false);
    await harness.check();
    expect(signal.aborted).toBe(true);
    resolveDetail({ turns: [{ request: '过期的正文' }], nextCursor: null });
    await detail;
    expect(elements.reviewPanel.hidden).toBe(true);
    expect(elements.reviewKeyword.value).toBe('');
    expect(elements.reviewMember.options).toHaveLength(0);
    expect(elements.reviewResults.children).toHaveLength(0);
    expect(elements.reviewDetail.children).toHaveLength(0);
    expect(requestJson.mock.calls.map(([url]) => url)).toEqual([
      '/pilot/v1/admin/private-review/conversations',
      '/pilot/v1/admin/private-review/detail',
      '/pilot/v1/member-governance',
    ]);
  });

  it('provides a self-contained same-origin page with every required DOM coordinate', async () => {
    const [html, script] = await Promise.all([asset('index.html'), asset('app.js')]);
    const requiredIds = [...script.matchAll(/requiredElement\('([^']+)'\)/gu)].map(
      (match) => match[1],
    );

    expect(requiredIds.length).toBeGreaterThan(10);
    expect(new Set(requiredIds).size).toBe(requiredIds.length);
    const markupIds = [...html.matchAll(/\sid="([^"]+)"/gu)].map((match) => match[1]);
    expect(new Set(markupIds).size).toBe(markupIds.length);
    for (const id of requiredIds) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('href="/assets/styles.css"');
    expect(html).toContain('src="/app.js"');
    expect(html).not.toMatch(/<(?:script|style)(?:\s[^>]*)?>\s*[^<\s]/u);
    expect(html).toContain('href="https://localhost:3444/#/assistant"');
    expect(html.replace('href="https://localhost:3444/#/assistant"', '')).not.toMatch(
      /https?:\/\/(?!127\.0\.0\.1)/u,
    );
  });

  it('separates management, testing and settings behind restorable admin routes', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);

    for (const id of ['admin-sidebar', 'admin-topbar', 'admin-nav-toggle', 'admin-page-title']) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('aria-label="主导航"');
    expect(html).toContain('aria-controls="admin-sidebar"');

    const navigation = sourceSection(html, '<nav class="admin-navigation"', '</nav>');
    const navigationRoutes = [...navigation.matchAll(/data-admin-route="([^"]+)"/gu)].map(
      (match) => match[1],
    );
    expect(navigationRoutes).toEqual([
      'overview',
      'assistant',
      'child/basic',
      'resources/toys',
      'knowledge',
      'lab',
      'settings',
    ]);
    for (const label of [
      '工作台',
      'AI 助手',
      '宝宝档案',
      '成长资源',
      '知识资料',
      '测试实验室',
      '系统设置',
    ]) {
      expect(navigation).toContain(label);
    }

    for (const area of ['management', 'testing', 'settings']) {
      expect(html).toContain(`data-admin-area="${area}"`);
    }
    for (const module of [
      'overview',
      'assistant',
      'child-profile',
      'resources',
      'knowledge',
      'lab',
    ]) {
      expect(html).toMatch(new RegExp(`data-admin-module="[^"]*\\b${module}\\b[^"]*"`, 'u'));
    }
    expect(html).toMatch(
      /id="runtime-dependency-section"[\s\S]{0,180}data-admin-module="lab"[\s\S]{0,120}data-admin-area="testing"/u,
    );
    expect(html).toMatch(
      /id="provider-section"[\s\S]{0,180}data-admin-module="settings"[\s\S]{0,120}data-admin-area="settings"/u,
    );
    expect(html).toMatch(
      /id="knowledge-form"[\s\S]{0,120}data-admin-scope="settings"[\s\S]{0,120}data-admin-area="settings"/u,
    );
    expect(html).toMatch(
      /id="knowledge-sources"[\s\S]{0,120}data-admin-scope="knowledge"[\s\S]{0,120}data-admin-area="management"/u,
    );
    expect(html).toMatch(
      /class="knowledge-preview"[\s\S]{0,120}data-admin-scope="lab"[\s\S]{0,120}data-admin-area="testing"/u,
    );
    expect(script).toContain("document.querySelectorAll('[data-admin-scope]')");

    for (const route of [
      '#/overview',
      '#/assistant',
      '#/child/basic',
      '#/child/journal',
      '#/child/asq',
      '#/child/health',
      '#/resources/toys',
      '#/resources/books',
      '#/knowledge',
      '#/lab',
      '#/settings',
    ]) {
      expect(`${html}\n${script}`).toContain(route);
      expect(script).toContain(`path: '${route.slice(2)}'`);
    }
    expect(script).not.toContain("path: 'child-profile/basic'");
    expect(script).not.toContain('`child-profile/${selectedTab}`');
    for (const lifecycleFunction of [
      'function parseAdminRoute(',
      'function navigateAdminRoute(',
      'function applyAdminRoute(',
      'function initializeAdminRouter(',
    ]) {
      expect(script).toContain(lifecycleFunction);
    }
    expect(script).toMatch(/addEventListener\(['"]hashchange['"]/u);
    expect(script).toContain('history.replaceState');
    expect(script).not.toMatch(
      /(?:localStorage|sessionStorage)[\s\S]{0,120}(?:adminRoute|location\.hash)|(?:adminRoute|location\.hash)[\s\S]{0,120}(?:localStorage|sessionStorage)/iu,
    );

    expect(styles).toContain('.admin-shell');
    expect(styles).toContain('.admin-sidebar');
    expect(styles).toContain('.admin-navigation__item.is-active');
    expect(styles).toContain('.admin-nav-toggle');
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

  it('uses the advertised login modes and shows an actionable alternative on the IP address or older browsers', async () => {
    const script = await asset('app.js');
    const elements = {
      passkeyControls: { hidden: true },
      passkeyLocalhost: { hidden: true, port: '' },
      passkeyStatus: { textContent: '' },
      proofLoginDetails: { hidden: true, open: false },
      quickLoginPanel: { hidden: true },
      healthAnswerState: { textContent: '' },
    };
    class Credential {
      static parseRequestOptionsFromJSON() {}
      static parseCreationOptionsFromJSON() {}
      toJSON() {}
    }
    const host = { hostname: 'localhost', port: '45001' };
    const browser = {
      isSecureContext: true,
      PublicKeyCredential: Credential,
      navigator: { credentials: { create() {}, get() {} } },
      location: host,
      clientState: {},
      elements,
      setText: (item: { textContent: string }, message: string) => {
        item.textContent = message;
      },
      updateLoginMethodAvailability() {},
      updateConversationAvailability() {},
    };
    const apply = new Script(
      sourceSection(
        script,
        'function browserSupportsPasskeys(',
        'async function loadLoginOptions(',
      ) + 'applyLoginOptions',
    ).runInNewContext(browser) as (options: object) => void;
    const official = {
      passkeyLogin: true,
      proofLogin: false,
      quickLogin: false,
      healthAnswers: false,
    };
    host.hostname = 'family.example.test';
    apply(official);
    expect(elements.passkeyLocalhost.hidden).toBe(true);
    expect(elements.passkeyStatus.textContent).toContain('用原恢复码找回账号');
    expect(elements.passkeyControls.hidden).toBe(false);
    expect(elements.quickLoginPanel.hidden).toBe(true);
    expect(elements.proofLoginDetails.hidden).toBe(true);
    apply({ ...official, proofLogin: true, quickLogin: true });
    expect(elements.quickLoginPanel.hidden).toBe(true);
    expect(elements.proofLoginDetails.hidden).toBe(true);
    browser.isSecureContext = false;
    apply(official);
    expect(elements.passkeyControls.hidden).toBe(true);
    expect(elements.passkeyStatus.textContent).toContain('新版浏览器');
    host.hostname = '127.0.0.1';
    apply({ ...official, passkeyLogin: false, proofLogin: true, quickLogin: true });
    expect(elements.quickLoginPanel.hidden).toBe(false);
    expect(elements.proofLoginDetails.hidden).toBe(false);
    expect(elements.passkeyLocalhost).toEqual({ hidden: false, port: '45001' });
  });

  it('keeps every login method disabled when the options request fails, including on the development IP', async () => {
    const script = await asset('app.js');
    const applyLoginOptions = vi.fn();
    const load = new Script(
      sourceSection(script, 'async function loadLoginOptions(', 'async function requestJson(') +
        'loadLoginOptions',
    ).runInNewContext({
      requestJson: vi.fn().mockRejectedValue(new Error('offline')),
      applyLoginOptions,
      elements: { passkeyStatus: {} },
      setText: vi.fn(),
      location: { hostname: '127.0.0.1' },
    }) as () => Promise<void>;
    await load();
    expect(applyLoginOptions).toHaveBeenCalledWith({
      proofLogin: false,
      passkeyLogin: false,
      quickLogin: false,
      healthAnswers: false,
    });
  });

  it.each(['registration', 'recovery'] as const)('retries %s and clears codes', async (action) => {
    const script = await asset('app.js');
    const claim = 'C'.repeat(43);
    const recovery = 'R'.repeat(43);
    const state = {
      passkeyEnabled: true,
      passkeySession: false,
      authenticated: false,
      busy: false,
      csrfToken: 'current-csrf',
    };
    const dialog = {
      open: false,
      showModal() {
        this.open = true;
      },
      close() {
        this.open = false;
      },
    };
    const elements = {
      passkeyClaimCode: { value: action === 'registration' ? claim : '', focus: vi.fn() },
      passkeyRebindCode: { value: action === 'recovery' ? claim : '', focus: vi.fn() },
      passkeyRebind: { open: action === 'recovery' },
      sessionNote: { textContent: '' },
      passkeyRecoveryTitle: { textContent: '' },
      passkeyRecoveryCode: { value: '' },
      passkeyStatus: { textContent: '' },
      passkeyRecoveryDialog: dialog,
      passkeyCopyStatus: { textContent: '' },
    };
    const credential = { toJSON: () => ({ id: 'credential' }) };
    const create = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('Cancelled', 'NotAllowedError'))
      .mockResolvedValue(credential);
    const get = vi.fn().mockResolvedValue(credential);
    const requestJson = vi
      .fn()
      .mockResolvedValueOnce({ challengeId: 'first', options: {} })
      .mockResolvedValueOnce({ challengeId: 'second', options: {} })
      .mockResolvedValueOnce({ csrfToken: 'csrf', expiresAt: 'later', recoveryCode: recovery })
      .mockResolvedValueOnce({ challengeId: 'login', options: {} })
      .mockResolvedValueOnce({ csrfToken: 'next', expiresAt: 'later' });
    const browser = {
      elements,
      clientState: state,
      AbortController,
      navigator: { credentials: { create, get } },
      PublicKeyCredential: {
        parseCreationOptionsFromJSON: vi.fn().mockReturnValue({ create: true }),
        parseRequestOptionsFromJSON: vi.fn().mockReturnValue({ get: true }),
      },
      requestJson,
      isRecord: (value: unknown) => !!value && typeof value === 'object',
      validSession: (value: unknown) => value,
      setText: (item: { textContent: string }, message: string) => {
        item.textContent = message;
      },
      activateSession: vi.fn(),
      setBusy: (busy: boolean) => {
        state.busy = busy;
      },
      showToast() {},
      postHeaders: (csrf: string) => ({ 'x-csrf-token': csrf }),
    };
    const api = new Script(
      sourceSection(script, 'function sessionFromPayload(', 'function loginOptionsFromPayload(') +
        sourceSection(script, 'function clearPasskeySecrets(', 'async function handleQuickLogin(') +
        '({ handlePasskey, clearPasskeySecrets })',
    ).runInNewContext(browser) as {
      handlePasskey: (
        action: 'registration' | 'recovery' | 'authentication' | 'reissue',
      ) => Promise<void>;
      clearPasskeySecrets: () => void;
    };
    browser.activateSession.mockImplementation(() => {
      api.clearPasskeySecrets();
      state.authenticated = true;
    });
    const input =
      action === 'registration' ? elements.passkeyClaimCode : elements.passkeyRebindCode;
    input.value = 'incomplete';
    await api.handlePasskey(action);
    expect(input.focus).toHaveBeenCalledOnce();
    expect(requestJson).not.toHaveBeenCalled();
    input.value = claim;
    await api.handlePasskey(action);
    expect(input.value).toBe(claim);
    expect(elements.passkeyStatus.textContent).toContain(
      action === 'recovery' ? '原恢复码重试' : '领取码已保留',
    );
    expect(requestJson).toHaveBeenCalledTimes(1);
    expect(browser.activateSession).not.toHaveBeenCalled();
    await api.handlePasskey(action);
    expect(requestJson).toHaveBeenNthCalledWith(
      2,
      `/pilot/v1/auth/passkeys/${action}/options`,
      expect.objectContaining({
        body: JSON.stringify(
          action === 'recovery' ? { recoveryCode: claim } : { claimCode: claim },
        ),
      }),
    );
    expect(create).toHaveBeenLastCalledWith(
      expect.objectContaining({ publicKey: { create: true } }),
    );
    expect(requestJson).toHaveBeenNthCalledWith(
      3,
      `/pilot/v1/auth/passkeys/${action}/verify`,
      expect.objectContaining({
        body: JSON.stringify({ challengeId: 'second', credential: { id: 'credential' } }),
      }),
    );
    expect(browser.activateSession).toHaveBeenCalledWith(
      { csrfToken: 'csrf', expiresAt: 'later', memberLabel: '已登录成员' },
      'passkey',
    );
    expect(elements.passkeyClaimCode.value).toBe('');
    expect(elements.passkeyRebindCode.value).toBe('');
    expect(elements.passkeyRebind.open).toBe(false);
    expect(elements.passkeyRecoveryTitle.textContent).toBe(
      action === 'recovery' ? '请保存新的恢复码' : '保存一次性恢复码',
    );
    expect(dialog.open).toBe(true);
    expect(elements.passkeyRecoveryCode.value).toBe(recovery);
    api.clearPasskeySecrets();
    expect(elements.passkeyRecoveryCode.value).toBe('');
    expect(dialog.open).toBe(false);
    state.authenticated = false;
    await api.handlePasskey('authentication');
    expect(requestJson).toHaveBeenNthCalledWith(
      4,
      '/pilot/v1/auth/passkeys/authentication/options',
      expect.objectContaining({ body: '{}' }),
    );
    expect(get).toHaveBeenCalledWith(expect.objectContaining({ publicKey: { get: true } }));
    expect(requestJson).toHaveBeenNthCalledWith(
      5,
      '/pilot/v1/auth/passkeys/authentication/verify',
      expect.objectContaining({
        body: JSON.stringify({ challengeId: 'login', credential: { id: 'credential' } }),
      }),
    );
    expect(dialog.open).toBe(false);
    expect(elements.passkeyRecoveryCode.value).toBe('');
    state.authenticated = false;
    await api.handlePasskey('reissue');
    state.authenticated = true;
    await api.handlePasskey('reissue');
    expect(requestJson).toHaveBeenCalledTimes(5);
    state.passkeySession = true;
    const replacement = 'N'.repeat(43);
    requestJson.mockResolvedValueOnce({ challengeId: 'fresh', options: {} }).mockResolvedValueOnce({
      recoveryCode: replacement,
    });
    await api.handlePasskey('reissue');
    expect(requestJson).toHaveBeenNthCalledWith(
      6,
      '/pilot/v1/auth/passkeys/reissue/options',
      expect.objectContaining({ body: '{}', headers: { 'x-csrf-token': 'current-csrf' } }),
    );
    expect(get).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenCalledTimes(2);
    expect(requestJson).toHaveBeenLastCalledWith(
      '/pilot/v1/auth/passkeys/reissue/verify',
      expect.objectContaining({
        body: JSON.stringify({ challengeId: 'fresh', credential: { id: 'credential' } }),
        headers: { 'x-csrf-token': 'current-csrf' },
      }),
    );
    expect(elements.passkeyRecoveryTitle.textContent).toBe('请保存新的恢复码');
    expect(elements.passkeyRecoveryCode.value).toBe(replacement);
    expect(browser.activateSession).toHaveBeenCalledTimes(2);
    expect(dialog.open).toBe(true);
    api.clearPasskeySecrets();
    expect(elements.passkeyRecoveryCode.value).toBe('');
    expect(script).toContain("globalThis.addEventListener('pagehide', clearPasskeySecrets)");
    for (const method of ['activateSession(session, source)', 'clearSession(showExpired)']) {
      expect(script).toContain(`function ${method} {\n  clearPasskeySecrets();`);
    }
  });

  it('explains an interrupted registration verification without assuming whether the claim was used', async () => {
    const script = await asset('app.js');
    class RequestError extends Error {
      status = 503;
      code = 'unavailable';
      networkFailure = false;
    }
    const explain = new Script(
      sourceSection(script, 'function passkeyErrorMessage(', 'async function handlePasskey(') +
        'passkeyErrorMessage',
    ).runInNewContext({ AlphaRequestError: RequestError }) as (
      error: Error,
      action: 'registration' | 'recovery' | 'reissue',
      verifying: boolean,
    ) => string;
    expect(explain(new RequestError(), 'registration', true)).toContain(
      '先尝试使用刚创建的通行密钥登录',
    );
    expect(explain(new RequestError(), 'registration', false)).toContain('服务暂时不可用');
    expect(explain(new RequestError(), 'recovery', true)).toContain('先用刚创建的通行密钥尝试登录');
    expect(explain(new RequestError(), 'reissue', true)).toContain('重新补领');
    const truncated = new RequestError();
    truncated.status = 201;
    truncated.code = 'invalid_response';
    expect(explain(truncated, 'recovery', true)).toContain('先用刚创建的通行密钥尝试登录');
    truncated.status = 200;
    expect(explain(truncated, 'reissue', true)).toContain('重新补领');
    const invalid = new RequestError();
    invalid.status = 401;
    expect(explain(invalid, 'recovery', true)).toContain('恢复码或本次验证无效');
  });

  it('offers explicit loopback quick login while retaining proof as the advanced path', async () => {
    const [html, script] = await Promise.all([asset('index.html'), asset('app.js')]);

    expect(html).toContain('id="quick-login-panel"');
    expect(html).toContain('id="quick-login-husband"');
    expect(html).toContain('id="quick-login-wife"');
    expect(html).toContain('id="health-answer-state"');
    expect(html).toContain(
      '<details class="proof-login-details" id="proof-login-details" open hidden>',
    );
    expect(html).toContain('高级：使用一次性成员 proof');
    expect(html).toContain('任何能访问本机服务的进程都可能选择丈夫或妻子身份');
    expect(script).toContain("'/pilot/v1/auth/login-options'");
    expect(script).toContain("'/pilot/v1/auth/local-identity-sessions'");
    expect(script).toContain('body: JSON.stringify({ identity })');
    expect(script).toContain("handleQuickLogin('husband')");
    expect(script).toContain("handleQuickLogin('wife')");
    expect(script).toContain('clientState.proofLoginEnabled && !clientState.quickLoginEnabled');
    expect(script).toContain("'实验性健康回答：已开启'");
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
      'child-profile-edit-identity-button',
      'child-profile-save-identity-button',
      'child-profile-cancel-identity-button',
      'child-profile-observed-at',
      'child-profile-interests',
      'child-profile-routine-notes',
      'child-profile-save-button',
      'child-profile-confirm-button',
      'child-profile-reload-button',
      'child-profile-confirmed-summary',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('昵称和出生日期由主监护人维护。两位监护人都可以确认或停用宝宝档案。');
    expect(html).toContain('只有这里显示的确认版本会提供给育儿助手');
    expect(html).toContain('本页不会把内容写入 localStorage 或 sessionStorage');
    expect(html).toMatch(/ASQ-3\s+数据仍需对照原报告人工核对/u);
    expect(html).toContain('基础资料中的出生日期不会发送给模型');
    expect(html).toContain('aria-describedby="child-profile-nickname-help"');
    expect(html).toContain('aria-describedby="child-profile-interests-help"');
    expect(html).toContain('aria-describedby="child-profile-routine-count"');
    expect(html.match(/type="file"/gu)).toHaveLength(7);

    expect(script).toContain("requestJson('/pilot/v1/child-profile', { method: 'GET' })");
    expect(script).not.toContain("requestJson('/pilot/v1/child-profile/draft'");
    expect(script).toContain("requestJson('/pilot/v1/child-profile/identity-draft'");
    expect(script).not.toContain("'/pilot/v1/child-profile/observation-draft'");
    expect(script).toContain("requestJson('/pilot/v1/child-profile/confirm'");
    expect(script).toContain("method: 'PUT'");
    expect(script).toContain("method: 'POST'");
    expect(script).toContain('expectedVersion: clientState.childProfileVersion');
    expect(script).toContain('identity: formValue.identity');
    expect(script).toContain('journal: formValue.observation');
    expect(script).not.toContain('bootstrapIdentity');
    expect(script).not.toContain('childProfilePendingInitialIdentity');
    expect(script).toContain('state.canConfirm');
    expect(script).toContain('value.status !== expectedStatus');
    expect(script).toContain("expectedStatus === 'draft' && confirmedAt !== null");
    expect(script).toContain('state.draft?.profile ?? state.confirmed?.profile');
    expect(script).toContain('clientState.childProfileDirty');
    expect(script).toContain('clientState.childProfileIdentityEditing');
    expect(script).toContain('昵称和出生日期不会随本次提交改变');
    expect(script).toContain('当前输入仍保留在表单中');
    expect(script).toContain('function utf8ByteLength(value)');
    expect(script).toContain('CHILD_PROFILE_NICKNAME_MAX_BYTES');
    expect(script).toContain('CHILD_PROFILE_INTEREST_MAX_BYTES');
    expect(script).toContain('CHILD_PROFILE_ROUTINE_MAX_BYTES');
    expect(script).toContain('currentLocalDateString()');
    expect(script).not.toContain('function currentUtcDateString(');
    expect(script).toContain('void loadChildProfile()');
    expect(script).toContain('clearChildProfile();');
    expect(script).not.toMatch(
      /(?:localStorage|sessionStorage)[\s\S]{0,120}childProfile|childProfile[\s\S]{0,120}(?:localStorage|sessionStorage)/u,
    );
  });

  it('separates fixed baby identity from the growth journal and defaults both workspaces to query', async () => {
    const [html, script] = await Promise.all([asset('index.html'), asset('app.js')]);

    for (const id of [
      'child-profile-tab-journal',
      'child-profile-panel-journal',
      'child-profile-draft-summary',
      'child-basic-query-tab',
      'child-basic-edit-tab',
      'child-basic-query-view',
      'child-basic-edit-view',
      'child-journal-query-tab',
      'child-journal-create-tab',
      'child-journal-query-view',
      'child-journal-create-view',
      'child-growth-journal-status-filter',
      'child-growth-journal-from-filter',
      'child-growth-journal-to-filter',
      'child-growth-journal-list',
      'child-growth-journal-load-more',
      'child-growth-journal-detail',
      'child-growth-journal-edit',
      'child-growth-journal-lifecycle',
      'child-growth-journal-delete',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }

    expect(openingTagById(html, 'child-profile-tab-journal')).toContain(
      'aria-controls="child-profile-panel-journal"',
    );
    const journalPanel = openingTagById(html, 'child-profile-panel-journal');
    expect(journalPanel).toContain('role="tabpanel"');
    expect(journalPanel).toContain('aria-labelledby="child-profile-tab-journal"');
    expect(journalPanel).toMatch(/\shidden(?:\s|>)/u);

    const basicQueryTab = openingTagById(html, 'child-basic-query-tab');
    expect(basicQueryTab).toContain('role="tab"');
    expect(basicQueryTab).toContain('aria-selected="true"');
    expect(basicQueryTab).toContain('aria-controls="child-basic-query-view"');
    const basicQueryView = openingTagById(html, 'child-basic-query-view');
    expect(basicQueryView).toContain('role="tabpanel"');
    expect(basicQueryView).toContain('aria-labelledby="child-basic-query-tab"');
    expect(basicQueryView).not.toMatch(/\shidden(?:\s|>)/u);
    const basicEditTab = openingTagById(html, 'child-basic-edit-tab');
    expect(basicEditTab).toContain('role="tab"');
    expect(basicEditTab).toContain('aria-selected="false"');
    expect(basicEditTab).toContain('aria-controls="child-basic-edit-view"');
    expect(basicEditTab).toContain('tabindex="-1"');
    const basicEditView = openingTagById(html, 'child-basic-edit-view');
    expect(basicEditView).toContain('role="tabpanel"');
    expect(basicEditView).toContain('aria-labelledby="child-basic-edit-tab"');
    expect(basicEditView).toMatch(/\shidden(?:\s|>)/u);

    const journalQueryTab = openingTagById(html, 'child-journal-query-tab');
    expect(journalQueryTab).toContain('role="tab"');
    expect(journalQueryTab).toContain('aria-selected="true"');
    expect(journalQueryTab).toContain('aria-controls="child-journal-query-view"');
    const journalQueryView = openingTagById(html, 'child-journal-query-view');
    expect(journalQueryView).toContain('role="tabpanel"');
    expect(journalQueryView).toContain('aria-labelledby="child-journal-query-tab"');
    expect(journalQueryView).not.toMatch(/\shidden(?:\s|>)/u);
    const journalCreateTab = openingTagById(html, 'child-journal-create-tab');
    expect(journalCreateTab).toContain('role="tab"');
    expect(journalCreateTab).toContain('aria-selected="false"');
    expect(journalCreateTab).toContain('aria-controls="child-journal-create-view"');
    expect(journalCreateTab).toContain('tabindex="-1"');
    const journalCreateView = openingTagById(html, 'child-journal-create-view');
    expect(journalCreateView).toContain('role="tabpanel"');
    expect(journalCreateView).toContain('aria-labelledby="child-journal-create-tab"');
    expect(journalCreateView).toMatch(/\shidden(?:\s|>)/u);

    expect(html).toContain('查询基础资料');
    expect(html).toContain('新增 / 编辑基础资料');
    expect(html).toContain('查询成长日志');
    expect(html).toContain('新增成长日志');
    expect(html).toContain('旧版阶段记录（只读）');

    const basicEditStart = html.indexOf('id="child-basic-edit-view"');
    const journalPanelStart = html.indexOf('id="child-profile-panel-journal"');
    const journalQueryStart = html.indexOf('id="child-journal-query-view"');
    const journalCreateStart = html.indexOf('id="child-journal-create-view"');
    const asqPanelStart = html.indexOf('id="child-profile-panel-asq"');
    const confirmedSummaryPosition = html.indexOf('id="child-profile-confirmed-summary"');
    expect(confirmedSummaryPosition).toBeGreaterThan(html.indexOf('id="child-basic-query-view"'));
    expect(confirmedSummaryPosition).toBeLessThan(basicEditStart);
    for (const id of ['child-profile-nickname', 'child-profile-birth-date']) {
      const position = html.indexOf(`id="${id}"`);
      expect(position).toBeGreaterThan(basicEditStart);
      expect(position).toBeLessThan(journalPanelStart);
    }
    for (const id of ['child-profile-journal-summary', 'child-profile-history-list']) {
      const position = html.indexOf(`id="${id}"`);
      expect(position).toBeGreaterThan(journalQueryStart);
      expect(position).toBeLessThan(journalCreateStart);
    }
    for (const id of [
      'child-profile-observed-at',
      'child-profile-interests',
      'child-profile-routine-notes',
    ]) {
      const position = html.indexOf(`id="${id}"`);
      expect(position).toBeGreaterThan(journalCreateStart);
      expect(position).toBeLessThan(asqPanelStart);
    }

    expect(script).toContain("path: 'child/journal'");
    expect(script).not.toMatch(
      /(?:localStorage|sessionStorage)[\s\S]{0,120}(?:childBasicView|childJournalView)|(?:childBasicView|childJournalView)[\s\S]{0,120}(?:localStorage|sessionStorage)/iu,
    );

    const identityRenderer = sourceSection(
      script,
      'function renderChildProfileConfirmed(',
      'function renderChildProfileDraft(',
    );
    expect(identityRenderer).toMatch(/appendChildProfileFact\(\s*facts,\s*'昵称'/u);
    expect(identityRenderer).toMatch(/appendChildProfileFact\(\s*facts,\s*'出生日期'/u);
    expect(identityRenderer).not.toMatch(/appendChildProfileFact\(\s*facts,\s*'阶段记录'/u);
    expect(identityRenderer).not.toMatch(/appendChildProfileFact\(\s*facts,\s*'兴趣与偏好'/u);
    expect(identityRenderer).not.toMatch(/appendChildProfileFact\(\s*facts,\s*'作息备注'/u);
    const journalRenderer = sourceSection(
      script,
      'function renderChildGrowthJournalList(',
      'function renderChildGrowthJournalDetail(',
    );
    expect(journalRenderer).toContain('childGrowthJournalStageLabel(record)');
    expect(journalRenderer).toMatch(/appendChildProfileFact\(\s*facts,\s*'兴趣与偏好'/u);
    expect(journalRenderer).toMatch(/appendChildProfileFact\(\s*facts,\s*'作息备注'/u);
    expect(journalRenderer).not.toMatch(/appendChildProfileFact\(\s*facts,\s*'昵称'/u);
    expect(journalRenderer).not.toMatch(/appendChildProfileFact\(\s*facts,\s*'出生日期'/u);

    const appliedState = sourceSection(
      script,
      'function applyChildProfileState(',
      'function renderChildProfileUnavailable(',
    );
    expect(appliedState).toContain("selectChildProfileWorkspaceView('basic', 'query')");
    expect(appliedState).not.toContain("selectChildProfileWorkspaceView('journal', 'query')");
    expect(appliedState).toContain(
      'const formProfile = state.draft?.profile ?? state.confirmed?.profile ?? emptyChildProfile()',
    );
    expect(appliedState).toContain('renderChildProfileDraft(state.draft)');
    expect(appliedState).toContain('renderChildGrowthJournalList()');
    expect(appliedState).toContain('renderChildGrowthJournalDetail()');
    const clearedState = sourceSection(
      script,
      'function clearChildProfile(',
      'function updateChildProfileControlAvailability(',
    );
    expect(clearedState).toContain("clientState.childProfileBasicView = 'query'");
    expect(clearedState).toContain("clientState.childProfileJournalView = 'query'");
    expect(clearedState).toContain("selectChildProfileWorkspaceView('basic', 'query')");
    expect(clearedState).toContain("selectChildProfileWorkspaceView('journal', 'query')");

    const journalAction = sourceSection(
      script,
      'function startNewChildProfileStage(',
      'function beginChildProfileIdentityEdit(',
    );
    expect(journalAction).toContain("navigateAdminRoute('child/journal')");
    expect(journalAction).toContain(
      "selectChildProfileWorkspaceView('journal', 'create', focusTab)",
    );
    expect(journalAction).toContain("selectChildProfileWorkspaceView('journal', 'query', true)");
    const identityAction = sourceSection(
      script,
      'function beginChildProfileIdentityEdit(',
      'async function handleChildProfileIdentitySave(',
    );
    expect(identityAction).toContain("navigateAdminRoute('child/basic')");
    expect(identityAction).toContain("selectChildProfileWorkspaceView('basic', 'edit', focusTab)");
    expect(identityAction).toContain("selectChildProfileWorkspaceView('basic', 'query', true)");

    const profileTabSelection = sourceSection(
      script,
      'function selectChildProfileTab(',
      'function selectResourceLibraryTab(',
    );
    expect(profileTabSelection).toContain("['basic', 'journal', 'asq', 'health', 'resources']");
    expect(profileTabSelection).toContain("selectChildProfileWorkspaceView('basic', 'query')");
    expect(profileTabSelection).toContain("selectChildProfileWorkspaceView('journal', 'query')");
    expect(script).toContain(
      "elements.childProfileTabJournal.addEventListener('click', () => selectChildProfileTab('journal'))",
    );
    expect(script).toContain(
      "elements.childProfileCancelStageButton.addEventListener('click', cancelChildProfileStage)",
    );
  });

  it('accepts a confirmable draft when the signed-in guardian cannot edit identity or discard it', async () => {
    const script = await asset('app.js');
    const decode = new Script(
      sourceSection(
        script,
        'function childProfileSnapshotFromPayload(',
        'function emptyChildProfile(',
      ) + '\nchildProfileStateFromPayload',
    ).runInNewContext({
      isRecord: (value: unknown) => value !== null && typeof value === 'object',
      childProfileFromPayload: (value: unknown) => value,
      stringValue: String,
      validProfileTimestamp: (value: string) => Number.isFinite(Date.parse(value)),
    }) as (value: object) => unknown;
    const draft = {
      version: 1,
      status: 'draft',
      profile: { nickname: '示例', birthDate: '2025-01-01' },
      updatedAt: '2026-01-02T00:00:00.000Z',
      confirmedAt: null,
    };
    const payload = {
      version: 1,
      draft,
      confirmed: null,
      history: [draft],
      canEdit: true,
      canEditIdentity: false,
      canConfirm: true,
      canDiscardDraft: false,
      canDeactivateConfirmed: false,
    };
    expect(decode(payload)).toMatchObject({
      canEditIdentity: false,
      canConfirm: true,
      canDiscardDraft: false,
      draft: { version: 1 },
    });
    expect(decode({ ...payload, canEditIdentity: undefined })).toBeUndefined();
    expect(decode({ ...payload, draft: null, canDiscardDraft: true })).toBeUndefined();
  });

  it('keeps native growth-journal editing independent after identity-only profile confirmation', async () => {
    const script = await asset('app.js');

    const draftPolicy = sourceSection(
      script,
      'function childProfileDraftKind(',
      'function syncChildProfileDirtyState(',
    );
    expect(draftPolicy).toContain("['none', 'initial', 'identity', 'unchanged']");
    expect(draftPolicy).not.toContain("['none', 'initial', 'journal', 'unchanged']");
    expect(draftPolicy).toContain('hasLegacyChildProfileObservation(draft)');

    const journalAction = sourceSection(
      script,
      'function startNewChildProfileStage(',
      'function beginChildProfileIdentityEdit(',
    );
    expect(journalAction).toContain('clientState.childProfileConfirmed === null');
    expect(journalAction).toContain('clientState.childProfileConfirmed.profile.birthDate');
    expect(journalAction).not.toContain('bootstrapAllowed');
    expect(journalAction).not.toContain('childProfilePendingInitialIdentity');
    expect(journalAction).not.toContain('const continuingDraft = clientState.childProfileDraft');
    expect(journalAction.indexOf('if (clientState.childGrowthJournalDirty)')).toBeLessThan(
      journalAction.indexOf('elements.childProfileObservedAt.value = currentLocalDateString()'),
    );

    const identityAction = sourceSection(
      script,
      'function beginChildProfileIdentityEdit(',
      'async function handleChildProfileIdentitySave(',
    );
    expect(identityAction.indexOf('if (clientState.childProfileIdentityEditing)')).toBeLessThan(
      identityAction.indexOf('elements.childProfileNickname.value = identity.nickname'),
    );

    const identitySave = sourceSection(
      script,
      'async function handleChildProfileIdentitySave(',
      'function markChildProfileConflict(',
    );
    const identityRequest = identitySave.indexOf(
      "requestJson('/pilot/v1/child-profile/identity-draft'",
    );
    expect(identityRequest).toBeGreaterThan(0);
    expect(identitySave.indexOf('childProfileIdentitySignature(formValue.identity)')).toBeLessThan(
      identityRequest,
    );
    expect(identitySave.indexOf('无需生成新的草稿版本')).toBeLessThan(identityRequest);

    const journalSave = sourceSection(
      script,
      'async function handleChildProfileSave(',
      'async function handleChildProfileConfirm(',
    );
    expect(journalSave).not.toContain("requestJson('/pilot/v1/child-profile/draft'");
    expect(journalSave).toContain("? '/pilot/v1/child-growth-journals'");
    expect(journalSave).toContain("method: editing === null ? 'POST' : 'PATCH'");
    expect(journalSave).toContain('{ idempotencyKey, journal: formValue.observation }');
    expect(journalSave).toContain(
      '{ expectedVersion: editing.version, journal: formValue.observation }',
    );
    expect(journalSave).not.toContain('observation-draft');
    expect(journalSave).toContain("normalized.code === 'child_growth_journal_version_conflict'");

    const reload = sourceSection(
      script,
      'function childProfileHasUnsavedLocalInput(',
      'function childProfileIdentityFromForm(',
    );
    expect(reload).not.toContain('childProfilePendingInitialIdentity');
    expect(reload).toContain('clientState.childGrowthJournalDirty');
    expect(reload).toContain('function childProfileHasUnsavedBaseInput()');
    expect(reload.indexOf("typeof globalThis.confirm === 'function'")).toBeLessThan(
      reload.indexOf('const generation = ++clientState.childProfileRequestGeneration'),
    );
    expect(reload.indexOf('确定继续吗？')).toBeLessThan(
      reload.indexOf("requestJson('/pilot/v1/child-profile'"),
    );
    const reloadCatch = reload.slice(reload.indexOf('} catch (error)'));
    expect(reloadCatch).toContain('clientState.childProfileHistory = Object.freeze([])');
    expect(reloadCatch).toContain('renderChildProfileHistory([])');

    const dirtyTracking = sourceSection(
      script,
      'function markChildProfileIdentityDirty(',
      'function updateChildProfileRoutineCount(',
    );
    expect(dirtyTracking).toContain(
      'childProfileIdentityFormSignature() !== clientState.childProfileIdentityBaseline',
    );
    expect(dirtyTracking).toMatch(
      /childProfileObservationFormSignature\(\)\s*!==\s*clientState\.childGrowthJournalObservationBaseline/u,
    );
  });

  it('supports the complete native growth-journal collection lifecycle with stable paging', async () => {
    const [html, script] = await Promise.all([asset('index.html'), asset('app.js')]);
    const statusFilter = openingTagById(html, 'child-growth-journal-status-filter');
    expect(statusFilter).toContain('name="status"');
    expect(html).toMatch(/<option value="active">使用中<\/option>/u);
    expect(html.indexOf('<option value="active">')).toBeLessThan(
      html.indexOf('<option value="archived">'),
    );
    expect(html).toContain('永久删除');
    expect(html).toContain('旧版阶段记录（只读）');

    const listLoading = sourceSection(
      script,
      'function childGrowthJournalListPath(',
      'async function loadChildGrowthJournalDetail(',
    );
    expect(listLoading).toContain('status: filter.status');
    expect(listLoading).toContain("query.set('from', filter.from)");
    expect(listLoading).toContain("query.set('to', filter.to)");
    expect(listLoading).toContain("query.set('cursor', cursor)");
    expect(listLoading).toContain(
      'const previous = append ? clientState.childGrowthJournalItems : []',
    );
    expect(listLoading).toContain('identifiers.has(record.journalId)');
    expect(listLoading).toContain('clientState.childGrowthJournalNextCursor = page.nextCursor');
    expect(listLoading).toContain('clientState.childGrowthJournalListAbortController?.abort()');

    const editor = sourceSection(
      script,
      'function beginChildGrowthJournalEdit(',
      'function childProfileWorkspaceElements(',
    );
    expect(editor).toContain('clientState.childGrowthJournalDirty');
    expect(editor).toContain(
      'clientState.childGrowthJournalEditing?.journalId === record.journalId',
    );
    expect(editor.indexOf("selectChildProfileWorkspaceView('journal', 'create')")).toBeLessThan(
      editor.indexOf('clientState.childGrowthJournalEditing = record'),
    );

    const saving = sourceSection(
      script,
      'async function handleChildProfileSave(',
      'function handleChildGrowthJournalFilterSubmit(',
    );
    expect(saving).toContain("? '/pilot/v1/child-growth-journals'");
    expect(saving).toContain("method: editing === null ? 'POST' : 'PATCH'");
    expect(saving).toContain('headers: postHeaders(clientState.csrfToken, idempotencyKey)');
    expect(saving).toContain(
      '{ expectedVersion: editing.version, journal: formValue.observation }',
    );
    expect(saving).toContain('clientState.childProfileConfirmed?.profile');
    expect(saving).not.toContain('observation-draft');

    const lifecycle = sourceSection(
      script,
      'async function mutateChildGrowthJournalLifecycle(',
      'async function handleChildProfileConfirm(',
    );
    expect(lifecycle).toContain('deleting ? base : `${base}/${action}`');
    expect(lifecycle).toContain("method: deleting ? 'DELETE' : 'POST'");
    expect(lifecycle).toContain(
      '{ expectedVersion: record.version, confirmPermanentDeletion: true }',
    );
    expect(lifecycle).toContain(
      'clientState.childGrowthJournalItems.filter((item) => item.journalId !== record.journalId)',
    );
    expect(lifecycle).toContain('renderChildGrowthJournalList()');
    expect(lifecycle).toContain("normalized.code === 'child_growth_journal_version_conflict'");
    expect(lifecycle).not.toContain('normalized.status === 409');

    const availability = sourceSection(
      script,
      'function updateChildProfileControlAvailability(',
      'function childProfileHasUnsavedLocalInput(',
    );
    expect(availability).toContain(
      "elements.childGrowthJournalEdit.disabled =\n    detail === null || detail.status !== 'active' || journalActionDisabled",
    );
    expect(availability).toContain(
      'clientState.childGrowthJournalPermissions?.canArchiveRestore !== true',
    );
    expect(availability).toContain(
      'detail === null || journalRecordActionDisabled || elements.childGrowthJournalLifecycle.hidden',
    );
    expect(availability).toContain('clientState.childGrowthJournalPermissions?.canDelete !== true');
    expect(availability).toContain(
      'detail === null || journalRecordActionDisabled || elements.childGrowthJournalDelete.hidden',
    );
    expect(availability).not.toContain(
      'elements.childGrowthJournalLifecycle.disabled = detail === null || journalActionDisabled',
    );

    expect(script).toContain("code === 'child_growth_journal_version_conflict'");
    expect(script).toContain("code === 'child_growth_journal_capacity_reached'");
    expect(script).toContain("code === 'child_growth_journal_unavailable'");
    expect(script).toContain('function abortChildGrowthJournalRequests()');
    expect(script).toContain('clientState.childGrowthJournalDetailAbortController?.abort()');
    expect(script).toContain('clientState.childGrowthJournalMutationAbortController?.abort()');
  });

  it('validates and presents bounded growth-journal answer sources in natural Chinese', async () => {
    const [script, styles] = await Promise.all([asset('app.js'), asset('styles.css')]);
    const journalId = '018f32b7-8d92-7a21-8b10-1234567890ab';
    const context = {
      status: 'retrieved',
      disclosure: 'provider_context',
      sources: [
        {
          journalId,
          version: 4,
          observedOn: '2026-09-08',
          interestsCount: 2,
          hasRoutineNotes: true,
        },
      ],
    };
    const validator = new Script(`
      const CHILD_PROFILE_DATE_PATTERN = /^(\\d{4})-(\\d{2})-(\\d{2})$/u;
      const RESOURCE_ID_PATTERN =
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
      const CHILD_RESOURCE_CONTEXT_DISCLOSURES = new Set(['provider_context', 'not_disclosed']);
      const GROWTH_JOURNAL_CONTEXT_STATUSES = new Set(['retrieved', 'no_match', 'unavailable']);
      const GROWTH_JOURNAL_CONTEXT_SOURCE_LIMIT = 5;
      function isRecord(value) {
        return typeof value === 'object' && value !== null && !Array.isArray(value);
      }
      ${sourceSection(
        script,
        'function validChildResourceContextDate(',
        'function validChildResourceContext(',
      )}
      ({ validate: validGrowthJournalContext });
    `).runInNewContext() as { validate: (value: unknown) => unknown };
    expect(validator.validate(context)).toBeDefined();
    expect(validator.validate({ ...context, usedForGeneration: true })).toBeUndefined();
    expect(
      validator.validate({ ...context, sources: [{ ...context.sources[0]!, extra: 'hidden' }] }),
    ).toBeUndefined();
    expect(
      validator.validate({ status: 'no_match', disclosure: 'provider_context', sources: [] }),
    ).toBeUndefined();
    expect(
      validator.validate({
        ...context,
        sources: [context.sources[0], { ...context.sources[0] }],
      }),
    ).toBeUndefined();
    expect(
      validator.validate({
        ...context,
        sources: [{ ...context.sources[0], observedOn: '2026-02-30' }],
      }),
    ).toBeUndefined();

    const renderer = new Script(`
      function createElement(tagName, className, textContent) {
        return {
          tagName,
          className: className ?? '',
          textContent: textContent ?? '',
          title: '',
          children: [],
          addEventListener() {},
          append(...children) { this.children.push(...children); },
        };
      }
      function actionButton(label, className, handler) {
        const button = createElement('button', className, label);
        button.addEventListener('click', handler);
        return button;
      }
      function renderedText(node) {
        return [node.textContent, ...node.children.map(renderedText)].join(' ');
      }
      ${sourceSection(
        script,
        'function createGrowthJournalUsageBadge(',
        'function childResourceContextCounts(',
      )}
      ({
        render: (value, source) => ({
          badge: renderedText(createGrowthJournalUsageBadge(value)),
          panel: renderedText(createGrowthJournalContextPanel(value, source)),
        }),
      });
    `).runInNewContext() as {
      render: (value: unknown, source: string) => { badge: string; panel: string };
    };
    const rendered = renderer.render(context, 'provider');
    expect(rendered.badge).toContain('成长日志 · 1 条');
    expect(rendered.panel).toContain('2026年9月8日');
    expect(rendered.panel).toContain('记录了 2 项兴趣偏好');
    expect(rendered.panel).toContain('记录了作息');
    expect(rendered.panel).toContain('回答时采用第 4 版');
    expect(rendered.panel).toContain('查看当前记录');
    expect(rendered.panel).not.toContain(journalId);
    expect(rendered.panel).not.toMatch(/provider_context|retrieved|\bv4\b/u);

    const unused = renderer.render({ ...context, disclosure: 'not_disclosed' }, 'local_policy');
    expect(unused.badge).toContain('找到成长日志 · 本轮未使用');
    expect(unused.panel).toContain('没有把它们提供给智能回答');
    const noMatch = renderer.render(
      { status: 'no_match', disclosure: 'not_disclosed', sources: [] },
      'local_policy',
    );
    expect(noMatch.badge).toContain('暂无匹配记录');
    expect(noMatch.panel).toContain('这不代表宝宝从未有过相关记录');
    const unavailable = renderer.render(
      { status: 'unavailable', disclosure: 'not_disclosed', sources: [] },
      'local_policy',
    );
    expect(unavailable.badge).toContain('暂时无法读取');
    expect(unavailable.panel).toContain('不能据此判断没有记录');

    const completion = sourceSection(
      script,
      'function markMessagePending(',
      'function appendFeedbackControls(',
    );
    expect(completion).toContain('createGrowthJournalUsageBadge(turn.growthJournalContext)');
    expect(completion).toContain('createGrowthJournalContextPanel(');
    expect(completion).toContain("querySelectorAll('.message-resource-context')");
    expect(styles).toContain('.growth-journal-usage-badge');
    expect(styles).toContain('.growth-journal-usage-badge.is-not-used');
  });

  it('opens the exact growth-journal source and explains changed, archived or deleted records', async () => {
    const script = await asset('app.js');
    const journalId = '018f32b7-8d92-7a21-8b10-1234567890ab';
    const detailLoader = sourceSection(
      script,
      'async function loadChildGrowthJournalDetail(',
      'function replaceChildGrowthJournalInList(',
    );
    expect(detailLoader).toContain(
      '`/pilot/v1/child-growth-journals/${encodeURIComponent(journalId)}`',
    );
    expect(detailLoader).toContain('record.journalId !== journalId');
    expect(detailLoader).toContain('sessionGeneration !== clientState.sessionGeneration');
    expect(detailLoader).toContain('系统不会用其他记录替代');
    expect(detailLoader).not.toContain('loadChildGrowthJournals(');

    const harness = new Script(`
      const calls = [];
      const RESOURCE_ID_PATTERN =
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
      const clientState = {
        authenticated: true,
        sessionGeneration: 8,
        childGrowthJournalDirty: false,
        childGrowthJournalEditing: null,
        childGrowthJournalDetailAbortController: undefined,
        childGrowthJournalDetailGeneration: 0,
        childGrowthJournalDetail: null,
        childGrowthJournalConflict: false,
      };
      const elements = {
        childProfileFormStatus: {},
        childGrowthJournalDetail: { scrollIntoView(options) { calls.push({ scroll: options }); } },
      };
      class AlphaRequestError extends Error {
        constructor(status, code, publicMessage) {
          super(publicMessage); this.status = status; this.code = code; this.publicMessage = publicMessage;
        }
      }
      let response = {
        journal: {
          journalId: '${journalId}',
          version: 6,
          status: 'archived',
          journal: { observedAt: '2026-09-08', interests: [], routineNotes: '' },
        },
      };
      async function requestJson(path) {
        calls.push({ path });
        if (response instanceof Error) throw response;
        return response;
      }
      function childGrowthJournalMutationFromPayload(value) { return value.journal; }
      function setText() {}
      function updateChildProfileControlAvailability() {}
      function navigateAdminRoute(route) { calls.push({ route }); }
      function selectChildProfileWorkspaceView(kind, view) { calls.push({ kind, view }); }
      function renderChildGrowthJournalDetail() {}
      function beginChildGrowthJournalEdit() {}
      function clearSession() {}
      function normalizeError(error) {
        return { status: error.status ?? 500, publicMessage: error.publicMessage ?? '读取失败' };
      }
      function showToast(message, isError = false) { calls.push({ message, isError }); }
      ${detailLoader}
      ({
        calls,
        open: openGrowthJournalSource,
        resetCalls: () => { calls.length = 0; },
        useDeleted: () => {
          response = Object.assign(new Error('missing'), { status: 404, publicMessage: '不存在' });
        },
      });
    `).runInNewContext({ AbortController }) as {
      calls: Array<Record<string, unknown>>;
      open: (source: unknown) => Promise<void>;
      resetCalls: () => void;
      useDeleted: () => void;
    };
    await harness.open({ journalId, version: 4, observedOn: '2026-09-08' });
    expect(harness.calls).toContainEqual({
      path: `/pilot/v1/child-growth-journals/${journalId}`,
    });
    expect(harness.calls).toContainEqual({ route: 'child/journal' });
    expect(harness.calls).toContainEqual({ kind: 'journal', view: 'query' });
    expect(harness.calls).toContainEqual({
      message: '已打开当前记录；回答时采用第 4 版，现在是第 6 版且已归档。',
      isError: false,
    });
    harness.resetCalls();
    harness.useDeleted();
    await harness.open({ journalId, version: 4, observedOn: '2026-09-08' });
    expect(harness.calls).not.toContainEqual({ route: 'child/journal' });
    expect(harness.calls).toContainEqual({
      message: '这条成长日志现已删除或当前账号无法查看；系统不会用其他记录替代。',
      isError: true,
    });

    const lifecycle = sourceSection(
      script,
      'async function mutateChildGrowthJournalLifecycle(',
      'async function handleChildProfileConfirm(',
    );
    expect(lifecycle).toContain('旧会话中的回答和来源说明不会随这条记录自动删除');
    expect(lifecycle).toContain('旧会话中的回答和来源说明不会自动删除');
  });

  it('uses the current confirmed birth date when rendering historical growth-log ages', async () => {
    const script = await asset('app.js');
    const historyRenderer = sourceSection(
      script,
      'function renderChildProfileHistory(',
      'function appendChildProfileFact(',
    );
    const result = new Script(`
      const stageBirthDates = [];
      const clientState = {
        childProfileConfirmed: { profile: { birthDate: '2024-01-01' } },
        childProfileDraft: { profile: { birthDate: '2024-01-15' } },
      };
      const elements = {
        childProfileHistoryList: { replaceChildren() {} },
      };
      const documentRef = {
        createDocumentFragment() { return { append() {} }; },
      };
      function createElement() { return { append() {} }; }
      function childProfileJournalTimeline(history) { return history; }
      function childProfileTimelineStatus() { return 'history'; }
      function formatProfileTimestamp(value) { return value; }
      function childProfileDifferenceSummary() { return 'changed'; }
      function childProfileStageLabel(_profile, birthDate) {
        stageBirthDates.push(birthDate);
        return 'stage';
      }
      function appendChildProfileFact() {}
      const childProfileRetirementLabels = Object.freeze({});
      ${historyRenderer}
      renderChildProfileHistory([
        {
          version: 3,
          status: 'superseded',
          retirementReason: 'discarded_draft',
          retiredAt: '2026-01-03T00:00:00.000Z',
          confirmedAt: null,
          updatedAt: '2026-01-03T00:00:00.000Z',
          profile: {
            birthDate: '2024-02-01',
            observedAt: '2025-09-01',
            interests: ['未确认内容'],
            routineNotes: '不应展示',
          },
        },
        {
          version: 2,
          status: 'superseded',
          retirementReason: 'legacy_superseded',
          retiredAt: '2026-01-02T12:00:00.000Z',
          confirmedAt: null,
          updatedAt: '2026-01-02T12:00:00.000Z',
          profile: {
            birthDate: '2024-03-01',
            observedAt: '2025-08-15',
            interests: ['来源不明'],
            routineNotes: '不能证明曾确认',
          },
        },
        {
          version: 1,
          status: 'superseded',
          retirementReason: 'replaced_confirmed',
          retiredAt: '2026-01-02T00:00:00.000Z',
          confirmedAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          profile: {
            birthDate: '2024-02-01',
            observedAt: '2025-08-01',
            interests: ['积木'],
            routineNotes: '午睡一次',
          },
        },
      ]);
      ({ stageBirthDates });
    `).runInNewContext() as { stageBirthDates: string[] };

    expect([...result.stageBirthDates]).toEqual(['2024-01-01']);
  });

  it('blocks page exit and cancelled logout while baby-profile input is still local', async () => {
    const script = await asset('app.js');
    const unloadGuards = sourceSection(
      script,
      'function childProfileHasUnsavedLocalInput(',
      'async function loadChildProfile(',
    );
    const unloadResult = new Script(`
      const clientState = {
        childProfileDirty: false,
        childGrowthJournalDirty: false,
      };
      ${unloadGuards}
      function fireBeforeUnload() {
        const event = {
          prevented: 0,
          returnValue: 'untouched',
          preventDefault() { this.prevented += 1; },
        };
        handleChildProfileBeforeUnload(event);
        return { prevented: event.prevented, returnValue: event.returnValue };
      }
      const clean = fireBeforeUnload();
      clientState.childProfileDirty = true;
      const dirty = fireBeforeUnload();
      clientState.childProfileDirty = false;
      clientState.childGrowthJournalDirty = true;
      const journalDirty = fireBeforeUnload();
      ({ clean, dirty, journalDirty });
    `).runInNewContext() as {
      clean: { prevented: number; returnValue: string };
      dirty: { prevented: number; returnValue: string };
      journalDirty: { prevented: number; returnValue: string };
    };

    expect(unloadResult.clean).toMatchObject({ prevented: 0, returnValue: 'untouched' });
    expect(unloadResult.dirty).toMatchObject({ prevented: 1, returnValue: '' });
    expect(unloadResult.journalDirty).toMatchObject({ prevented: 1, returnValue: '' });

    const logoutHandler = sourceSection(
      script,
      'async function handleLogout(',
      'function updateCountdown(',
    );
    expect(logoutHandler.indexOf('globalThis.confirm(')).toBeLessThan(
      logoutHandler.indexOf("requestJson('/pilot/v1/auth/session'"),
    );
    const logoutResult = (await new Script(`
      (async () => {
        const events = [];
        const clientState = {
          busy: false,
          authenticated: true,
          childProfileDirty: true,
        };
        function childProfileHasUnsavedLocalInput() {
          return clientState.childProfileDirty;
        }
        globalThis.confirm = () => { events.push('confirm'); return false; };
        async function requestJson() { events.push('request'); return { status: 'cookie_cleared' }; }
        function setBusy() { events.push('busy'); }
        ${logoutHandler}
        await handleLogout();
        return { events };
      })()
    `).runInNewContext()) as { events: string[] };

    expect([...logoutResult.events]).toEqual(['confirm']);
  });

  it('switches baby-profile query and action views independently without routing or persistence', async () => {
    const script = await asset('app.js');
    const workspaceRouting = sourceSection(
      script,
      'function childProfileWorkspaceElements(',
      'function applyChildProfileState(',
    );
    expect(workspaceRouting).not.toContain('navigateAdminRoute(');
    expect(workspaceRouting).not.toContain('requestJson(');
    expect(workspaceRouting).not.toMatch(/(?:localStorage|sessionStorage)/u);

    const result = new Script(`
      function node() {
        const classes = new Set();
        const attributes = new Map();
        return {
          hidden: false,
          tabIndex: 0,
          focusCount: 0,
          classList: {
            toggle(name, active) { if (active) classes.add(name); else classes.delete(name); },
          },
          setAttribute(name, value) { attributes.set(name, String(value)); },
          focus() { this.focusCount += 1; },
          classes,
          attributes,
        };
      }
      const elements = {
        childProfileBasicQueryTab: node(), childProfileBasicEditTab: node(),
        childProfileBasicQueryView: node(), childProfileBasicEditView: node(),
        childProfileJournalQueryTab: node(), childProfileJournalCreateTab: node(),
        childProfileJournalQueryView: node(), childProfileJournalCreateView: node(),
      };
      const clientState = { childProfileBasicView: 'query', childProfileJournalView: 'query' };
      let availabilityUpdates = 0;
      const actions = [];
      function updateChildProfileControlAvailability() { availabilityUpdates += 1; }
      function startNewChildProfileStage(focusTab) {
        actions.push(['journal', 'create']);
        selectChildProfileWorkspaceView('journal', 'create', focusTab);
      }
      function beginChildProfileIdentityEdit(focusTab) {
        actions.push(['basic', 'edit']);
        selectChildProfileWorkspaceView('basic', 'edit', focusTab);
      }
      ${workspaceRouting}
      function snapshot(kind) {
        const workspace = childProfileWorkspaceElements(kind);
        return {
          state: clientState[workspace.stateKey],
          queryHidden: workspace.queryView.hidden,
          actionHidden: workspace.actionView.hidden,
          querySelected: workspace.queryTab.attributes.get('aria-selected'),
          actionSelected: workspace.actionTab.attributes.get('aria-selected'),
          queryTabIndex: workspace.queryTab.tabIndex,
          actionTabIndex: workspace.actionTab.tabIndex,
          queryFocus: workspace.queryTab.focusCount,
          actionFocus: workspace.actionTab.focusCount,
        };
      }
      selectChildProfileWorkspaceView('basic', 'query');
      selectChildProfileWorkspaceView('journal', 'query');
      const initial = { basic: snapshot('basic'), journal: snapshot('journal') };
      activateChildProfileWorkspaceTab('basic', 'edit', true);
      const basicEdit = { basic: snapshot('basic'), journal: snapshot('journal') };
      let prevented = 0;
      handleChildProfileWorkspaceKeydown({
        key: 'Home',
        currentTarget: elements.childProfileBasicEditTab,
        preventDefault() { prevented += 1; },
      }, 'basic');
      const basicKeyboard = snapshot('basic');
      handleChildProfileWorkspaceKeydown({
        key: 'End',
        currentTarget: elements.childProfileJournalQueryTab,
        preventDefault() { prevented += 1; },
      }, 'journal');
      const journalCreate = { basic: snapshot('basic'), journal: snapshot('journal') };
      ({ initial, basicEdit, basicKeyboard, journalCreate, prevented, availabilityUpdates, actions });
    `).runInNewContext() as {
      initial: Record<string, Record<string, unknown>>;
      basicEdit: Record<string, Record<string, unknown>>;
      basicKeyboard: Record<string, unknown>;
      journalCreate: Record<string, Record<string, unknown>>;
      prevented: number;
      availabilityUpdates: number;
      actions: string[][];
    };
    const normalized = JSON.parse(JSON.stringify(result)) as typeof result;

    expect(normalized.initial['basic']).toMatchObject({
      state: 'query',
      queryHidden: false,
      actionHidden: true,
      querySelected: 'true',
      actionSelected: 'false',
      queryTabIndex: 0,
      actionTabIndex: -1,
    });
    expect(normalized.initial['journal']).toMatchObject({
      state: 'query',
      queryHidden: false,
      actionHidden: true,
      querySelected: 'true',
      actionSelected: 'false',
    });
    expect(normalized.basicEdit['basic']).toMatchObject({
      state: 'edit',
      queryHidden: true,
      actionHidden: false,
      querySelected: 'false',
      actionSelected: 'true',
      actionFocus: 1,
    });
    expect(normalized.basicEdit['journal']).toEqual(normalized.initial['journal']);
    expect(normalized.basicKeyboard).toMatchObject({
      state: 'query',
      queryHidden: false,
      actionHidden: true,
      queryFocus: 1,
    });
    expect(normalized.journalCreate['basic']).toEqual(normalized.basicKeyboard);
    expect(normalized.journalCreate['journal']).toMatchObject({
      state: 'create',
      queryHidden: true,
      actionHidden: false,
      actionFocus: 1,
    });
    expect(normalized.prevented).toBe(2);
    expect(normalized.actions).toEqual([
      ['basic', 'edit'],
      ['journal', 'create'],
    ]);
    expect(normalized.availabilityUpdates).toBe(5);
  });

  it('collapses only consecutive duplicate growth-log revisions', async () => {
    const [html, script] = await Promise.all([asset('index.html'), asset('app.js')]);
    expect(html).toContain('连续且内容相同的版本会合并');

    const recordGuard = sourceSection(script, 'function isRecord(', 'function stringValue(');
    const legacyObservationGuard = sourceSection(
      script,
      'function hasLegacyChildProfileObservation(',
      'function validAsqAssessmentDate(',
    );
    const signature = sourceSection(
      script,
      'function childProfileObservationSignature(',
      'function childProfileDraftKind(',
    );
    const timeline = sourceSection(
      script,
      'function childProfileJournalTimeline(',
      'function renderChildProfileHistory(',
    );
    const versions = new Script(`
      ${recordGuard}
      ${legacyObservationGuard}
      ${signature}
      ${timeline}
      const profileA = Object.freeze({
        observedAt: '2026-03-01',
        interests: Object.freeze(['积木']),
        routineNotes: '午睡一次',
      });
      const profileB = Object.freeze({
        observedAt: '2026-02-01',
        interests: Object.freeze(['绘本']),
        routineNotes: '午睡两次',
      });
      childProfileJournalTimeline([
        { version: 5, status: 'confirmed', profile: profileA },
        { version: 4, status: 'superseded', profile: profileA },
        { version: 3, status: 'superseded', profile: profileB },
        { version: 2, status: 'superseded', profile: profileA },
        { version: 1, status: 'superseded', profile: profileA },
      ]).map(({ version }) => version);
    `).runInNewContext() as number[];

    expect([...versions]).toEqual([5, 2, 3]);
  });

  it('offers one evidence-first document intake that routes to ASQ or health review forms', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);
    for (const id of [
      'document-intake',
      'document-intake-file',
      'document-intake-target',
      'document-intake-analyze',
      'document-intake-result',
      'document-intake-route',
      'document-intake-fields',
      'document-intake-open-target',
      'document-intake-export-feedback',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('上传一次，自动识别资料类型并路由');
    expect(script).toContain("'/pilot/v1/documents/intake-preview'");
    expect(script).toContain("format: 'local-document-intake-feedback/v1'");
    expect(html).toContain('<option value="auto">自动识别</option>');
    expect(script).toContain('targetDocumentType,');
    expect(script).toContain('openDocumentIntakeTarget');
    expect(script).toContain('exportDocumentIntakeFeedback');
    expect(script).not.toMatch(
      /(?:localStorage|sessionStorage)[\s\S]{0,120}documentIntake|documentIntake[\s\S]{0,120}(?:localStorage|sessionStorage)/u,
    );
    expect(styles).toContain('.document-intake__field');
  });

  it('plans only configured file parsers when there is no base OCR adapter', async () => {
    const script = await asset('app.js');
    const functions = [
      sourceSection(script, 'function isRecord(', 'function createElement('),
      sourceSection(script, 'function safeProviderText(', 'function legacyDocumentParserSettings('),
      sourceSection(script, 'function hasAsciiControlCharacter(', 'function validProofFile('),
      sourceSection(
        script,
        'function normalizedAsqSourceMimeType(',
        'function validAsqSourceFile(',
      ),
      sourceSection(
        script,
        'function unavailableAsqSemanticStatus(',
        'function parseAsqOcrCandidate(',
      ),
      sourceSection(script, 'function asqCapabilitiesSupport(', 'function updateAsqOcrGuidance('),
      sourceSection(
        script,
        'function updateAsqControlAvailability(',
        'async function loadAsqReports(',
      ),
    ];
    const clientState: Record<string, unknown> = {
      authenticated: true,
      asqCanEdit: true,
      asqLoadState: 'ready',
      asqOcrStatusState: 'ready',
      asqBusy: false,
      asqOcrBusy: false,
      busy: false,
    };
    const file = { type: 'application/pdf', size: 100 };
    const analyze = { disabled: false };
    const save = { disabled: true };
    const { decode, plan, updateButtons } = new Script(
      functions.join('\n') +
        '\n({ decode: asqOcrStatusFromPayload, plan: asqDocumentParsingPlan, updateButtons: updateAsqControlAvailability })',
    ).runInNewContext({
      ASQ_SOURCE_MIME_TYPES: new Set(['application/pdf', 'image/jpeg', 'image/png']),
      DOCUMENT_PARSER_IDS: new Set(['local_pipeline', 'docling_local', 'qwen_ocr']),
      PROVIDER_MODEL_MAX_LENGTH: 128,
      clientState,
      validAsqSourceFile: () => true,
      currentAsqOcrSourceFile: () => file,
      elements: {
        asqSourceFile: {},
        asqStage: {},
        asqAssessmentDate: {},
        asqDomains: {},
        asqNotes: {},
        asqReviewedAgainstSource: {},
        asqSaveButton: save,
        asqResetButton: {},
        asqCorrectionParentButton: {},
        asqOcrButton: analyze,
        asqReloadButton: {},
        asqReportList: { querySelectorAll: () => [] },
      },
    }) as {
      decode: (input: object) => object | undefined;
      plan: (status: object, file: object) => unknown;
      updateButtons: () => void;
    };
    const noBase = { provider: null, capabilities: null };
    const local = {
      selectedParser: 'local_pipeline',
      available: false,
      label: '基础 OCR 未启用',
      providerId: null,
      model: null,
      execution: 'local',
      sourceLeavesDevice: false,
      supportedMimeTypes: [],
      maxInputBytes: 0,
      fallbackParser: null,
    };
    function expectAnalyzeAvailable(status: object | undefined, available: boolean) {
      clientState['asqOcrProvider'] = status;
      updateButtons();
      expect(analyze.disabled).toBe(!available);
      expect(save.disabled).toBe(false);
    }
    const localStatus = decode({ ...noBase, documentParsing: local });
    expect(localStatus).toMatchObject({ mode: null, documentParsing: { available: false } });
    expect(plan(localStatus!, file)).toBeUndefined();
    expectAnalyzeAvailable(localStatus, false);
    expect(decode(noBase)).toBeUndefined();
    for (const [id, providerId, model, execution] of [
      ['docling_local', 'docling', 'docling-standard-pipeline', 'local'],
      ['qwen_ocr', 'qwen', 'qwen3.5-ocr', 'cloud'],
    ]) {
      const parser = {
        ...local,
        selectedParser: id,
        available: true,
        label: providerId,
        providerId,
        model,
        execution,
        sourceLeavesDevice: execution === 'cloud',
        supportedMimeTypes: ['application/pdf'],
        maxInputBytes: 1024,
      };
      const status = decode({ ...noBase, documentParsing: parser });
      expect(status).toMatchObject({
        mode: null,
        documentParsing: { selectedParser: id, available: true },
      });
      expectAnalyzeAvailable(status, true);
      expect(plan(status!, file)).toMatchObject({
        expectedParser: id,
        sourceLeavesDevice: execution === 'cloud',
        plannedFallback: false,
      });
      expect(plan(status!, { ...file, size: 2048 })).toBeUndefined();
      const unavailable = decode({ ...noBase, documentParsing: { ...parser, available: false } });
      expect(unavailable).toBeDefined();
      expect(plan(unavailable!, file)).toBeUndefined();
      expectAnalyzeAvailable(unavailable, false);
      expect(
        decode({ ...noBase, documentParsing: { ...parser, fallbackParser: 'local_pipeline' } }),
      ).toBeUndefined();
    }
  });

  it('enables unified intake only for independent parsers or an available local base parser', async () => {
    const script = await asset('app.js');
    const analyze = { disabled: false };
    const fileInput = { disabled: true };
    let parser = { id: 'local_pipeline', available: true, execution: 'local', label: 'OCR' };
    const render = new Script(
      sourceSection(
        script,
        'function supportsDocumentFileIntake(',
        'function updateDocumentIntakeFile(',
      ) + '\nupdateDocumentIntakeAvailability',
    ).runInNewContext({
      setText: () => undefined,
      selectedDocumentParser: () => parser,
      validAsqSourceFile: () => true,
      clientState: { authenticated: true, documentIntakeFile: { type: 'application/pdf' } },
      elements: {
        documentIntakeParser: {},
        documentIntakeFile: fileInput,
        documentIntakeTarget: {},
        documentIntakeAnalyze: analyze,
        documentIntakeOpenTarget: {},
        documentIntakeExportFeedback: {},
      },
    }) as () => void;
    for (const [id, available, execution, expected] of [
      ['local_pipeline', false, 'local', false],
      ['local_pipeline', true, 'local', true],
      ['local_pipeline', true, 'cloud', false],
      ['docling_local', true, 'local', true],
      ['qwen_ocr', true, 'cloud', true],
      ['qwen_ocr', false, 'cloud', false],
    ] as const) {
      parser = { id, available, execution, label: id };
      render();
      expect(analyze.disabled).toBe(!expected);
      expect(fileInput.disabled).toBe(false);
    }
  });

  it.each([false, true])(
    'keeps health manual entry enabled with independent Docling available=%s',
    async (docling) => {
      const script = await asset('app.js');
      const options = [
        { value: 'local_pipeline', disabled: false },
        { value: 'docling_local', disabled: false },
      ];
      const parserSelect = { value: 'local_pipeline', options };
      const analyze = { disabled: false };
      const save = { disabled: true };
      const statusText = { textContent: '' };
      const scriptParts = [
        sourceSection(script, 'function isRecord(', 'function createElement('),
        sourceSection(
          script,
          'function healthExamStatusFromPayload(',
          'function healthExamCandidateFromPayload(',
        ),
        sourceSection(
          script,
          'function updateHealthExamControlAvailability(',
          'function clearHealthExamSuggestions(',
        ),
        sourceSection(
          script,
          'async function loadHealthExamStatus(',
          'function updateHealthExamSelectedFile(',
        ),
        'loadHealthExamStatus();',
      ];
      await new Script(scriptParts.join('\n')).runInNewContext({
        clientState: {
          authenticated: true,
          healthExamCanEdit: true,
          healthExamLoadState: 'ready',
          healthExamStatusGeneration: 0,
        },
        HEALTH_EXAM_PARSER_IDS: new Set(options.map(({ value }) => value)),
        ASQ_SOURCE_MIME_TYPES: new Set(['application/pdf']),
        healthExamControls: {},
        validAsqSourceFile: () => true,
        requestJson: () =>
          Promise.resolve({
            schemaId: 'child-health-exam/v1',
            registryVersion: 'local-business-schema-registry-v1',
            persistenceAvailable: true,
            maxInputBytes: 1024,
            supportedMimeTypes: ['application/pdf'],
            parsers: [
              { id: 'local_pipeline', label: '基础 OCR', available: false },
              { id: 'docling_local', label: 'Docling', available: docling },
            ],
            semanticAnalysis: {
              available: false,
              recognizedTextLeavesDevice: false,
              selectedProvider: null,
            },
          }),
        elements: {
          healthExamSourceFile: { files: [{ size: 100, type: 'application/pdf' }] },
          healthExamParserSelect: parserSelect,
          healthExamAnalyzeButton: analyze,
          healthExamSaveButton: save,
          healthExamFormStatus: {},
          healthExamReportList: { querySelectorAll: () => [] },
          healthExamAnalysisEngine: {},
          healthExamAccessState: statusText,
          healthExamProcessingStatus: {},
          healthExamReviewedAgainstSource: {},
          healthExamResetButton: {},
          healthExamCorrectionParentButton: {},
          healthExamReloadButton: {},
        },
      });
      expect(options.map(({ disabled }) => disabled)).toEqual([true, !docling]);
      expect(parserSelect.value).toBe(docling ? 'docling_local' : '');
      expect(analyze.disabled).toBe(!docling);
      expect(save.disabled).toBe(false);
      expect(statusText.textContent).toBe(docling ? '解析与保存可用' : '可手工录入并保存');
    },
  );

  it('supports reviewed ASQ-3 reports, transient OCR suggestions and a longitudinal matrix', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);

    for (const id of [
      'child-profile-tablist',
      'child-profile-tab-basic',
      'child-profile-tab-journal',
      'child-profile-tab-asq',
      'child-profile-panel-basic',
      'child-profile-panel-journal',
      'child-profile-panel-asq',
      'asq-report-form',
      'asq-source-file',
      'asq-ocr-engine',
      'asq-ocr-button',
      'asq-ocr-status',
      'asq-ocr-result',
      'asq-ocr-summary',
      'asq-ocr-issues',
      'asq-detected-document-type',
      'asq-document-parser-outcome',
      'asq-suggested-storage-target',
      'asq-semantic-engine',
      'asq-field-mappings',
      'asq-source-preview',
      'asq-source-pdf-preview',
      'asq-source-image-preview',
      'asq-preview-close-button',
      'asq-stage',
      'asq-assessment-date',
      'asq-score-communication',
      'asq-score-gross-motor',
      'asq-score-fine-motor',
      'asq-score-problem-solving',
      'asq-score-personal-social',
      'asq-result-communication',
      'asq-result-gross-motor',
      'asq-result-fine-motor',
      'asq-result-problem-solving',
      'asq-result-personal-social',
      'asq-reviewed-against-source',
      'asq-save-button',
      'asq-report-list',
      'asq-trend-container',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }

    expect(html).toContain('role="tablist"');
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('aria-controls="child-profile-panel-asq"');
    expect(html).toContain('accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"');
    expect(html).toContain('最大 8 MiB');
    expect(html).toContain('选择和预览不会自动启动 OCR');
    expect(html).toMatch(/OCR\s+与模型建议可能有误/u);
    expect(html).toContain('识别、理解并预填');
    expect(html).toContain('资料解析方式与对话模型分别选择');
    expect(html).toContain('只有选择云端文档解析并逐次确认后');
    expect(html).toContain('选择这份报告的解析方式');
    expect(html).toContain('本地 Docling（PDF/图片，实验）');
    expect(html).toContain('提取版面、表格与文字');
    expect(html).toContain('原件不离开本机');
    expect(html).toContain('Qwen3.5-OCR 云端解析');
    expect(html).toContain('切换不会改变对话模型，也不会开始上传或识别');
    const asqFormStart = html.indexOf('id="asq-report-form"');
    const parserSelector = html.indexOf('id="document-parser-settings"');
    const asqOcrStart = html.indexOf('class="asq-ocr"');
    const asqFormEnd = html.indexOf('</form>', asqFormStart);
    expect(asqFormStart).toBeGreaterThanOrEqual(0);
    expect(parserSelector).toBeGreaterThan(asqFormStart);
    expect(parserSelector).toBeLessThan(asqOcrStart);
    expect(asqOcrStart).toBeLessThan(asqFormEnd);
    expect(html).toContain('type="application/pdf"');
    expect(html).toContain('alt="ASQ-3 报告原件预览"');
    expect(html).toContain('同一阶段可以重复评测，不会覆盖以前的报告');
    expect(html).toContain('不同阶段题目不同');
    expect(html).toContain('主监护人可以永久删除符合条件的重复报告及其原件');
    for (const result of ['on_schedule', 'above_cutoff', 'monitoring', 'below_cutoff']) {
      expect(html).toContain(`value="${result}"`);
      expect(script).toContain(result);
    }
    const stageSelect = html.slice(
      html.indexOf('id="asq-stage"'),
      html.indexOf('</select>', html.indexOf('id="asq-stage"')),
    );
    expect(stageSelect.match(/<option value="\d+">/gu)).toHaveLength(21);

    expect(script).toContain("requestJson('/pilot/v1/asq3-reports', { method: 'GET' })");
    expect(script).toContain("method: editingReport === null ? 'POST' : 'PATCH'");
    expect(script).toContain('expectedVersion: editingReport.version');
    expect(script).toContain('clientState.asqFormSourceFile');
    expect(script).toContain("createElement('button', 'secondary-button', '编辑草稿')");
    expect(script).toContain("createElement('button', 'secondary-button', '预览原件')");
    expect(script).toContain('async function fetchAsqSourceBlob(report, signal)');
    expect(script).toContain('new globalThis.File([blob], report.source.fileName');
    expect(script).toContain('clientState.asqRetainedSourceFile = sourceFile');
    expect(script).toContain('asqDomainControls[key].score.value');
    expect(script).toContain('asqDomainControls[key].result.value');
    expect(script).toContain('globalThis.URL.createObjectURL(source)');
    expect(script).toContain('globalThis.URL.revokeObjectURL(clientState.asqPreviewObjectUrl)');
    expect(script).toContain(
      "globalThis.addEventListener('pagehide', clearAsqTransientBrowserState)",
    );
    expect(script).toContain('elements.asqPdfPreview.data = objectUrl');
    expect(script).toContain('elements.asqImagePreview.src = objectUrl');
    expect(script).toContain('elements.asqReviewedAgainstSource.checked = false');
    expect(script).toContain("action === 'discard' || action === 'delete' ? 'DELETE' : 'POST'");
    expect(script).toContain('/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}/confirm');
    expect(script).toContain('/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}/draft');
    expect(script).toContain('/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}/deactivate');
    expect(script).toContain('delete: `/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}`');
    expect(script).toContain('/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}/source');
    expect(script).toContain('dataBase64');
    expect(script).toContain('reviewedAgainstSource: true');
    expect(script).toContain('expectedVersion: report.version');
    expect(script).toContain('randomIdempotencyKey()');
    expect(script).toContain('matchingAsqSaveIdempotencyKey(');
    expect(script).not.toContain('clientState.asqRetry?.file === formValue.file');
    expect(script).toMatch(/formValue\.file === undefined\s*\? '正在保留已有原件并保存修改…'/u);
    expect(script).toContain('...(formValue.file === undefined');
    expect(script).toContain("? '重试保存'");
    expect(script).toContain(
      ".filter(({ status, isCurrent }) => status === 'confirmed' && isCurrent)",
    );
    expect(script).toContain("'创建修正版'");
    expect(script).toContain('reviewedCorrectionDiff: true');
    expect(script).toContain('function createReportCorrectionDiff(report, reports, kind)');
    expect(script).toContain(
      'function createReportCorrectionReviewControl(kind, report, confirmButton)',
    );
    expect(html).toContain('id="asq-correction-parent-button"');
    expect(script).toContain("focusCorrectionEditorParent('asq')");
    expect(script).toContain('查看被修正的第 ${navigationParent.revisionNumber} 版');
    expect(script).toContain(
      '我已逐项核对第 ${report.revisionNumber} 版相对第 ${parent.revisionNumber} 版',
    );
    expect(script).toContain('candidate.correctedFromId === report.id &&');
    expect(script).toContain('!isDiscardedReportCorrection(candidate)');
    expect(script).toContain('`新修正版 · 修正第 ${correcting.revisionNumber} 版`');
    expect(script).not.toContain('revisionNumber - 1');
    expect(styles).toContain('.report-correction-diff');
    expect(styles).toContain('.report-lineage-navigation');
    expect(styles).toContain('.report-deletion-note');
    expect(script).toContain('该记录属于已确认修正链；本阶段不支持单独永久删除其中一个版本。');
    expect(script).toContain("createElement('table', 'asq-trend-table')");
    expect(script).toContain("typeof payload.canDeactivate !== 'boolean'");
    expect(script).toContain("typeof payload.canDelete !== 'boolean'");
    expect(script).toContain("createElement('button', 'danger-button', '永久删除')");
    expect(script).toContain('confirmPermanentDeletion: true');
    expect(script).toContain('结构化数据和报告原件都会从本地数据库中删除，且无法恢复');
    expect(script).toContain('value.sizeBytes > ASQ_SOURCE_MAX_BYTES');
    expect(script).toContain('generation !== clientState.asqRequestGeneration');
    expect(script).toContain('function currentLocalDateString(date = new Date())');
    expect(script).toContain('value <= currentLocalDateString()');
    expect(script).toContain('!validAsqAssessmentDate(value.assessmentDate)');
    expect(script).toContain('!validAsqAssessmentDate(assessmentDate)');
    expect(script).toContain('elements.asqAssessmentDate.max = currentLocalDateString()');
    expect(script).not.toContain('elements.asqAssessmentDate.max = currentUtcDateString()');
    expect(script).toContain("code === 'asq3_report_capacity_reached'");
    expect(script).toContain(
      'ASQ-3 报告最多保留 256 份，请先整理已有报告；放弃草稿或停用报告仍算保留历史，不会释放名额。',
    );

    const lineageValidator = sourceSection(
      script,
      'function validReportLineageCollection',
      'function reportCorrectionParent',
    );
    const root = {
      id: 'asq3_root',
      lineageRootId: 'asq3_root',
      correctedFromId: null,
      revisionNumber: 1,
      isCurrent: true,
      status: 'confirmed',
      confirmedAt: '2026-10-01T00:00:00.000Z',
    };
    const discardedAttempt = {
      id: 'asq3_discarded',
      lineageRootId: 'asq3_root',
      correctedFromId: 'asq3_root',
      revisionNumber: 2,
      isCurrent: false,
      status: 'superseded',
      confirmedAt: null,
    };
    const retryDraft = {
      id: 'asq3_retry',
      lineageRootId: 'asq3_root',
      correctedFromId: 'asq3_root',
      revisionNumber: 3,
      isCurrent: false,
      status: 'draft',
      confirmedAt: null,
    };
    const validatesLineage = (reports: unknown[]): boolean =>
      new Script(
        `${lineageValidator}\nvalidReportLineageCollection(${JSON.stringify(reports)});`,
      ).runInNewContext() as boolean;
    expect(validatesLineage([root, discardedAttempt, retryDraft])).toBe(true);
    expect(
      validatesLineage([
        root,
        discardedAttempt,
        retryDraft,
        { ...retryDraft, id: 'asq3_second_active', revisionNumber: 4 },
      ]),
    ).toBe(false);

    const localDateFunction = script.slice(
      script.indexOf('function currentLocalDateString'),
      script.indexOf('function utf8ByteLength'),
    );
    const localDate: unknown = new Script(`${localDateFunction}\ncurrentLocalDateString({
      getFullYear: () => 2026,
      getMonth: () => 8,
      getDate: () => 8,
    });`).runInNewContext();
    expect(localDate).toBe('2026-09-08');
    const resetHandler = script.slice(
      script.indexOf('function resetAsqEntryForm'),
      script.indexOf('function handleAsqReset'),
    );
    const clearReports = script.slice(
      script.indexOf('function clearAsqReports'),
      script.indexOf('function updateAsqControlAvailability'),
    );
    const clearSession = script.slice(
      script.indexOf('function clearSession'),
      script.indexOf('async function handleLogout'),
    );
    expect(resetHandler).toContain('revokeAsqPreview()');
    expect(clearReports).toContain('resetAsqEntryForm()');
    expect(clearSession).toContain('clearAsqReports()');
    const editHandler = script.slice(
      script.indexOf('async function handleAsqEdit'),
      script.indexOf('async function handleAsqConfirm'),
    );
    expect(editHandler).not.toContain('clientState.asqFormSourceFile = sourceFile');
    expect(resetHandler).toContain('clientState.asqRetainedSourceFile = undefined');

    expect(script).toContain("requestJson('/pilot/v1/asq3-reports/ocr/status'");
    expect(script).toContain("requestJson('/pilot/v1/asq3-reports/ocr-preview'");
    expect(script).toContain('const OCR_REQUEST_TIMEOUT_MS = 150_000');
    expect(script).toContain('timeoutMs: OCR_REQUEST_TIMEOUT_MS');
    expect(script).toContain('value.provider.execution');
    expect(script).toContain("value.status === 'suggested'");
    expect(script).toContain('extraction.documentParsing.selectedParser !== plan.selectedParser');
    expect(script).toContain('cloudDisclosureConsent: consent.cloudDisclosureConsent');
    expect(script).toContain('semanticAnalysisConsent: consent.semanticAnalysisConsent');
    expect(script).toContain('semanticAnalysisConsent: semantic.available');
    expect(script).toContain(
      'semanticAnalysisConsent: semantic.available && (!cloudSemantic || approved)',
    );
    expect(script.match(/await loadAsqOcrStatus\(\);/gu)).toHaveLength(3);
    expect(script).toContain('value.recognizedTextLeavesDevice');
    expect(script).toContain("ASQ_DOCUMENT_TYPES = new Set(['asq3_report', 'unknown'])");
    expect(script).toContain("storageTarget !== 'asq3_report_draft'");
    expect(script).toContain("extraction.routing.documentType !== 'asq3_report'");
    expect(script).toContain("extraction.semanticModel.status === 'applied'");
    expect(script).toContain('mapping.literalVerified');
    expect(script).toContain('asqFieldMappingSourcePresentations');
    expect(script).toContain("document_parser: '结构化文档解析'");
    expect(script).toContain('elements.asqDetectedDocumentType');
    expect(script).toContain('elements.asqSuggestedStorageTarget');
    expect(script).toContain('elements.asqSemanticEngine');
    expect(script).toContain('elements.asqFieldMappings.replaceChildren');
    expect(script).toContain("parser.selectedParser === 'qwen_ocr'");
    expect(script).toContain("parser.selectedParser === 'docling_local'");
    expect(script).toContain("expectedParser: 'local_pipeline'");
    expect(script).toContain("extraction.documentParsing.status === 'fallback'");
    expect(script).toContain('已自动回退本地 OCR');
    const documentParserFailurePresentationSource = script.slice(
      script.indexOf('const asqDocumentParserFailurePresentations'),
      script.indexOf('const elements = Object.freeze'),
    );
    const documentParserFailureLabelSource = script.slice(
      script.indexOf('function asqDocumentParserFailureLabel'),
      script.indexOf('function asqDocumentParsingResultLabel'),
    );
    const parserFailureLabel = (
      failureCode: unknown,
      selectedParser: 'qwen_ocr' | 'docling_local' = 'qwen_ocr',
    ): unknown =>
      new Script(`${documentParserFailurePresentationSource}\n${documentParserFailureLabelSource}
        asqDocumentParserFailureLabel(${JSON.stringify(failureCode)}, ${JSON.stringify(
          selectedParser,
        )});`).runInNewContext();
    for (const [failureCode, expectedLabel] of [
      ['PROVIDER_REGION_NOT_APPROVED', '当前 Qwen 配置尚未获准处理家庭资料'],
      ['PROVIDER_INPUT_INVALID', '上传文件未通过云端解析校验'],
      ['PROVIDER_AUTHENTICATION_FAILED', '认证失败，请检查 API Key 或模型权限'],
      ['PROVIDER_RATE_LIMITED', '请求被限流或账户额度不足'],
      ['PROVIDER_TIMEOUT', '云端解析超时'],
      ['PROVIDER_UPSTREAM_REJECTED', '云服务拒绝了本次请求'],
      ['PROVIDER_INVALID_OUTPUT', '云端返回内容不符合结构要求'],
      ['PROVIDER_CONFIGURATION_INVALID', 'Qwen OCR 配置无效'],
      ['PROVIDER_UPSTREAM_UNAVAILABLE', '云服务暂时不可用'],
      ['PROVIDER_PAYLOAD_TOO_LARGE', '文件超过云端解析大小限制'],
      ['PROVIDER_CAPABILITY_UNAVAILABLE', '云端文档解析能力当前不可用'],
      ['DOCUMENT_PARSER_NOT_CONSENTED', '未授权发送原件到云端'],
      ['PROVIDER_LOCAL_EXECUTION_FAILED', '本地 Docling 服务未就绪或解析失败'],
    ]) {
      expect(parserFailureLabel(failureCode)).toBe(expectedLabel);
    }
    expect(parserFailureLabel('UNTRUSTED_UPSTREAM_DETAIL')).toBe('云端解析失败');
    expect(parserFailureLabel(null)).toBe('云端解析失败');
    for (const [failureCode, expectedLabel] of [
      ['PROVIDER_CONFIGURATION_INVALID', '本地 Docling 尚未完成配置'],
      ['PROVIDER_CAPABILITY_UNAVAILABLE', '本地 Docling 暂不支持该文件'],
      ['PROVIDER_LOCAL_EXECUTION_FAILED', '本地 Docling 服务未就绪或解析失败'],
      ['PROVIDER_TIMEOUT', '本地 Docling 解析超时'],
      ['PROVIDER_INVALID_OUTPUT', '本地 Docling 返回内容不符合结构要求'],
    ]) {
      expect(parserFailureLabel(failureCode, 'docling_local')).toBe(expectedLabel);
    }
    expect(parserFailureLabel('UNTRUSTED_UPSTREAM_DETAIL', 'docling_local')).toBe(
      '本地 Docling 解析失败',
    );
    expect(script).toMatch(
      /asqDocumentParserFailureLabel\(\s*extraction\.documentParsing\.failureCode,\s*extraction\.documentParsing\.selectedParser,?\s*\)/u,
    );
    expect(script).toContain('`${processingLabel}；本地 OCR 已完成`');
    expect(script).toContain('本次确认只对这一次分析有效');
    expect(script).toContain("plan.mimeType === 'application/pdf'");
    expect(script).toContain('这份 PDF 原件直接发送');
    expect(script).toContain('识别出的有界文字发送给');
    expect(script).toContain('分析原报告的近义评估项并匹配 ASQ-3 字段');
    expect(script).toContain('结果用于表单预填，核对后可保存');
    expect(script).toContain('正在等待 Qwen3.5-OCR 原生解析 PDF，随后由当前所选模型做近义字段匹配');
    expect(script).toContain('正在等待本地 Docling 提取版面、表格与文字');
    expect(script).toContain('已自动回退基础本地 OCR');
    expect(script).toContain('选择“取消”仍会仅使用本地 OCR 规则匹配');
    expect(script).toContain("control.value !== ''");
    expect(script).toContain("control.classList.add('is-ocr-suggested')");
    expect(script).toContain('elements.asqReviewedAgainstSource.checked = false');
    expect(script).toContain('generation !== clientState.asqOcrRequestGeneration');
    expect(script).not.toContain('.words');
    expect(script).not.toContain('evidenceLineIds');
    expect(script).not.toContain('modelConfidence');

    const documentPlanningFunctions = script.slice(
      script.indexOf('function asqCapabilitiesSupport'),
      script.indexOf('function updateAsqOcrGuidance'),
    );
    const pdfPlan: unknown = new Script(`
      function normalizedAsqSourceMimeType() { return 'application/pdf'; }
      ${documentPlanningFunctions}
      asqDocumentParsingPlan({
        documentParsing: {
          selectedParser: 'qwen_ocr',
          available: true,
          supportedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
          maxInputBytes: ${String(8 * 1_024 * 1_024)},
          sourceLeavesDevice: true,
          execution: 'cloud',
          label: 'Qwen OCR 文档解析'
        }
      }, { size: 1024 });
    `).runInNewContext();
    expect(pdfPlan).toMatchObject({
      selectedParser: 'qwen_ocr',
      expectedParser: 'qwen_ocr',
      mimeType: 'application/pdf',
      plannedFallback: false,
      sourceLeavesDevice: true,
    });

    const doclingPlan: unknown = new Script(`
      function normalizedAsqSourceMimeType() { return 'application/pdf'; }
      ${documentPlanningFunctions}
      asqDocumentParsingPlan({
        documentParsing: {
          selectedParser: 'docling_local',
          available: true,
          supportedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png'],
          maxInputBytes: ${String(8 * 1_024 * 1_024)},
          sourceLeavesDevice: false,
          execution: 'local',
          label: '本地 Docling（PDF/图片，实验）'
        }
      }, { size: 1024 });
    `).runInNewContext();
    expect(doclingPlan).toMatchObject({
      selectedParser: 'docling_local',
      expectedParser: 'docling_local',
      mimeType: 'application/pdf',
      plannedFallback: false,
      sourceLeavesDevice: false,
      execution: 'local',
    });

    const ocrHandler = script.slice(
      script.indexOf('async function handleAsqOcr'),
      script.indexOf('function revokeAsqPreview'),
    );
    expect(ocrHandler.indexOf('const plan = asqDocumentParsingPlan(provider, file)')).toBeLessThan(
      ocrHandler.indexOf('dataBase64 = await asqFileToBase64(file)'),
    );
    expect(script).not.toMatch(
      /(?:localStorage|sessionStorage)[\s\S]{0,120}asq|asq[\s\S]{0,120}(?:localStorage|sessionStorage)/iu,
    );
    expect(styles).toContain('.child-record-tabs');
    expect(styles).toContain('.asq-domain-row');
    expect(styles).toContain('.asq-source-preview');
    expect(styles).toContain('.asq-ocr-result');
    expect(styles).toContain('.asq-understanding-route');
    expect(styles).toContain('.asq-field-mapping');
    expect(styles).toContain('.document-parser-settings');
    expect(styles).toContain('grid-template-columns: repeat(3, minmax(0, 1fr))');
    expect(styles).toContain('.is-ocr-suggested');
    expect(styles).toContain('.asq-trend-table');
  });

  it.each([
    [
      'asq',
      'asqReportCollectionFromPayload',
      'formatAsqAssessmentDate',
      'asqFormValue',
      'handleAsqSave',
    ],
    [
      'healthExam',
      'healthExamCollectionFromPayload',
      'renderHealthExamUnavailable',
      'healthExamFormValue',
      'handleHealthExamSave',
    ],
  ])(
    'honors separate source, correction and lifecycle grants in the %s form',
    async (kind, decode, next, form, save) => {
      const script = await asset('app.js');
      const collection = new Script(
        sourceSection(script, 'function ' + decode + '(', 'function ' + next + '(') + '\n' + decode,
      ).runInNewContext({
        isRecord: (value: unknown) => typeof value === 'object' && value !== null,
        ASQ_REPORT_LIST_LIMIT: 256,
        validReportLineageCollection: () => true,
      }) as (input: object) => unknown;
      const caregiver = {
        reports: [],
        canEdit: true,
        canReadSource: false,
        canCorrectWithNewSource: true,
        canCorrectWithSavedSource: false,
        canConfirm: false,
        canDeactivate: false,
        canDiscardDraft: false,
        canDelete: false,
      };
      expect(collection(caregiver)).toMatchObject(caregiver);
      expect(collection({ ...caregiver, canReadSource: undefined })).toBeUndefined();
      const guardian = {
        ...caregiver,
        canReadSource: true,
        canCorrectWithSavedSource: true,
        canConfirm: true,
        canDeactivate: true,
      };
      expect(collection(guardian)).toMatchObject(guardian);

      const fileInput = { files: [] };
      const result: unknown = new Script(
        sourceSection(script, 'function ' + form + '(', 'async function ' + save + '(') +
          '\n' +
          form +
          '()',
      ).runInNewContext({
        clientState: {
          [kind + 'EditingReport']: null,
          [kind + 'CorrectingReport']: { id: 'test' },
          [kind + 'CanCorrectWithSavedSource']: false,
        },
        elements: { [kind + 'SourceFile']: fileInput },
        invalidAsqForm: (error: string, control: object) => ({ error, control }),
      });
      expect(result).toMatchObject({
        control: fileInput,
        error: '请选择不超过 8 MiB 的 PDF、JPG 或 PNG 原件。',
      });
    },
  );

  it.each([
    ['asq', 'handleAsqEdit', 'beginAsqCorrection'],
    ['healthExam', 'editHealthExam', 'beginHealthExamCorrection'],
  ])(
    'opens the %s draft for a caregiver without fetching its saved attachment',
    async (kind, edit, next) => {
      const script = await asset('app.js');
      const form = {
        status: 'draft',
        correctedFromId: null,
        version: 1,
        exam: {
          examDate: '2026-01-02',
          ageMonths: 18,
          measurements: { heightCm: 80, weightKg: 10 },
          assessment: '',
        },
        report: { assessmentDate: '2026-01-02', questionnaireIntervalMonths: 18, notes: '' },
      };
      const clientState = {
        authenticated: true,
        [kind + 'CanReadSource']: false,
        [kind + 'CanEdit']: true,
        [kind + 'RequestGeneration']: 0,
      };
      const noop = () => undefined;
      const handler = sourceSection(
        script,
        'async function ' + edit + '(',
        'function ' + next + '(',
      );
      const elements = Object.fromEntries(
        Array.from(
          handler.matchAll(/elements\.\w+/gu),
          ([reference]) =>
            [
              reference.slice('elements.'.length),
              { value: '', focus: noop, scrollIntoView: noop, setAttribute: noop },
            ] as const,
        ),
      );
      let sourceRequests = 0;
      const fetchOriginal = () => {
        sourceRequests += 1;
        throw new Error('unexpected source request');
      };
      await new Script(handler + '\n' + edit + '(form)').runInNewContext({
        form,
        clientState,
        elements,
        AbortController,
        REQUEST_TIMEOUT_MS: 1000,
        setTimeout,
        clearTimeout,
        asqDomainPresentations: [],
        setText: noop,
        abortHealthExamRequest: noop,
        resetAsqEntryForm: noop,
        resetHealthExamForm: noop,
        updateHealthExamControlAvailability: noop,
        updateAsqControlAvailability: noop,
        updateAsqNotesCount: noop,
        updateAsqFormMode: noop,
        updateAsqOcrGuidance: noop,
        selectRecordWorkspaceView: noop,
        reportCorrectionParent: noop,
        fetchAsqSourceBlob: fetchOriginal,
        fetchHealthExamSourceFile: fetchOriginal,
      });
      expect(sourceRequests).toBe(0);
      expect(clientState).toMatchObject({ [kind + 'EditingReport']: form, [kind + 'Busy']: false });
      expect(elements[kind === 'asq' ? 'asqAssessmentDate' : 'healthExamDate']?.value).toBe(
        '2026-01-02',
      );
    },
  );

  it('keeps reviewed health fields on attachment changes and clears suggestions from the previous file', async () => {
    const script = await asset('app.js');
    const noop = () => undefined;
    const field = (value: string, suggested: boolean) => ({
      value,
      classList: { remove: noop },
      hasAttribute: (name: string) => name === 'data-ocr-suggestion' && suggested,
      removeAttribute: noop,
    });
    const healthExamControls = {
      examDate: field('2026-01-02', false),
      assessment: field('已人工修订', false),
      heightCm: field('80', true),
    };
    const reviewed = { checked: true };
    const file = new File(['replacement'], 'replacement.pdf', { type: 'application/pdf' });
    const state = { healthExamCorrectingReport: { id: 'parent' }, healthExamSourceFile: undefined };
    new Script(
      sourceSection(
        script,
        'function clearHealthExamSuggestions(',
        'function revokeHealthExamPreview(',
      ) +
        sourceSection(
          script,
          'function updateHealthExamSelectedFile(',
          'function healthExamParserLabel(',
        ) +
        'updateHealthExamSelectedFile(file);',
    ).runInNewContext({
      file,
      clientState: state,
      healthExamControls,
      elements: {
        healthExamReviewedAgainstSource: reviewed,
        healthExamAnalysisResult: {},
        healthExamAnalysisIssues: { replaceChildren: noop },
        healthExamSourceFile: { files: [file] },
      },
      validAsqSourceFile: () => true,
      abortHealthExamRequest: noop,
      setText: noop,
      showHealthExamPreview: noop,
      updateHealthExamControlAvailability: noop,
    });
    expect(healthExamControls.examDate.value).toBe('2026-01-02');
    expect(healthExamControls.assessment.value).toBe('已人工修订');
    expect(healthExamControls.heightCm.value).toBe('');
    expect(reviewed.checked).toBe(false);
    expect(state.healthExamSourceFile).toBe(file);
  });

  it('requires fresh review and clears ASQ suggestions when unified intake replaces a form attachment', async () => {
    const script = await asset('app.js');
    const noop = () => undefined;
    const score = { value: '45' };
    const reviewed = { checked: true };
    const file = new File(['new'], 'new.pdf', { type: 'application/pdf' });
    const state = {
      documentIntakeResult: { routing: { documentType: 'asq3_report' }, fields: [] },
      documentIntakeFile: file,
      asqFormSourceFile: undefined,
    };
    new Script(
      sourceSection(
        script,
        'function openDocumentIntakeTarget(',
        'function exportDocumentIntakeFeedback(',
      ) +
        sourceSection(script, 'function updateAsqSelectedFile(', 'function updateAsqNotesCount(') +
        sourceSection(script, 'function clearAsqOcrResult(', 'function asqCapabilitiesSupport(') +
        'openDocumentIntakeTarget();',
    ).runInNewContext({
      clientState: state,
      elements: {
        asqSourceFile: {},
        asqReviewedAgainstSource: reviewed,
        asqOcrResult: {},
        asqFieldMappings: { replaceChildren: noop },
        asqOcrIssues: { replaceChildren: noop },
        asqReportForm: { querySelectorAll: () => [score], scrollIntoView: noop },
      },
      abortAsqOcrRequest: noop,
      clearAsqOcrSuggestionMarks: noop,
      createElement: noop,
      validAsqSourceFile: () => true,
      setText: noop,
      showAsqSourcePreview: noop,
      updateAsqFormMode: noop,
      updateAsqOcrGuidance: noop,
      selectChildProfileTab: noop,
      selectRecordWorkspaceView: noop,
      updateAsqControlAvailability: noop,
      updateHealthExamControlAvailability: noop,
    });
    expect(score.value).toBe('');
    expect(reviewed.checked).toBe(false);
    expect(state.asqFormSourceFile).toBe(file);
  });

  it.each(['edit', 'correct'] as const)(
    'sends the attachment selected by unified intake when saving a health %s',
    async (mode) => {
      const script = await asset('app.js');
      const noop = () => undefined;
      const saved = new File(['old'], 'old.pdf', { type: 'application/pdf' });
      const imported = new File(['new'], 'new.pdf', { type: 'application/pdf' });
      const target = { id: 'report', version: 2 };
      const state = {
        authenticated: true,
        healthExamCanEdit: true,
        healthExamLoadState: 'ready',
        healthExamRequestGeneration: 0,
        healthExamEditingReport: mode === 'edit' ? target : null,
        healthExamCorrectingReport: mode === 'correct' ? target : null,
        healthExamRetainedSourceFile: mode === 'edit' ? saved : undefined,
        healthExamSourceFile: mode === 'edit' ? saved : undefined,
        documentIntakeFile: imported,
        documentIntakeResult: { routing: { documentType: 'child_health_exam' }, fields: [] },
      };
      const requests: Array<{ path: string; body: Record<string, unknown> }> = [];
      const harness = new Script(
        sourceSection(
          script,
          'function openDocumentIntakeTarget(',
          'function exportDocumentIntakeFeedback(',
        ) +
          sourceSection(
            script,
            'async function handleHealthExamSave(',
            'async function mutateHealthExam(',
          ) +
          '({ transfer: openDocumentIntakeTarget, save: () => handleHealthExamSave({preventDefault() {}}) });',
      ).runInNewContext({
        clientState: state,
        elements: {
          healthExamPanel: { setAttribute: noop },
          healthExamForm: { scrollIntoView: noop },
          healthExamSourceFile: { files: [] },
        },
        AbortController,
        setTimeout,
        clearTimeout,
        STRUCTURED_REPORT_SAVE_TIMEOUT_MS: 1000,
        updateHealthExamSelectedFile: (file: File) => {
          state.healthExamSourceFile = file;
        },
        healthExamFormValue: () => ({ file: state.healthExamSourceFile, exam: { ageMonths: 18 } }),
        requestJson: (path: string, options: { body: string }) =>
          requests.push({ path, body: JSON.parse(options.body) as Record<string, unknown> }),
        asqFileToBase64: async (file: File) =>
          Buffer.from(await file.arrayBuffer()).toString('base64'),
        normalizedAsqSourceMimeType: (file: File) => file.type,
        healthExamCollectionFromPayload: () => ({ reports: [] }),
        randomIdempotencyKey: () => 'synthetic',
        postHeaders: noop,
        resetHealthExamForm: noop,
        applyHealthExamCollection: noop,
        showHealthExamPreview: noop,
        selectChildProfileTab: noop,
        selectRecordWorkspaceView: noop,
        updateAsqControlAvailability: noop,
        updateHealthExamControlAvailability: noop,
        setText: noop,
        showToast: noop,
      }) as { transfer: () => void; save: () => Promise<void> };
      if (mode === 'edit') {
        await harness.save();
        expect(requests.at(-1)?.body).not.toHaveProperty('source');
      }
      harness.transfer();
      await harness.save();
      expect(requests.at(-1)).toMatchObject({
        path: '/pilot/v1/health-exams/report/' + (mode === 'edit' ? 'draft' : 'corrections'),
        body: {
          expectedVersion: 2,
          source: { fileName: 'new.pdf', mimeType: 'application/pdf', dataBase64: 'bmV3' },
        },
      });
    },
  );

  it('bounds structured-report saves and always detaches the owning busy operation', async () => {
    const script = await asset('app.js');
    const retryMatcher = sourceSection(
      script,
      'function matchingAsqSaveIdempotencyKey',
      'function asqOcrFieldForControl',
    );
    const retryHarness = new Script(`
      ${retryMatcher}
      ({ match: matchingAsqSaveIdempotencyKey });
    `).runInNewContext() as {
      match: (
        retry: Record<string, unknown> | undefined,
        file: unknown,
        reportSignature: string,
        targetSignature: string,
      ) => string | undefined;
    };
    expect(retryHarness.match(undefined, undefined, 'report', 'correct:parent:1')).toBeUndefined();
    expect(
      retryHarness.match(
        {
          file: undefined,
          reportSignature: 'report',
          targetSignature: 'correct:parent:1',
          idempotencyKey: 'retry-key',
        },
        undefined,
        'report',
        'correct:parent:1',
      ),
    ).toBe('retry-key');

    const fileEncoder = sourceSection(
      script,
      'function cancelledFileReadError',
      'async function handleAsqSave',
    );
    const encoderHarness = new Script(`
      class AlphaRequestError extends Error {
        constructor(status, code, publicMessage, networkFailure) {
          super(publicMessage);
          this.status = status;
          this.code = code;
          this.publicMessage = publicMessage;
          this.networkFailure = networkFailure;
        }
      }
      ${fileEncoder}
      ({ encode: asqFileToBase64 });
    `).runInNewContext({ AbortController }) as {
      encode: (
        file: { arrayBuffer: () => Promise<ArrayBuffer> },
        signal: AbortSignal,
      ) => Promise<string>;
    };
    const controller = new AbortController();
    const pendingRead = encoderHarness.encode(
      { arrayBuffer: () => new Promise<ArrayBuffer>(() => undefined) },
      controller.signal,
    );
    controller.abort();
    await expect(pendingRead).rejects.toMatchObject({
      code: 'request_cancelled',
      publicMessage: '本地文件读取已取消。',
    });

    const asqSave = sourceSection(
      script,
      'async function handleAsqSave',
      'async function mutateAsqReport',
    );
    const healthSave = sourceSection(
      script,
      'async function handleHealthExamSave',
      'async function mutateHealthExam',
    );
    const saveContracts: ReadonlyArray<readonly [string, string]> = [
      [asqSave, 'asqSaveAbortController'],
      [healthSave, 'healthExamSaveAbortController'],
    ];
    for (const [save, controllerKey] of saveContracts) {
      expect(save).toContain('STRUCTURED_REPORT_SAVE_TIMEOUT_MS');
      expect(save).toContain('signal: controller.signal');
      expect(save).toContain('saveTimedOut = true');
      expect(save).toContain('保存超时，输入和原件仍保留，可重试。');
      expect(save).toContain(`clientState.${controllerKey} === controller`);
      expect(save).toContain(`clientState.${controllerKey} = undefined`);
      expect(save.indexOf('try {')).toBeLessThan(save.indexOf("setAttribute('aria-busy', 'true')"));
      expect(save.indexOf('try {')).toBeLessThan(save.indexOf('randomIdempotencyKey()'));
    }
    expect(asqSave).toContain('const sessionGeneration = clientState.sessionGeneration');
    expect(asqSave).toContain('const csrfToken = clientState.csrfToken');
    expect(asqSave).toContain('sessionGeneration !== clientState.sessionGeneration');
    expect(asqSave).toContain('csrfToken !== clientState.csrfToken');
    expect(asqSave).not.toContain('clientState.asqRetry?.file');
    expect(asqSave).toContain('retryIdempotencyKey ?? randomIdempotencyKey()');

    const clearAsq = sourceSection(
      script,
      'function clearAsqReports',
      'function updateAsqControlAvailability',
    );
    const clearHealth = sourceSection(
      script,
      'function clearHealthExam()',
      'async function loadHealthExamStatus',
    );
    expect(clearAsq).toContain('clientState.asqSaveAbortController = undefined');
    expect(clearAsq).toContain('saveController?.abort()');
    expect(clearHealth).toContain('clientState.healthExamSaveAbortController = undefined');
    expect(clearHealth).toContain('saveController?.abort()');
    expect(script.match(/修正版草稿已保存，正在打开编辑表单…/gu)).toHaveLength(2);
    expect(
      script.match(/修正版草稿已保存，但编辑表单未能载入；可从资料库重新打开。/gu),
    ).toHaveLength(2);
  });

  it('keeps growth resources outside the baby-profile tabs while retaining their routed panel', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);
    const profileTablist = sourceSection(
      html,
      'id="child-profile-tablist"',
      'id="child-profile-panel-basic"',
    );
    const profileTabIds = [...profileTablist.matchAll(/id="child-profile-tab-([^"]+)"/gu)].map(
      (match) => match[1],
    );

    expect(profileTabIds).toEqual(['basic', 'journal', 'asq', 'health']);
    expect(profileTablist).toContain('基础资料');
    expect(profileTablist).toContain('成长日志');
    expect(profileTablist).toContain('ASQ-3 评测');
    expect(profileTablist).toContain('健康体检');
    expect(profileTablist).not.toContain('玩具与图书');
    expect(html).not.toContain('id="child-profile-tab-resources"');
    expect(script).not.toContain("requiredElement('child-profile-tab-resources')");
    expect(script).not.toContain('elements.childProfileTabResources');

    const resourcePanel = openingTagById(html, 'child-profile-panel-resources');
    expect(resourcePanel).toContain('role="region"');
    expect(resourcePanel).toContain('aria-labelledby="resource-library-title"');
    expect(resourcePanel).toMatch(/\shidden(?:\s|>)/u);
    expect(html).toContain('id="resource-library-title"');
    expect(script).toContain("selectChildProfileTab('resources', false, false, false)");
    expect(script).toContain("elements.resourceLibraryPanel.hidden = selectedTab !== 'resources'");
    const profileTabStyles = sourceSection(styles, '.child-record-tabs {', '.child-record-tab {');
    expect(profileTabStyles).toContain('grid-template-columns: repeat(4, minmax(120px, 1fr))');
  });

  it('provides a persisted child health-exam lifecycle with schema preview and model-context disclosure', async () => {
    const [html, script] = await Promise.all([asset('index.html'), asset('app.js')]);

    for (const id of [
      'child-profile-tab-health',
      'child-profile-panel-health',
      'health-exam-source-file',
      'health-exam-parser-select',
      'health-exam-analyze-button',
      'health-exam-date',
      'health-exam-age-months',
      'health-exam-height',
      'health-exam-weight',
      'health-exam-head-circumference',
      'health-exam-teeth-count',
      'health-exam-assessment',
      'health-exam-follow-up-date',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('child-health-exam/v1');
    expect(html).toContain('已确认记录仅在未来明确启用的健康问答中按意图提供最小测量上下文');
    expect(html).toContain('id="health-exam-save-button"');
    expect(html).toContain('id="health-exam-report-list"');
    expect(html).toContain('id="health-exam-correction-parent-button"');
    expect(script).toContain("requestJson('/pilot/v1/health-exams'");
    expect(script).toContain('handleHealthExamSave');
    expect(html).toContain('本地 Docling 更适合带表格的 PDF');
    expect(html).toContain('保存不会自动确认');
    expect(html).toContain('主监护人可以永久删除符合条件的重复报告及其原件');
    expect(script).toMatch(
      /requestJson\('\/pilot\/v1\/health-exams\/processing\/status',\s*\{\s*method: 'GET',?\s*\}\)/u,
    );
    expect(script).toContain("requestJson('/pilot/v1/health-exams/preview'");
    expect(script).toContain('semanticAnalysisConsent: semanticConsent');
    expect(script).toContain("control.value !== ''");
    expect(script).toContain("candidate.status !== 'suggested'");
    expect(script).toContain('clearHealthExamTransientBrowserState');
    expect(script).toContain("typeof value.canDelete !== 'boolean'");
    expect(script).toContain("deleteButton.dataset.healthExamAction = 'delete'");
    expect(script).toContain('clientState.healthExamCanDelete = collection.canDelete');
    expect(script).toContain(
      "action === 'delete'\n        ? `/pilot/v1/health-exams/${encodeURIComponent(report.id)}`",
    );
    expect(script).toContain("action === 'discard' || action === 'delete' ? 'DELETE' : 'POST'");
    expect(script).toContain('confirmPermanentDeletion: true');
    expect(script).toContain('结构化数据和报告原件都会从本地数据库中删除，且无法恢复');
    const healthSaveMutation = sourceSection(
      script,
      'async function handleHealthExamSave',
      'async function mutateHealthExam',
    );
    expect(healthSaveMutation).toContain('const sessionGeneration = clientState.sessionGeneration');
    expect(healthSaveMutation).toContain('const csrfToken = clientState.csrfToken');
    expect(healthSaveMutation).toContain('sessionGeneration !== clientState.sessionGeneration');
    expect(healthSaveMutation).toContain('csrfToken !== clientState.csrfToken');
    expect(healthSaveMutation).toContain('headers: postHeaders(csrfToken, idempotencyKey)');
    expect(healthSaveMutation).toContain('void editHealthExam(savedCorrectionDraft, true)');
    expect(script).toContain("focusCorrectionEditorParent('health')");
    const healthDeleteMutation = script.slice(
      script.indexOf('async function mutateHealthExam'),
      script.indexOf('async function fetchHealthExamSourceFile'),
    );
    expect(healthDeleteMutation).toContain(
      'const sessionGeneration = clientState.sessionGeneration',
    );
    expect(healthDeleteMutation).toContain('const csrfToken = clientState.csrfToken');
    expect(healthDeleteMutation).toContain("clearReportCorrectionReview('health')");
    expect(healthDeleteMutation).toContain('void loadHealthExamReports()');
    expect(healthDeleteMutation).toContain("if (action === 'delete')");
    expect(healthDeleteMutation).toContain('resetHealthExamForm');
    expect(healthDeleteMutation).toContain('revokeHealthExamPreview()');
    expect(healthDeleteMutation.indexOf('applyHealthExamCollection(collection)')).toBeLessThan(
      healthDeleteMutation.indexOf("if (action === 'delete')"),
    );
    const healthDeleteFailure = healthDeleteMutation.slice(
      healthDeleteMutation.indexOf('} catch (error) {'),
      healthDeleteMutation.indexOf('} finally {'),
    );
    expect(healthDeleteFailure).not.toContain('resetHealthExamForm');
    expect(healthDeleteFailure).not.toContain('revokeHealthExamPreview');
    const healthDeleteHandler = script.slice(
      script.indexOf('async function deleteHealthExam'),
      script.indexOf('function normalizedAsqSourceMimeType'),
    );
    expect(healthDeleteHandler.indexOf('globalThis.confirm')).toBeLessThan(
      healthDeleteHandler.indexOf("mutateHealthExam(report, 'delete')"),
    );
    expect(script).not.toContain('localStorage.setItem');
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
    expect(script).toContain('setText(bubble, turn.reply)');
    expect(script).toContain('genericStoredProviderFallbackPrefixes');
    expect(script).toContain("turn.childResourceContext?.status === 'retrieved'");
    expect(script).toContain('clientState.retry = undefined');
    expect(script).toContain('elements.messageInput.value = text');
    expect(script).toContain('原输入已保留。${fallbackPresentation.retryHint}');
    expect(script).toContain('本次本地回退已保存');
  });

  it('keeps a grounded family-resource fallback visible while preserving generic failure messages', async () => {
    const script = await asset('app.js');
    const presentation = new Script(`
      ${sourceSection(
        script,
        'const providerFailurePresentations = Object.freeze(',
        'const feedbackReasonPresentations = Object.freeze(',
      )}
      ${sourceSection(
        script,
        'function validOriginalReplySource(',
        'function validConversationSummary(',
      )}
      ${sourceSection(script, 'function normalizeReplySource(', 'function providerLabel(')}
      ({
        present: (payload) => {
          const source = normalizeReplySource(payload, payload.replayed);
          return providerFallbackPresentation({
            ...payload,
            source,
            providerFailureCode: normalizeProviderFailureCode(payload.providerFailureCode, source),
          });
        },
      });
    `).runInNewContext() as {
      present: (turn: unknown) => Readonly<{ reason: string; retryHint: string }> | undefined;
    };
    const childResourceContext = {
      intent: 'toy_progress',
      status: 'retrieved',
      disclosure: 'provider_context',
      sources: [
        {
          kind: 'toy',
          resourceId: '018f2b6c-7a04-7000-8000-999999999976',
          version: 1,
          label: '木质火车',
          events: [
            {
              eventId: '018f2b6c-7a04-7000-8000-999999999977',
              version: 1,
              occurredOn: '2026-10-13',
            },
          ],
        },
      ],
    };
    const publicTurn = {
      conversationId: '018f2b6c-7a04-7000-8000-999999999975',
      requestId: '018f2b6c-7a04-7000-8000-999999999975',
      request: '小蛮最近玩具玩的怎样',
      reply:
        '家庭记录显示：2026-10-13，玩具“木质火车”这次的观察阶段是“协助下完成”。这是一条当次观察，不能据此判断已经掌握。',
      replySource: 'provider_fallback',
      providerFailureCode: 'provider_response_invalid',
      childResourceContext,
      replayed: false,
    };

    expect(presentation.present(publicTurn)).toBeUndefined();
    expect(presentation.present({ ...publicTurn, replayed: true })).toBeUndefined();
    expect(
      presentation.present({
        ...publicTurn,
        replySource: undefined,
        source: 'provider_fallback',
        replayed: false,
      }),
    ).toBeUndefined();
    expect(
      presentation.present({
        ...publicTurn,
        reply: '当前智能回答暂时不可用，已停止本次生成；请稍后重试。',
      })?.reason,
    ).toContain('模型返回的内容不符合当前结构要求');
    expect(
      presentation.present({
        ...publicTurn,
        reply: '家庭记录显示：2026-10-13，玩具“木质火车”有一条玩耍观察。',
        childResourceContext: { ...childResourceContext, disclosure: 'not_disclosed' },
      })?.reason,
    ).toContain('模型返回的内容不符合当前结构要求');
    expect(
      presentation.present({
        ...publicTurn,
        reply: '另一个历史本地回退回答，没有确定性有据回退标记。',
      })?.reason,
    ).toContain('模型返回的内容不符合当前结构要求');
    expect(
      presentation.present({
        ...publicTurn,
        replySource: undefined,
        source: 'provider_fallback',
        replayed: true,
        reply: '当前智能回答暂时不可用，已停止本次生成；请稍后重试。',
      })?.reason,
    ).toContain('模型返回的内容不符合当前结构要求');
    expect(
      presentation.present({
        ...publicTurn,
        providerFailureCode: 'provider_configuration_invalid',
        reply: '家庭记录显示：2026-10-13，玩具“木质火车”有一条玩耍观察。',
      })?.reason,
    ).toContain('模型配置无效');
  });

  it('restores the stored fallback body and its cause separately without a stale draft notice', async () => {
    const script = await asset('app.js');
    const bubble = { textContent: '' };
    const notes: string[] = [];
    const feedback = vi.fn();
    const render = new Script(
      [
        sourceSection(script, 'function renderConversationTurns(', 'function createMessage('),
        sourceSection(
          script,
          'function completeAssistantMessage(',
          'function appendFeedbackControls(',
        ),
        sourceSection(
          script,
          'const providerFailurePresentations =',
          'const feedbackReasonPresentations =',
        ),
        sourceSection(
          script,
          'function isGroundedChildResourceFallback(',
          'function providerLabel(',
        ),
        'renderConversationTurns',
      ].join('\n'),
    ).runInNewContext({
      documentRef: { createDocumentFragment: () => ({ append: vi.fn() }) },
      elements: { chatFeed: { replaceChildren: vi.fn() } },
      createMessage: () => ({
        classList: { remove: vi.fn() },
        dataset: {},
        querySelector: (selector: string) => (selector === '.message__bubble' ? bubble : null),
        querySelectorAll: () => [],
        append: (text: string) => {
          notes.push(text);
        },
      }),
      setText: (node: typeof bubble, text: string) => {
        node.textContent = text;
      },
      createElement: (_tag: string, _className: string, text: string) => text,
      createGrowthJournalContextPanel: () => undefined,
      createChildResourceContextPanel: () => undefined,
      appendFeedbackControls: feedback,
      scrollChatToBottom: vi.fn(),
    }) as (detail: object) => void;
    const turn = {
      request: '合成提问',
      reply: '已保存的安全回答。',
      source: 'provider_fallback',
      providerFailureCode: 'post_safety_rejected',
    };
    render({ conversation: {}, turns: [turn] });
    expect(bubble.textContent).toBe(turn.reply);
    expect(notes).toEqual(['模型回复未通过本地输出安全检查，因此未被采用。']);
    expect(feedback).toHaveBeenCalledOnce();
  });

  it('supports five-provider administration, selection and synthetic connection tests', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);

    expect(html).toContain('配置并选择模型供应商');
    for (const id of [
      'document-parser-settings',
      'document-parser-select',
      'document-parser-save-button',
      'document-parser-status',
      'document-parser-docling-state',
      'document-parser-docling-status',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('选择这份报告的解析方式');
    expect(html).toContain('实验性的本地 Docling');
    expect(html).toContain('开始解析时检查本地服务');
    expect(html).toMatch(/Qwen3\.5-OCR\s+会在每次确认后接收原件/u);
    expect(html).toContain('id="document-parser-local-status"');
    expect(html).toContain('id="document-parser-qwen-status"');
    expect(html).toContain('查看或配置 Qwen API Key');
    for (const label of ['OpenAI', 'MiniMax', 'Qwen', 'GLM', 'Kimi K3']) {
      expect(`${html}\n${script}`).toContain(label);
    }
    expect(script).toContain("'/pilot/v1/admin/generation-providers'");
    expect(script).toContain("'/pilot/v1/admin/generation-provider-selection'");
    expect(script).toContain("'/pilot/v1/admin/document-parser-selection'");
    expect(script).toContain(
      '`/pilot/v1/admin/generation-providers/${encodeURIComponent(provider.id)}`',
    );
    expect(script).toContain(
      '`/pilot/v1/admin/generation-providers/${encodeURIComponent(provider.id)}/test`',
    );
    expect(script).toContain("method: 'PUT'");
    expect(script).toContain("method: 'POST'");
    expect(script).toContain('body: JSON.stringify({ providerId: provider.id })');
    expect(script).toContain('body: JSON.stringify({ parserId: parser.id })');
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
    expect(script).toContain(
      "DOCUMENT_PARSER_IDS = new Set(['local_pipeline', 'docling_local', 'qwen_ocr'])",
    );
    expect(script).toContain(
      'selectedDocumentParser: documentParserSettings.selectedDocumentParser',
    );
    expect(script).toContain('function renderDocumentParserCatalog(parsers)');
    expect(script).toContain("candidate.id === 'qwen'");
    expect(script).toContain("parser?.id === 'docling_local'");
    expect(script).toContain('识别时会再次确认原件外发');
    expect(script).toContain('!clientState.providerCanManage');
    expect(script).toContain('PDF、JPG、PNG 原件只在逐次确认后发送');
    expect(script).toContain('识别文字可继续交给当前所选模型匹配近义评估项');
    expect(script).toContain('用本地 Docling 解析并预填');
    expect(styles).toContain('.document-parser-settings.is-cloud-selected');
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

  it('switches local knowledge engines and explains C2 conversation retrieval', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);

    for (const id of [
      'knowledge-section',
      'knowledge-form',
      'knowledge-engine',
      'knowledge-api-key',
      'knowledge-target-id',
      'knowledge-approval',
      'knowledge-save-button',
      'knowledge-test-button',
      'knowledge-query',
      'knowledge-preview-button',
      'knowledge-preview-results',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('AnythingLLM（ARM64 默认）');
    expect(html).toContain('RAGFlow（高级）');
    expect(html).toContain('<code id="knowledge-endpoint">—</code>');
    expect(html).toContain('C2 会在需要模型回答的会话中检索最多 4 个有界片段');
    expect(html).toContain('在回复末尾列出实际召回的资料');
    expect(html).toContain('宝宝报告原件不会写入知识引擎');
    expect(html).toContain('知识引擎的 embedding/reranker');
    expect(html).toContain('已获准处理可能含宝宝信息的检索问题');
    expect(html).toContain('仅修改当前目标时可留空');
    expect(html).toContain('Workspace Slug，不是界面显示名称');
    expect(script).toContain("requestJson('/pilot/v1/admin/knowledge-engine'");
    expect(script).toContain("'/pilot/v1/admin/knowledge-engine/target'");
    expect(script).toContain("'/pilot/v1/admin/knowledge-engine/test'");
    expect(script).toContain("'/pilot/v1/admin/knowledge-retrieval-preview'");
    expect(script).toContain('approvedForLocalKnowledge: true');
    expect(script).toContain('engineId,');
    expect(script).toContain('targetId,');
    expect(script).toContain('handleKnowledgeEngineChange');
    expect(script).toContain('preserveExistingKey');
    expect(script).toContain('knowledge_source_target_invalid');
    expect(script).toContain('knowledge_source_version_exists');
    expect(script).toContain('source.sourceKey === sourceKey');
    expect(script).toContain("elements.knowledgeApiKey.value = ''");
    expect(script).toContain("payload.usage !== 'conversation_and_preview'");
    expect(script).toContain('payload.chunks.length > 6');
    expect(script).toContain('clearKnowledgeSettings();');
    expect(script).not.toMatch(
      /(?:localStorage|sessionStorage)[\s\S]{0,120}knowledge|knowledge[\s\S]{0,120}(?:localStorage|sessionStorage)/iu,
    );
    expect(styles).toContain('.knowledge-preview__results');
    expect(styles).toContain('.knowledge-chunk__meta');
  });

  it('creates and publishes governed C3.1 public knowledge-source versions', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);

    for (const id of [
      'knowledge-sources',
      'knowledge-source-form',
      'knowledge-source-file',
      'knowledge-source-model-consent',
      'knowledge-source-recognize-button',
      'knowledge-source-key',
      'knowledge-source-type',
      'knowledge-source-title',
      'knowledge-source-version',
      'knowledge-source-publisher',
      'knowledge-source-document-number',
      'knowledge-source-published-on',
      'knowledge-source-effective-on',
      'knowledge-source-url',
      'knowledge-source-approval',
      'knowledge-source-create-button',
      'knowledge-source-list',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('知识资料目录 C3.1B');
    expect(html).toContain('原件先作为不可变草稿保存在本机');
    expect(html).toContain('已发布目录会成为会话检索白名单');
    expect(html).toContain('识别结果只预填空字段，不会自动保存或发布');
    expect(html).toContain('快速解析前 4 页并跳过表格模型');
    expect(script).toContain("requestJson('/pilot/v1/admin/knowledge-sources'");
    expect(script).toContain("requestJson('/pilot/v1/admin/knowledge-source-metadata-preview'");
    expect(script).toContain(
      '`/pilot/v1/admin/knowledge-sources/${encodeURIComponent(source.versionId)}/publish`',
    );
    expect(script).toContain('approvedForKnowledge: true');
    expect(script).toContain('原件尚未发送到 AnythingLLM');
    expect(script).toContain('后续检索只采用产品目录中的当前已发布版本');
    expect(script).toContain('发布结果尚未确认，正在重新读取目录');
    expect(script).toContain("KNOWLEDGE_SOURCE_PUBLISH_STATES = new Set(['publish_pending'])");
    expect(script).toContain('重试并确认发布结果');
    expect(script).toContain("source.syncState !== 'publish_pending'");
    expect(script).toContain('knowledge_source_target_in_use');
    expect(script).toContain('knowledge_source_sync_incomplete');
    expect(script).not.toContain('草稿仍保留；修正配置后可安全重试');
    expect(script).toContain("'withdrawn'");
    expect(script).toContain('永久删除知识资料草稿');
    expect(script).toContain('撤回并清理知识资料');
    expect(script).toContain('`${base}/sync-check`');
    expect(script).toContain('`${base}/cleanup-retry`');
    expect(script).toContain("confirmation: '重试并清理知识资料'");
    expect(script).toContain("if (code === 'knowledge_source_sync_incomplete')");
    expect(script).toContain('请刷新后重试检查或重建索引');
    expect(script).toContain('`${base}/rebuild`');
    expect(script).toContain("source.syncState !== 'ambiguous'");
    expect(script).toContain('受管目录已启用 · 当前无可用资料');
    expect(script).toContain('knowledgeSourceAbortController === controller');
    expect(script).toContain('knowledge_source_download_timeout');
    expect(script).toContain('function cancelKnowledgeSourceRouteOperation()');
    expect(script).toContain('cancelKnowledgeSourceRouteOperation();');
    expect(script).toContain('现有输入未被覆盖。请对照原件确认');
    expect(script).toContain('const KNOWLEDGE_METADATA_TIMEOUT_MS = 155_000');
    expect(script).toContain('资料信息识别超过 125 秒');
    expect(script).toContain('本机 Docling（前 4 页快速识别）');
    expect(script).not.toMatch(
      /(?:localStorage|sessionStorage)[\s\S]{0,120}knowledgeSource|knowledgeSource[\s\S]{0,120}(?:localStorage|sessionStorage)/iu,
    );
    expect(styles).toContain('.knowledge-source-card');
    expect(styles).toContain('.knowledge-source-status--superseded');
    expect(styles).toContain('.knowledge-source-status--withdrawn');
    expect(styles).toContain('.knowledge-source-card__actions');
  });

  it('accepts a read-only Web catalog only when both write capabilities are disabled', async () => {
    const script = await asset('app.js');
    const parse = new Script(
      sourceSection(
        script,
        'function knowledgeSourceCollectionFromPayload(',
        'const KNOWLEDGE_SOURCE_STATUS_LABELS',
      ) + 'knowledgeSourceCollectionFromPayload',
    ).runInNewContext({
      isRecord: (value: unknown) => typeof value === 'object' && value !== null,
      knowledgeSourceFromPayload: (value: unknown) => value,
    }) as (payload: object) => { readOnly: boolean } | undefined;
    const catalog = {
      canManage: false,
      engineConfigured: false,
      publishSupported: false,
      managedRetrievalEnforced: false,
      sources: [],
    };
    expect(parse({ ...catalog, canManage: true })?.readOnly).toBe(false);
    expect(parse({ ...catalog, readOnly: true })?.readOnly).toBe(true);
    expect(parse({ ...catalog, readOnly: true, canManage: true })).toBeUndefined();
    expect(parse({ ...catalog, readOnly: true, publishSupported: true })).toBeUndefined();
    const drafts = { ...catalog, draftOnly: true, canCreateDraft: true };
    expect(parse(drafts)).toMatchObject({
      draftOnly: true,
      canCreateDraft: true,
      canManage: false,
    });
    expect(parse({ ...drafts, canCreateDraft: false })).toMatchObject({ canCreateDraft: false });
    const first = {
      ...catalog,
      firstPublishOnly: true,
      canCreateDraft: true,
      engineConfigured: true,
      publishSupported: true,
    };
    expect(parse(first)).toMatchObject({
      firstPublishOnly: true,
      canManage: false,
      publishSupported: true,
    });
    for (const invalid of [
      { ...drafts, readOnly: true },
      { ...drafts, canManage: true },
      { ...drafts, publishSupported: true },
      { ...catalog, draftOnly: true },
      { ...catalog, canCreateDraft: true },
      { ...first, readOnly: true },
      { ...first, draftOnly: true },
      { ...first, engineConfigured: false },
      { ...first, canCreateDraft: false },
    ])
      expect(parse(invalid)).toBeUndefined();
  });

  it('reopens a PostgreSQL draft with its entered metadata and only offers the original download', async () => {
    const script = await asset('app.js');
    const displayed: string[] = [];
    const actions: string[] = [];
    const node = () => ({ dataset: {}, append() {}, replaceChildren() {}, addEventListener() {} });
    const state = {
      knowledgeSourcePublishSupported: false,
      knowledgeSourceLimited: true,
      knowledgeSources: [
        {
          title: '合成参考资料',
          versionLabel: '2026',
          sourceKey: 'fixture-reference',
          sourceType: 'other',
          publisher: '合成发布机构',
          documentNumber: 'DOC-2026',
          publishedOn: '2026-01-01',
          effectiveOn: '2026-03-01',
          sourceUrl: 'https://example.test/reference',
          fileName: '参考资料.pdf',
          sourceAvailable: true,
          contentSha256: '1'.repeat(64),
          sizeBytes: 100,
          syncState: null,
          status: 'draft',
        },
      ],
    };
    const render = new Script(
      sourceSection(
        script,
        'const KNOWLEDGE_SOURCE_STATUS_LABELS',
        'function applyKnowledgeSourceCollection(',
      ) + 'renderKnowledgeSources',
    ).runInNewContext({
      createElement: (tag: string, _cls?: string, text?: string) => {
        if (text) displayed.push(text);
        if (tag === 'button' && text) actions.push(text);
        return node();
      },
      elements: { knowledgeSourceList: node() },
      setText: (_element: unknown, text: string) => displayed.push(text),
      clientState: state,
    }) as () => void;
    render();
    const text = displayed.join(' ');
    for (const value of [
      '合成参考资料',
      '2026',
      'fixture-reference',
      '其他参考资料',
      '合成发布机构',
      'DOC-2026',
      '2026-01-01',
      '2026-03-01',
      'https://example.test/reference',
      '参考资料.pdf',
    ]) {
      expect(text).toContain(value);
    }
    expect(actions).toEqual(['下载原件']);
    state.knowledgeSourcePublishSupported = true;
    actions.length = 0;
    render();
    expect(actions).toEqual(['下载原件', '审核并发布到 AnythingLLM']);
    const source = state.knowledgeSources[0]!;
    state.knowledgeSources.push({ ...source, status: 'published', versionLabel: '2025' });
    actions.length = 0;
    render();
    expect(actions).toEqual(['下载原件', '下载原件']);
  });

  it('detaches and fences a knowledge lifecycle request when its routed module is left', async () => {
    const script = await asset('app.js');
    const harness = new Script(`
      let aborts = 0;
      let detachedBeforeAbort = false;
      let availabilityUpdates = 0;
      let summaryRenders = 0;
      const clientState = {
        knowledgeSourceAbortController: {
          abort() {
            aborts += 1;
            detachedBeforeAbort = clientState.knowledgeSourceAbortController === undefined;
          },
        },
        knowledgeSourceBusy: true,
        knowledgeSourceLoadState: 'ready',
        knowledgeSourceRequestGeneration: 7,
      };
      const knowledgeSources = {
        ariaBusy: 'true',
        setAttribute(name, value) {
          if (name === 'aria-busy') this.ariaBusy = value;
        },
      };
      const knowledgeSourceRecognizeButton = { textContent: '正在识别…' };
      const knowledgeSourceCreateButton = { textContent: '正在保存草稿…' };
      const elements = {
        knowledgeSources,
        knowledgeSourceRecognizeButton,
        knowledgeSourceCreateButton,
      };
      function setText(element, value) { element.textContent = String(value); }
      function updateKnowledgeSourceAvailability() { availabilityUpdates += 1; }
      function renderAdminPendingSummary() { summaryRenders += 1; }
      ${sourceSection(
        script,
        'function cancelKnowledgeSourceRouteOperation()',
        'function applyAdminRoute(',
      )}
      ({
        cancel: cancelKnowledgeSourceRouteOperation,
        startControllerlessOperation() {
          clientState.knowledgeSourceBusy = true;
          clientState.knowledgeSourceLoadState = 'ready';
          knowledgeSources.ariaBusy = 'true';
          knowledgeSourceRecognizeButton.textContent = '正在识别…';
          knowledgeSourceCreateButton.textContent = '正在保存草稿…';
        },
        state: () => ({
          aborts,
          detachedBeforeAbort,
          availabilityUpdates,
          summaryRenders,
          ariaBusy: knowledgeSources.ariaBusy,
          busy: clientState.knowledgeSourceBusy,
          controller: clientState.knowledgeSourceAbortController,
          generation: clientState.knowledgeSourceRequestGeneration,
          loadState: clientState.knowledgeSourceLoadState,
          recognizeLabel: knowledgeSourceRecognizeButton.textContent,
          createLabel: knowledgeSourceCreateButton.textContent,
        }),
      });
    `).runInNewContext() as {
      cancel: () => void;
      startControllerlessOperation: () => void;
      state: () => Record<string, unknown>;
    };

    harness.cancel();
    expect(harness.state()).toEqual({
      aborts: 1,
      detachedBeforeAbort: true,
      availabilityUpdates: 1,
      summaryRenders: 1,
      ariaBusy: 'false',
      busy: false,
      controller: undefined,
      generation: 8,
      loadState: 'idle',
      recognizeLabel: '识别并预填资料信息',
      createLabel: '保存为待审核草稿',
    });
    harness.cancel();
    expect(harness.state()).toMatchObject({ aborts: 1, generation: 8 });
    harness.startControllerlessOperation();
    harness.cancel();
    expect(harness.state()).toMatchObject({
      aborts: 1,
      availabilityUpdates: 2,
      summaryRenders: 2,
      ariaBusy: 'false',
      busy: false,
      generation: 9,
      loadState: 'idle',
      recognizeLabel: '识别并预填资料信息',
      createLabel: '保存为待审核草稿',
    });
  });

  it('shows authenticated readiness for the fixed local real-data stack', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);

    for (const id of [
      'runtime-dependency-section',
      'runtime-dependency-state',
      'runtime-dependency-list',
      'refresh-runtime-dependencies-button',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('AnythingLLM 用于公共知识检索');
    expect(html).toMatch(/Docling\s+用于本地文档解析/u);
    expect(script).toContain("'/pilot/v1/admin/local-runtime-status'");
    expect(script).toContain('function runtimeDependencyStatusFromPayload(payload)');
    expect(script).toContain('function clearRuntimeDependencyStatus()');
    expect(script).toContain('() => void loadRuntimeDependencyStatus(true)');
    expect(script).not.toMatch(
      /(?:localStorage|sessionStorage)[\s\S]{0,120}runtimeDependency|runtimeDependency[\s\S]{0,120}(?:localStorage|sessionStorage)/iu,
    );
    expect(styles).toContain('.runtime-service-card.is-ready');
    expect(styles).toContain('.runtime-service-card.is-unavailable');
  });

  it('adds an ephemeral read-only quality lab without exposing conversation coordinates', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);

    for (const id of [
      'quality-diagnostics-section',
      'quality-diagnostics-state',
      'quality-diagnostics-checked-at',
      'refresh-quality-diagnostics-button',
      'quality-readiness-generation',
      'quality-readiness-document',
      'quality-readiness-knowledge',
      'quality-run-list',
      'quality-run-inspector',
      'quality-run-facts',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toMatch(
      /id="quality-diagnostics-section"[\s\S]{0,180}data-admin-module="lab"[\s\S]{0,120}data-admin-area="testing"/u,
    );
    expect(html).toContain('不会显示提问或回复正文');
    expect(html).toContain('不会重放请求，也不会新增或修改业务资料');
    expect(html).toContain('刷新或退出登录后清空，不写入浏览器存储');
    expect(html).toContain('不代表本次已经发送');
    expect(html).toContain('尚未检查');
    expect(script).toContain("generation.requestDataLeavesDevice ? '使用时需外发'");
    expect(script).toContain("'/pilot/v1/admin/quality-diagnostics/snapshot'");
    expect(script).toContain(
      '`/pilot/v1/admin/quality-diagnostics/runs/${encodeURIComponent(requestId)}`',
    );
    expect(script).toContain("{ method: 'GET', signal: controller.signal }");
    expect(script).toContain("'查看运行诊断'");
    expect(script).toContain("navigateAdminRoute('lab')");
    expect(script).toContain('`快照检查时间：${formatProfileTimestamp(snapshot.checkedAt)}`');
    expect(script).toContain('runtimeDependencyStatusFromQualitySnapshot(snapshot)');
    expect(script).toContain("if (durationKind === 'model_call') return '结果 / 模型调用耗时'");
    expect(script).toContain("if (run.durationKind === 'not_recorded') return '耗时未记录'");
    expect(script).toContain('`${provider}（模型版本 ${generation.modelVersion}）`');
    expect(script).toContain("snapshot.knowledge.status === 'configured' ? '已配置' : '未配置'");
    expect(script).toContain('已选择本机知识检索路径；页面不能证明知识引擎或其下游实际接收');
    expect(script).not.toContain("externalDisclosure: '进入本机知识引擎；");
    const labRouteLoader = sourceSection(
      script,
      'function loadAdminRouteData(',
      'function cancelKnowledgeSourceRouteOperation()',
    );
    expect(labRouteLoader).toContain("if (route.module === 'lab')");
    expect(labRouteLoader).toContain('void loadQualityDiagnosticSnapshot();');
    expect(labRouteLoader).not.toContain('loadRuntimeDependencyStatus');
    const activation = sourceSection(script, 'function activateSession(', 'function clearSession(');
    expect(activation).toContain(
      "if (clientState.adminRoutePath === 'lab') void loadQualityDiagnosticSnapshot();",
    );
    expect(activation).not.toContain('loadRuntimeDependencyStatus');
    expect(script).not.toMatch(
      /(?:localStorage|sessionStorage)[\s\S]{0,160}qualityDiagnostic|qualityDiagnostic[\s\S]{0,160}(?:localStorage|sessionStorage)/iu,
    );
    expect(script).not.toMatch(/location\.(?:hash|search)[^\n]*requestId/iu);
    const reset = sourceSection(
      script,
      'function clearQualityDiagnostics()',
      'async function loadQualityDiagnosticSnapshot(',
    );
    expect(reset).toContain('qualityDiagnosticSnapshotAbortController?.abort()');
    expect(reset).toContain('qualityDiagnosticRunAbortController?.abort()');
    expect(reset).toContain('qualityDiagnosticRuns = Object.freeze([])');
    expect(reset).toContain('qualityDiagnosticSelectedRunId = null');
    expect(reset).toContain('qualityDiagnosticTransientSequence = 0');
    const lookup = sourceSection(
      script,
      'async function loadConversationQualityDiagnostic(',
      'function clearQualityDiagnostics()',
    );
    expect(lookup).toContain('sessionGeneration !== clientState.sessionGeneration');
    expect(lookup).toContain('generation !== clientState.qualityDiagnosticRunGeneration');
    expect(lookup).toContain('clientState.qualityDiagnosticRunAbortController !== controller');
    const busySync = new Script(`
      const attributes = [];
      let availabilityUpdates = 0;
      const elements = {
        qualityDiagnosticsSection: {
          setAttribute: (...args) => attributes.push(args),
        },
      };
      const clientState = {
        qualityDiagnosticSnapshotBusy: true,
        qualityDiagnosticRunBusy: false,
      };
      function updateQualityDiagnosticAvailability() { availabilityUpdates += 1; }
      ${sourceSection(
        script,
        'function syncQualityDiagnosticBusyState()',
        'function renderQualityDiagnosticSnapshot(',
      )}
      syncQualityDiagnosticBusyState();
      clientState.qualityDiagnosticSnapshotBusy = false;
      clientState.qualityDiagnosticRunBusy = true;
      syncQualityDiagnosticBusyState();
      clientState.qualityDiagnosticRunBusy = false;
      syncQualityDiagnosticBusyState();
      ({ attributes, availabilityUpdates });
    `).runInNewContext() as {
      attributes: Array<[string, string]>;
      availabilityUpdates: number;
    };
    expect(busySync.attributes).toEqual([
      ['aria-busy', 'true'],
      ['aria-busy', 'true'],
      ['aria-busy', 'false'],
    ]);
    expect(busySync.availabilityUpdates).toBe(3);
    const durationKinds = new Script(`
      const sourcePresentations = Object.freeze({
        provider: Object.freeze({ label: '供应商回答' }),
        provider_fallback: Object.freeze({ label: '供应商失败后回退' }),
        local_policy: Object.freeze({ label: '本地策略' }),
      });
      function providerLabel(value) { return value; }
      function qualityDiagnosticProviderFailureLabel(value) { return value; }
      function qualityDiagnosticConversationDataScopes() { return Object.freeze([]); }
      function qualityDiagnosticStageSummary() { return '阶段'; }
      ${sourceSection(
        script,
        'function qualityDiagnosticConversationDisplayRun(',
        'function beginConversationQualityDiagnosticRun(',
      )}
      const base = {
        schemaVersion: '1',
        requestId: '018f1234-5678-7abc-8def-0123456789ab',
        createdAt: '2026-10-20T08:01:00.000Z',
        outcome: { replySource: 'provider', providerFailureCode: null },
        generation: {
          providerPath: 'completed',
          providerId: 'qwen',
          modelVersion: '2026-10',
          model: 'qwen-plus',
          latencyMs: 420,
          inputUnits: 30,
          outputUnits: 12,
          externalProviderSelected: true,
        },
        dataScope: {},
        stages: [],
      };
      const skipped = qualityDiagnosticConversationDisplayRun({
          ...base,
          outcome: { replySource: 'local_policy', providerFailureCode: null },
          generation: {
            ...base.generation,
            providerPath: 'skipped',
            modelVersion: null,
            latencyMs: null,
            inputUnits: null,
            outputUnits: null,
            externalProviderSelected: false,
          },
        });
      ({
        completed: qualityDiagnosticConversationDisplayRun(base).durationKind,
        skipped: skipped.durationKind,
        skippedSummary: skipped.resultSummary,
        failed: qualityDiagnosticConversationDisplayRun({
          ...base,
          outcome: { replySource: 'provider_fallback', providerFailureCode: 'provider_timeout' },
          generation: {
            ...base.generation,
            providerPath: 'failed',
            modelVersion: null,
            latencyMs: null,
            inputUnits: null,
            outputUnits: null,
          },
        }).durationKind,
      });
    `).runInNewContext() as {
      completed: string;
      skipped: string;
      skippedSummary: string;
      failed: string;
    };
    expect(durationKinds).toEqual({
      completed: 'model_call',
      skipped: 'not_recorded',
      skippedSummary: '本地策略 · 跳过模型调用',
      failed: 'not_recorded',
    });
    expect(styles).toContain('.quality-run-workspace');
    expect(styles).toContain(".quality-run-list-item[aria-current='true']");
    expect(styles).toContain('.quality-diagnostic-button');
  });

  it('strictly validates redacted quality snapshot and conversation-run responses', async () => {
    const script = await asset('app.js');
    const snapshotDecoder = new Script(`
      const DOCUMENT_PARSER_IDS = new Set(['local_pipeline', 'docling_local', 'qwen_ocr']);
      const KNOWLEDGE_ENGINE_IDS = new Set(['anythingllm', 'ragflow']);
      const QUALITY_DIAGNOSTIC_SERVICE_IDS = new Set(['alpha_web', 'anythingllm', 'docling']);
      const QUALITY_DIAGNOSTIC_CONTEXT_COUNT_LIMIT = 5;
      const QUALITY_DIAGNOSTIC_VERSION_LIMIT = 2_147_483_647;
      const QUALITY_DIAGNOSTIC_SERVICE_STATUSES = new Set(['ready', 'unavailable']);
      const QUALITY_DIAGNOSTIC_GENERATION_STATUSES = new Set(['configured', 'not_configured']);
      const QUALITY_DIAGNOSTIC_DOCUMENT_AVAILABILITIES = new Set(['available', 'unavailable']);
      const QUALITY_DIAGNOSTIC_DOCUMENT_RUNTIME_READINESS = new Set(['ready', 'unavailable', 'not_observed', 'not_applicable']);
      const QUALITY_DIAGNOSTIC_KNOWLEDGE_STATUSES = new Set(['configured', 'not_configured']);
      const providerPresentations = Object.freeze({ openai: {}, minimax: {}, qwen: {}, glm: {}, kimi: {} });
      function isRecord(value) { return typeof value === 'object' && value !== null && !Array.isArray(value); }
      ${sourceSection(
        script,
        'function recordHasExactKeys(',
        'function qualityDiagnosticErrorStage(',
      )}
      ({ parse: qualityDiagnosticSnapshotFromPayload });
    `).runInNewContext() as { parse: (payload: unknown) => unknown };
    const snapshot = {
      schemaVersion: '1',
      checkedAt: '2026-10-20T08:00:00.000Z',
      services: [
        { id: 'alpha_web', status: 'ready', optional: false },
        { id: 'anythingllm', status: 'ready', optional: true },
        { id: 'docling', status: 'unavailable', optional: true },
      ],
      generation: {
        status: 'configured',
        providerId: 'qwen',
        model: 'qwen-plus',
        requestDataLeavesDevice: true,
      },
      documentParsing: {
        availability: 'available',
        runtimeReadiness: 'not_applicable',
        parserId: 'local_pipeline',
        providerId: null,
        model: null,
        execution: 'local',
        rawSourceLeavesDevice: false,
        semanticAnalysisRequiresSeparateConsent: true,
      },
      knowledge: {
        status: 'configured',
        engineId: 'anythingllm',
        connectionScope: 'fixed_loopback',
        downstreamDisclosure: 'not_observed',
      },
      dataScope: { mode: 'metadata_only', runLookup: 'member_private_exact_request' },
      privacy: {
        diagnosticProjectionStored: false,
        sourceRecord: 'none',
        sensitiveContentIncluded: false,
        credentialsIncluded: false,
        providerRawResponseIncluded: false,
        remoteReceiptProven: false,
      },
    };
    expect(snapshotDecoder.parse(snapshot)).toBeDefined();
    expect(
      snapshotDecoder.parse({
        ...snapshot,
        generation: { ...snapshot.generation, status: 'ready' },
      }),
    ).toBeUndefined();
    expect(
      snapshotDecoder.parse({
        ...snapshot,
        knowledge: { ...snapshot.knowledge, status: 'ready' },
      }),
    ).toBeUndefined();
    expect(snapshotDecoder.parse({ ...snapshot, schemaVersion: '2' })).toBeUndefined();
    expect(snapshotDecoder.parse({ ...snapshot, apiKey: 'forbidden' })).toBeUndefined();
    expect(
      snapshotDecoder.parse({
        ...snapshot,
        privacy: { ...snapshot.privacy, providerRawResponseIncluded: true },
      }),
    ).toBeUndefined();
    expect(
      snapshotDecoder.parse({
        ...snapshot,
        services: snapshot.services.map((service) =>
          service.id === 'alpha_web' ? { ...service, optional: true } : service,
        ),
      }),
    ).toBeUndefined();
    expect(
      snapshotDecoder.parse({
        ...snapshot,
        services: snapshot.services.map((service) =>
          service.id === 'alpha_web' ? { ...service, status: 'unavailable' } : service,
        ),
      }),
    ).toBeUndefined();
    expect(
      snapshotDecoder.parse({
        ...snapshot,
        generation: { ...snapshot.generation, status: 'not_configured' },
      }),
    ).toBeUndefined();
    expect(
      snapshotDecoder.parse({
        ...snapshot,
        generation: {
          status: 'not_configured',
          providerId: null,
          model: null,
          requestDataLeavesDevice: false,
        },
      }),
    ).toBeDefined();
    expect(
      snapshotDecoder.parse({
        ...snapshot,
        generation: { ...snapshot.generation, model: null },
      }),
    ).toBeUndefined();
    expect(
      snapshotDecoder.parse({
        ...snapshot,
        documentParsing: {
          ...snapshot.documentParsing,
          runtimeReadiness: 'ready',
        },
      }),
    ).toBeUndefined();
    expect(
      snapshotDecoder.parse({
        ...snapshot,
        documentParsing: {
          availability: 'available',
          runtimeReadiness: 'unavailable',
          parserId: 'docling_local',
          providerId: 'docling',
          model: 'docling-standard-pipeline',
          execution: 'local',
          rawSourceLeavesDevice: false,
          semanticAnalysisRequiresSeparateConsent: true,
        },
      }),
    ).toBeDefined();
    expect(
      snapshotDecoder.parse({
        ...snapshot,
        documentParsing: {
          availability: 'unavailable',
          runtimeReadiness: 'not_observed',
          parserId: 'qwen_ocr',
          providerId: 'qwen',
          model: 'qwen3.5-ocr',
          execution: 'cloud',
          rawSourceLeavesDevice: true,
          semanticAnalysisRequiresSeparateConsent: true,
        },
      }),
    ).toBeDefined();
    expect(
      snapshotDecoder.parse({
        ...snapshot,
        knowledge: { ...snapshot.knowledge, downstreamDisclosure: 'no_external_transfer' },
      }),
    ).toBeUndefined();

    const runDecoder = new Script(`
      const RESOURCE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
      const CHILD_RESOURCE_CONTEXT_INTENTS = new Set(['toy_progress', 'book_reading', 'book_comprehension', 'mixed_progress', 'toy_inventory', 'book_inventory', 'mixed_inventory']);
      const QUALITY_DIAGNOSTIC_REPLY_SOURCES = new Set(['legacy_unknown', 'local_safety', 'local_policy', 'provider', 'provider_fallback']);
      const QUALITY_DIAGNOSTIC_PROVIDER_PATHS = new Set(['completed', 'failed', 'skipped', 'unknown']);
      const QUALITY_DIAGNOSTIC_CONTEXT_STATUSES = new Set(['retrieved', 'no_match', 'unavailable', 'not_recorded']);
      const QUALITY_DIAGNOSTIC_CONTEXT_COUNT_LIMIT = 5;
      const QUALITY_DIAGNOSTIC_VERSION_LIMIT = 2_147_483_647;
      const QUALITY_DIAGNOSTIC_STAGE_IDS = new Set(['context_selection', 'knowledge_retrieval', 'generation', 'persistence']);
      const QUALITY_DIAGNOSTIC_STAGE_STATUSES = new Set(['completed', 'failed', 'skipped', 'not_recorded']);
      const providerPresentations = Object.freeze({ openai: {}, minimax: {}, qwen: {}, glm: {}, kimi: {} });
      const providerFailurePresentations = Object.freeze({ provider_timeout: {} });
      function isRecord(value) { return typeof value === 'object' && value !== null && !Array.isArray(value); }
      ${sourceSection(
        script,
        'function recordHasExactKeys(',
        'function qualityDiagnosticErrorStage(',
      )}
      ({ parse: qualityDiagnosticConversationRunFromPayload });
    `).runInNewContext() as { parse: (payload: unknown, requestId: string) => unknown };
    const requestId = '018f1234-5678-7abc-8def-0123456789ab';
    const run = {
      schemaVersion: '1',
      kind: 'conversation',
      requestId,
      createdAt: '2026-10-20T08:01:00.000Z',
      outcome: { replySource: 'provider', providerFailureCode: null },
      generation: {
        providerPath: 'completed',
        providerId: 'qwen',
        modelVersion: '2026-10',
        model: 'qwen-plus',
        latencyMs: 420,
        inputUnits: 30,
        outputUnits: 12,
        externalProviderSelected: true,
      },
      dataScope: {
        childProfile: { status: 'retrieved', version: 3, usedForGeneration: true },
        asq3: { status: 'not_recorded', version: null, usedForGeneration: null },
        healthExam: { status: 'not_recorded', version: null, usedForGeneration: null },
        growthJournal: { status: 'retrieved', sourceCount: 1, usedForGeneration: true },
        childResources: {
          intent: 'toy_progress',
          status: 'retrieved',
          sourceCount: 1,
          eventCount: 2,
          usedForGeneration: true,
        },
        knowledge: { status: 'not_recorded', sourceCount: null, usedForGeneration: null },
      },
      stages: [
        { id: 'context_selection', status: 'completed' },
        { id: 'knowledge_retrieval', status: 'not_recorded' },
        { id: 'generation', status: 'completed' },
        { id: 'persistence', status: 'completed' },
      ],
      privacy: {
        diagnosticProjectionStored: false,
        sourceRecord: 'existing_encrypted_turn',
        sensitiveContentIncluded: false,
        credentialsIncluded: false,
        providerRawResponseIncluded: false,
        remoteReceiptProven: false,
      },
    };
    const noRecordedDataScope = {
      childProfile: { status: 'not_recorded', version: null, usedForGeneration: null },
      asq3: { status: 'not_recorded', version: null, usedForGeneration: null },
      healthExam: { status: 'not_recorded', version: null, usedForGeneration: null },
      growthJournal: { status: 'not_recorded', sourceCount: null, usedForGeneration: null },
      childResources: {
        intent: null,
        status: 'not_recorded',
        sourceCount: null,
        eventCount: null,
        usedForGeneration: null,
      },
      knowledge: { status: 'not_recorded', sourceCount: null, usedForGeneration: null },
    };
    const noRecordedStages = run.stages.map((stage) =>
      stage.id === 'context_selection' ? { ...stage, status: 'not_recorded' } : stage,
    );
    const localDataScope = {
      ...run.dataScope,
      childProfile: noRecordedDataScope.childProfile,
      growthJournal: { status: 'retrieved', sourceCount: 1, usedForGeneration: false },
      childResources: { ...run.dataScope.childResources, usedForGeneration: false },
    };
    expect(runDecoder.parse(run, requestId)).toBeDefined();
    expect(
      runDecoder.parse(
        { ...run, generation: { ...run.generation, latencyMs: 2_147_483_648 } },
        requestId,
      ),
    ).toBeUndefined();
    expect(
      runDecoder.parse(
        { ...run, generation: { ...run.generation, providerId: 'unknown-provider' } },
        requestId,
      ),
    ).toBeUndefined();
    for (const dataScope of [
      {
        ...run.dataScope,
        childProfile: {
          status: 'retrieved',
          version: 2_147_483_648,
          usedForGeneration: true,
        },
      },
      {
        ...run.dataScope,
        growthJournal: { status: 'retrieved', sourceCount: 6, usedForGeneration: true },
      },
      {
        ...run.dataScope,
        childResources: { ...run.dataScope.childResources, sourceCount: 6 },
      },
      {
        ...run.dataScope,
        childResources: { ...run.dataScope.childResources, eventCount: 6 },
      },
    ]) {
      expect(runDecoder.parse({ ...run, dataScope }, requestId)).toBeUndefined();
    }
    expect(
      runDecoder.parse(
        {
          ...run,
          generation: { ...run.generation, model: null },
        },
        requestId,
      ),
    ).toBeUndefined();
    const failedGeneration = {
      ...run.generation,
      providerPath: 'failed',
      modelVersion: null,
      latencyMs: null,
      inputUnits: null,
      outputUnits: null,
    };
    const fallbackRun = {
      ...run,
      outcome: { replySource: 'provider_fallback', providerFailureCode: 'provider_timeout' },
      generation: failedGeneration,
      stages: run.stages.map((stage) =>
        stage.id === 'generation' ? { ...stage, status: 'failed' } : stage,
      ),
    };
    expect(runDecoder.parse(fallbackRun, requestId)).toBeDefined();
    expect(
      runDecoder.parse(
        {
          ...fallbackRun,
          outcome: { replySource: 'provider_fallback', providerFailureCode: null },
        },
        requestId,
      ),
    ).toBeUndefined();
    for (const [field, value] of Object.entries({
      modelVersion: 'residual-version',
      latencyMs: 1,
      inputUnits: 1,
      outputUnits: 1,
    })) {
      expect(
        runDecoder.parse(
          { ...fallbackRun, generation: { ...failedGeneration, [field]: value } },
          requestId,
        ),
      ).toBeUndefined();
    }
    expect(
      runDecoder.parse(
        {
          ...run,
          outcome: { replySource: 'local_policy', providerFailureCode: null },
          dataScope: localDataScope,
          generation: {
            ...run.generation,
            providerPath: 'skipped',
            modelVersion: null,
            latencyMs: null,
            inputUnits: null,
            outputUnits: null,
            externalProviderSelected: false,
          },
          stages: run.stages.map((stage) =>
            stage.id === 'generation' ? { ...stage, status: 'skipped' } : stage,
          ),
        },
        requestId,
      ),
    ).toBeDefined();
    expect(
      runDecoder.parse(
        {
          ...run,
          outcome: { replySource: 'legacy_unknown', providerFailureCode: null },
          dataScope: noRecordedDataScope,
          generation: {
            providerPath: 'unknown',
            providerId: null,
            modelVersion: null,
            model: null,
            latencyMs: null,
            inputUnits: null,
            outputUnits: null,
            externalProviderSelected: null,
          },
          stages: noRecordedStages.map((stage) =>
            stage.id === 'generation' ? { ...stage, status: 'not_recorded' } : stage,
          ),
        },
        requestId,
      ),
    ).toBeDefined();
    expect(
      runDecoder.parse(
        {
          ...run,
          generation: { ...run.generation, externalProviderSelected: false },
        },
        requestId,
      ),
    ).toBeUndefined();
    expect(
      runDecoder.parse(
        {
          ...run,
          dataScope: {
            ...run.dataScope,
            childResources: { ...run.dataScope.childResources, usedForGeneration: false },
          },
        },
        requestId,
      ),
    ).toBeUndefined();
    expect(
      runDecoder.parse(
        {
          ...run,
          outcome: { replySource: 'local_policy', providerFailureCode: null },
          generation: {
            ...run.generation,
            providerPath: 'skipped',
            modelVersion: null,
            latencyMs: null,
            inputUnits: null,
            outputUnits: null,
            externalProviderSelected: false,
          },
          stages: run.stages.map((stage) =>
            stage.id === 'generation' ? { ...stage, status: 'skipped' } : stage,
          ),
        },
        requestId,
      ),
    ).toBeUndefined();
    expect(
      runDecoder.parse(
        { ...run, dataScope: noRecordedDataScope, stages: noRecordedStages },
        requestId,
      ),
    ).toBeDefined();
    expect(runDecoder.parse({ ...run, dataScope: noRecordedDataScope }, requestId)).toBeUndefined();
    expect(runDecoder.parse({ ...run, stages: noRecordedStages }, requestId)).toBeUndefined();
    expect(
      runDecoder.parse(
        {
          ...run,
          stages: run.stages.map((stage) =>
            stage.id === 'knowledge_retrieval' ? { ...stage, status: 'completed' } : stage,
          ),
        },
        requestId,
      ),
    ).toBeUndefined();
    expect(
      runDecoder.parse(
        {
          ...run,
          stages: run.stages.map((stage) =>
            stage.id === 'persistence' ? { ...stage, status: 'failed' } : stage,
          ),
        },
        requestId,
      ),
    ).toBeUndefined();
    expect(
      runDecoder.parse(
        {
          ...run,
          dataScope: {
            ...run.dataScope,
            childProfile: {
              status: 'not_recorded',
              version: 3,
              usedForGeneration: null,
            },
          },
        },
        requestId,
      ),
    ).toBeUndefined();
    expect(
      runDecoder.parse(
        {
          ...run,
          dataScope: {
            ...run.dataScope,
            growthJournal: { status: 'no_match', sourceCount: null, usedForGeneration: false },
          },
        },
        requestId,
      ),
    ).toBeUndefined();
    expect(
      runDecoder.parse(
        {
          ...run,
          dataScope: {
            ...run.dataScope,
            childResources: {
              intent: null,
              status: 'retrieved',
              sourceCount: 1,
              eventCount: 2,
              usedForGeneration: true,
            },
          },
        },
        requestId,
      ),
    ).toBeUndefined();
    expect(
      runDecoder.parse(
        {
          ...run,
          stages: run.stages.map((stage) =>
            stage.id === 'generation' ? { ...stage, status: 'failed' } : stage,
          ),
        },
        requestId,
      ),
    ).toBeUndefined();
    expect(runDecoder.parse({ ...run, reply: 'forbidden family text' }, requestId)).toBeUndefined();
    expect(
      runDecoder.parse({ ...run, requestId: '018f1234-5678-7abc-8def-0123456789ac' }, requestId),
    ).toBeUndefined();
    expect(
      runDecoder.parse(
        { ...run, stages: run.stages.map((stage) => ({ ...stage, status: 'mystery' })) },
        requestId,
      ),
    ).toBeUndefined();
    expect(
      runDecoder.parse(
        {
          ...run,
          stages: run.stages.map((stage) =>
            stage.id === 'knowledge_retrieval' ? { ...stage, id: 'context_selection' } : stage,
          ),
        },
        requestId,
      ),
    ).toBeUndefined();
  });

  it('binds at most one confirmed ASQ-3 report and shows generation-request use per turn', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);

    for (const id of [
      'conversation-asq-binding',
      'conversation-asq-report',
      'conversation-asq-report-state',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('ASQ-3 报告上下文（可选 0/1 份）');
    expect(script).toContain(
      ".filter(({ status, isCurrent }) => status === 'confirmed' && isCurrent)",
    );
    expect(script).toContain('clientState.newConversationAsq3Report');
    expect(script).toContain('? { asq3Report: requestedAsq3Report }');
    expect(script).toContain('targetConversationId === null && requestedAsq3Report !== null');
    expect(script).toContain('sameAsq3ReportReference(clientState.retry.asq3Report');
    expect(script).toContain('conversation.asq3Report === null');
    expect(script).toContain('elements.conversationAsqReport.disabled = true');
    expect(script).toContain("status === 'confirmed' &&\n        isCurrent");
    expect(script).toContain('绑定报告已成为历史版本，请用当前报告新建对话');
    expect(script).toContain("!['disclosed', 'not_disclosed'].includes(value.disclosure)");
    expect(script).toContain("context.disclosure === 'disclosed'");
    expect(script).toContain(
      "ASQ-3 v${context.version} ${disclosed ? '已带入生成请求' : '未带入生成请求'}",
    );
    expect(script).toContain("normalized.code === 'asq3_report_binding_unavailable'");
    expect(script).toContain('clientState.conversationAsqBindingUnavailable = true');
    expect(script).toContain('当前对话保留历史但现为只读');
    expect(script).toContain('clientState.newConversationAsq3Report = null');
    expect(styles).toContain('.conversation-asq-binding');
    expect(styles).toContain('.asq-disclosure-badge.is-not-disclosed');
    expect(script).toContain('function validHealthExamContext(value)');
    expect(script).toContain('createHealthExamDisclosureBadge(turn.healthExamContext)');
    expect(script).toContain(
      "体检 v${context.version} ${disclosed ? '已带入生成请求' : '未带入生成请求'}",
    );
    expect(styles).toContain('.health-disclosure-badge.is-not-disclosed');
    expect(html).toContain('本地健康回答试验默认开启，实际状态以页面顶部为准');
    expect(html).not.toContain('当前健康回答仍关闭，不会发送给模型');
    expect(html).toContain('普通问答不会读取');

    const turnHandler = script.slice(
      script.indexOf('async function handleTurn'),
      script.indexOf('async function handleConversationDelete'),
    );
    expect(turnHandler).toContain('targetConversationId === null');
    expect(turnHandler).toContain('{ asq3Report: requestedAsq3Report }');
  });

  it('validates and renders bounded child-resource provenance without exposing identifiers', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);
    expect(html).toContain('系统最多读取 5');
    expect(html).toContain('并在回答下显示实际来源');
    for (const id of [
      'conversation-resource-target',
      'conversation-resource-target-label',
      'conversation-resource-target-clear',
      'toy-analyze-button',
      'book-analyze-button',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('只作用于发送时的这一轮；不会绑定整段对话');
    expect(script).toContain("Object.hasOwn(payload, 'childResourceContext')");
    expect(script).toContain('createChildResourceContextPanel(');
    expect(script).toContain('createChildResourceDisclosureBadge(');
    expect(script).toContain('当前回答由本地逻辑根据这些已确认记录生成');
    expect(script).toContain("'家庭记录 · 未匹配'");
    expect(script).toContain("'家庭记录 · 读取不可用'");
    expect(styles).toContain('.child-resource-disclosure-badge.is-not-disclosed');
    expect(styles).toContain('.message-resource-context__source');
    expect(styles).toContain('.conversation-resource-target');
    expect(styles).toContain('.resource-timeline-item.is-cited');
    expect(script).toContain('{ childResourceTarget: requestedChildResourceTarget }');
    expect(script).toContain('effectiveOutboundChildResourceTarget(');
    expect(script).toContain('sameChildResourceTarget(clientState.retry.childResourceTarget');
    const resourceTurnHandler = sourceSection(
      script,
      'async function handleTurn',
      'async function handleConversationDelete',
    );
    expect(resourceTurnHandler).toContain(
      'const requestedChildResourceTarget = effectiveOutboundChildResourceTarget(',
    );
    expect(resourceTurnHandler).toContain(
      'sameChildResourceTarget(clientState.retry.childResourceTarget, requestedChildResourceTarget)',
    );
    expect(resourceTurnHandler).toContain('{ childResourceTarget: requestedChildResourceTarget }');
    expect(resourceTurnHandler).toContain('turnMatchesRequestedContext(');
    expect(script).toContain('selectChildResourceForAnalysis');
    expect(script).toContain('openChildResourceSource(source)');
    expect(script).toContain('loadChildResourceSourceEventHistory(source, sessionGeneration)');
    expect(script).toContain('RESOURCE_SOURCE_NAVIGATION_MAX_PAGES');
    expect(script).toContain('resourceEventPageFromPayload(payload, source.kind)');
    expect(script).toContain('highlightChildResourceSourceEvents(source, detail)');
    expect(script).toContain('clientState.childResourceTarget = null');
    expect(script).not.toMatch(
      /(?:localStorage|sessionStorage)[\s\S]{0,120}childResourceTarget|childResourceTarget[\s\S]{0,120}(?:localStorage|sessionStorage)/iu,
    );

    const targetMatcher = new Script(`
      ${sourceSection(
        script,
        'const LOCAL_REAL_TEXT_ALPHA_TOPIC_FREE_ELABORATION_PATTERN',
        'function renderChildResourceTarget(',
      )}
      ({ matches: childResourceContextMatchesTarget });
    `).runInNewContext() as {
      matches: (context: unknown, target: unknown, disposition: unknown) => boolean;
    };
    const requestedTarget = {
      kind: 'book',
      resourceId: '018f32b7-8d92-7a21-8b10-1234567890ab',
      version: 3,
    };
    expect(targetMatcher.matches(null, null, 'none')).toBe(true);
    expect(targetMatcher.matches(null, requestedTarget, 'ignored')).toBe(true);
    expect(targetMatcher.matches(null, requestedTarget, 'applied')).toBe(false);
    expect(targetMatcher.matches(null, requestedTarget, 'none')).toBe(false);
    expect(
      targetMatcher.matches(
        {
          status: 'retrieved',
          sources: [requestedTarget],
        },
        requestedTarget,
        'applied',
      ),
    ).toBe(true);
    expect(
      targetMatcher.matches(
        {
          status: 'retrieved',
          sources: [{ ...requestedTarget, version: 4 }],
        },
        requestedTarget,
        'applied',
      ),
    ).toBe(false);

    const outboundTarget = new Script(`
      ${sourceSection(
        script,
        'const LOCAL_REAL_TEXT_ALPHA_TOPIC_FREE_ELABORATION_PATTERN',
        'function sameChildResourceTarget(',
      )}
      ({
        topicFree: isLocalRealTextAlphaTopicFreeContextualFollowUp,
        effective: effectiveOutboundChildResourceTarget,
      });
    `).runInNewContext() as {
      topicFree: (text: unknown) => boolean;
      effective: (text: unknown, target: unknown) => unknown;
    };
    const staleTarget = { ...requestedTarget, version: 99, label: '页面旧选择' };
    const topicFreeElaborations = [
      '详细解释一下',
      '请展开讲讲',
      '请展开讲讲，并给出依据',
      '请详细解释一下刚才的回答',
      '把刚才的回答展开讲讲',
      '针对上一轮回复给出依据',
      '为什么',
      '为什么呢？',
      '那为什么呢',
      '为什么这么判断？',
      '为什么会这样',
      '为什么啊',
      '为什么这么说呀',
    ];
    for (const text of topicFreeElaborations) {
      expect(outboundTarget.topicFree(text)).toBe(
        isLocalRealTextAlphaTopicFreeContextualFollowUp(text),
      );
      expect(outboundTarget.topicFree(text)).toBe(true);
      expect(outboundTarget.effective(text, null)).toBeNull();
      expect(outboundTarget.effective(text, staleTarget)).toEqual({
        kind: requestedTarget.kind,
        resourceId: requestedTarget.resourceId,
        version: 99,
      });
    }
    const requestsWithIndependentSemantics = [
      '为什么宝宝今天咳嗽？',
      '为什么这样',
      '为什么是这样',
      '请详细解释一下宝宝今天咳嗽的问题',
      '请详细解释一下刚才的回答并记录下来',
      '把刚才的回答删除',
      '分析这本书',
    ];
    for (const text of requestsWithIndependentSemantics) {
      expect(outboundTarget.topicFree(text)).toBe(
        isLocalRealTextAlphaTopicFreeContextualFollowUp(text),
      );
      expect(outboundTarget.topicFree(text)).toBe(false);
    }
    expect(outboundTarget.effective('分析这本书', staleTarget)).toEqual({
      kind: requestedTarget.kind,
      resourceId: requestedTarget.resourceId,
      version: 99,
    });
    expect(
      targetMatcher.matches(
        {
          status: 'retrieved',
          sources: [requestedTarget, { ...requestedTarget }],
        },
        requestedTarget,
        'applied',
      ),
    ).toBe(false);

    const resourceId = '018f32b7-8d92-7a21-8b10-1234567890ab';
    const eventId = '018f32b7-8d92-7a22-8b10-1234567890ab';
    const secondResourceId = '018f32b7-8d92-7a23-8b10-1234567890ab';
    const context = {
      intent: 'book_comprehension',
      status: 'retrieved',
      disclosure: 'provider_context',
      sources: [
        {
          kind: 'book',
          resourceId,
          version: 3,
          label: '<img src=x onerror=alert(1)> 小熊晚安',
          events: [{ eventId, version: 2, occurredOn: '2026-09-08' }],
        },
      ],
    };
    const source = context.sources[0]!;
    const validator = new Script(`
      const CHILD_PROFILE_DATE_PATTERN = /^(\\d{4})-(\\d{2})-(\\d{2})$/u;
      const RESOURCE_ID_PATTERN =
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
      const CHILD_RESOURCE_CONTEXT_INTENTS = new Set([
        'toy_progress', 'book_reading', 'book_comprehension', 'mixed_progress',
        'toy_inventory', 'book_inventory', 'mixed_inventory'
      ]);
      const CHILD_RESOURCE_INVENTORY_INTENTS = new Set([
        'toy_inventory', 'book_inventory', 'mixed_inventory'
      ]);
      const CHILD_RESOURCE_CONTEXT_STATUSES = new Set(['retrieved', 'no_match', 'unavailable']);
      const CHILD_RESOURCE_CONTEXT_DISCLOSURES = new Set(['provider_context', 'not_disclosed']);
      const CHILD_RESOURCE_CONTEXT_SOURCE_LIMIT = 5;
      const CHILD_RESOURCE_CONTEXT_EVENT_LIMIT = 5;
      function isRecord(value) {
        return typeof value === 'object' && value !== null && !Array.isArray(value);
      }
      ${sourceSection(
        script,
        'function validChildResourceContextDate(',
        'function validTurnPayload(',
      )}
      ({
        validate: (value) => validChildResourceContext(value),
      });
    `).runInNewContext() as {
      validate: (value: unknown) => unknown;
    };
    expect(validator.validate(context)).toBeDefined();
    expect(
      validator.validate({
        ...context,
        sources: [source, { ...source }],
      }),
    ).toBeUndefined();
    const inventoryContext = {
      intent: 'mixed_inventory',
      status: 'retrieved',
      disclosure: 'not_disclosed',
      sources: [
        { ...source, events: [] },
        {
          ...source,
          kind: 'toy',
          resourceId: secondResourceId,
          label: '动物拼图',
          events: [],
        },
      ],
    };
    expect(validator.validate(inventoryContext)).toBeDefined();
    expect(
      validator.validate({ ...inventoryContext, disclosure: 'provider_context' }),
    ).toBeUndefined();
    expect(
      validator.validate({
        ...inventoryContext,
        sources: [{ ...inventoryContext.sources[0]!, events: source.events }],
      }),
    ).toBeUndefined();
    expect(
      validator.validate({
        ...context,
        sources: [
          {
            ...source,
            events: [
              ...source.events,
              ...Array.from({ length: 2 }, (_, index) => ({
                eventId: `018f32b7-8d92-7a3${index}-8b10-1234567890ab`,
                version: 1,
                occurredOn: '2026-09-08',
              })),
            ],
          },
          {
            ...source,
            resourceId: secondResourceId,
            events: Array.from({ length: 3 }, (_, index) => ({
              eventId: `018f32b7-8d92-7a4${index}-8b10-1234567890ab`,
              version: 1,
              occurredOn: '2026-09-09',
            })),
          },
        ],
      }),
    ).toBeUndefined();
    expect(
      validator.validate({
        ...context,
        sources: [
          {
            ...source,
            events: [{ ...source.events[0]!, occurredOn: '2026-02-30' }],
          },
        ],
      }),
    ).toBeUndefined();

    const renderer = new Script(`
      function createElement(tagName, className, textContent) {
        return {
          tagName,
          className: className ?? '',
          textContent: textContent ?? '',
          title: '',
          children: [],
          addEventListener() {},
          append(...children) { this.children.push(...children); },
        };
      }
      function actionButton(label, className, handler) {
        const button = createElement('button', className, label);
        button.addEventListener('click', handler);
        return button;
      }
      function renderedText(node) {
        return [node.textContent, ...node.children.map(renderedText)].join(' ');
      }
      ${sourceSection(script, 'function childResourceContextCounts(', 'function markMessagePending(')}
      ({
        render: (value, source, groundedFallback = false) => {
          const badge = createChildResourceDisclosureBadge(value, source, groundedFallback);
          const panel = createChildResourceContextPanel(value, source, groundedFallback);
          return {
            badge: renderedText(badge),
            panel: renderedText(panel),
          };
        },
      });
    `).runInNewContext() as {
      render: (
        value: unknown,
        source: string,
        groundedFallback?: boolean,
      ) => { badge: string; panel: string };
    };
    const rendered = renderer.render(context, 'provider');
    expect(rendered.badge).toContain('家庭记录 · 图书 1');
    expect(rendered.panel).toContain('<img src=x onerror=alert(1)> 小熊晚安');
    expect(rendered.panel).toContain('档案 v3 · 1 条观察 · 2026-09-08');
    expect(rendered.panel).toContain('打开当前档案');
    expect(rendered.panel).not.toContain(resourceId);
    expect(rendered.panel).not.toContain(eventId);

    const groundedFallback = renderer.render(context, 'provider_fallback', true);
    expect(groundedFallback.panel).toContain('当前回答由本地逻辑根据这些已确认记录生成');
    const genericFallback = renderer.render(context, 'provider_fallback');
    expect(genericFallback.panel).toContain('通用本地回退回答，没有采用这些记录');

    const noMatch = renderer.render(
      {
        intent: 'toy_progress',
        status: 'no_match',
        disclosure: 'not_disclosed',
        sources: [],
      },
      'local_policy',
    );
    expect(noMatch.badge).toContain('家庭记录 · 未匹配');
    expect(noMatch.panel).toContain('这不代表宝宝没有相关经历');

    const inventory = renderer.render(
      {
        intent: 'mixed_inventory',
        status: 'retrieved',
        disclosure: 'not_disclosed',
        sources: [
          {
            kind: 'toy',
            resourceId,
            version: 3,
            label: '动物拼图',
            events: [],
          },
          {
            kind: 'book',
            resourceId: secondResourceId,
            version: 1,
            label: '小熊晚安',
            events: [],
          },
        ],
      },
      'local_policy',
    );
    expect(inventory.badge).toContain('家庭记录 · 玩具 1 / 图书 1');
    expect(inventory.panel).toContain('已保存玩具与图书');
    expect(inventory.panel).toContain('档案 v3 · 本轮未采用成长事件');

    const navigation = new Script(`
      const calls = [];
      const clientState = {
        authenticated: true,
        sessionGeneration: 7,
        toyDetail: { toy: { toyId: '${resourceId}', version: 3 } },
        bookDetail: null,
      };
      const elements = {
        toyDetail: { scrollIntoView() { calls.push('stale-scroll'); } },
        bookDetail: { scrollIntoView() { calls.push('book-scroll'); } },
      };
      function selectChildProfileTab() {}
      function selectResourceLibraryTab() {}
      async function loadResourceLibraryCapabilities() {}
      async function loadResourceCollection() {}
      async function loadToyDetail() { calls.push('load-failed'); return false; }
      async function loadBookDetail() { throw new Error('unexpected'); }
      function showToast(message, isError) { calls.push({ message, isError }); }
      ${sourceSection(
        script,
        'async function openChildResourceSource(',
        'function highlightChildResourceSourceEvents(',
      )}
      ({ open: openChildResourceSource, calls });
    `).runInNewContext() as {
      open: (value: unknown) => Promise<void>;
      calls: unknown[];
    };
    await navigation.open({ ...source, kind: 'toy' });
    expect(navigation.calls).toEqual([
      'load-failed',
      { message: '该历史来源对应的档案已删除或当前不可读取。', isError: true },
    ]);

    const pagedNavigation = new Script(`
      const RESOURCE_LIST_LIMIT = 50;
      const RESOURCE_EVENT_MAX_ITEMS = 5_000;
      const RESOURCE_SOURCE_NAVIGATION_MAX_PAGES = 100;
      const calls = [];
      const currentEventId = '018f32b7-8d92-7a24-8b10-1234567890ab';
      const clientState = {
        authenticated: true,
        sessionGeneration: 9,
        toyDetail: null,
        bookDetail: null,
        toyRequestGeneration: 0,
        bookRequestGeneration: 0,
        toyBusy: false,
        bookBusy: false,
      };
      const elements = {
        resourceLibraryPanel: { setAttribute() {} },
        toyDetail: { scrollIntoView() { calls.push('toy-scroll'); } },
        bookDetail: { scrollIntoView() { calls.push('book-scroll'); } },
      };
      class AlphaRequestError extends Error {}
      function selectChildProfileTab() {}
      function selectResourceLibraryTab() {}
      async function loadResourceLibraryCapabilities() {}
      async function loadResourceCollection() {}
      async function loadToyDetail() {
        clientState.toyDetail = {
          toy: { toyId: '${resourceId}', version: 4 },
          playEvents: [{ eventId: currentEventId, toyId: '${resourceId}', version: 1 }],
          nextEventCursor: 'older-page',
        };
        return true;
      }
      async function loadBookDetail() { throw new Error('unexpected'); }
      async function requestJson(path) {
        calls.push(path);
        return {
          playEvents: [{ eventId: '${eventId}', toyId: '${resourceId}', version: 2 }],
          nextCursor: null,
        };
      }
      function resourceEventPageFromPayload(payload) {
        return { events: payload.playEvents, nextCursor: payload.nextCursor };
      }
      function resourceIdentifier(value, key) { return value?.[key]; }
      function resourceVersion(value) { return value?.version; }
      function updateResourceLibraryAvailability() {}
      function renderToyDetail() { calls.push('render-toy'); }
      function renderBookDetail() { throw new Error('unexpected'); }
      function normalizeError() { return { status: 500 }; }
      function clearSession() { throw new Error('unexpected'); }
      function highlightChildResourceSourceEvents(_source, detail) {
        calls.push({ highlightedIds: detail.playEvents.map(({ eventId }) => eventId) });
        return { scrollIntoView() { calls.push('event-scroll'); } };
      }
      function showToast(message, isError = false) { calls.push({ message, isError }); }
      ${sourceSection(
        script,
        'async function openChildResourceSource(',
        'function highlightChildResourceSourceEvents(',
      )}
      ({ open: openChildResourceSource, calls });
    `).runInNewContext({ URLSearchParams }) as {
      open: (value: unknown) => Promise<void>;
      calls: unknown[];
    };
    await pagedNavigation.open({ ...source, kind: 'toy', version: 3 });
    expect(pagedNavigation.calls).toEqual([
      expect.stringContaining('/play-events?cursor=older-page&limit=50'),
      'render-toy',
      { highlightedIds: ['018f32b7-8d92-7a24-8b10-1234567890ab', eventId] },
      'event-scroll',
      {
        message: '已打开当前档案 v4；本轮回答引用的是历史 v3。',
        isError: false,
      },
    ]);
  });

  it('blocks topic-free follow-ups after a visible failed turn without blocking an exact retry', async () => {
    const script = await asset('app.js');
    const guard = new Script(`
      ${sourceSection(
        script,
        'const LOCAL_REAL_TEXT_ALPHA_TOPIC_FREE_ELABORATION_PATTERN',
        'function effectiveOutboundChildResourceTarget(',
      )}
      ({
        topicFree: isLocalRealTextAlphaTopicFreeContextualFollowUp,
        block: shouldBlockContextualFollowUpAfterVisibleFailure,
      });
    `).runInNewContext() as {
      topicFree: (text: unknown) => boolean;
      block: (
        text: unknown,
        isRetry: unknown,
        visibleFailedTurn: unknown,
        hasExplicitChildResourceTarget: unknown,
      ) => boolean;
    };

    for (const text of ['详细解释一下', '为什么呢']) {
      expect(guard.topicFree(text)).toBe(true);
      expect(guard.block(text, false, true, false)).toBe(true);
      expect(guard.block(text, true, true, false)).toBe(false);
      expect(guard.block(text, false, false, false)).toBe(false);
      expect(guard.block(text, false, true, true)).toBe(false);
    }
    expect(guard.block('为什么宝宝咳嗽？', false, true, false)).toBe(false);
    expect(guard.block('重新回答刚才的问题', false, true, false)).toBe(false);

    const turnHandler = sourceSection(
      script,
      'async function handleTurn',
      'async function handleConversationDelete',
    );
    expect(turnHandler).toContain('shouldBlockContextualFollowUpAfterVisibleFailure(');
    expect(turnHandler).toContain('requestedChildResourceTarget !== null');
    expect(turnHandler).toContain(
      "showToast('上一条请求未完成，请补充要追问的主题或先重试原问题。', true)",
    );
    expect(turnHandler).toContain('clientState.visibleFailedTurn = true');
    expect(turnHandler).toContain('clientState.visibleFailedTurn = false');
    expect(turnHandler.indexOf('clientState.visibleFailedTurn = true')).toBeLessThan(
      turnHandler.indexOf("normalized.code === 'child_resource_target_unavailable'"),
    );
    expect(turnHandler).toContain('clearChildResourceTarget()');
    expect(script).toContain('visibleFailedTurn: false');
    for (const section of [
      sourceSection(script, 'function clearConversationWorkspace', 'function startNewConversation'),
      sourceSection(
        script,
        'function enterNewConversationState',
        'async function loadConversations',
      ),
      sourceSection(script, 'async function loadConversation', 'function renderConversationTurns'),
    ]) {
      expect(section).toContain('clientState.visibleFailedTurn = false');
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

  it('manages toys and concrete book editions in separate resource workspaces', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);

    for (const id of [
      'child-profile-panel-resources',
      'resource-library-tab-toys',
      'resource-library-panel-toys',
      'toy-library-view-tab',
      'toy-import-view-tab',
      'toy-library-view',
      'toy-import-view',
      'toy-form',
      'toy-list',
      'toy-detail',
      'toy-ability-form',
      'toy-challenge-form',
      'toy-event-form',
      'resource-library-tab-books',
      'resource-library-panel-books',
      'book-library-view-tab',
      'book-import-view-tab',
      'book-library-view',
      'book-import-view',
      'book-form',
      'book-list',
      'book-detail',
      'book-goal-form',
      'book-event-form',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }

    expect(html).toContain('连续多次独立完成（家长观察）');
    expect(html).toContain('阅读次数不会自动转化为理解结论');

    for (const [kind, libraryLabel, importLabel] of [
      ['toy', '查询已保存玩具', '导入 / 新增玩具'],
      ['book', '查询已保存图书', '导入 / 新增图书'],
    ]) {
      const libraryTab = openingTagById(html, `${kind}-library-view-tab`);
      const importTab = openingTagById(html, `${kind}-import-view-tab`);
      const libraryView = openingTagById(html, `${kind}-library-view`);
      const importView = openingTagById(html, `${kind}-import-view`);
      expect(libraryTab).toContain('role="tab"');
      expect(libraryTab).toContain('aria-selected="true"');
      expect(libraryTab).toContain(`aria-controls="${kind}-library-view"`);
      expect(libraryTab).not.toContain('tabindex="-1"');
      expect(importTab).toContain('role="tab"');
      expect(importTab).toContain('aria-selected="false"');
      expect(importTab).toContain(`aria-controls="${kind}-import-view"`);
      expect(importTab).toContain('tabindex="-1"');
      expect(libraryView).toContain('role="tabpanel"');
      expect(libraryView).toContain(`aria-labelledby="${kind}-library-view-tab"`);
      expect(libraryView).not.toMatch(/\shidden(?:\s|>)/u);
      expect(importView).toContain('role="tabpanel"');
      expect(importView).toContain(`aria-labelledby="${kind}-import-view-tab"`);
      expect(importView).toMatch(/\shidden(?:\s|>)/u);
      expect(html).toContain(libraryLabel);
      expect(html).toContain(importLabel);
    }

    const toyPanel = sourceSection(
      html,
      'id="resource-library-panel-toys"',
      'id="resource-library-panel-books"',
    );
    const toyImportView = sourceSection(toyPanel, 'id="toy-import-view"', 'id="toy-library-view"');
    const toyLibraryView = toyPanel.slice(toyPanel.indexOf('id="toy-library-view"'));
    expect(toyImportView).toContain('id="toy-photo-intake"');
    expect(toyImportView).toContain('id="toy-lookup-form"');
    expect(toyImportView).toContain('id="toy-form"');
    expect(toyImportView).not.toContain('id="toy-list"');
    expect(toyImportView).not.toContain('id="toy-detail"');
    expect(toyLibraryView).toContain('id="toy-list"');
    expect(toyLibraryView).toContain('id="toy-detail"');
    expect(toyLibraryView).not.toContain('id="toy-photo-intake"');
    expect(toyLibraryView).not.toContain('id="toy-lookup-form"');
    expect(toyLibraryView).not.toContain('id="toy-form"');

    const bookPanel = sourceSection(
      html,
      'id="resource-library-panel-books"',
      'id="knowledge-section"',
    );
    const bookImportView = sourceSection(
      bookPanel,
      'id="book-import-view"',
      'id="book-library-view"',
    );
    const bookLibraryView = bookPanel.slice(bookPanel.indexOf('id="book-library-view"'));
    expect(bookImportView).toContain('id="book-photo-intake"');
    expect(bookImportView).toContain('id="book-lookup-form"');
    expect(bookImportView).toContain('id="book-form"');
    expect(bookImportView).not.toContain('id="book-list"');
    expect(bookImportView).not.toContain('id="book-detail"');
    expect(bookLibraryView).toContain('id="book-list"');
    expect(bookLibraryView).toContain('id="book-detail"');
    expect(bookLibraryView).not.toContain('id="book-photo-intake"');
    expect(bookLibraryView).not.toContain('id="book-lookup-form"');
    expect(bookLibraryView).not.toContain('id="book-form"');

    expect(script).toContain("? '/pilot/v1/toys'");
    expect(script).toContain("? '/pilot/v1/books'");
    expect(script).toContain("method: editing === null ? 'POST' : 'PATCH'");
    expect(script).toContain('confirmCascade: true');
    expect(script).toContain('/retire`');
    expect(script).toContain('expectedVersion: editing.version');
    expect(script).toMatch(/\{\s*idempotencyKey,\s*toy,/u);
    expect(script).toMatch(/\{\s*idempotencyKey,\s*book,/u);
    expect(script).toContain('function childResourceEventDateLabel(event)');
    expect(script).toContain('`${occurredOn} · ${ageMonths} 月龄`');
    const resourceLoader = script.slice(
      script.indexOf('async function loadResourceLibrary('),
      script.indexOf('function toyLookupQuery('),
    );
    const activateSession = script.slice(
      script.indexOf('function activateSession('),
      script.indexOf('function clearSession('),
    );
    expect(resourceLoader).toContain(
      "clientState.resourceLibraryActiveTab === 'books' ? 'book' : 'toy'",
    );
    expect(activateSession).toContain(
      'if (!elements.resourceLibraryPanel.hidden) void loadResourceLibrary();',
    );
    expect(script).toContain("selectedTab === 'resources' && clientState.authenticated");
    expect(script).toContain('clientState.resourceLibraryActiveTab = selected');
    expect(script).toContain(
      "selectResourceLibraryView(selected === 'books' ? 'book' : 'toy', 'library')",
    );
    expect(script).toContain('async function loadAllResourceStatusPages(');
    expect(script).toContain('async function loadMoreResourceEvents(kind)');
    expect(script).toContain('cursor,\n      limit: String(RESOURCE_LIST_LIMIT)');
    expect(script).toContain("'加载更早的玩耍记录'");
    expect(script).toContain("'加载更早的阅读记录'");
    expect(script).toContain(
      "createElement('time', 'resource-event-date', childResourceEventDateLabel(playEvent))",
    );
    expect(script).toContain(
      "createElement('time', 'resource-event-date', childResourceEventDateLabel(readingEvent))",
    );
    for (const code of [
      'toy_version_conflict',
      'book_version_conflict',
      'resource_capacity_reached',
      'resource_referenced',
      'child_profile_required',
      'child_resource_unavailable',
    ]) {
      expect(script).toContain(`code === '${code}'`);
    }
    expect(script).toContain('`查看来源 ${index + 1}`');
    expect(script).toContain("link.rel = 'noreferrer noopener'");
    expect(script).not.toContain('newResourceId');
    expect(styles).toContain('.resource-workspace');
    expect(styles).toContain('.resource-detail-columns');
  });

  it('defaults reports and knowledge sources to saved lists and renders the server-authoritative review inbox', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);

    for (const [kind, libraryTabId, importTabId, formId] of [
      ['ASQ-3', 'asq-library-view-tab', 'asq-import-view-tab', 'asq-report-form'],
      ['体检', 'health-library-view-tab', 'health-import-view-tab', 'health-exam-form'],
      [
        '知识资料',
        'knowledge-library-view-tab',
        'knowledge-import-view-tab',
        'knowledge-source-form',
      ],
    ] as const) {
      expect(openingTagById(html, libraryTabId)).toContain('aria-selected="true"');
      expect(openingTagById(html, importTabId)).toContain('aria-selected="false"');
      expect(openingTagById(html, formId)).toMatch(/\shidden(?:\s|>)/u);
      expect(html).toContain(kind);
    }
    expect(openingTagById(html, 'document-intake')).toMatch(/\shidden(?:\s|>)/u);
    for (const id of [
      'admin-review-inbox',
      'admin-pending-count',
      'admin-pending-status',
      'admin-pending-list',
      'admin-pending-refresh',
      'admin-import-action',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }

    const recordWorkspace = sourceSection(
      script,
      'function recordWorkspaceElements(',
      'function selectResourceLibraryView(',
    );
    expect(recordWorkspace).toContain("stateKey: 'asqRecordView'");
    expect(recordWorkspace).toContain("stateKey: 'healthRecordView'");
    expect(recordWorkspace).toContain("stateKey: 'knowledgeSourceView'");
    expect(recordWorkspace).toContain("viewName === 'import' ? 'import' : 'library'");
    expect(recordWorkspace).not.toContain('requestJson(');
    expect(recordWorkspace).not.toMatch(/(?:localStorage|sessionStorage)/u);

    const inbox = sourceSection(
      script,
      'function reviewInboxItemFromPayload(',
      'function revealAdminRouteTarget(',
    );
    expect(html).toContain('审核收件箱');
    expect(inbox).toContain('/pilot/v1/review-inbox?${query}');
    expect(inbox).toContain('limit=${REVIEW_INBOX_LIST_LIMIT}');
    expect(inbox).toContain('&cursor=${encodeURIComponent(cursor)}');
    expect(inbox).toContain('/review-inbox/${encodeURIComponent(itemId)}/read`');
    expect(inbox).toContain("method: 'POST'");
    expect(inbox).toContain('headers: postHeaders(csrfToken)');
    expect(inbox).toContain('body: JSON.stringify({})');
    expect(inbox).toContain("stringValue(payload.status) !== 'ok'");
    expect(inbox).toContain('const roleMatchesAction =');
    expect(inbox).toContain("loadingMore ? '正在加载…' : '加载更多'");
    expect(inbox).toContain('loadReviewInbox(false, true)');
    expect(inbox).toContain('审核收件箱分页响应重复');
    expect(inbox).toContain('已加载的审核事项仍保留，可重试加载更多');
    expect(inbox).toContain("link.dataset.reviewInboxRefresh = 'true'");
    expect(inbox).toContain('reviewInboxIncompleteSourcesAfterPage(');
    expect(inbox).toContain('current.includes(source) || incoming.includes(source)');
    expect(inbox.match(/normalized\.status === 401/gu)).toHaveLength(2);
    expect(inbox).toContain('部分来源未完整');
    expect(inbox).toContain('不能把失败结果视为 0');
    expect(inbox).toContain('标记已读不代表事项已处理');
    expect(inbox).toContain("return 'child/basic'");
    expect(inbox).toContain("return 'child/asq'");
    expect(inbox).toContain("return 'child/health'");
    expect(inbox).toContain("return 'knowledge'");
    expect(inbox).toContain('clientState.reviewInboxRequestGeneration');
    expect(inbox).toContain('sessionGeneration !== clientState.sessionGeneration');
    expect(inbox).toContain('clientState.reviewInboxAbortController !== controller');
    expect(inbox).toContain(
      'clientState.reviewInboxReadAbortControllers.get(itemId) !== controller',
    );
    expect(inbox).toContain('for (const readController of readControllers) readController.abort()');
    expect(inbox).not.toContain('clientState.asqReports');
    expect(inbox).not.toContain('clientState.healthExamReports');
    expect(inbox).not.toContain('clientState.knowledgeSources');
    expect(inbox).not.toContain('item.title');
    expect(inbox).not.toContain('item.detail');
    expect(styles).toContain('.admin-review-inbox__item');
    expect(styles).toContain('.admin-review-inbox__read-state.is-unread');
    expect(styles).toContain('.admin-review-inbox__load-more');
    const routeLifecycle = sourceSection(
      script,
      'function loadAdminRouteData(',
      'function writeAdminRouteHistory(',
    );
    expect(routeLifecycle).toContain("route.module === 'overview'");
    expect(routeLifecycle).toContain('void loadReviewInbox(true)');
    expect(routeLifecycle).toContain('options.reviewInboxRefresh === true');
    expect(routeLifecycle).toContain('void loadChildProfile(true)');
    expect(routeLifecycle).toContain('void loadAsqReports(true)');
    expect(routeLifecycle).toContain('void loadHealthExamReports(true)');
    expect(routeLifecycle).toContain('void loadKnowledgeSources(true)');
    expect(routeLifecycle).toContain("previousRoutePath === 'overview'");
    expect(routeLifecycle).toContain('cancelReviewInboxRouteOperation()');
    expect(script).toContain("reviewInboxRefresh: origin.dataset.reviewInboxRefresh === 'true'");
    const sessionLifecycle = sourceSection(
      script,
      'function activateSession(',
      'async function handleLogout(',
    );
    expect(sessionLifecycle.match(/clearReviewInbox\(\)/gu)).toHaveLength(2);
    expect(script).toContain("selectRecordWorkspaceView('asq', 'import')");
    expect(script).toContain("selectRecordWorkspaceView('health', 'import')");
    expect(script).toContain("selectRecordWorkspaceView('knowledge', 'library')");

    const parseInbox = (payload: Readonly<Record<string, unknown>>) =>
      new Script(`
        const REVIEW_INBOX_LIST_LIMIT = 50;
        const REVIEW_INBOX_SUBJECT_KINDS = new Set([
          'child_profile', 'asq3_report', 'health_exam', 'knowledge_source'
        ]);
        const REVIEW_INBOX_ACTIONS = new Set([
          'confirm_child_profile', 'review_asq3_report', 'review_health_exam',
          'publish_knowledge_source', 'resume_knowledge_publication',
          'retry_knowledge_cleanup', 'repair_knowledge_index'
        ]);
        const REVIEW_INBOX_REQUIRED_ROLES = new Set(['family_steward', 'system_admin']);
        const REVIEW_INBOX_ITEM_ID_PATTERN =
          /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
        const REVIEW_INBOX_SUBJECT_ID_PATTERN =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
        function isRecord(value) {
          return typeof value === 'object' && value !== null && !Array.isArray(value);
        }
        function stringValue(value, fallback = '') {
          return typeof value === 'string' ? value : fallback;
        }
        ${sourceSection(
          script,
          'function reviewInboxItemFromPayload(',
          'function reviewInboxSubjectLabel(',
        )}
        reviewInboxCollectionFromPayload(${JSON.stringify(payload)});
      `).runInNewContext() as
        | {
            items: Array<Record<string, unknown>>;
            incompleteSources: string[];
            nextCursor: string | null;
          }
        | undefined;

    const validPayload = {
      items: [
        {
          itemId: '019a0000-0000-7000-8000-000000000001',
          subjectKind: 'asq3_report',
          subjectId: '019a0000-0000-7000-8000-000000000002',
          subjectVersion: 2,
          action: 'review_asq3_report',
          requiredRole: 'family_steward',
          status: 'open',
          read: false,
          canAct: true,
          title: '不应缓存的服务端标题',
          detail: '不应缓存的资料字段',
          createdAt: '2026-10-19T02:00:00.000Z',
          updatedAt: '2026-10-19T02:01:00.000Z',
        },
      ],
      nextCursor: 'next-page',
      incompleteSources: ['knowledge_source'],
    };
    const parsed = parseInbox(validPayload);
    expect(parsed?.items).toHaveLength(1);
    expect(parsed?.items[0]).not.toHaveProperty('title');
    expect(parsed?.items[0]).not.toHaveProperty('detail');
    expect(parsed?.incompleteSources).toEqual(['knowledge_source']);
    expect(parsed?.nextCursor).toBe('next-page');
    expect(
      parseInbox({
        ...validPayload,
        items: [{ ...validPayload.items[0], action: 'unknown_action' }],
      }),
    ).toBeUndefined();
    expect(
      parseInbox({
        ...validPayload,
        items: [{ ...validPayload.items[0], action: 'review_health_exam' }],
      }),
    ).toBeUndefined();

    const mergeIncompleteSources = sourceSection(
      script,
      'function reviewInboxIncompleteSourcesAfterPage(',
      'function reviewInboxSubjectLabel(',
    );
    const mergedIncompleteSources = new Script(`
      const REVIEW_INBOX_SUBJECT_KINDS = new Set([
        'child_profile', 'asq3_report', 'health_exam', 'knowledge_source'
      ]);
      ${mergeIncompleteSources}
      JSON.stringify([
        reviewInboxIncompleteSourcesAfterPage(['knowledge_source'], [], true),
        reviewInboxIncompleteSourcesAfterPage(
          ['knowledge_source'], ['health_exam'], true
        ),
        reviewInboxIncompleteSourcesAfterPage(['knowledge_source'], ['asq3_report'], false)
      ]);
    `).runInNewContext() as string;
    expect(JSON.parse(mergedIncompleteSources)).toEqual([
      ['knowledge_source'],
      ['health_exam', 'knowledge_source'],
      ['asq3_report'],
    ]);

    const routeFunctions = sourceSection(
      script,
      'function reviewInboxSubjectLabel(',
      'function reviewInboxTimestamp(',
    );
    const mappedRoutes = new Script(`
      ${routeFunctions}
      [
        reviewInboxRoute({ subjectKind: 'child_profile', action: 'confirm_child_profile' }),
        reviewInboxRoute({ subjectKind: 'asq3_report', action: 'review_asq3_report' }),
        reviewInboxRoute({ subjectKind: 'health_exam', action: 'review_health_exam' }),
        reviewInboxRoute({ subjectKind: 'knowledge_source', action: 'repair_knowledge_index' })
      ];
    `).runInNewContext() as string[];
    expect(mappedRoutes).toEqual(['child/basic', 'child/asq', 'child/health', 'knowledge']);

    const renderSummary = sourceSection(
      script,
      'function renderAdminPendingSummary(',
      'function cancelReviewInboxRouteOperation(',
    );
    const renderInbox = (overrides: Readonly<Record<string, unknown>>) =>
      new Script(`
        function node(textContent = '') {
          return {
            textContent,
            children: [],
            disabled: false,
            attributes: new Map(),
            setAttribute(name, value) { this.attributes.set(name, String(value)); },
            replaceChildren(...children) { this.children = children; }
          };
        }
        function createElement(_tag, className, textContent) {
          const value = node(textContent ?? '');
          value.className = className ?? '';
          return value;
        }
        function setText(element, value) { element.textContent = String(value); }
        function reviewInboxSubjectLabel(source) {
          return source === 'knowledge_source' ? '知识资料' : source;
        }
        function reviewInboxItemElement(item) { return createElement('article', '', item.itemId); }
        const REVIEW_INBOX_LIST_LIMIT = 50;
        const elements = {
          adminReviewInbox: node(), adminPendingRefresh: node(), adminPendingCount: node(),
          adminPendingStatus: node(), adminPendingList: node()
        };
        const clientState = Object.assign({
          authenticated: true,
          reviewInboxLoadState: 'ready',
          reviewInboxItems: [],
          reviewInboxIncompleteSources: [],
          reviewInboxNextCursor: null,
          reviewInboxReadAbortControllers: new Map()
        }, ${JSON.stringify(overrides)});
        ${renderSummary}
        renderAdminPendingSummary();
        ({
          count: elements.adminPendingCount.textContent,
          status: elements.adminPendingStatus.textContent,
          content: elements.adminPendingList.children.map(({ textContent }) => textContent)
        });
      `).runInNewContext() as { count: string; status: string; content: string[] };

    const failed = renderInbox({ reviewInboxLoadState: 'error' });
    expect(failed.count).toBe('读取失败');
    expect(failed.status).toContain('不能把失败结果视为 0');
    const partial = renderInbox({ reviewInboxIncompleteSources: ['knowledge_source'] });
    expect(partial.count).toBe('状态未完整');
    expect(partial.status).toContain('部分来源未完整');
    const empty = renderInbox({});
    expect(empty.count).toBe('0 项');
    expect(empty.status).toContain('当前没有待处理事项');
  });

  it('keeps each resource library view independent with accessible keyboard switching', async () => {
    const script = await asset('app.js');
    const viewRouting = sourceSection(
      script,
      'function resourceLibraryViewElements(',
      'function handleResourceLibraryTabKeydown(',
    );
    expect(viewRouting).not.toContain('navigateAdminRoute(');
    expect(viewRouting).not.toContain('requestJson(');
    expect(viewRouting).not.toMatch(/(?:localStorage|sessionStorage)/u);
    const result = new Script(`
      function node() {
        const classes = new Set();
        const attributes = new Map();
        return {
          dataset: {},
          hidden: false,
          tabIndex: 0,
          focusCount: 0,
          classList: {
            toggle(name, active) { if (active) classes.add(name); else classes.delete(name); },
          },
          setAttribute(name, value) { attributes.set(name, String(value)); },
          focus() { this.focusCount += 1; },
          classes,
          attributes,
        };
      }
      const elements = {
        toyLibraryViewTab: node(), toyImportViewTab: node(),
        toyLibraryView: node(), toyImportView: node(), resourceLibraryPanelToys: node(),
        bookLibraryViewTab: node(), bookImportViewTab: node(),
        bookLibraryView: node(), bookImportView: node(), resourceLibraryPanelBooks: node(),
      };
      const clientState = { toyResourceView: 'library', bookResourceView: 'library' };
      ${viewRouting}
      function snapshot(kind) {
        const controls = resourceLibraryViewElements(kind);
        return {
          state: clientState[controls.stateKey],
          parent: controls.parent.dataset.resourceActiveView,
          libraryHidden: controls.libraryView.hidden,
          importHidden: controls.importView.hidden,
          librarySelected: controls.libraryTab.attributes.get('aria-selected'),
          importSelected: controls.importTab.attributes.get('aria-selected'),
          libraryTabIndex: controls.libraryTab.tabIndex,
          importTabIndex: controls.importTab.tabIndex,
          libraryActive: controls.libraryTab.classes.has('is-active'),
          importActive: controls.importTab.classes.has('is-active'),
          libraryFocus: controls.libraryTab.focusCount,
          importFocus: controls.importTab.focusCount,
        };
      }
      selectResourceLibraryView('toy', 'library');
      selectResourceLibraryView('book', 'library');
      const initial = { toy: snapshot('toy'), book: snapshot('book') };
      selectResourceLibraryView('toy', 'import', true);
      const toyImport = { toy: snapshot('toy'), book: snapshot('book') };
      let prevented = 0;
      handleResourceLibraryViewKeydown({ key: 'Home', preventDefault() { prevented += 1; } }, 'toy');
      const toyKeyboard = snapshot('toy');
      handleResourceLibraryViewKeydown({ key: 'End', preventDefault() { prevented += 1; } }, 'book');
      const bookKeyboard = { toy: snapshot('toy'), book: snapshot('book'), prevented };
      ({ initial, toyImport, toyKeyboard, bookKeyboard });
    `).runInNewContext() as Record<string, unknown>;

    expect(JSON.parse(JSON.stringify(result))).toEqual({
      initial: {
        toy: {
          state: 'library',
          parent: 'library',
          libraryHidden: false,
          importHidden: true,
          librarySelected: 'true',
          importSelected: 'false',
          libraryTabIndex: 0,
          importTabIndex: -1,
          libraryActive: true,
          importActive: false,
          libraryFocus: 0,
          importFocus: 0,
        },
        book: {
          state: 'library',
          parent: 'library',
          libraryHidden: false,
          importHidden: true,
          librarySelected: 'true',
          importSelected: 'false',
          libraryTabIndex: 0,
          importTabIndex: -1,
          libraryActive: true,
          importActive: false,
          libraryFocus: 0,
          importFocus: 0,
        },
      },
      toyImport: {
        toy: {
          state: 'import',
          parent: 'import',
          libraryHidden: true,
          importHidden: false,
          librarySelected: 'false',
          importSelected: 'true',
          libraryTabIndex: -1,
          importTabIndex: 0,
          libraryActive: false,
          importActive: true,
          libraryFocus: 0,
          importFocus: 1,
        },
        book: {
          state: 'library',
          parent: 'library',
          libraryHidden: false,
          importHidden: true,
          librarySelected: 'true',
          importSelected: 'false',
          libraryTabIndex: 0,
          importTabIndex: -1,
          libraryActive: true,
          importActive: false,
          libraryFocus: 0,
          importFocus: 0,
        },
      },
      toyKeyboard: {
        state: 'library',
        parent: 'library',
        libraryHidden: false,
        importHidden: true,
        librarySelected: 'true',
        importSelected: 'false',
        libraryTabIndex: 0,
        importTabIndex: -1,
        libraryActive: true,
        importActive: false,
        libraryFocus: 1,
        importFocus: 1,
      },
      bookKeyboard: {
        toy: {
          state: 'library',
          parent: 'library',
          libraryHidden: false,
          importHidden: true,
          librarySelected: 'true',
          importSelected: 'false',
          libraryTabIndex: 0,
          importTabIndex: -1,
          libraryActive: true,
          importActive: false,
          libraryFocus: 1,
          importFocus: 1,
        },
        book: {
          state: 'import',
          parent: 'import',
          libraryHidden: true,
          importHidden: false,
          librarySelected: 'false',
          importSelected: 'true',
          libraryTabIndex: -1,
          importTabIndex: 0,
          libraryActive: false,
          importActive: true,
          libraryFocus: 0,
          importFocus: 1,
        },
        prevented: 2,
      },
    });
  });

  it('opens editing in import and successful detail or source flows in the saved library', async () => {
    const script = await asset('app.js');
    const detailLoaders = sourceSection(
      script,
      'async function loadToyDetail(',
      'async function loadResourceLibrary(',
    );
    expect(detailLoaders).toMatch(
      /if \(edit\) \{[\s\S]*?fillToyEditor\(detail\.toy\);[\s\S]*?selectResourceLibraryView\('toy', 'import'\);[\s\S]*?\} else \{[\s\S]*?selectResourceLibraryView\('toy', 'library'\);/u,
    );
    expect(detailLoaders).toMatch(
      /if \(edit\) \{[\s\S]*?fillBookEditor\(detail\.book\);[\s\S]*?selectResourceLibraryView\('book', 'import'\);[\s\S]*?\} else \{[\s\S]*?selectResourceLibraryView\('book', 'library'\);/u,
    );

    const saveHandlers = sourceSection(
      script,
      'async function handleToySave(',
      'async function mutateResourceLifecycle(',
    );
    expect(saveHandlers).toContain('await loadToyDetail(savedId);');
    expect(saveHandlers).toContain('await loadBookDetail(savedId);');
    const sourceNavigation = sourceSection(
      script,
      'async function openChildResourceSource(',
      'async function loadChildResourceSourceEventHistory(',
    );
    expect(sourceNavigation).toContain('? await loadToyDetail(source.resourceId)');
    expect(sourceNavigation).toContain(': await loadBookDetail(source.resourceId)');
  });

  it('uses transient photos as identity clues before explicit catalog enrichment', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);

    for (const id of [
      'toy-photo-intake',
      'toy-photo-input',
      'toy-photo-previews',
      'toy-photo-disclosure',
      'toy-photo-analyze',
      'toy-photo-cancel',
      'toy-photo-result',
      'toy-photo-fields',
      'toy-photo-apply',
      'toy-photo-lookup',
      'book-photo-intake',
      'book-photo-input',
      'book-photo-previews',
      'book-photo-disclosure',
      'book-photo-analyze',
      'book-photo-cancel',
      'book-photo-result',
      'book-photo-fields',
      'book-photo-apply',
      'book-photo-lookup',
      'book-photo-lookup-provider-hint',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }

    expect(html.match(/accept="image\/jpeg,image\/png"/gu)).toHaveLength(2);
    expect(html.match(/capture="environment"/gu)).toHaveLength(2);
    expect((html.match(/识别关键线索/gu) ?? []).length).toBeGreaterThanOrEqual(4);
    expect((html.match(/联网检索线索/gu) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(html.match(/使用该线索联网补全/gu)).toHaveLength(2);
    expect(html.match(/仅填入关键线索/gu)).toHaveLength(2);
    expect(html.match(/class="resource-photo-flow"/gu)).toHaveLength(2);
    expect(html).toContain('照片仅用于识别名称、品牌、型号、条码等联网检索线索');
    expect(html).toContain('其他书目信息由网络来源补全');
    expect(html).toContain('不是完整产品资料');
    expect(html).toContain('不是完整书目资料');
    expect(html).toContain('仅用于本次关键线索识别');
    expect(html).toContain('玩具名称（名称或条码至少填写一项）');
    expect(html).not.toMatch(/id="toy-lookup-name"[^>]*\brequired\b/u);
    expect(script).toContain("requestJson('/pilot/v1/resource-photo-intake/status'");
    expect(script).toContain("requestJson('/pilot/v1/resource-photo-intake:preview'");
    expect(script).toContain(
      'body: JSON.stringify({ kind, sources, cloudDisclosureConsent: true })',
    );
    expect(script).toContain('if (element.value.trim().length > 0)');
    expect(script).toContain('element.value = value;');
    expect(script).toContain('function selectResourcePhotoCandidate(kind, index)');
    expect(script).toContain("createElement('div', 'resource-photo-candidate-switcher')");
    expect(script).toContain(
      "createElement('span', 'resource-origin-badge resource-origin-badge--photo', '照片线索')",
    );
    expect(script).toContain("'resource-origin-badge resource-origin-badge--network'");
    expect(script).toContain('已用照片线索填写玩具联网查询条件');
    expect(script).toContain('已确认通过');
    expect(script).toContain('item.evidenceText.slice(0, 77)');
    expect(script).toContain('if (evidence[field] === undefined) delete values[field]');
    expect(script).toContain('function cancelOrClearResourcePhotoIntake(kind)');
    expect(script).toContain('controller.abort();');
    expect(script).toContain('所选照片会保留以便重试');
    expect(script).toContain('已配置，待家庭数据批准');
    expect(script).toContain('Qwen 照片识别尚未配置');
    expect(script).toContain('await loadResourceLibraryCapabilities();');
    expect(script).toContain('elements.toyLookupForm.requestSubmit();');
    expect(script).toContain('elements.bookLookupForm.requestSubmit();');
    expect(script).toContain('query.name !== undefined || query.barcode !== undefined');
    expect(script).toContain('请填写玩具名称或条码；品牌和型号可用于缩小范围。');
    expect(script).toContain(
      "globalThis.addEventListener('pagehide', clearAllResourcePhotoIntake)",
    );
    expect(script).toContain('globalThis.URL.revokeObjectURL(url)');
    expect(script).toContain("clearResourcePhotoIntake('toy')");
    expect(script).toContain("clearResourcePhotoIntake('book')");
    expect(script).not.toMatch(
      /(?:localStorage|sessionStorage)[\s\S]{0,120}resourcePhoto|resourcePhoto[\s\S]{0,120}(?:localStorage|sessionStorage)/iu,
    );
    expect(styles).toContain('.resource-photo-intake');
    expect(styles).toContain('.resource-photo-flow');
    expect(styles).toContain('.resource-photo-preview-list');
    expect(styles).toContain('.resource-photo-field');
    expect(styles).toContain('.resource-origin-badge--photo');
    expect(styles).toContain('.resource-origin-badge--network');

    const photoAvailability = sourceSection(
      script,
      'function updateResourcePhotoAvailability(',
      'const toyAbilityLabels',
    );
    expect(photoAvailability).toContain('controls.input.disabled = !formMutable || analyzing;');
    expect(photoAvailability).not.toContain(
      'controls.input.disabled = !formMutable || !photoReady || analyzing;',
    );
    const photoAvailabilityStates = new Script(`
      function controls() {
        return {
          input: { disabled: true },
          disclosure: { checked: false, disabled: true },
          analyze: { disabled: true },
          cancel: { disabled: true },
          apply: { disabled: true },
          lookup: { disabled: true },
        };
      }
      const toyControls = controls();
      const bookControls = controls();
      const TOY_LOOKUP_PROVIDER = 'qwen_web_toy_lookup';
      const elements = { bookLookupProviderSelect: { value: 'open_library_book_lookup' } };
      const clientState = {
        resourcePhotoStatus: { available: false },
        toyPhotoAbortController: undefined,
        toyPhotoFiles: [],
        toyPhotoResult: undefined,
        bookPhotoAbortController: undefined,
        bookPhotoFiles: [],
        bookPhotoResult: undefined,
      };
      function resourcePhotoElements(kind) {
        return kind === 'toy' ? toyControls : bookControls;
      }
      function resourcePhotoStateKeys(kind) {
        return kind === 'toy'
          ? { files: 'toyPhotoFiles', result: 'toyPhotoResult', abortController: 'toyPhotoAbortController' }
          : { files: 'bookPhotoFiles', result: 'bookPhotoResult', abortController: 'bookPhotoAbortController' };
      }
      function resourcePhotoCandidateHasLookupAnchor() { return false; }
      function providerStatus() { return undefined; }
      function renderBookPhotoLookupProviderChoice() { return 'open_library_book_lookup'; }
      ${photoAvailability}
      updateResourcePhotoAvailability(true, true, true);
      const unavailable = {
        inputDisabled: toyControls.input.disabled,
        disclosureDisabled: toyControls.disclosure.disabled,
        analyzeDisabled: toyControls.analyze.disabled,
      };
      clientState.resourcePhotoStatus = { available: true };
      clientState.toyPhotoFiles = [{}];
      toyControls.disclosure.checked = true;
      updateResourcePhotoAvailability(true, true, true);
      ({
        unavailable,
        ready: {
          inputDisabled: toyControls.input.disabled,
          disclosureDisabled: toyControls.disclosure.disabled,
          analyzeDisabled: toyControls.analyze.disabled,
        },
      });
    `).runInNewContext() as {
      unavailable: {
        inputDisabled: boolean;
        disclosureDisabled: boolean;
        analyzeDisabled: boolean;
      };
      ready: {
        inputDisabled: boolean;
        disclosureDisabled: boolean;
        analyzeDisabled: boolean;
      };
    };
    expect(photoAvailabilityStates).toEqual({
      unavailable: {
        inputDisabled: false,
        disclosureDisabled: true,
        analyzeDisabled: true,
      },
      ready: {
        inputDisabled: false,
        disclosureDisabled: false,
        analyzeDisabled: false,
      },
    });

    const photoFileSelection = sourceSection(
      script,
      'function updateResourcePhotoFiles(',
      'function resourcePhotoEvidenceLabel(',
    );
    expect(script).toContain(
      "elements.toyPhotoInput.addEventListener('change', () => updateResourcePhotoFiles('toy'))",
    );
    expect(photoFileSelection).not.toContain('requestJson(');
    const selectedLocalPhoto = new Script(`
      const RESOURCE_PHOTO_DEFAULT_MAX_IMAGES = 3;
      const RESOURCE_PHOTO_DEFAULT_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
      const RESOURCE_PHOTO_DEFAULT_MAX_TOTAL_BYTES = 16 * 1024 * 1024;
      const RESOURCE_PHOTO_MIME_TYPES = new Set(['image/jpeg', 'image/png']);
      const controls = {
        input: { files: [{ name: 'toy.png', type: 'image/png', size: 128 }] },
        disclosure: { checked: true },
        status: { textContent: '' },
      };
      const clientState = { resourcePhotoStatus: undefined, toyPhotoFiles: [] };
      let resultCleared = 0;
      let previewsRendered = 0;
      let availabilityUpdated = 0;
      function resourcePhotoElements() { return controls; }
      function resourcePhotoStateKeys() { return { files: 'toyPhotoFiles' }; }
      function clearResourcePhotoIntake() { throw new Error('valid photo was rejected'); }
      function clearResourcePhotoResult() { resultCleared += 1; }
      function renderResourcePhotoPreviews() { previewsRendered += 1; }
      function setText(element, value) { element.textContent = value; }
      function updateResourceLibraryAvailability() { availabilityUpdated += 1; }
      ${photoFileSelection}
      updateResourcePhotoFiles('toy');
      ({
        files: clientState.toyPhotoFiles.length,
        disclosureChecked: controls.disclosure.checked,
        status: controls.status.textContent,
        resultCleared,
        previewsRendered,
        availabilityUpdated,
      });
    `).runInNewContext() as {
      files: number;
      disclosureChecked: boolean;
      status: string;
      resultCleared: number;
      previewsRendered: number;
      availabilityUpdated: number;
    };
    expect(selectedLocalPhoto).toEqual({
      files: 1,
      disclosureChecked: false,
      status: '已在本页选择 1 张照片，照片尚未上传；视觉服务状态确认后才可同意并识别。',
      resultCleared: 1,
      previewsRendered: 1,
      availabilityUpdated: 1,
    });

    const clueDefinitions = sourceSection(
      script,
      'function resourcePhotoFieldDefinitions(',
      'function resourcePhotoDisplayValue(',
    );
    expect(clueDefinitions).toContain("name: Object.freeze({ label: '玩具名称'");
    expect(clueDefinitions).toContain("barcode: Object.freeze({ label: '条码'");
    expect(clueDefinitions).toContain("title: Object.freeze({ label: '书名'");
    expect(clueDefinitions).toContain("isbn13: Object.freeze({ label: 'ISBN-13'");
    expect(clueDefinitions).not.toContain('playDescription');
    expect(clueDefinitions).not.toContain('recommendedAge');
    expect(clueDefinitions).not.toContain('description:');

    const applyCandidate = sourceSection(
      script,
      'function applyResourcePhotoCandidate(',
      'function applyResourcePhotoLookup(',
    );
    const applied = new Script(`
      const name = { value: '' };
      const brand = { value: '家长已填写品牌' };
      const status = { textContent: '' };
      const clientState = {
        toyPhotoResult: {
          selectedIndex: 0,
          candidates: [{ values: { name: '彩虹磁力片', brand: '模型品牌' } }],
        },
      };
      function resourcePhotoElements() { return { status }; }
      function resourcePhotoStateKeys() { return { result: 'toyPhotoResult' }; }
      function resourcePhotoFieldDefinitions() {
        return { name: { element: name }, brand: { element: brand } };
      }
      function renderResourcePhotoResult() {}
      function setText(element, value) { element.textContent = value; }
      function showToast() {}
      ${applyCandidate}
      applyResourcePhotoCandidate('toy');
      ({ name: name.value, brand: brand.value, status: status.textContent });
    `).runInNewContext() as { name: string; brand: string; status: string };
    expect(applied).toEqual({
      name: '彩虹磁力片',
      brand: '家长已填写品牌',
      status: '已将 1 个照片关键线索填入空白字段；保留 1 个已有输入。其他资料尚未补全，也未保存。',
    });

    const barcodeLookup = new Script(`
      const status = { textContent: '' };
      let submissions = 0;
      let scrolls = 0;
      let scrollBehavior = '';
      let scrollBlock = '';
      const catalogSection = {
        scrollIntoView(options) {
          scrolls += 1;
          scrollBehavior = options.behavior;
          scrollBlock = options.block;
        },
      };
      const elements = {
        toyLookupName: { value: '' },
        toyLookupBrand: { value: '' },
        toyLookupModel: { value: '' },
        toyLookupBarcode: { value: '' },
        toyLookupForm: {
          closest(selector) { return selector === '.catalog-lookup' ? catalogSection : null; },
          requestSubmit() { submissions += 1; },
        },
        toyPhotoStatus: status,
      };
      const clientState = {
        toyPhotoResult: {
          selectedIndex: 0,
          candidates: [{ lookupQuery: { barcode: '  6901234567890  ' } }],
        },
      };
      function resourcePhotoStateKeys() { return { result: 'toyPhotoResult' }; }
      function resourcePhotoCandidateHasLookupAnchor() { return true; }
      function stringValue(value) { return typeof value === 'string' ? value : ''; }
      function setText(element, value) { element.textContent = value; }
      function showToast() {}
      ${sourceSection(script, 'function applyResourcePhotoLookup(', 'function toyLookupQuery(')}
      const scrollsBeforeExplicitAction = scrolls;
      applyResourcePhotoLookup('toy');
      ({
        barcode: elements.toyLookupBarcode.value,
        name: elements.toyLookupName.value,
        scrollBehavior,
        scrollBlock,
        scrolls,
        scrollsBeforeExplicitAction,
        status: status.textContent,
        submissions,
      });
    `).runInNewContext() as {
      barcode: string;
      name: string;
      scrollBehavior: string;
      scrollBlock: string;
      scrolls: number;
      scrollsBeforeExplicitAction: number;
      status: string;
      submissions: number;
    };
    expect(barcodeLookup).toEqual({
      barcode: '6901234567890',
      name: '',
      scrollBehavior: 'smooth',
      scrollBlock: 'start',
      scrolls: 1,
      scrollsBeforeExplicitAction: 0,
      status: '已将当前照片线索填入联网查询条件；查找进度与结果请查看下方联网查询区域。',
      submissions: 1,
    });

    const queryInputs = {
      toyLookupName: { value: '   ' },
      toyLookupBrand: { value: ' 品牌 ' },
      toyLookupModel: { value: '' },
      toyLookupBarcode: { value: ' 6901234567890 ' },
    };
    const barcodeOnlyQuery = new Script(`
      ${sourceSection(script, 'function optionalTrimmedValue(', 'function optionalIntegerValue(')}
      ${sourceSection(script, 'function toyLookupQuery(', 'function bookLookupQuery(')}
      toyLookupQuery();
    `).runInNewContext({ elements: queryInputs }) as Record<string, unknown>;
    expect(barcodeOnlyQuery).toEqual({
      barcode: '6901234567890',
      brand: '品牌',
      locale: 'zh-CN',
      region: 'CN',
    });
  });

  it('treats an evidence-backed cover title as a usable explicit book lookup', async () => {
    const script = await asset('app.js');
    const resultParsing = sourceSection(
      script,
      'function resourcePhotoDisplayValue(',
      'function revokeResourcePhotoObjectUrls(',
    );
    const photoAvailability = sourceSection(
      script,
      'function updateResourcePhotoAvailability(',
      'const toyAbilityLabels',
    );
    const explicitLookup = sourceSection(
      script,
      'function applyResourcePhotoLookup(',
      'function toyLookupQuery(',
    );
    const harness = new Script(`
      const RESOURCE_PHOTO_DEFAULT_MAX_IMAGES = 3;
      const TOY_LOOKUP_PROVIDER = 'qwen_web_toy_lookup';
      const BOOK_LOOKUP_PROVIDERS = new Set([
        'open_library_book_lookup',
        'google_books_book_lookup',
        'qwen_web_book_enrichment',
      ]);
      const control = (value = '') => ({ value, disabled: true, dataset: {}, textContent: '' });
      const toyControls = {
        input: control(), disclosure: { checked: false, disabled: true }, analyze: control(),
        cancel: control(), apply: control(), lookup: control(),
      };
      const bookControls = {
        input: control(), disclosure: { checked: false, disabled: true }, analyze: control(),
        cancel: control(), apply: control(), lookup: control(),
      };
      let submissions = 0;
      let scrolls = 0;
      let scrollBehavior = '';
      let scrollBlock = '';
      const catalogSection = {
        scrollIntoView(options) {
          scrolls += 1;
          scrollBehavior = options.behavior;
          scrollBlock = options.block;
        },
      };
      const elements = {
        bookTitle: control(), bookSubtitle: control(), bookAuthors: control(),
        bookPublisher: control(), bookIsbn10: control(), bookIsbn13: control(),
        bookSeries: control(), bookVolume: control(),
        bookLookupProviderSelect: { value: 'open_library_book_lookup' },
        bookLookupIsbn: control(), bookLookupTitleInput: control(),
        bookLookupAuthor: control(), bookLookupPublisher: control(),
        bookLookupForm: {
          closest(selector) { return selector === '.catalog-lookup' ? catalogSection : null; },
          requestSubmit() { submissions += 1; },
        },
        bookPhotoLookup: bookControls.lookup,
        bookPhotoLookupProviderHint: { textContent: '' },
        bookPhotoStatus: { textContent: '' },
      };
      const clientState = {
        bookLookupProviderUserSelected: false,
        resourcePhotoStatus: { available: true },
        toyPhotoAbortController: undefined,
        toyPhotoFiles: [],
        toyPhotoResult: undefined,
        bookPhotoAbortController: undefined,
        bookPhotoFiles: [{}],
        bookPhotoResult: undefined,
      };
      function isRecord(value) {
        return typeof value === 'object' && value !== null && !Array.isArray(value);
      }
      function resourcePhotoFieldDefinitions(kind) {
        return kind === 'book'
          ? {
              title: { element: elements.bookTitle },
              subtitle: { element: elements.bookSubtitle },
              authors: { element: elements.bookAuthors },
              publisher: { element: elements.bookPublisher },
              isbn10: { element: elements.bookIsbn10 },
              isbn13: { element: elements.bookIsbn13 },
              series: { element: elements.bookSeries },
              volumeNumber: { element: elements.bookVolume },
            }
          : { name: { element: control() }, barcode: { element: control() } };
      }
      function canonicalBookCandidate(candidate) { return candidate; }
      function canonicalToyCandidate(candidate) { return candidate; }
      function candidateFieldAliases(_kind, field) { return [field]; }
      function resourcePhotoElements(kind) { return kind === 'book' ? bookControls : toyControls; }
      function resourcePhotoStateKeys(kind) {
        return kind === 'book'
          ? { files: 'bookPhotoFiles', result: 'bookPhotoResult', abortController: 'bookPhotoAbortController' }
          : { files: 'toyPhotoFiles', result: 'toyPhotoResult', abortController: 'toyPhotoAbortController' };
      }
      let qwenReady = true;
      function providerStatus(provider) {
        return { ready: provider === 'qwen_web_book_enrichment' ? qwenReady : true };
      }
      function catalogProviderLabel(provider) {
        return provider === 'qwen_web_book_enrichment'
          ? 'Qwen 中文联网补全'
          : provider === 'open_library_book_lookup'
            ? 'Open Library 书目'
            : provider;
      }
      function stringValue(value) { return typeof value === 'string' ? value : ''; }
      function setText(element, value) { element.textContent = value; }
      function showToast() {}
      ${resultParsing}
      ${photoAvailability}
      ${explicitLookup}

      const titleOnlyPayload = {
        resourceKind: 'book',
        classification: { value: 'book', confidence: 0.98 },
        insufficient: true,
        candidates: [{
          data: { title: '猜猜我有多爱你' },
          fieldEvidence: [{
            field: 'title',
            evidence: [{
              sourceIndex: 0,
              evidenceKind: 'visible_text',
              confidence: 0.99,
              evidenceText: '猜猜我有多爱你',
            }],
          }],
          lookupQuery: {
            isbn: null,
            title: '猜猜我有多爱你',
            author: null,
            publisher: null,
            locale: 'zh-CN',
          },
        }],
        metadata: { provider: 'qwen-resource-photo-understanding' },
      };
      const result = resourcePhotoResultFromPayload(titleOnlyPayload, 'book');
      if (result === undefined) throw new Error('title-only result was rejected');
      clientState.bookPhotoResult = result;
      updateResourcePhotoAvailability(true, true, true);
      const submissionsBeforeExplicitAction = submissions;
      const scrollsBeforeExplicitAction = scrolls;
      const providerBeforeExplicitAction = elements.bookLookupProviderSelect.value;
      const recommendedProvider = bookControls.lookup.dataset.catalogProvider;
      const recommendedButton = bookControls.lookup.textContent;
      const recommendationHint = elements.bookPhotoLookupProviderHint.textContent;
      const titleOnlyStatus = resourcePhotoResultStatus('book', result);
      const normalizedInsufficient = result.insufficient;
      const parsedTitle = result.candidates[0]?.values.title;
      const applyDisabled = bookControls.apply.disabled;
      const lookupDisabled = bookControls.lookup.disabled;

      clientState.bookLookupProviderUserSelected = true;
      elements.bookLookupProviderSelect.value = 'open_library_book_lookup';
      updateResourcePhotoAvailability(true, true, true);
      const manualProvider = bookControls.lookup.dataset.catalogProvider;
      const manualButton = bookControls.lookup.textContent;

      clientState.bookLookupProviderUserSelected = false;
      qwenReady = false;
      updateResourcePhotoAvailability(true, true, true);
      const unavailableRecommendationProvider = bookControls.lookup.dataset.catalogProvider;

      qwenReady = true;
      updateResourcePhotoAvailability(true, true, true);

      const ungrounded = resourcePhotoResultFromPayload({
        ...titleOnlyPayload,
        candidates: [{ ...titleOnlyPayload.candidates[0], fieldEvidence: [] }],
      }, 'book');
      if (ungrounded === undefined) throw new Error('ungrounded result shape was rejected');
      clientState.bookPhotoResult = ungrounded;
      updateResourcePhotoAvailability(true, true, true);
      const ungroundedLookupDisabled = bookControls.lookup.disabled;

      const empty = resourcePhotoResultFromPayload({
        ...titleOnlyPayload,
        candidates: [],
      }, 'book');
      if (empty === undefined) throw new Error('empty result shape was rejected');
      const emptyStatus = resourcePhotoResultStatus('book', empty);

      clientState.bookPhotoResult = result;
      updateResourcePhotoAvailability(true, true, true);
      applyResourcePhotoLookup('book');
      ({
        applyDisabled,
        emptyStatus,
        isbn: elements.bookLookupIsbn.value,
        lookupDisabled,
        lookupStatus: elements.bookPhotoStatus.textContent,
        manualButton,
        manualProvider,
        normalizedInsufficient,
        parsedTitle,
        providerAfterExplicitAction: elements.bookLookupProviderSelect.value,
        providerBeforeExplicitAction,
        recommendationHint,
        recommendedButton,
        recommendedProvider,
        scrollBehavior,
        scrollBlock,
        scrollsAfterExplicitAction: scrolls,
        scrollsBeforeExplicitAction,
        submissionsAfterExplicitAction: submissions,
        submissionsBeforeExplicitAction,
        title: elements.bookLookupTitleInput.value,
        titleOnlyStatus,
        ungroundedLookupDisabled,
        unavailableRecommendationProvider,
      });
    `).runInNewContext() as {
      applyDisabled: boolean;
      emptyStatus: string;
      isbn: string;
      lookupDisabled: boolean;
      lookupStatus: string;
      manualButton: string;
      manualProvider: string;
      normalizedInsufficient: boolean;
      parsedTitle: string;
      providerAfterExplicitAction: string;
      providerBeforeExplicitAction: string;
      recommendationHint: string;
      recommendedButton: string;
      recommendedProvider: string;
      scrollBehavior: string;
      scrollBlock: string;
      scrollsAfterExplicitAction: number;
      scrollsBeforeExplicitAction: number;
      submissionsAfterExplicitAction: number;
      submissionsBeforeExplicitAction: number;
      title: string;
      titleOnlyStatus: string;
      ungroundedLookupDisabled: boolean;
      unavailableRecommendationProvider: string;
    };

    expect(harness).toEqual({
      applyDisabled: false,
      emptyStatus:
        '未从照片中读到可用于联网查找的书名或 ISBN；可裁剪到封面标题后重试，或直接手工输入书名进行联网查找。',
      isbn: '',
      lookupDisabled: false,
      lookupStatus:
        '已将当前照片线索填入联网查询条件，并按你的点击确认使用 Qwen 中文联网补全；查找进度与结果请查看下方联网查询区域。',
      manualButton: '确认用 Open Library 书目 查找',
      manualProvider: 'open_library_book_lookup',
      normalizedInsufficient: false,
      parsedTitle: '猜猜我有多爱你',
      providerAfterExplicitAction: 'qwen_web_book_enrichment',
      providerBeforeExplicitAction: 'open_library_book_lookup',
      recommendationHint:
        '推荐并将在点击后使用：Qwen 中文联网补全（已就绪）。识别到中文书名且没有 ISBN；点击按钮才会联网，不会自动改用其他服务。',
      recommendedButton: '确认用 Qwen 中文联网补全 查找',
      recommendedProvider: 'qwen_web_book_enrichment',
      scrollBehavior: 'smooth',
      scrollBlock: 'start',
      scrollsAfterExplicitAction: 1,
      scrollsBeforeExplicitAction: 0,
      submissionsAfterExplicitAction: 1,
      submissionsBeforeExplicitAction: 0,
      title: '猜猜我有多爱你',
      titleOnlyStatus:
        '已识别 1 组联网检索线索；可见书名足以联网查找，具体版次需由联网候选补全并确认。',
      ungroundedLookupDisabled: true,
      unavailableRecommendationProvider: 'open_library_book_lookup',
    });
    expect(script).not.toContain('可以补拍包装、封底或版权页');
  });

  it('offers a user-triggered Qwen retry after a zero-result Chinese title lookup', async () => {
    const script = await asset('app.js');
    const harness = new Script(`
      let qwenReady = true;
      let submissions = 0;
      let clears = 0;
      let rendered = 0;
      let toast = '';
      const appended = [];
      const elements = {
        bookLookupCandidates: { append(button) { appended.push(button); } },
        bookLookupForm: { requestSubmit() { submissions += 1; } },
        bookLookupProviderSelect: { value: 'open_library_book_lookup' },
      };
      const clientState = {
        authenticated: true,
        bookBusy: false,
        bookLookupProviderUserSelected: false,
      };
      function providerStatus(provider) {
        return provider === 'qwen_web_book_enrichment' ? { ready: qwenReady } : { ready: true };
      }
      function createElement(_tag, _className, textContent) {
        return {
          textContent,
          type: '',
          addEventListener(_event, listener) { this.click = listener; },
        };
      }
      function clearLookupCandidates() { clears += 1; }
      function renderCatalogProviderStatus() { rendered += 1; }
      function showToast(message) { toast = message; }
      function catalogProviderLabel(provider) {
        return provider === 'open_library_book_lookup' ? 'Open Library 书目' : provider;
      }
      ${sourceSection(
        script,
        'function renderBookLookupRetrySuggestion(',
        'async function handleCatalogLookup(',
      )}
      const offered = renderBookLookupRetrySuggestion(
        'open_library_book_lookup',
        { title: '猜猜我有多爱你', locale: 'zh-CN' },
      );
      const submissionsBeforeClick = submissions;
      appended[0]?.click();
      const afterClick = {
        clears,
        provider: elements.bookLookupProviderSelect.value,
        rendered,
        submissions,
        userSelected: clientState.bookLookupProviderUserSelected,
      };
      appended.length = 0;
      qwenReady = false;
      const unavailable = renderBookLookupRetrySuggestion(
        'open_library_book_lookup',
        { title: '猜猜我有多爱你', locale: 'zh-CN' },
      );
      const withIsbn = renderBookLookupRetrySuggestion(
        'open_library_book_lookup',
        { isbn: '9780306406157', title: '猜猜我有多爱你', locale: 'zh-CN' },
      );
      ({
        afterClick,
        appendedWhenUnavailable: appended.length,
        noCandidateMessage: catalogNoCandidatesMessage(
          'book',
          'open_library_book_lookup',
          { title: '猜猜我有多爱你', locale: 'zh-CN' },
          true,
        ),
        offered,
        submissionsBeforeClick,
        toast,
        unavailable,
        withIsbn,
      });
    `).runInNewContext() as {
      afterClick: {
        clears: number;
        provider: string;
        rendered: number;
        submissions: number;
        userSelected: boolean;
      };
      appendedWhenUnavailable: number;
      noCandidateMessage: string;
      offered: boolean;
      submissionsBeforeClick: number;
      toast: string;
      unavailable: boolean;
      withIsbn: boolean;
    };

    expect(harness).toEqual({
      afterClick: {
        clears: 1,
        provider: 'qwen_web_book_enrichment',
        rendered: 1,
        submissions: 1,
        userSelected: true,
      },
      appendedWhenUnavailable: 0,
      noCandidateMessage:
        'Open Library 书目 没有找到候选；Open Library 对中文译名和具体版本的覆盖可能有限。表单未改变，可点击下方按钮明确改用 Qwen 中文联网补全再查一次，也可补充 ISBN、调整查询或手工录入。',
      offered: true,
      submissionsBeforeClick: 0,
      toast: '',
      unavailable: false,
      withIsbn: false,
    });
    expect(script).toContain('Open Library 对中文译名和具体版本的覆盖可能有限。');
    expect(script).toContain('可点击下方按钮明确改用 Qwen 中文联网补全再查一次');
  });

  it('keeps archived resources read-only while preserving restore and history paging', async () => {
    const script = await asset('app.js');
    const harness = new Script(`
      const control = () => ({ disabled: false, value: '' });
      const toyMutation = { disabled: false, dataset: { requiredPermission: 'canDeleteAbilityLink' } };
      const toyHistory = { disabled: true, dataset: { resourceHistoryPaging: 'true' } };
      const bookMutation = { disabled: false, dataset: { requiredPermission: 'canDeleteEvent' } };
      const bookHistory = { disabled: true, dataset: { resourceHistoryPaging: 'true' } };
      const toyCandidate = control();
      const bookCandidate = control();
      const elements = {
        toyForm: {},
        bookForm: {},
        toyLookupForm: {},
        bookLookupForm: {},
        toyLookupButton: control(),
        bookLookupButton: control(),
        toyLookupCancelButton: control(),
        bookLookupCancelButton: control(),
        toyLookupCandidates: { querySelectorAll: () => [toyCandidate] },
        bookLookupCandidates: { querySelectorAll: () => [bookCandidate] },
        resourceLibraryReloadButton: control(),
        toyListSearch: control(),
        toyListStatus: control(),
        toyListHoldingStatus: control(),
        bookListSearch: control(),
        bookListStatus: control(),
        bookListHoldingStatus: control(),
        toyAbilityForm: {},
        toyChallengeForm: {},
        toyEventForm: {},
        bookGoalForm: {},
        bookEventForm: {},
        toyAnalyzeButton: control(),
        bookAnalyzeButton: control(),
        toyDetail: { querySelectorAll: () => [toyMutation, toyHistory] },
        bookDetail: { querySelectorAll: () => [bookMutation, bookHistory] },
        toyArchiveButton: control(),
        toyDeleteButton: control(),
        bookArchiveButton: control(),
        bookDeleteButton: control(),
        toyFormResetButton: control(),
        bookFormResetButton: control(),
        googleBooksConfigForm: { hidden: false },
        googleBooksApiKey: control(),
        googleBooksConfigSaveButton: control(),
        bookLookupProviderSelect: { value: 'open_library_book_lookup' },
      };
      const clientState = {
        authenticated: true,
        busy: false,
        turnBusy: false,
        toyBusy: false,
        bookBusy: false,
        toyPermissions: { canEdit: true, canEditEvent: true, canArchiveRestore: true, canDelete: true, canDeleteAbilityLink: true },
        bookPermissions: { canEdit: true, canEditEvent: true, canArchiveRestore: true, canDelete: true, canDeleteEvent: true },
        toyEditing: { status: 'archived' },
        bookEditing: { status: 'archived' },
        toyDetail: { toy: { status: 'archived' } },
        bookDetail: { book: { status: 'archived' } },
        toyLookupAbortController: undefined,
        bookLookupAbortController: undefined,
        toyLookupCandidates: [{}],
        bookLookupCandidates: [{}],
        catalogLookupCanManage: true,
      };
      function setFormDisabled(form, disabled) { form.disabled = disabled; }
      function providerStatus() { return { ready: true }; }
      const TOY_LOOKUP_PROVIDER = 'qwen_web_toy_lookup';
      ${sourceSection(
        script,
        'function updateResourceLibraryAvailability()',
        'const toyAbilityLabels',
      )}
      ({
        archived: () => {
          updateResourceLibraryAvailability();
          return {
            toyForm: elements.toyForm.disabled,
            bookForm: elements.bookForm.disabled,
            toyCandidate: toyCandidate.disabled,
            bookCandidate: bookCandidate.disabled,
            toyMutation: toyMutation.disabled,
            bookMutation: bookMutation.disabled,
            toyHistory: toyHistory.disabled,
            bookHistory: bookHistory.disabled,
            toyArchive: elements.toyArchiveButton.disabled,
            bookArchive: elements.bookArchiveButton.disabled,
            toyDelete: elements.toyDeleteButton.disabled,
            bookDelete: elements.bookDeleteButton.disabled,
            toyReset: elements.toyFormResetButton.disabled,
            bookReset: elements.bookFormResetButton.disabled,
          };
        },
        active: (permissions) => {
          clientState.toyEditing = clientState.bookEditing = { status: 'active' };
          clientState.toyDetail = { toy: clientState.toyEditing };
          clientState.bookDetail = { book: clientState.bookEditing };
          clientState.toyPermissions = clientState.bookPermissions = permissions;
          updateResourceLibraryAvailability();
          return {
            edit: !elements.bookEventForm.disabled && !elements.toyForm.disabled,
            archive: !elements.bookArchiveButton.hidden && !elements.toyArchiveButton.disabled,
            remove: !elements.bookDeleteButton.hidden && !elements.toyDeleteButton.disabled,
            removeEvent: !bookMutation.hidden && !bookMutation.disabled,
            unlinkAbility: !toyMutation.hidden && !toyMutation.disabled,
            pageHistory: !bookHistory.hidden && !bookHistory.disabled,
          };
        },
        saving: () => {
          clientState.toyEditing = { status: 'active' };
          clientState.toyDetail = { toy: { status: 'active' } };
          clientState.toyBusy = true;
          updateResourceLibraryAvailability();
          const withoutLookup = {
            candidate: toyCandidate.disabled,
            cancel: elements.toyLookupCancelButton.disabled,
          };
          clientState.toyLookupAbortController = { abort() {} };
          updateResourceLibraryAvailability();
          return { ...withoutLookup, activeLookupCancel: elements.toyLookupCancelButton.disabled };
        },
      });
    `).runInNewContext() as {
      archived: () => Record<string, boolean>;
      active: (permissions?: Record<string, boolean>) => Record<string, boolean>;
      saving: () => Record<string, boolean>;
    };

    expect(harness.archived()).toEqual({
      toyForm: true,
      bookForm: true,
      toyCandidate: true,
      bookCandidate: true,
      toyMutation: true,
      bookMutation: true,
      toyHistory: false,
      bookHistory: false,
      toyArchive: false,
      bookArchive: false,
      toyDelete: true,
      bookDelete: true,
      toyReset: false,
      bookReset: false,
    });
    const expected = {
      edit: false,
      archive: false,
      remove: false,
      removeEvent: false,
      unlinkAbility: false,
      pageHistory: true,
    };
    expect(harness.active()).toEqual(expected);
    const caregiver = { canEdit: true, canEditEvent: true };
    expect(harness.active(caregiver)).toEqual({ ...expected, edit: true });
    const guardian = { ...caregiver, canDelete: true, canDeleteEvent: true };
    expect(harness.active(guardian)).toEqual({
      ...expected,
      edit: true,
      remove: true,
      removeEvent: true,
    });
    expect(
      harness.active({ ...guardian, canArchiveRestore: true, canDeleteAbilityLink: true }),
    ).toEqual({
      edit: true,
      archive: true,
      remove: true,
      removeEvent: true,
      unlinkAbility: true,
      pageHistory: true,
    });
    expect(harness.saving()).toEqual({
      candidate: true,
      cancel: true,
      activeLookupCancel: false,
    });

    expect(script.match(/\.dataset\.resourceHistoryPaging = 'true'/gu)).toHaveLength(2);
    expect(script).toContain("clientState.toyEditing?.status === 'archived'");
    expect(script).toContain("clientState.bookEditing?.status === 'archived'");
    expect(script).toContain("parent?.status !== 'active'");
  });

  it('drops stale controls after a refused operation and refreshes permissions without clearing input', async () => {
    const script = await asset('app.js');
    const harness = new Script(`
      let refreshes = [];
      let pending;
      globalThis.queueMicrotask = (callback) => { pending = callback; };
      const clientState = {
        authenticated: true, sessionGeneration: 3, csrfToken: 'test', toyRequestGeneration: 5,
        toyPermissions: { canDelete: true }, childGrowthJournalPermissions: { canDelete: true },
        childGrowthJournalDetailGeneration: 8, childGrowthJournalDirty: true,
      };
      function loadResourceCollection(kind) { refreshes.push(kind); }
      function loadChildGrowthJournals() { refreshes.push('journal'); }
      ${sourceSection(script, 'function resourceMutationIsCurrent(', 'function validConversationIdentifier(')}
      ${sourceSection(script, 'function refreshDeniedResourcePermissions(', 'async function handleToySave(')}
      ${sourceSection(script, 'function refreshDeniedJournalPermissions(', 'async function mutateChildGrowthJournalLifecycle(')}
      refreshDeniedResourcePermissions('toy', 5, 3, 'test');
      pending();
      refreshDeniedResourcePermissions('toy', 5, 3, 'test');
      clientState.sessionGeneration += 1;
      pending();
      refreshDeniedJournalPermissions();
      ({ refreshes, clientState });
    `).runInNewContext() as { refreshes: string[]; clientState: Record<string, unknown> };
    expect(harness.refreshes).toEqual(['toy', 'journal']);
    expect(harness.clientState).toMatchObject({
      toyPermissions: null,
      childGrowthJournalPermissions: null,
      childGrowthJournalDetailGeneration: 9,
      childGrowthJournalDirty: true,
    });
  });

  it('intersects permissions across filtered and paged library results', async () => {
    const script = await asset('app.js');
    const common = new Script(
      sourceSection(
        script,
        'function commonResourcePermissions(',
        'async function loadAllResourceStatusPages(',
      ) + 'commonResourcePermissions',
    ).runInNewContext() as (pages: unknown[]) => Record<string, boolean>;
    const primary = { permissions: { canEdit: true, canDelete: true, canArchiveRestore: true } };
    const caregiver = {
      permissions: { canEdit: true, canDelete: false, canArchiveRestore: false },
    };
    expect(common([primary, caregiver])).toEqual(caregiver.permissions);
    expect(common([caregiver, primary])).toEqual(caregiver.permissions);
    expect(common([primary, {}])).toEqual({
      canEdit: false,
      canDelete: false,
      canArchiveRestore: false,
    });
    expect(common([{}])).toEqual({});
  });

  it('refreshes visible resource age labels after the confirmed birth date changes', async () => {
    const script = await asset('app.js');
    const toyLabels = [{ textContent: '旧玩具月龄' }, { textContent: '旧玩具月龄' }];
    const bookLabels = [{ textContent: '旧图书月龄' }];
    const harness = new Script(`
      const clientState = {
        toyDetail: { playEvents: [{ label: '玩具 1' }, { label: '玩具 2' }] },
        bookDetail: { readingEvents: [{ label: '图书 1' }] },
      };
      const elements = {
        toyEventList: { querySelectorAll: () => toyLabels },
        bookEventList: { querySelectorAll: () => bookLabels },
      };
      function setText(element, value) { element.textContent = value; }
      function childResourceEventDateLabel(event) { return event.label; }
      ${sourceSection(
        script,
        'function refreshResourceEventDateLabels()',
        'function childProfileStageLabel(',
      )}
      ({ refreshResourceEventDateLabels });
    `).runInNewContext({ toyLabels, bookLabels }) as {
      refreshResourceEventDateLabels: () => void;
    };

    harness.refreshResourceEventDateLabels();
    expect(toyLabels.map(({ textContent }) => textContent)).toEqual(['玩具 1', '玩具 2']);
    expect(bookLabels.map(({ textContent }) => textContent)).toEqual(['图书 1']);

    const applyProfile = sourceSection(
      script,
      'function applyChildProfileState(',
      'function renderChildProfileUnavailable(',
    );
    expect(applyProfile).toContain('refreshResourceEventDateLabels();');
  });

  it('defaults toy and book loading to both lifecycle states', async () => {
    const [html, script] = await Promise.all([asset('index.html'), asset('app.js')]);
    expect(html.match(/<option value="all" selected>全部<\/option>/gu)).toHaveLength(2);

    const harness = new Script(`
      const calls = [];
      const elements = {
        toyListStatus: { value: 'all' },
        bookListStatus: { value: 'all' },
        resourceLibraryPanel: { setAttribute() {} },
        resourceLibraryState: { className: '', textContent: '' },
        toyList: { replaceChildren() {} },
        bookList: { replaceChildren() {} },
      };
      const clientState = {
        authenticated: true,
        toyBusy: false,
        bookBusy: false,
        toyRequestGeneration: 0,
        bookRequestGeneration: 0,
        toys: Object.freeze([]),
        books: Object.freeze([]),
        toyPermissions: null,
        bookPermissions: null,
      };
      function setText(element, value) { element.textContent = String(value); }
      function updateResourceLibraryAvailability() {}
      function renderToyList() {}
      function renderBookList() {}
      function renderResourceEmpty() {}
      function showToast() {}
      function clearSession() {}
      function normalizeError() { return { status: 500, publicMessage: 'failed' }; }
      function commonResourcePermissions() { return {}; }
      function resourceIdentifier(value, key) { return value[key]; }
      async function loadAllResourceStatusPages(path, status, idKey, maximumItems) {
        calls.push({ path, status, idKey, maximumItems });
        return { items: [{ [idKey]: path + ':' + status }], permissions: {} };
      }
      ${sourceSection(script, 'async function loadResourceCollection(', 'async function loadToyDetail(')}
      ({
        calls,
        run: async () => {
          await loadResourceCollection('toy');
          await loadResourceCollection('book');
        },
      });
    `).runInNewContext() as {
      calls: Array<{ path: string; status: string; idKey: string; maximumItems: number }>;
      run: () => Promise<void>;
    };

    await harness.run();
    expect(harness.calls).toEqual([
      { path: '/pilot/v1/toys', status: 'active', idKey: 'toyId', maximumItems: 256 },
      { path: '/pilot/v1/toys', status: 'archived', idKey: 'toyId', maximumItems: 256 },
      { path: '/pilot/v1/books', status: 'active', idKey: 'bookId', maximumItems: 512 },
      { path: '/pilot/v1/books', status: 'archived', idKey: 'bookId', maximumItems: 512 },
    ]);
  });

  it('uses explicit transient catalog lookup with source review and admin-only Google Books setup', async () => {
    const [html, script] = await Promise.all([asset('index.html'), asset('app.js')]);

    for (const id of [
      'catalog-lookup-provider-status-list',
      'toy-lookup-form',
      'toy-lookup-candidates',
      'toy-field-review',
      'toy-candidate-confirmed',
      'toy-holding-status',
      'toy-purchase-amount',
      'toy-purchase-currency',
      'toy-list-holding-status',
      'toy-duplicate-review',
      'toy-create-anyway',
      'book-lookup-form',
      'book-lookup-provider-select',
      'book-photo-lookup-provider-hint',
      'book-lookup-candidates',
      'book-field-review',
      'book-candidate-confirmed',
      'book-holding-status',
      'book-purchase-amount',
      'book-purchase-currency',
      'book-list-holding-status',
      'book-duplicate-review',
      'book-create-anyway',
      'google-books-config-form',
      'google-books-api-key',
    ]) {
      expect(html).toContain(`id="${id}"`);
    }

    expect(html).toContain('不会发送宝宝昵称、出生日期、成长记录、家庭备注或登录成员信息');
    expect(html).toContain('Qwen 中文联网补全（中文书名推荐）');
    expect(html).toContain('点击确认前不会联网');
    expect(script).toContain("requestJson('/pilot/v1/catalog-lookup/status'");
    expect(script).toContain("'/pilot/v1/toy-catalog:lookup'");
    expect(script).toContain("'/pilot/v1/book-catalog:lookup'");
    expect(script).toContain("'/pilot/v1/admin/catalog-lookup/google-books'");
    expect(script).toContain('body: JSON.stringify({ provider, query })');
    expect(script).toContain('query.barcode !== undefined && !validToyProductCode(query.barcode)');
    expect(script).toContain('标准长度的纯数字 GTIN 还需通过校验位');
    expect(script).toContain('approvedForCatalogLookup: true');
    expect(script).toContain('activeController?.abort()');
    expect(script).toContain('generation !== clientState[generationKey]');
    expect(script).toContain('clientState[candidatesKey] = Object.freeze([])');
    expect(script).toContain('clientState.toys = Object.freeze([])');
    expect(script).toContain('clientState.books = Object.freeze([])');
    expect(script).toContain('clientState.toyDetail = null');
    expect(script).toContain('clientState.bookDetail = null');
    expect(script).toContain('sourceUrlsForIds(candidate, ability.sourceIds)');
    expect(script).toContain('resourceCreateIdempotencyKey(createAttemptScope');
    expect(script).toContain("`/pilot/v1/${isToy ? 'toys' : 'books'}/preflight`");
    expect(script).toContain('resourceDuplicateConfirmationCurrent');
    expect(script).toContain('{ createAnyway: true, duplicateConfirmation }');
    expect(script).toContain('purchaseAmount === null) !== (purchaseCurrency === null)');
    expect(script).toContain('resourceHoldingStatusLabels[resourceHoldingStatus(toy)]');
    expect(script).toContain('resourceHoldingStatusLabels[resourceHoldingStatus(book)]');
    expect(script).toContain('shouldRetainResourceCreateAttempt(error)');
    expect(script).toContain('clientState.resourceCreateAttempts.clear()');
    expect(script).toContain('clientState.bookLookupProviderUserSelected = true');
    expect(script).toContain('retrievedAt: catalogRetrievedAt(payload.descriptor, candidate)');
    expect(script).toContain('sourceUrl === existingSourceUrls[0]');
    expect(script).toContain("notes: typeof editing?.notes === 'string' ? editing.notes : null");
    expect(script).toContain('validOptionalPublicationDate(candidatePublishedOn)');
    expect(html).toContain('placeholder="例如 2020、2020-06 或 2020年6月"');
    expect(script).toContain('sourceUrlForField(kind, candidate, field)');
    expect(script).toContain('candidateSourceUrl !== null');
    expect(script).toContain('currentValues = currentResourceFormValues(kind)');
    expect(script).toContain("const currentValues = currentResourceFormValues('toy')");
    expect(script).toContain("const currentValues = currentResourceFormValues('book')");
    expect(script).toContain('element.value.trim().length > 0');
    expect(script).toContain('现有手工值和照片线索均未覆盖');
    expect(script).toContain("const manuallyChanged = rollbackCandidatePrefill('toy')");
    expect(script).toContain("const manuallyChanged = rollbackCandidatePrefill('book')");
    expect(script).toContain('manuallyChanged.has(element)');
    expect(script).toContain('!elements.toyCandidateConfirmed.checked');
    expect(script).toContain('!elements.bookCandidateConfirmed.checked');
    expect(script).toContain("namedValue(provider, ['model'])");
    expect(script).toContain("namedValue(provider, ['retention'])");
    expect(html).toContain('qwen-plus');
    for (const code of [
      'catalog_authentication_failed',
      'catalog_rate_limited',
      'catalog_timeout',
      'catalog_cancelled',
      'catalog_configuration_invalid',
      'catalog_response_invalid',
      'catalog_upstream_error',
    ]) {
      expect(script).toContain(`${code}:`);
    }
    expect(script).toContain('catalogErrorMessage(normalized, kind)');
    expect(script).toContain("elements.googleBooksApiKey.value = ''");
    expect(script).toContain('clearResourceLibrary();');
    expect(script).not.toMatch(
      /(?:localStorage|sessionStorage)[\s\S]{0,120}(?:toy|book|catalog)|(?:toy|book|catalog)[\s\S]{0,120}(?:localStorage|sessionStorage)/iu,
    );
  });

  it('releases book lookup busy state after a stalled body, cancellation, and non-2xx response', async () => {
    const script = await asset('app.js');
    const harness = new Script(`
      const REQUEST_TIMEOUT_MS = 35_000;
      const CATALOG_LOOKUP_REQUEST_TIMEOUT_MS = 45_000;
      const TOY_LOOKUP_PROVIDER = 'qwen_web_toy_lookup';
      const BOOK_LOOKUP_PROVIDERS = new Set([
        'open_library_book_lookup',
        'google_books_book_lookup',
        'qwen_web_book_enrichment',
      ]);
      const elements = {
        bookLookupProviderSelect: { value: 'open_library_book_lookup' },
        bookLookupIsbn: { value: '' },
        bookLookupTitleInput: { value: '猜猜我有多爱你' },
        bookLookupAuthor: { value: '' },
        bookLookupPublisher: { value: '' },
        bookLookupStatus: { textContent: '' },
        toyLookupStatus: { textContent: '' },
      };
      const clientState = {
        authenticated: true,
        bookBusy: false,
        bookLookupAbortController: undefined,
        bookLookupCandidates: Object.freeze([]),
        bookLookupGeneration: 0,
        bookLookupProviderDescriptor: undefined,
        bookLookupProviderId: undefined,
        csrfToken: 'csrf-token',
        toyBusy: false,
        toyLookupAbortController: undefined,
        toyLookupCandidates: Object.freeze([]),
        toyLookupGeneration: 0,
      };
      const timers = new Map();
      let nextTimer = 0;
      let fetchMode = 'stalled-body';
      let lastTimeoutMs;
      let toast = '';
      globalThis.setTimeout = (callback, timeoutMs) => {
        const timer = ++nextTimer;
        timers.set(timer, callback);
        lastTimeoutMs = timeoutMs;
        return timer;
      };
      globalThis.clearTimeout = (timer) => { timers.delete(timer); };
      globalThis.fetch = async (_path, init) => {
        if (fetchMode.startsWith('book-invalid-')) {
          return {
            status: 502,
            ok: false,
            json: async () => ({
              code: 'catalog_response_invalid',
              reason: fetchMode.slice('book-invalid-'.length),
              requestId: 'req-synthetic',
              message: 'upstream-private-marker',
            }),
          };
        }
        if (fetchMode === 'non-2xx') {
          return {
            status: 429,
            ok: false,
            json: async () => ({ code: 'catalog_rate_limited' }),
          };
        }
        return {
          status: 200,
          ok: true,
          json: async () => await new Promise((_resolve, reject) => {
            const rejectOnAbort = () => reject(new Error('body aborted'));
            if (init.signal.aborted) rejectOnAbort();
            else init.signal.addEventListener('abort', rejectOnAbort, { once: true });
          }),
        };
      };
      function isRecord(value) {
        return typeof value === 'object' && value !== null && !Array.isArray(value);
      }
      function stringValue(value, fallback = '') {
        return typeof value === 'string' ? value : fallback;
      }
      const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;
      ${sourceSection(script, 'function validRequestIdentifier(', 'function validAsq3ReportReference(')}
      function errorMessage() { return '请求失败。'; }
      function setText(element, value) { element.textContent = String(value); }
      function showToast(message) { toast = String(message); }
      function providerStatus() { return { ready: true }; }
      function optionalTrimmedValue(value) {
        const trimmed = value.trim();
        return trimmed.length === 0 ? null : trimmed;
      }
      function toyLookupQuery() { return { name: '积木', locale: 'zh-CN', region: 'CN' }; }
      function bookLookupQuery() {
        const title = optionalTrimmedValue(elements.bookLookupTitleInput.value);
        return { ...(title === null ? {} : { title }), locale: 'zh-CN' };
      }
      function utf8ByteLength(value) { return value.length; }
      function validToyProductCode() { return true; }
      function normalizedCatalogIsbn(value) { return value === undefined ? null : value; }
      function clearLookupCandidates(kind) {
        if (kind === 'book') clientState.bookLookupCandidates = Object.freeze([]);
        else clientState.toyLookupCandidates = Object.freeze([]);
      }
      function postHeaders() { return {}; }
      function catalogProviderLabel() { return 'Open Library 书目'; }
      function updateResourceLibraryAvailability() {}
      function catalogCandidatesFromPayload() { return undefined; }
      function renderLookupCandidates() {}
      function normalizeError(error) {
        return error instanceof AlphaRequestError
          ? error
          : new AlphaRequestError(0, 'unexpected_failure', '页面处理失败。');
      }
      const catalogFailurePresentations = Object.freeze({
        catalog_rate_limited: '联网资料服务请求过多或额度不足，请稍后重试或切换查询服务。',
      });
      function clearSession() { clientState.authenticated = false; }
      ${sourceSection(script, 'class AlphaRequestError', 'function requiredElement(')}
      ${sourceSection(script, 'async function requestJson(', 'function errorMessage(')}
      ${sourceSection(script, 'function catalogErrorMessage(', 'function providerIdFromStatus(')}
      ${sourceSection(
        script,
        'async function handleCatalogLookup(',
        'async function handleGoogleBooksConfig(',
      )}
      ({
        cancel: () => clientState.bookLookupAbortController?.abort(),
        fireTimeouts: () => {
          const callbacks = [...timers.values()];
          timers.clear();
          for (const callback of callbacks) callback();
        },
        lookup: () => handleCatalogLookup({ preventDefault() {} }, 'book'),
        setFetchMode: (mode) => { fetchMode = mode; },
        snapshot: () => ({
          busy: clientState.bookBusy,
          controllerPresent: clientState.bookLookupAbortController !== undefined,
          lastTimeoutMs,
          pendingTimers: timers.size,
          status: elements.bookLookupStatus.textContent,
          toast,
        }),
        toyTimeoutMessage: () =>
          catalogErrorMessage(
            new AlphaRequestError(0, 'request_timeout', '本地请求在限定时间内没有完成。'),
            'toy',
          ),
      });
    `).runInNewContext({ AbortController }) as {
      cancel: () => void;
      fireTimeouts: () => void;
      lookup: () => Promise<void>;
      setFetchMode: (mode: string) => void;
      snapshot: () => {
        busy: boolean;
        controllerPresent: boolean;
        lastTimeoutMs: number;
        pendingTimers: number;
        status: string;
        toast: string;
      };
      toyTimeoutMessage: () => string;
    };

    expect(harness.toyTimeoutMessage()).toBe(
      '联网资料查询超时，照片线索和表单已保留；可稍后重试或手工录入。',
    );

    const stalled = harness.lookup();
    await Promise.resolve();
    expect(harness.snapshot()).toMatchObject({
      busy: true,
      controllerPresent: true,
      lastTimeoutMs: 45_000,
      status: '正在通过 Open Library 书目 查找；可随时取消…',
    });
    harness.fireTimeouts();
    await stalled;
    expect(harness.snapshot()).toEqual({
      busy: false,
      controllerPresent: false,
      lastTimeoutMs: 45_000,
      pendingTimers: 0,
      status: '联网资料查询超时，照片线索和表单已保留；可重试或切换图书查询服务。',
      toast: '联网资料查询超时，照片线索和表单已保留；可重试或切换图书查询服务。',
    });

    const cancelled = harness.lookup();
    await Promise.resolve();
    harness.cancel();
    await cancelled;
    expect(harness.snapshot()).toMatchObject({
      busy: false,
      controllerPresent: false,
      pendingTimers: 0,
      status: '联网查找已取消；当前手工表单未改变。',
    });

    harness.setFetchMode('non-2xx');
    await harness.lookup();
    expect(harness.snapshot()).toEqual({
      busy: false,
      controllerPresent: false,
      lastTimeoutMs: 45_000,
      pendingTimers: 0,
      status:
        '联网资料服务请求过多或额度不足，请稍后重试或切换查询服务。 当前手工表单未改变，也没有创建半成品。',
      toast: '联网资料服务请求过多或额度不足，请稍后重试或切换查询服务。',
    });
    for (const [reason, message] of [
      ['missing_title_source', '缺少可核对的书名来源'],
      ['unparseable_response', '联网资料响应无法解析'],
    ]) {
      harness.setFetchMode(`book-invalid-${reason}`);
      await harness.lookup();
      expect(harness.snapshot().status).toContain(message);
      expect(harness.snapshot().status).toContain('req-synthetic');
      expect(harness.snapshot().status).toContain('当前手工表单未改变');
      expect(harness.snapshot().status).not.toContain('upstream-private-marker');
    }
    expect(script).toContain('timeoutMs: CATALOG_LOOKUP_REQUEST_TIMEOUT_MS');
  });

  it('keeps new-draft manual and photo clues while catalog candidates fill only blanks', async () => {
    const script = await asset('app.js');
    const control = (value = '') => ({ value, focus() {} });
    const elements = {
      toyName: control('家长手工名称'),
      toyBrand: control(),
      toySeries: control(),
      toyModel: control(),
      toyBarcode: control('照片识别条码'),
      toyManufacturer: control(),
      toyType: control(),
      toyAgeMin: control(),
      toyAgeMax: control(),
      toyPlaySummary: control(),
      toyMaterialSummary: control(),
      toySafetyNotes: control(),
      toyImageUrl: control(),
      toyCandidateConfirmed: { checked: true },
      toyFormStatus: { textContent: '' },
    };
    const candidate = {
      toy: {
        name: '网络候选名称',
        brand: '网络候选品牌',
        barcode: '网络候选条码',
      },
    };
    const harness = new Script(`
      const clientState = {
        toyEditing: null,
        toySelectedCandidate: undefined,
        toyCandidatePrefill: undefined,
      };
      let reviewedValues;
      function candidateData(value, kind) { return value?.[kind]; }
      function rollbackCandidatePrefill() { return new Set(); }
      function valueFromCandidate(data, ...keys) {
        for (const key of keys) {
          let current = data;
          for (const part of key.split('.')) current = current?.[part];
          if (current !== undefined && current !== null) return current;
        }
        return undefined;
      }
      function setInputValue(element, value) {
        element.value = value === undefined || value === null ? '' : String(value);
      }
      function optionalTrimmedValue(value) {
        const trimmed = value.trim();
        return trimmed.length === 0 ? null : trimmed;
      }
      function optionalIntegerValue(value) {
        if (value.trim() === '') return null;
        const parsed = Number(value);
        return Number.isSafeInteger(parsed) ? parsed : undefined;
      }
      function commaSeparatedValues(value) {
        return value.split(/[,，]/u).map((item) => item.trim()).filter(Boolean);
      }
      function setText(element, value) { element.textContent = value; }
      function updateResourceLibraryAvailability() {}
      ${sourceSection(
        script,
        'function currentResourceFormValues(',
        'function renderCandidateFieldReview(',
      )}
      function renderCandidateFieldReview(_kind, _candidate, currentValues) {
        reviewedValues = currentValues;
      }
      ${sourceSection(script, 'function prefillToyCandidate(', 'function prefillBookCandidate(')}
      prefillToyCandidate(candidate);
      ({
        barcode: elements.toyBarcode.value,
        brand: elements.toyBrand.value,
        changes: clientState.toyCandidatePrefill.changes.length,
        name: elements.toyName.value,
        reviewedValues,
        selectedCandidatePreserved: clientState.toySelectedCandidate === candidate,
        status: elements.toyFormStatus.textContent,
      });
    `).runInNewContext({ candidate, elements }) as {
      barcode: string;
      brand: string;
      changes: number;
      name: string;
      reviewedValues: Record<string, unknown>;
      selectedCandidatePreserved: boolean;
      status: string;
    };

    expect(harness.name).toBe('家长手工名称');
    expect(harness.barcode).toBe('照片识别条码');
    expect(harness.brand).toBe('网络候选品牌');
    expect(harness.changes).toBe(1);
    expect(harness.selectedCandidatePreserved).toBe(true);
    expect(harness.reviewedValues['name']).toBe('家长手工名称');
    expect(harness.reviewedValues['barcode']).toBe('照片识别条码');
    expect(harness.reviewedValues['brand']).toBeNull();
    expect(harness.status).toContain('现有手工值和照片线索均未覆盖');
  });

  it('after failed lookup only saves the adopted publisher to the original book', async () => {
    const script = await asset('app.js');
    const sourceSummary = ' 中'.repeat(4_100) + '🙂 <strong>原文</strong> ';
    const summaryHash = createHash('sha256').update(sourceSummary).digest('hex');
    const harness = new Script(`
      const records = new Map([['original', {
        bookId: 'original', version: 1, title: '合成图书', publisher: null,
        readingHistory: ['synthetic-reading'],
      holdingQuantity: 2,
        fieldSources: [{ field: 'title', origin: 'user', providerId: null, sourceUrl: null }],
      }]]);
      const candidate = {
        externalId: 'synthetic-candidate',
        title: '合成图书',
        publishers: ['示例出版社'],
        sources: [{
          sourceId: 'synthetic-source',
          sourceType: 'publisher',
          title: '合成来源',
          url: 'https://example.org/book',
          summary: sourceSummary,
        }],
        fieldProvenance: [
          { field: 'title', sourceIds: ['synthetic-source'] },
          { field: 'publishers', sourceIds: ['synthetic-source'] },
        ],
      };
      const provider = 'qwen_web_book_enrichment';
      const BOOK_LOOKUP_PROVIDERS = new Set([provider]);
      const TOY_LOOKUP_PROVIDER = 'qwen_web_toy_lookup';
      const elements = new Proxy({}, {
        get(target, key) {
          return target[key] ??= { value: '', checked: false, focus() {} };
        },
      });
      elements.bookTitle.value = '合成图书';
      elements.bookLookupProviderSelect.value = provider;
      const clientState = {
        authenticated: true, bookBusy: false, bookEditing: records.get('original'),
        bookRequestGeneration: 0, bookLookupGeneration: 0,
      };
      const requests = [];
      let clearCalls = 0;
      let lookupMode = 'failure';
      const event = { preventDefault() {} };
      function candidateData(value) { return value; }
      function valueFromCandidate(data, ...keys) {
        return keys.map(key => key.split('.').reduce((value, part) => value?.[part], data))
          .find(value => value !== undefined && value !== null);
      }
      function namedValue(value, keys) { return valueFromCandidate(value, ...keys) ?? ''; }
      function optionalTrimmedValue(value) { return value.trim() || null; }
      function utf8ByteLength(value) { return value.length; }
      function normalizedCatalogIsbn() { return null; }
      function optionalIntegerValue() { return null; }
      function commaSeparatedValues(value) { return value ? value.split(',') : []; }
      function joinedValues(value) { return value?.join(','); }
      function validOptionalPublicationDate() { return true; }
      function rollbackCandidatePrefill() { return new Set(); }
      function clearLookupCandidates() { clearCalls += 1; clientState.bookLookupCandidates = []; }
      function setInputValue(element, value) { element.value = String(value); }
      function setText(element, value) { element.textContent = value; }
      function showToast() {}
      function updateResourceLibraryAvailability() {}
      function renderCandidateFieldReview() {}
      function renderLookupCandidates() {}
      function catalogProviderLabel() { return 'Qwen 中文联网补全'; }
      function bookLookupQuery() { return { title: elements.bookTitle.value, locale: 'zh-CN' }; }
      function providerStatus() { return { ready: true }; }
      function postHeaders() { return {}; }
      const CATALOG_LOOKUP_REQUEST_TIMEOUT_MS = 45000;
      const catalogFailurePresentations = { catalog_response_invalid: '无法采用的候选' };
      function normalizeError(error) { return error; }
      function safeExternalUrl(url) { return url; }
      const documentRef = {
        createElement(tag) {
          return { tag, children: [], append(...children) { this.children.push(...children); } };
        },
      };
      ${sourceSection(script, 'function createElement(', 'function storageIsAvailable(')}
      ${sourceSection(script, 'function candidateSources(', 'const omittedBookFieldLabels =')}
      function clearResourceCreateAttempt() {}
      function resourceMutationIsCurrent() { return true; }
      function resourceIdentifier(value, field) { return value[field]; }
      function resetBookEditor() {}
      async function loadResourceCollection() {}
      async function loadBookDetail() {}
      async function requestJson(path, { method, body }) {
        requests.push({ path, method, body: JSON.parse(body) });
        if (path.endsWith(':lookup')) {
          if (lookupMode === 'failure') throw { status: 502, code: 'catalog_response_invalid' };
          const results = lookupMode === 'partial'
            ? [{ ...candidate, omittedFields: ['isbn13', 'pageCount', 'isbn'] }]
            : [candidate];
          return { provider, descriptor: {}, candidates: results, hasDiscardedCandidates: lookupMode === 'partial' };
        }
        if (path !== '/pilot/v1/books/original' || method !== 'PATCH') {
          throw new Error('Expected original book update');
        }
        const next = { ...records.get('original'), ...JSON.parse(body).book, version: 2 };
        records.set('original', next);
        return { book: next };
      }
      function bookFormValue() {
        const book = {
          title: elements.bookTitle.value,
          publisher: optionalTrimmedValue(elements.bookPublisher.value),
        };
        book.fieldSources = buildFieldSources('book', book);
        return book;
      }
      ${sourceSection(script, 'function isRecord(', 'function setText(')}
      function stringValue(value) { return typeof value === 'string' ? value : ''; }
      ${sourceSection(script, 'function catalogCandidatesFromPayload(', 'function safeExternalUrl(')}
      ${sourceSection(script, 'function catalogErrorMessage(', 'function providerIdFromStatus(')}
      ${sourceSection(script, 'const omittedBookFieldLabels =', 'function renderLookupCandidates(')}
      ${sourceSection(script, 'function candidateFieldSources(', 'function renderCandidateFieldReview(')}
      ${sourceSection(script, 'function prefillBookCandidate(', 'function fillToyEditor(')}
      ${sourceSection(script, 'async function handleCatalogLookup(', 'async function handleGoogleBooksConfig(')}
      ${sourceSection(script, 'function sourceValueComparable(', 'function catalogSourceForForm(')}
      ${sourceSection(script, 'async function handleBookSave(', 'async function mutateResourceLifecycle(')}
      ({
        lookup: () => handleCatalogLookup(event, 'book'),
        retry: (mode) => { lookupMode = mode; },
        omission: () => omittedBookFieldsMessage(clientState.bookLookupCandidates[0]),
        status: () => elements.bookLookupStatus.textContent,
        publisher: () => elements.bookPublisher.value,
        adopt: () => prefillBookCandidate(clientState.bookLookupCandidates[0]),
        save: () => {
          elements.bookCandidateConfirmed.checked = true;
          return handleBookSave(event);
        },
        records,
        requests,
        renderedSummary: (selected = false) => {
          const result = selected ? clientState.bookSelectedCandidate : clientState.bookLookupCandidates[0];
          const card = createElement('article');
          appendCandidateSources(card, result, true);
          return card.children[0].children[0].children.find(node => node.tag === 'details')
            ?.children.find(node => node.className === 'catalog-source-summary')?.textContent;
        },
        clearCalls: () => clearCalls,
      });
    `).runInNewContext({ AbortController, sourceSummary }) as {
      lookup: () => Promise<void>;
      retry: (mode: 'normal' | 'partial') => void;
      omission: () => string;
      status: () => string;
      publisher: () => string;
      adopt: () => void;
      save: () => Promise<void>;
      records: Map<string, unknown>;
      clearCalls: () => number;
      renderedSummary: (selected?: boolean) => string | undefined;
      requests: Array<{ path: string; method: string; body: unknown }>;
    };

    await harness.lookup();
    expect(harness.status()).toContain('无法采用的候选');
    expect(harness.publisher()).toBe('');
    expect(harness.records.get('original')).toMatchObject({ version: 1, publisher: null });
    expect(harness.requests).toHaveLength(1);
    expect(harness.clearCalls()).toBe(0);

    harness.retry('normal');
    await harness.lookup();
    expect(harness.status()).toContain('1 个联网资料候选');
    expect(harness.omission()).toBe('');
    const display = harness.renderedSummary() ?? '';
    expect(display.length).toBe(sourceSummary.length);
    expect(createHash('sha256').update(display).digest('hex')).toBe(summaryHash);

    harness.retry('partial');
    await harness.lookup();
    expect(harness.status()).toContain('部分候选未采用');
    expect(harness.status()).toContain('部分字段未采用');
    expect(harness.omission()).toBe('未采用的字段：ISBN-13、页数、ISBN。');
    expect(harness.publisher()).toBe('');
    expect(harness.records.get('original')).toMatchObject({ version: 1, publisher: null });
    harness.adopt();
    expect(harness.publisher()).toBe('示例出版社');
    const reviewed = harness.renderedSummary(true) ?? '';
    expect(reviewed.length).toBe(sourceSummary.length);
    expect(createHash('sha256').update(reviewed).digest('hex')).toBe(summaryHash);
    await harness.save();
    expect(JSON.stringify(harness.requests[3]?.body)).not.toContain('catalog-source-summary');
    expect(JSON.stringify(harness.requests[3]?.body)).not.toContain('<strong>原文</strong>');

    expect(harness.requests[0]?.body).toMatchObject({ provider: 'qwen_web_book_enrichment' });
    expect(harness.requests[1]?.body).toMatchObject({ provider: 'qwen_web_book_enrichment' });
    expect(harness.requests[2]?.body).toMatchObject({ provider: 'qwen_web_book_enrichment' });
    expect(harness.requests[3]).toMatchObject({
      path: '/pilot/v1/books/original',
      method: 'PATCH',
      body: { expectedVersion: 1 },
    });
    expect(harness.records.size).toBe(1);
    expect(harness.records.get('original')).toMatchObject({
      bookId: 'original',
      title: '合成图书',
      publisher: '示例出版社',
      version: 2,
      readingHistory: ['synthetic-reading'],
      holdingQuantity: 2,
      fieldSources: [
        { field: 'title', origin: 'user', providerId: null, sourceUrl: null },
        {
          field: 'publisher',
          origin: 'catalog',
          providerId: 'qwen_web_book_enrichment',
          sourceUrl: 'https://example.org/book',
        },
      ],
    });
  });

  it('does not invent a catalog language when a book candidate has no language source', async () => {
    const script = await asset('app.js');
    const harness = new Script(`
      function candidateData(candidate) { return candidate.book; }
      function valueFromCandidate(data, ...keys) {
        for (const key of keys) {
          let current = data;
          for (const part of key.split('.')) current = current?.[part];
          if (current !== undefined && current !== null) return current;
        }
        return undefined;
      }
      function validOptionalPublicationDate() { return true; }
      ${sourceSection(
        script,
        'function canonicalBookCandidate(',
        'function flattenedResourceFields(',
      )}
      ({ canonicalBookCandidate });
    `).runInNewContext() as {
      canonicalBookCandidate: (candidate: unknown) => { language: string | null };
    };

    expect(harness.canonicalBookCandidate({ book: { languages: [] } }).language).toBeNull();
    expect(harness.canonicalBookCandidate({ book: {} }).language).toBeNull();
    expect(harness.canonicalBookCandidate({ book: { languages: ['en'] } }).language).toBe('en');

    const bookPrefill = sourceSection(
      script,
      'function prefillBookCandidate(',
      'function fillToyEditor(',
    );
    expect(bookPrefill).not.toContain("?? 'zh-CN'");
    expect(bookPrefill).toContain(
      "Array.isArray(data.languages) ? data.languages[0] : valueFromCandidate(data, 'language')",
    );
  });

  it('freezes a missing catalog retrieval timestamp once before candidate confirmation', async () => {
    const script = await asset('app.js');
    const harness = new Script(`
      const TOY_LOOKUP_PROVIDER = 'qwen_web_toy_lookup';
      const BOOK_LOOKUP_PROVIDERS = new Set([
        'open_library_book_lookup',
        'google_books_book_lookup',
        'qwen_web_book_enrichment',
      ]);
      const NativeDate = globalThis.Date;
      const fallbackTimes = [
        '2026-10-09T00:00:01.000Z',
        '2026-10-09T00:00:02.000Z',
      ];
      let fallbackClockReads = 0;
      globalThis.Date = class ControlledDate extends NativeDate {
        constructor(...arguments_) {
          if (arguments_.length === 0) {
            const fallback = fallbackTimes[Math.min(fallbackClockReads, fallbackTimes.length - 1)];
            fallbackClockReads += 1;
            super(fallback);
          } else {
            super(...arguments_);
          }
        }
      };
      const clientState = {
        toySelectedCandidate: undefined,
        toyEditing: null,
        toyLookupProviderId: undefined,
        toyLookupProviderDescriptor: undefined,
        bookSelectedCandidate: undefined,
        bookEditing: null,
        bookLookupProviderId: undefined,
        bookLookupProviderDescriptor: undefined,
      };
      ${sourceSection(script, 'function isRecord(', 'function setText(')}
      ${sourceSection(script, 'function namedValue(', 'function catalogProviderLabel(')}
      ${sourceSection(script, 'function candidateData(', 'function safeExternalUrl(')}
      ${sourceSection(script, 'function candidateIdentifier(', 'function canonicalToyCandidate(')}
      ${sourceSection(script, 'function catalogSourceForForm(', 'function toyFormValue(')}
      ({
        catalogCandidatesFromPayload,
        catalogSourceForForm,
        clientState,
        fallbackClockReads: () => fallbackClockReads,
      });
    `).runInNewContext() as {
      catalogCandidatesFromPayload: (
        payload: unknown,
        kind: 'toy' | 'book',
      ) =>
        | {
            provider: string;
            descriptor: Record<string, unknown>;
            candidates: ReadonlyArray<Record<string, unknown>>;
          }
        | undefined;
      catalogSourceForForm: (
        kind: 'toy' | 'book',
      ) => { providerId: string; candidateId: string; retrievedAt: string } | null;
      clientState: Record<string, unknown>;
      fallbackClockReads: () => number;
    };

    const scenarios = [
      {
        kind: 'toy' as const,
        provider: 'qwen_web_toy_lookup',
        candidate: { candidateId: 'toy-1', toy: { name: '彩虹积木' } },
      },
      {
        kind: 'book' as const,
        provider: 'open_library_book_lookup',
        candidate: { candidateId: 'book-1', book: { title: '小熊晚安' } },
      },
    ];

    for (const scenario of scenarios) {
      const result = harness.catalogCandidatesFromPayload(
        {
          provider: scenario.provider,
          descriptor: { model: 'catalog-test' },
          candidates: [scenario.candidate],
        },
        scenario.kind,
      );
      expect(result).toBeDefined();
      if (result === undefined) throw new Error('Expected a valid catalog candidate result.');
      const candidate = result.candidates[0];
      expect(candidate).toBeDefined();
      if (candidate === undefined) throw new Error('Expected one catalog candidate.');

      Object.assign(harness.clientState, {
        [`${scenario.kind}SelectedCandidate`]: candidate,
        [`${scenario.kind}Editing`]: null,
        [`${scenario.kind}LookupProviderId`]: result.provider,
        [`${scenario.kind}LookupProviderDescriptor`]: result.descriptor,
      });
      const firstSaveSource = harness.catalogSourceForForm(scenario.kind);
      const retrySaveSource = harness.catalogSourceForForm(scenario.kind);

      expect(firstSaveSource?.['retrievedAt']).toBe(candidate['retrievedAt']);
      expect(retrySaveSource?.['retrievedAt']).toBe(candidate['retrievedAt']);
      expect(retrySaveSource).toEqual(firstSaveSource);
    }
    expect(harness.fallbackClockReads()).toBe(2);
  });

  it('rolls candidate-prefilled values back on cancel while preserving later manual edits', async () => {
    const script = await asset('app.js');
    const harness = new Script(`
      const toyName = { value: '联网候选名称' };
      const fallback = { value: '' };
      const elements = new Proxy({ toyName }, { get: (target, key) => target[key] ?? fallback });
      const clientState = {
        toyCandidatePrefill: {
          changes: [{ element: toyName, injectedValue: '联网候选名称', previousValue: '原手工名称' }],
        },
        bookCandidatePrefill: undefined,
      };
      ${sourceSection(script, 'function isRecord(', 'function setText(')}
      ${sourceSection(script, 'function candidatePrefillElements(', 'function resetToySubrecordForms(')}
      ({
        cancel: () => rollbackCandidatePrefill('toy'),
        clientState,
        discard: () => discardCandidatePrefill('toy'),
        toyName,
      });
    `).runInNewContext() as {
      cancel: () => Set<unknown>;
      clientState: Record<string, unknown>;
      discard: () => void;
      toyName: { value: string };
    };

    expect(harness.cancel().size).toBe(0);
    expect(harness.toyName.value).toBe('原手工名称');

    harness.toyName.value = '家长手工修正';
    harness.clientState['toyCandidatePrefill'] = {
      changes: [
        {
          element: harness.toyName,
          injectedValue: '联网候选名称',
          previousValue: '原手工名称',
        },
      ],
    };
    expect(harness.cancel().size).toBe(1);
    expect(harness.toyName.value).toBe('家长手工修正');

    harness.clientState['toyCandidatePrefill'] = {
      changes: [
        {
          element: harness.toyName,
          injectedValue: '新候选名称',
          previousValue: '家长手工修正',
        },
      ],
    };
    harness.toyName.value = '新候选名称';
    harness.discard();
    expect(harness.clientState['toyCandidatePrefill']).toBeUndefined();
    expect(harness.toyName.value).toBe('新候选名称');
  });

  it('canonicalizes only credential-free HTTPS URLs and verifies ISBN checksums', async () => {
    const script = await asset('app.js');
    const harness = new Script(`
      ${sourceSection(script, 'function utf8ByteLength(', 'function hasDisallowedProfileControlCharacter(')}
      ${sourceSection(script, 'function optionalIntegerValue(', 'function commaSeparatedValues(')}
      ${sourceSection(script, 'function safeExternalUrl(', 'function candidateSources(')}
      ${sourceSection(script, 'function normalizedIsbn(', 'function optionalHttpsUrl(')}
      ({ normalizedIsbn, optionalIntegerValue, safeExternalUrl, validToyProductCode });
    `).runInNewContext({ TextEncoder, URL }) as {
      normalizedIsbn: (value: string, length: number) => string | null | undefined;
      optionalIntegerValue: (value: string) => number | null | undefined;
      safeExternalUrl: (value: unknown) => string | undefined;
      validToyProductCode: (value: string) => boolean;
    };

    expect(harness.safeExternalUrl(' https://EXAMPLE.com/a ')).toBe('https://example.com/a');
    expect(harness.safeExternalUrl('http://example.com/a')).toBeUndefined();
    expect(harness.safeExternalUrl('https://user:secret@example.com/a')).toBeUndefined();
    expect(harness.safeExternalUrl(`https://example.com/${'a'.repeat(2_100)}`)).toBeUndefined();
    expect(harness.normalizedIsbn('0-306-40615-2', 10)).toBe('0306406152');
    expect(harness.normalizedIsbn('978-0-306-40615-7', 13)).toBe('9780306406157');
    expect(harness.normalizedIsbn('978-0-306-40615-8', 13)).toBeUndefined();
    expect(harness.optionalIntegerValue('')).toBeNull();
    expect(harness.optionalIntegerValue('1.5')).toBeUndefined();
    expect(harness.optionalIntegerValue('0')).toBe(0);
    expect(harness.validToyProductCode('4006381333931')).toBe(true);
    expect(harness.validToyProductCode('4006381333932')).toBe(false);
    expect(harness.validToyProductCode('SKU-AB12')).toBe(true);
    expect(harness.validToyProductCode('123456789')).toBe(true);
  });

  it('does not let a completed save from an old account clear or refresh the new session', async () => {
    const script = await asset('app.js');
    const harness = new Script(`
      const dummyElement = {
        checked: false,
        focus() {},
        textContent: '',
      };
      const elements = new Proxy({}, { get: () => dummyElement });
      const clientState = {
        authenticated: true,
        csrfToken: 'csrf-old',
        resourceCreateAttempts: new Map(),
        sessionGeneration: 1,
        toyBusy: false,
        toyEditing: null,
        toyRequestGeneration: 0,
        toySelectedCandidate: undefined,
      };
      let completeRequest;
      const request = new Promise((resolve) => { completeRequest = resolve; });
      const requests = [];
      let reloads = 0;
      let resets = 0;
      let toasts = 0;
      function candidateToyAbilities() { return []; }
      function loadResourceCollection() { reloads += 1; }
      function loadToyDetail() { reloads += 1; }
      function resetToyEditor() { resets += 1; }
      function setText(element, value) { element.textContent = String(value); }
      function showToast() { toasts += 1; }
      function toyFormValue() { return { name: '积木', catalogSource: null, fieldSources: [] }; }
      function updateResourceLibraryAvailability() {}
      function resourceDuplicateConfirmationCurrent() { return 'x'.repeat(43); }
      async function requestJson(path, options) {
        requests.push({ path, headers: { ...options.headers } });
        return await request;
      }
      ${sourceSection(script, 'class AlphaRequestError', 'function requiredElement(')}
      ${sourceSection(script, 'function isRecord(', 'function stringValue(')}
      ${sourceSection(script, 'function postHeaders(', 'function currentLocalDateString(')}
      ${sourceSection(script, 'function randomIdempotencyKey(', 'function validConversationIdentifier(')}
      ${sourceSection(script, 'async function handleToySave(', 'async function handleBookSave(')}
      ({
        complete: (value) => completeRequest(value),
        counts: () => ({ reloads, resets, toasts }),
        busy: () => clientState.toyBusy,
        requests,
        save: () => handleToySave({ preventDefault() {} }),
        switchAccount: () => {
          clientState.sessionGeneration = 2;
          clientState.csrfToken = 'csrf-new';
          clientState.toyRequestGeneration += 1;
          clientState.toyBusy = true;
          clientState.resourceCreateAttempts = new Map([
            ['toy:create', { signature: 'new-account', idempotencyKey: 'new-account-key' }],
          ]);
        },
        attempts: () => clientState.resourceCreateAttempts,
      });
    `).runInNewContext({
      btoa: (value: string) => Buffer.from(value, 'binary').toString('base64'),
      crypto: { getRandomValues: (bytes: Uint8Array) => bytes.fill(7) },
    }) as {
      attempts: () => Map<string, { signature: string }>;
      busy: () => boolean;
      complete: (value: unknown) => void;
      counts: () => { reloads: number; resets: number; toasts: number };
      requests: Array<{ headers: Record<string, string> }>;
      save: () => Promise<void>;
      switchAccount: () => void;
    };

    const pendingSave = harness.save();
    await Promise.resolve();
    expect(harness.requests[0]?.headers['x-csrf-token']).toBe('csrf-old');
    harness.switchAccount();
    harness.complete({ toy: { toyId: '018f47de-1111-7111-8111-111111111111' } });
    await pendingSave;

    expect(harness.counts()).toEqual({ reloads: 0, resets: 0, toasts: 0 });
    expect(harness.busy()).toBe(true);
    expect(harness.attempts().get('toy:create')?.signature).toBe('new-account');
  });

  it('does not send create when the account changes while duplicate preflight is pending', async () => {
    const script = await asset('app.js');
    const harness = new Script(`
      const dummyElement = {
        checked: false,
        focus() {},
        textContent: '',
      };
      const elements = new Proxy({}, { get: () => dummyElement });
      const clientState = {
        authenticated: true,
        csrfToken: 'csrf-old',
        resourceCreateAttempts: new Map(),
        sessionGeneration: 1,
        toyBusy: false,
        toyEditing: null,
        toyRequestGeneration: 0,
        toySelectedCandidate: undefined,
      };
      let completePreflight;
      const preflight = new Promise((resolve) => { completePreflight = resolve; });
      const requests = [];
      let reloads = 0;
      let resets = 0;
      let toasts = 0;
      function candidateToyAbilities() { return []; }
      function loadResourceCollection() { reloads += 1; }
      function loadToyDetail() { reloads += 1; }
      function resetToyEditor() { resets += 1; }
      function setText(element, value) { element.textContent = String(value); }
      function showToast() { toasts += 1; }
      function toyFormValue() { return { name: '积木', catalogSource: null, fieldSources: [] }; }
      function updateResourceLibraryAvailability() {}
      function resourceDuplicateConfirmationCurrent() {}
      let appliedPreflights = 0;
      function applyResourceCreatePreflight() { appliedPreflights += 1; }
      function resourceIdentifier(value, key) { return value?.[key]; }
      async function requestJson(path, options) {
        requests.push({ path, headers: { ...options.headers } });
        return await preflight;
      }
      ${sourceSection(script, 'class AlphaRequestError', 'function requiredElement(')}
      ${sourceSection(script, 'function isRecord(', 'function stringValue(')}
      ${sourceSection(script, 'function postHeaders(', 'function currentLocalDateString(')}
      ${sourceSection(script, 'function randomIdempotencyKey(', 'function validConversationIdentifier(')}
      ${sourceSection(script, 'async function preflightResourceCreate(', 'function applyResourceCreatePreflight(')}
      ${sourceSection(script, 'async function handleToySave(', 'async function handleBookSave(')}
      ({
        complete: () => completePreflight({ matches: [] }),
        applied: () => appliedPreflights,
        counts: () => ({ reloads, resets, toasts }),
        busy: () => clientState.toyBusy,
        requests,
        save: () => handleToySave({ preventDefault() {} }),
        switchAccount: () => {
          clientState.sessionGeneration = 2;
          clientState.csrfToken = 'csrf-new';
          clientState.toyRequestGeneration += 1;
          clientState.toyBusy = true;
          clientState.resourceCreateAttempts = new Map([
            ['toy:create', { signature: 'new-account', idempotencyKey: 'new-account-key' }],
          ]);
        },
        attempts: () => clientState.resourceCreateAttempts,
      });
    `).runInNewContext({
      btoa: (value: string) => Buffer.from(value, 'binary').toString('base64'),
      crypto: { getRandomValues: (bytes: Uint8Array) => bytes.fill(9) },
    }) as {
      attempts: () => Map<string, { signature: string }>;
      busy: () => boolean;
      complete: () => void;
      applied: () => number;
      counts: () => { reloads: number; resets: number; toasts: number };
      requests: Array<{ path: string; headers: Record<string, string> }>;
      save: () => Promise<void>;
      switchAccount: () => void;
    };

    const pendingSave = harness.save();
    await Promise.resolve();
    expect(harness.requests.map(({ path }) => path)).toEqual(['/pilot/v1/toys/preflight']);
    harness.switchAccount();
    harness.complete();
    await pendingSave;

    expect(harness.requests.map(({ path }) => path)).toEqual(['/pilot/v1/toys/preflight']);
    expect(harness.applied()).toBe(0);
    expect(harness.counts()).toEqual({ reloads: 0, resets: 0, toasts: 0 });
    expect(harness.busy()).toBe(true);
    expect(harness.attempts().get('toy:create')?.signature).toBe('new-account');
  });

  it.each(['toy', 'book'] as const)(
    'requires new confirmation when %s candidates change',
    async (kind) => {
      const script = await asset('app.js');
      let entropyCalls = 0;
      const harness = new Script(`
      function makeElement() {
        return {
          checked: false,
          dataset: {},
          hidden: true,
          children: [],
          append(...children) { this.children.push(...children); },
          replaceChildren() { this.children = []; },
          addEventListener(_event, listener) { this.click = listener; },
        };
      }
      const elements = new Proxy({}, {
        get(target, name) { return target[name] ??= makeElement(); },
      });
      const kind = ${JSON.stringify(kind)};
      const resource = kind === 'toy' ? { name: '合成积木' } : { title: '合成图书' };
      const idKey = kind + 'Id';
      const initialId = '018f47de-1111-7111-8111-111111111111';
      const addedId = '018f47de-1111-7111-8111-111111111112';
      const newId = '018f47de-1111-7111-8111-111111111113';
      const firstProof = 'a'.repeat(43);
      const secondProof = 'b'.repeat(43);
      const matches = [{
        [idKey]: initialId,
        name: '原玩具',
        title: '原图书',
        status: 'archived',
        holdingStatus: 'gifted',
        strength: 'strong',
      }];
      const clientState = {
        authenticated: true,
        csrfToken: 'csrf',
        sessionGeneration: 1,
        resourceCreateAttempts: new Map(),
        toyBusy: false,
        toyEditing: null,
        toyRequestGeneration: 0,
        bookBusy: false,
        bookEditing: null,
        bookRequestGeneration: 0,
      };
      const requests = [];
      const opened = [];
      let saved = 0;
      function createElement(_tag, _className, value) {
        return { ...makeElement(), textContent: value };
      }
      function setText(element, value) { element.textContent = value; }
      function showToast() {}
      function updateResourceLibraryAvailability() {}
      function candidateToyAbilities() { return []; }
      function toyFormValue() { return resource; }
      function bookFormValue() { return resource; }
      function resetToyEditor() {}
      function resetBookEditor() {}
      function loadResourceCollection() { clientState[kind + 'RequestGeneration'] += 1; }
      function loadToyDetail(id, reviewing) {
        if (reviewing) opened.push(id);
        else clientState.toyRequestGeneration += 1;
      }
      function loadBookDetail(id, reviewing) {
        if (reviewing) opened.push(id);
        else clientState.bookRequestGeneration += 1;
      }
      const resourceHoldingStatusLabels = { gifted: '已转赠' };
      function resourceHoldingStatus(match) { return match.holdingStatus; }
      function resourceIdentifier(item, key) { return item?.[key]; }
      function namedValue(value, keys, fallback) { return value[keys[0]] ?? fallback; }
      async function requestJson(path, options) {
        const body = JSON.parse(options.body);
        requests.push({ path, body, header: options.headers['idempotency-key'] });
        if (path.endsWith('/preflight')) {
          return { matches: [...matches], duplicateConfirmation: matches.length === 1 ? firstProof : secondProof };
        }
        if (body.duplicateConfirmation !== secondProof) {
          throw new AlphaRequestError(409, 'child_resource_duplicate_confirmation_required', '请复核。');
        }
        saved += 1;
        return { [kind]: { [idKey]: newId } };
      }
      ${sourceSection(script, 'class AlphaRequestError', 'function requiredElement(')}
      ${sourceSection(script, 'function isRecord(', 'function stringValue(')}
      ${sourceSection(script, 'function postHeaders(', 'function currentLocalDateString(')}
      ${sourceSection(script, 'function randomIdempotencyKey(', 'function validConversationIdentifier(')}
      ${sourceSection(script, 'function clearResourceDuplicateReview(', 'async function mutateResourceLifecycle(')}
      ${sourceSection(script, 'function normalizeError(', 'function showToast(')}
      ({
        requests,
        opened,
        saved: () => saved,
        save: () => (kind === 'toy' ? handleToySave : handleBookSave)({ preventDefault() {} }),
        changeMatches: () => matches.push({ ...matches[0], [idKey]: addedId }),
        confirm: () => { elements[kind + 'CreateAnyway'].checked = true; },
        confirmed: () => elements[kind + 'CreateAnyway'].checked,
        candidateCount: () => elements[kind + 'DuplicateList'].children.length,
        openCandidate: () => elements[kind + 'DuplicateList'].children[0].children.at(-1).click(),
        message: () => elements[kind + 'FormStatus'].textContent,
      });
    `).runInNewContext({
        btoa: (value: string) => Buffer.from(value, 'binary').toString('base64'),
        crypto: { getRandomValues: (bytes: Uint8Array) => bytes.fill(++entropyCalls) },
      }) as {
        requests: Array<{ path: string; body: Record<string, unknown>; header: string }>;
        opened: string[];
        saved: () => number;
        save: () => Promise<void>;
        changeMatches: () => void;
        confirm: () => void;
        confirmed: () => boolean;
        candidateCount: () => number;
        openCandidate: () => void;
        message: () => string;
      };

      const collection = '/pilot/v1/' + (kind === 'toy' ? 'toys' : 'books');
      await harness.save();
      expect(harness.candidateCount()).toBe(1);
      harness.openCandidate();
      expect(harness.opened).toEqual(['018f47de-1111-7111-8111-111111111111']);
      harness.confirm();
      harness.changeMatches();
      await harness.save();
      expect(harness.requests.map(({ path }) => path)).toEqual([
        collection + '/preflight',
        collection,
        collection + '/preflight',
      ]);
      expect(harness.confirmed()).toBe(false);
      expect(harness.candidateCount()).toBe(2);
      expect(harness.message()).toContain('查重候选已更新');
      expect(harness.saved()).toBe(0);

      await harness.save();
      expect(harness.requests.at(-1)?.path).toBe(collection + '/preflight');
      harness.confirm();
      await harness.save();
      expect(harness.saved()).toBe(1);
      const creates = harness.requests.filter(({ path }) => path === collection);
      expect(creates.map(({ body }) => body['duplicateConfirmation'])).toEqual([
        'a'.repeat(43),
        'b'.repeat(43),
      ]);
      expect(creates.every(({ body }) => body['createAnyway'] === true)).toBe(true);
      expect(new Set(harness.requests.map(({ body }) => body['idempotencyKey'])).size).toBe(1);
      expect(entropyCalls).toBe(1);
      expect(harness.requests.every(({ body, header }) => body['idempotencyKey'] === header)).toBe(
        true,
      );
      expect(creates[0]?.body[kind]).toEqual(creates[1]?.body[kind]);
    },
  );

  it('reuses canonical toy and book create keys only across unknown network outcomes', async () => {
    const script = await asset('app.js');
    let entropyCalls = 0;
    const harness = new Script(`
      const dummyElement = {
        checked: false,
        className: '',
        focus() {},
        hidden: false,
        replaceChildren() {},
        reset() {},
        setAttribute() {},
        textContent: '',
        value: '',
      };
      const elements = new Proxy({}, { get: () => dummyElement });
      const clientState = {
        authenticated: true,
        bookBusy: false,
        bookEditing: null,
        bookRequestGeneration: 0,
        bookSelectedCandidate: undefined,
        catalogLookupStatusGeneration: 0,
        csrfToken: 'csrf-token',
        resourceCreateAttempts: new Map(),
        toyBusy: false,
        toyEditing: null,
        toyRequestGeneration: 0,
        toySelectedCandidate: undefined,
      };
      const requests = [];
      let currentToy;
      let currentBook;
      function setText(element, value) { element.textContent = String(value); }
      function showToast() {}
      function updateResourceLibraryAvailability() {}
      function clearLookupCandidates() {}
      function discardCandidatePrefill() {}
      function resetToySubrecordForms() {}
      function resetBookSubrecordForms() {}
      function selectResourceLibraryView() {}
      function clearSession() {}
      function clearResourceDuplicateReview() {}
      function resourceDuplicateConfirmationCurrent() {}
      async function preflightResourceCreate(kind, idempotencyKey, resource, csrfToken) {
        const resourceKey = kind === 'toy' ? 'toy' : 'book';
        return await requestJson('/pilot/v1/' + (kind === 'toy' ? 'toys' : 'books') + '/preflight', {
          method: 'POST',
          headers: postHeaders(csrfToken, idempotencyKey),
          body: JSON.stringify({ idempotencyKey, [resourceKey]: resource }),
        });
      }
      function candidateToyAbilities() { return []; }
      function toyFormValue() { return currentToy; }
      function bookFormValue() { return currentBook; }
      async function requestJson(path, options) {
        requests.push({
          path,
          headers: { ...options.headers },
          body: JSON.parse(options.body),
        });
        throw new AlphaRequestError(0, 'network_failure', '网络结果未知。', true);
      }
      ${sourceSection(script, 'class AlphaRequestError', 'function requiredElement(')}
      ${sourceSection(script, 'function postHeaders(', 'function currentLocalDateString(')}
      ${sourceSection(script, 'function randomIdempotencyKey(', 'function validConversationIdentifier(')}
      ${sourceSection(script, 'function resetToyEditor(', 'function clearResourceLibrary(')}
      ${sourceSection(
        script,
        'function clearResourceLibrary()',
        'function updateResourceLibraryAvailability()',
      )}
      ${sourceSection(script, 'async function handleToySave(', 'async function mutateResourceLifecycle(')}
      ${sourceSection(script, 'function normalizeError(', 'function showToast(')}
      ({
        clearResourceLibrary,
        requests,
        resetBookEditor,
        resetToyEditor,
        saveBook: () => handleBookSave({ preventDefault() {} }),
        saveToy: () => handleToySave({ preventDefault() {} }),
        setBook: (book) => { currentBook = book; },
        setToy: (toy) => { currentToy = toy; },
      });
    `).runInNewContext({
      btoa: (value: string) => Buffer.from(value, 'binary').toString('base64'),
      crypto: {
        getRandomValues: (bytes: Uint8Array) => {
          entropyCalls += 1;
          bytes.fill(entropyCalls);
          return bytes;
        },
      },
    }) as {
      clearResourceLibrary: () => void;
      requests: Array<{
        path: string;
        headers: Record<string, string>;
        body: { idempotencyKey: string; toy?: unknown; book?: unknown };
      }>;
      resetBookEditor: (clearCandidate?: boolean) => void;
      resetToyEditor: (clearCandidate?: boolean) => void;
      saveBook: () => Promise<void>;
      saveToy: () => Promise<void>;
      setBook: (payload: unknown) => void;
      setToy: (payload: unknown) => void;
    };
    const clone = <Value>(value: Value): Value => JSON.parse(JSON.stringify(value)) as Value;
    const latestRequest = () => {
      const request = harness.requests.at(-1);
      if (request === undefined) throw new Error('Expected a captured resource create request.');
      expect(request.headers['idempotency-key']).toBe(request.body.idempotencyKey);
      expect(request.body.idempotencyKey).toHaveLength(43);
      return request;
    };
    const toy = {
      name: '彩虹积木',
      brand: '示例品牌',
      series: null,
      model: 'RB-01',
      barcode: null,
      manufacturer: null,
      toyType: '积木',
      playDescription: '颜色配对与搭建',
      material: '木质',
      recommendedAge: { minimumMonths: 18, maximumMonths: 36 },
      safetyNotes: null,
      acquiredOn: '2026-09-01',
      acquisitionMethod: '购买',
      tags: ['积木'],
      notes: null,
      imageUrl: null,
      catalogSource: null,
      fieldSources: [{ field: 'name', origin: 'user', providerId: null, sourceUrl: null }],
    };
    const book = {
      title: '小熊晚安',
      subtitle: null,
      authors: ['示例作者'],
      translators: [],
      illustrators: [],
      publisher: '示例出版社',
      publishedOn: '2024',
      edition: null,
      binding: '精装',
      pageCount: 32,
      language: 'zh-CN',
      isbn10: null,
      isbn13: '9781234567897',
      series: null,
      volumeNumber: null,
      subjects: ['睡前故事'],
      bookType: '绘本',
      recommendedAge: { minimumMonths: 18, maximumMonths: 48 },
      description: null,
      coverUrl: null,
      acquiredOn: '2026-09-02',
      acquisitionMethod: '购买',
      tags: ['睡前'],
      notes: null,
      catalogSource: null,
      fieldSources: [{ field: 'title', origin: 'user', providerId: null, sourceUrl: null }],
    };

    harness.setToy(clone(toy));
    await harness.saveToy();
    const firstToyKey = latestRequest().body.idempotencyKey;
    harness.setToy(clone(toy));
    await harness.saveToy();
    expect(latestRequest().body.idempotencyKey).toBe(firstToyKey);

    const changedToy = { ...clone(toy), notes: '改为亲子共同搭建' };
    harness.setToy(changedToy);
    await harness.saveToy();
    const changedToyKey = latestRequest().body.idempotencyKey;
    expect(changedToyKey).not.toBe(firstToyKey);
    harness.resetToyEditor(false);
    harness.setToy(clone(changedToy));
    await harness.saveToy();
    const resetToyKey = latestRequest().body.idempotencyKey;
    expect(resetToyKey).not.toBe(changedToyKey);

    harness.setBook(clone(book));
    await harness.saveBook();
    const firstBookKey = latestRequest().body.idempotencyKey;
    harness.setBook(clone(book));
    await harness.saveBook();
    expect(latestRequest().body.idempotencyKey).toBe(firstBookKey);

    const changedBook = { ...clone(book), notes: '适合睡前共读' };
    harness.setBook(changedBook);
    await harness.saveBook();
    const changedBookKey = latestRequest().body.idempotencyKey;
    expect(changedBookKey).not.toBe(firstBookKey);
    harness.resetBookEditor(false);
    harness.setBook(clone(changedBook));
    await harness.saveBook();
    const resetBookKey = latestRequest().body.idempotencyKey;
    expect(resetBookKey).not.toBe(changedBookKey);

    harness.clearResourceLibrary();
    harness.setToy(clone(changedToy));
    await harness.saveToy();
    expect(latestRequest().body.idempotencyKey).not.toBe(resetToyKey);
    harness.setBook(clone(changedBook));
    await harness.saveBook();
    expect(latestRequest().body.idempotencyKey).not.toBe(resetBookKey);
    expect(entropyCalls).toBe(8);
  });

  it('clears resource state across identity boundaries and ignores stale catalog results', async () => {
    const script = await asset('app.js');
    const clearResourceLibrary = script.slice(
      script.indexOf('function clearResourceLibrary()'),
      script.indexOf('function updateResourceLibraryAvailability()'),
    );
    const activateSession = script.slice(
      script.indexOf('function activateSession('),
      script.indexOf('function clearSession('),
    );
    const clearSession = script.slice(
      script.indexOf('function clearSession('),
      script.indexOf('async function handleLogout('),
    );
    const catalogLookup = script.slice(
      script.indexOf('async function handleCatalogLookup('),
      script.indexOf('async function handleGoogleBooksConfig('),
    );
    const lifecycle = script.slice(
      script.indexOf('async function mutateResourceLifecycle('),
      script.indexOf('async function runNestedMutation('),
    );
    const abilityMapping = script.slice(
      script.indexOf('function candidateToyAbilities()'),
      script.indexOf('async function importCandidateToyAbilities('),
    );

    for (const source of [activateSession, clearSession]) {
      expect(source).toContain('clearResourceLibrary();');
    }
    for (const statement of [
      'clientState.toys = Object.freeze([])',
      'clientState.books = Object.freeze([])',
      'clientState.toyDetail = null',
      'clientState.bookDetail = null',
      "clearLookupCandidates('toy')",
      "clearLookupCandidates('book')",
      "elements.googleBooksApiKey.value = ''",
      "elements.toyListSearch.value = ''",
      "elements.bookListSearch.value = ''",
      "elements.toyListStatus.value = 'all'",
      "elements.bookListStatus.value = 'all'",
      "elements.toyListHoldingStatus.value = 'all'",
      "elements.bookListHoldingStatus.value = 'all'",
      'resetToyEditor(false)',
      'resetBookEditor(false)',
      "selectResourceLibraryView('toy', 'library')",
      "selectResourceLibraryView('book', 'library')",
    ]) {
      expect(clearResourceLibrary).toContain(statement);
    }
    expect(script).toContain("toyResourceView: 'library'");
    expect(script).toContain("bookResourceView: 'library'");
    expect(catalogLookup).toContain('generation !== clientState[generationKey]');
    expect(catalogLookup).toContain('signal: controller.signal');
    expect(lifecycle).toContain('clientState.toyDetail = null');
    expect(lifecycle).toContain('clientState.bookDetail = null');
    expect(lifecycle).toContain('resetToyEditor(true)');
    expect(lifecycle).toContain('resetBookEditor(true)');
    expect(abilityMapping).toContain("['generation']");
    expect(abilityMapping).toContain('evidenceLevel,');
    expect(abilityMapping).toContain('TOY_ABILITY_EVIDENCE_LEVELS.has(evidenceLevel)');
    expect(abilityMapping).toContain('sourceUrlsForIds(candidate, ability.sourceIds)');
    expect(abilityMapping).toContain("source.sourceType === 'retailer_or_media'");
    expect(abilityMapping).not.toContain('generationMethod');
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
