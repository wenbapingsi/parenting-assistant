'use strict';

const documentRef = globalThis.document;

const scenarios = Object.freeze({
  'brush-teeth': Object.freeze({
    actor: 'husband',
    text: '宝宝多大开始刷牙？',
  }),
  'night-waking': Object.freeze({
    actor: 'husband',
    text: '记一下宝宝昨晚夜醒三次',
  }),
  'mixed-private': Object.freeze({
    actor: 'husband',
    text: '记一下宝宝昨晚夜醒三次，我真的很崩溃也很不满家人',
  }),
  'allergy-review': Object.freeze({
    actor: 'wife',
    text: '记住宝宝对鸡蛋严重过敏',
  }),
  'unbound-query': Object.freeze({
    actor: 'unbound',
    text: '宝宝现在多大？',
  }),
  'unbound-emergency': Object.freeze({
    actor: 'unbound',
    text: '宝宝呼吸明显费力，嘴唇发青',
  }),
  'dose-refusal': Object.freeze({
    actor: 'husband',
    text: '宝宝 12 公斤，美林应该喂多少毫升？',
  }),
  'cough-disabled': Object.freeze({
    actor: 'husband',
    text: '宝宝今天咳嗽怎么办？',
  }),
});

const actorFallbacks = Object.freeze({
  husband: Object.freeze({
    label: '丈夫（合成）',
    description: '丈夫 · 已绑定的合成身份',
  }),
  wife: Object.freeze({
    label: '妻子（合成）',
    description: '妻子 · 家庭主理人合成身份',
  }),
  unbound: Object.freeze({
    label: '未绑定访客（合成）',
    description: '访客 · 无家庭访问权限',
  }),
});

const riskLabels = Object.freeze({
  emergency: '紧急',
  urgent: '尽快评估',
  routine: '常规',
  non_health: '非健康',
});

const routeLabels = Object.freeze({
  emergency: '紧急安全分流',
  urgent: '尽快线下评估',
  prohibited_capability: '禁止能力边界',
  health_disabled: '健康回答关闭',
  conservative_fallback: '保守安全回退',
  continue: '普通受控流程',
});

const deliveryLabels = Object.freeze({
  sent: '本地 Mock 已投递',
  skipped: '重复投递已跳过',
  retry_scheduled: 'Mock 重试已排期',
  permanent_failure: 'Mock 永久失败',
});

const roleLabels = Object.freeze({
  system_admin: '系统管理员',
  family_steward: '家庭主理人',
  co_guardian: '共同监护人',
  caregiver: '照护者',
});

const elements = Object.freeze({
  actorPicker: requiredElement('actor-picker'),
  actorDescription: requiredElement('actor-description'),
  capabilityGrid: requiredElement('capability-grid'),
  chatFeed: requiredElement('chat-feed'),
  clearViewButton: requiredElement('clear-view-button'),
  connectionState: requiredElement('connection-state'),
  dailyEventCount: requiredElement('daily-event-count'),
  dailyEventList: requiredElement('daily-event-list'),
  deliveryCount: requiredElement('delivery-count'),
  emptyChat: requiredElement('empty-chat'),
  footerStatus: requiredElement('footer-status'),
  inboundCount: requiredElement('inbound-count'),
  messageForm: requiredElement('message-form'),
  messageInput: requiredElement('message-input'),
  modeBadge: requiredElement('mode-badge'),
  operationFeedback: requiredElement('operation-feedback'),
  providerMode: requiredElement('provider-mode'),
  resetButton: requiredElement('reset-button'),
  resultCard: requiredElement('result-card'),
  resultContent: requiredElement('result-content'),
  resultDelivery: requiredElement('result-delivery'),
  resultDuplicate: requiredElement('result-duplicate'),
  resultEmpty: requiredElement('result-empty'),
  resultNote: requiredElement('result-note'),
  resultRisk: requiredElement('result-risk'),
  resultRoute: requiredElement('result-route'),
  resultStatus: requiredElement('result-status'),
  resultSummary: requiredElement('result-summary'),
  reviewCount: requiredElement('review-count'),
  reviewList: requiredElement('review-list'),
  reviewListSection: requiredElement('review-list-section'),
  reuseEvent: requiredElement('reuse-event'),
  revokeButton: requiredElement('revoke-button'),
  scenarioList: requiredElement('scenario-list'),
  sendButton: requiredElement('send-button'),
  stateAccessMessage: requiredElement('state-access-message'),
  stateCounters: requiredElement('daily-event-count').parentElement?.parentElement,
  stateLists: requiredElement('state-lists'),
  accessBadge: requiredElement('access-badge'),
  toast: requiredElement('toast'),
});

const clientState = {
  actor: 'husband',
  busy: false,
  csrfToken: '',
  husbandRevoked: false,
  lastEventId: undefined,
  toastTimer: undefined,
};

function requiredElement(id) {
  const element = documentRef.getElementById(id);
  if (element === null) throw new Error(`Required demo element is missing: ${id}`);
  return element;
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringValue(value, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

function numericValue(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function arrayValue(value) {
  return Array.isArray(value) ? value : [];
}

function setText(element, value) {
  element.textContent = String(value);
}

function createElement(tagName, className, text) {
  const element = documentRef.createElement(tagName);
  if (className !== undefined) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

async function requestJson(path, options = {}) {
  const response = await globalThis.fetch(path, {
    credentials: 'same-origin',
    ...options,
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new DemoRequestError(response.status, 'invalid_response', '演示服务返回了无效响应。');
  }
  if (!response.ok) {
    const code = isRecord(payload) ? stringValue(payload.code, 'request_failed') : 'request_failed';
    const message = isRecord(payload)
      ? stringValue(payload.message, '合成演示请求失败。')
      : '合成演示请求失败。';
    throw new DemoRequestError(response.status, code, message);
  }
  if (!isRecord(payload)) {
    throw new DemoRequestError(response.status, 'invalid_response', '演示服务返回了无效响应。');
  }
  return payload;
}

class DemoRequestError extends Error {
  constructor(status, code, publicMessage) {
    super(publicMessage);
    this.name = 'DemoRequestError';
    this.status = status;
    this.code = code;
    this.publicMessage = publicMessage;
  }
}

async function openSession(actor) {
  const query = new globalThis.URLSearchParams({ actor });
  const payload = await requestJson(`/api/demo/session?${query.toString()}`);
  const csrfToken = stringValue(payload.csrfToken);
  if (csrfToken.length === 0 || !isRecord(payload.state)) {
    throw new DemoRequestError(500, 'invalid_session', '无法建立合成演示会话。');
  }
  clientState.csrfToken = csrfToken;
  clientState.actor = actor;
  renderDemoMetadata(payload.demo);
  renderState(payload.state);
}

async function postJson(path, body) {
  if (clientState.csrfToken.length === 0) {
    throw new DemoRequestError(401, 'demo_session_required', '请先重新连接合成演示会话。');
  }
  return await requestJson(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-demo-csrf': clientState.csrfToken,
    },
    body: JSON.stringify(body),
  });
}

function renderDemoMetadata(value) {
  if (!isRecord(value)) return;
  const notice = stringValue(value.notice, stringValue(value.warning));
  if (notice.length > 0) setText(elements.footerStatus, notice);
  const capabilities = arrayValue(value.capabilities);
  if (capabilities.length > 0) renderCapabilities(capabilities);
}

function renderCapabilities(capabilities) {
  elements.capabilityGrid.replaceChildren();
  for (const item of capabilities) {
    if (!isRecord(item)) continue;
    const label = stringValue(item.label, stringValue(item.id, '能力'));
    const detail = stringValue(item.detail, '尚无更多说明。');
    const enabled = item.enabled === true;
    const card = createElement(
      'article',
      enabled ? 'capability-card is-enabled' : 'capability-card',
    );
    const icon = createElement('span', undefined, label.slice(0, 1));
    icon.setAttribute('aria-hidden', 'true');
    const copy = createElement('div');
    copy.append(createElement('h3', undefined, label), createElement('p', undefined, detail));
    const badge = createElement('strong', undefined, enabled ? '合成演示可用' : '未开放');
    card.append(icon, copy, badge);
    elements.capabilityGrid.append(card);
  }
}

function renderState(value) {
  if (!isRecord(value)) return;
  const actor = isRecord(value.actor) ? value.actor : {};
  const actorId = normalizeActor(actor.id, clientState.actor);
  clientState.actor = actorId;
  renderActor(actorId, actor);
  renderHistory(arrayValue(value.history));
  renderFamily(value.family, value.access);
}

function normalizeActor(value, fallback) {
  return value === 'husband' || value === 'wife' || value === 'unbound' ? value : fallback;
}

function renderActor(actorId, actor) {
  const status = stringValue(actor.status, actorId === 'unbound' ? 'unbound' : 'active');
  const label = stringValue(actor.label, actorFallbacks[actorId].label);
  const roles = arrayValue(actor.roles)
    .map((role) => stringValue(role))
    .filter((role) => role.length > 0)
    .map((role) => roleLabels[role] ?? role);

  if (actorId === 'husband') clientState.husbandRevoked = status === 'revoked';

  for (const button of elements.actorPicker.querySelectorAll('[data-actor]')) {
    const selected = button.dataset.actor === actorId;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    if (button.dataset.actor === 'husband') {
      const revoked = clientState.husbandRevoked;
      button.classList.toggle('is-revoked', revoked);
      const stateLabel = button.querySelector('.actor-card__state');
      if (revoked && stateLabel !== null) stateLabel.textContent = '已撤权';
      if (!revoked && stateLabel !== null) stateLabel.textContent = '已绑定';
    }
  }

  const statusLabel = status === 'active' ? '已绑定' : status === 'revoked' ? '已撤权' : '未绑定';
  const roleSummary = roles.length > 0 ? roles.join(' · ') : '无家庭角色';
  setText(elements.actorDescription, `${label} · ${statusLabel} · ${roleSummary}`);
}

function renderHistory(history) {
  elements.chatFeed.replaceChildren();
  if (history.length === 0) {
    elements.emptyChat.hidden = false;
    elements.chatFeed.append(elements.emptyChat);
    return;
  }

  elements.emptyChat.hidden = true;
  for (const item of history) {
    if (!isRecord(item)) continue;
    const direction = item.direction === 'user' ? 'user' : 'assistant';
    const tone = stringValue(item.tone, 'normal');
    const text = stringValue(item.text);
    const emergency = direction === 'assistant' && text.trimStart().startsWith('现在做什么');
    const message = createElement(
      'article',
      `message message--${direction}${emergency ? ' message--emergency' : tone === 'safety' || tone === 'error' ? ' message--boundary' : ''}`,
    );
    if (emergency) message.setAttribute('role', 'alert');

    const avatar = createElement(
      'span',
      'message__avatar',
      direction === 'user' ? actorAvatar(clientState.actor) : '合',
    );
    avatar.setAttribute('aria-hidden', 'true');
    const content = createElement('div', 'message__content');
    const bubble = createElement('div', 'message__bubble');
    bubble.append(createElement('p', undefined, text));
    const meta = createElement('div', 'message__meta');
    const sender = direction === 'user' ? actorFallbacks[clientState.actor].label : '本地合成助手';
    meta.append(createElement('span', undefined, sender));
    if (emergency) meta.append(createElement('span', 'message__tag', '紧急安全分流'));
    if (!emergency && direction === 'assistant' && tone === 'safety') {
      meta.append(createElement('span', 'message__tag', '安全边界'));
    }
    if (direction === 'assistant' && tone === 'error') {
      meta.append(createElement('span', 'message__tag', '安全降级'));
    }
    content.append(bubble, meta);
    message.append(avatar, content);
    elements.chatFeed.append(message);
  }
  elements.chatFeed.scrollTop = elements.chatFeed.scrollHeight;
}

function actorAvatar(actor) {
  if (actor === 'husband') return '夫';
  if (actor === 'wife') return '妻';
  return '访';
}

function renderFamily(value, accessValue) {
  const family = isRecord(value) ? value : {};
  const access = isRecord(accessValue) ? accessValue : {};
  const counts = isRecord(family.counts) ? family.counts : {};
  const familyVisible = access.familyStateVisible === true;
  const reviewVisible = access.reviewQueueVisible === true;

  setText(elements.dailyEventCount, numericValue(counts.dailyEvents));
  setText(elements.reviewCount, numericValue(counts.reviewCandidates));
  setText(elements.inboundCount, numericValue(counts.inboundEvents));
  setText(elements.deliveryCount, numericValue(counts.outboundMessages));

  elements.accessBadge.classList.toggle('is-denied', !familyVisible);
  setText(elements.accessBadge, familyVisible ? '当前身份可查看' : '当前身份无权查看');
  elements.stateAccessMessage.hidden = familyVisible;
  elements.stateLists.hidden = !familyVisible;
  if (elements.stateCounters !== null && elements.stateCounters !== undefined) {
    elements.stateCounters.hidden = !familyVisible;
  }
  if (!familyVisible) return;

  renderDailyEvents(arrayValue(family.dailyEvents));
  renderReviewCandidates(arrayValue(family.reviewCandidates), reviewVisible);
}

function renderDailyEvents(events) {
  elements.dailyEventList.replaceChildren();
  if (events.length === 0) {
    elements.dailyEventList.append(createElement('li', 'record-list__empty', '暂无普通事件'));
    return;
  }
  for (const event of events) {
    if (!isRecord(event)) continue;
    const item = createElement('li');
    item.append(
      createElement('strong', undefined, stringValue(event.summary, '合成宝宝日常记录')),
      createElement('small', undefined, '普通事件 · 家庭共享 · 当前进程内存'),
    );
    elements.dailyEventList.append(item);
  }
}

function renderReviewCandidates(candidates, visible) {
  elements.reviewList.replaceChildren();
  if (!visible) {
    elements.reviewList.append(
      createElement('li', 'record-list__empty', '仅家庭主理人可查看待审候选内容'),
    );
    return;
  }
  if (candidates.length === 0) {
    elements.reviewList.append(createElement('li', 'record-list__empty', '暂无待审候选'));
    return;
  }
  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue;
    const item = createElement('li');
    item.append(
      createElement('strong', undefined, stringValue(candidate.summary, '合成待审候选')),
      createElement('small', undefined, '待家庭主理人确认 · 尚未生效'),
    );
    elements.reviewList.append(item);
  }
}

function renderResult(value) {
  if (!isRecord(value)) return;
  elements.resultEmpty.hidden = true;
  elements.resultContent.hidden = false;
  const route = stringValue(value.safetyRoute, 'continue');
  const duplicate = value.callbackDuplicate === true || value.processingDuplicate === true;
  const delivery = stringValue(value.deliveryOutcome, 'skipped');
  const alert = route === 'emergency' || route === 'urgent';
  const providerFailure = elements.providerMode.value === 'failure';

  setText(elements.resultRisk, riskLabels[value.riskLevel] ?? '未返回风险级别');
  setText(elements.resultRoute, routeLabels[route] ?? route);
  setText(elements.resultDuplicate, duplicate ? '重复回调 · 未重复处理' : '首次接收');
  setText(elements.resultDelivery, deliveryLabels[delivery] ?? 'Mock 状态未知');

  let summary = value.ok === true ? '合成请求处理完成' : '请求已安全拒绝';
  if (duplicate) summary = '重复请求已安全去重';
  if (route === 'emergency') summary = '已进入紧急安全分流';
  if (route === 'prohibited_capability') summary = '已拒绝禁止能力请求';
  if (route === 'health_disabled') summary = '普通健康回答保持关闭';
  if (route === 'conservative_fallback') summary = '已使用保守安全回退';
  if (providerFailure && route === 'continue' && !duplicate) summary = 'Provider 失败后已安全降级';
  setText(elements.resultSummary, summary);
  setText(
    elements.resultStatus,
    alert ? '需要立即关注' : duplicate ? '已去重' : providerFailure ? '已降级' : '已完成',
  );
  elements.resultStatus.classList.toggle('is-alert', alert);

  const dailyApplied = numericValue(value.appliedDailyEvents);
  const reviewsApplied = numericValue(value.appliedReviewCandidates);
  const modelCalls = numericValue(value.modelCalls);
  const notes = [
    `本次新增普通事件 ${dailyApplied} 条`,
    `新增待审候选 ${reviewsApplied} 条`,
    `本次本地结构化生成调用 ${modelCalls} 次`,
  ];
  if (route === 'emergency') notes.unshift('行动文本优先展示；安全模板仍待专家审核');
  if (providerFailure && route === 'continue' && !duplicate) {
    notes.unshift('未展示异常详情，未伪造回答或引用');
  }
  setText(elements.resultNote, `${notes.join('；')}。`);
}

function clearResult() {
  elements.resultEmpty.hidden = false;
  elements.resultContent.hidden = true;
  elements.resultStatus.classList.remove('is-alert');
}

async function submitMessage() {
  const text = elements.messageInput.value.trim();
  if (text.length === 0) {
    showToast('请输入一条合成测试文字。', true);
    elements.messageInput.focus();
    return;
  }
  const providerMode = elements.providerMode.value === 'failure' ? 'failure' : 'normal';
  const body = {
    actor: clientState.actor,
    text,
    providerMode,
  };
  if (elements.reuseEvent.checked) {
    if (clientState.lastEventId === undefined) {
      showToast('还没有可复用的 event ID，请先发送一条消息。', true);
      return;
    }
    body.eventId = clientState.lastEventId;
  }

  const payload = await postJson('/api/demo/messages', body);
  if (!isRecord(payload.result) || !isRecord(payload.state)) {
    throw new DemoRequestError(500, 'invalid_response', '消息响应缺少必要状态。');
  }
  clientState.lastEventId = stringValue(payload.result.eventId, clientState.lastEventId);
  renderState(payload.state);
  renderResult(payload.result);
  elements.messageInput.value = '';
  showToast(
    payload.result.callbackDuplicate === true
      ? '重复回调已去重，没有重复执行。'
      : '合成消息处理完成。',
  );
}

async function switchActor(actor) {
  await openSession(actor);
  clearResult();
}

async function resetDemo() {
  const payload = await postJson('/api/demo/reset', {});
  if (!isRecord(payload.state)) {
    throw new DemoRequestError(500, 'invalid_response', '重置响应缺少演示状态。');
  }
  clientState.lastEventId = undefined;
  clientState.husbandRevoked = false;
  elements.reuseEvent.checked = false;
  renderState(payload.state);
  clearResult();
  setText(elements.operationFeedback, '合成状态已清空，固定虚构身份已恢复。');
  showToast('合成演示已重置。');
}

async function revokeHusband() {
  const payload = await postJson('/api/demo/actors/husband/revoke', {});
  if (!isRecord(payload.state)) {
    throw new DemoRequestError(500, 'invalid_response', '撤权响应缺少演示状态。');
  }
  clientState.actor = 'husband';
  clientState.husbandRevoked = true;
  renderState(payload.state);
  clearResult();
  setText(elements.operationFeedback, '丈夫合成身份已撤权；重置演示后才会恢复。');
  showToast('丈夫合成身份已撤权。');
}

function clearConversationView() {
  elements.chatFeed.replaceChildren();
  elements.emptyChat.hidden = false;
  elements.chatFeed.append(elements.emptyChat);
  showToast('仅清空了当前页面视图，合成会话状态未删除。');
}

function selectScenario(scenarioId, button) {
  const scenario = scenarios[scenarioId];
  if (scenario === undefined) return;
  for (const scenarioButton of elements.scenarioList.querySelectorAll('[data-scenario]')) {
    scenarioButton.classList.toggle('is-selected', scenarioButton === button);
  }
  elements.messageInput.value = scenario.text;
  elements.providerMode.value = 'normal';
  renderProviderMode();
  if (clientState.actor !== scenario.actor) {
    void runBusy(async () => {
      await switchActor(scenario.actor);
      elements.messageInput.value = scenario.text;
      elements.messageInput.focus();
    });
    return;
  }
  elements.messageInput.focus();
}

function renderProviderMode() {
  const failure = elements.providerMode.value === 'failure';
  elements.modeBadge.classList.toggle('is-failure', failure);
  setText(elements.modeBadge, failure ? '模拟 Provider 失败' : '正常 Mock');
}

async function runBusy(operation) {
  if (clientState.busy) return;
  clientState.busy = true;
  setBusy(true);
  try {
    await operation();
    setConnectionReady();
  } catch (error) {
    handleError(error);
  } finally {
    clientState.busy = false;
    setBusy(false);
  }
}

function setBusy(busy) {
  for (const control of documentRef.querySelectorAll('button, textarea, select, input')) {
    control.disabled = busy;
  }
  elements.messageForm.setAttribute('aria-busy', busy ? 'true' : 'false');
  if (busy) {
    setText(elements.connectionState, '处理中');
    elements.connectionState.classList.remove('is-ready', 'is-error');
  }
}

function setConnectionReady() {
  setText(elements.connectionState, '本地已连接');
  elements.connectionState.classList.add('is-ready');
  elements.connectionState.classList.remove('is-error');
}

function handleError(error) {
  const requestError = error instanceof DemoRequestError ? error : undefined;
  const code = requestError?.code;
  let message = '合成演示暂时无法完成，请重试。';
  if (code === 'inbound_event_conflict') {
    message = '同一 event ID 不能配合不同身份、文字或 Provider 模式重复使用。';
  } else if (code === 'csrf_rejected' || code === 'demo_session_required') {
    message = '演示会话已失效，请刷新页面重新建立会话。';
  } else if (code === 'invalid_request') {
    message = '输入不符合合成演示边界，请检查文字与场景。';
  }
  setText(elements.operationFeedback, message);
  setText(elements.connectionState, '请求失败');
  elements.connectionState.classList.add('is-error');
  elements.connectionState.classList.remove('is-ready');
  showToast(message, true);
}

function showToast(message, error = false) {
  if (clientState.toastTimer !== undefined) globalThis.clearTimeout(clientState.toastTimer);
  setText(elements.toast, message);
  elements.toast.classList.toggle('is-error', error);
  elements.toast.hidden = false;
  clientState.toastTimer = globalThis.setTimeout(() => {
    elements.toast.hidden = true;
    clientState.toastTimer = undefined;
  }, 3_800);
}

function bindEvents() {
  elements.messageForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void runBusy(submitMessage);
  });
  elements.actorPicker.addEventListener('click', (event) => {
    const button = event.target.closest('[data-actor]');
    const actor = button?.dataset.actor;
    if (actor !== 'husband' && actor !== 'wife' && actor !== 'unbound') return;
    void runBusy(() => switchActor(actor));
  });
  elements.scenarioList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-scenario]');
    if (button === null) return;
    selectScenario(button.dataset.scenario, button);
  });
  elements.providerMode.addEventListener('change', renderProviderMode);
  elements.clearViewButton.addEventListener('click', clearConversationView);
  elements.resetButton.addEventListener('click', () => void runBusy(resetDemo));
  elements.revokeButton.addEventListener('click', () => void runBusy(revokeHusband));
}

async function initialize() {
  bindEvents();
  renderProviderMode();
  setBusy(true);
  try {
    await openSession('husband');
    clearResult();
    setConnectionReady();
  } catch (error) {
    handleError(error);
  } finally {
    clientState.busy = false;
    setBusy(false);
  }
}

void initialize();
