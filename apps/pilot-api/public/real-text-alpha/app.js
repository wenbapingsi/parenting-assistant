'use strict';

const documentRef = globalThis.document;
const SESSION_STORAGE_KEY = 'pa.local-real-text-alpha.session.v1';
const SESSION_STORAGE_PROBE_KEY = 'pa.local-real-text-alpha.storage-probe';
const PROOF_MIN_BYTES = 32;
const PROOF_MAX_BYTES = 2_048;
const TURN_MAX_LENGTH = 16_000;
const TURN_MAX_BODY_BYTES = 17 * 1_024;
const REQUEST_TIMEOUT_MS = 35_000;
const CSRF_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const PROVIDER_KEY_MAX_LENGTH = 4_096;
const PROVIDER_MODEL_MAX_LENGTH = 128;
const PROVIDER_WORKSPACE_MAX_LENGTH = 63;
const PROVIDER_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u;
const PROVIDER_WORKSPACE_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const CHILD_PROFILE_NICKNAME_MAX_BYTES = 64;
const CHILD_PROFILE_INTEREST_MAX_COUNT = 12;
const CHILD_PROFILE_INTEREST_MAX_BYTES = 80;
const CHILD_PROFILE_ROUTINE_MAX_BYTES = 2_000;
const CHILD_PROFILE_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/u;

const providerPresentations = Object.freeze({
  openai: Object.freeze({ label: 'OpenAI', mark: 'OA' }),
  minimax: Object.freeze({ label: 'MiniMax', mark: 'MM' }),
  qwen: Object.freeze({ label: 'Qwen', mark: 'QW' }),
  glm: Object.freeze({ label: 'GLM', mark: 'GL' }),
  kimi: Object.freeze({ label: 'Kimi', mark: 'KM' }),
});

const sourcePresentations = Object.freeze({
  provider: Object.freeze({
    label: '模型回复',
    className: 'reply-source--provider',
    runtime: '最近：模型回复',
  }),
  local_safety: Object.freeze({
    label: '本地安全回复',
    className: 'reply-source--safety',
    runtime: '最近：本地安全分流',
  }),
  local_policy: Object.freeze({
    label: '本地策略回复',
    className: 'reply-source--policy',
    runtime: '最近：本地策略处理',
  }),
  provider_fallback: Object.freeze({
    label: '本地回退',
    className: 'reply-source--fallback',
    runtime: '最近：provider 回退',
  }),
  stored_replay: Object.freeze({
    label: '幂等重放',
    className: 'reply-source--replay',
    runtime: '最近：已存回复重放',
  }),
  unknown: Object.freeze({
    label: '来源未确认',
    className: 'reply-source--unknown',
    runtime: '回复来源未确认',
  }),
});

const providerFailurePresentations = Object.freeze({
  provider_authentication_failed: Object.freeze({
    assistantMessage:
      '当前模型认证失败。本次本地回退已保存；原输入已保留，请由管理员更新 API Key 或确认模型权限后重新发送。',
    toast: '模型认证失败：请检查 API Key 和模型权限，然后重新发送。',
  }),
  provider_rate_limited: Object.freeze({
    assistantMessage:
      '当前模型被限流或账户额度不足。本次本地回退已保存；原输入已保留，请检查额度或稍后重新发送。',
    toast: '模型限流或额度不足：请检查账户额度或稍后重新发送。',
  }),
  provider_timeout: Object.freeze({
    assistantMessage: '当前模型响应超时。本次本地回退已保存；原输入已保留，请稍后重新发送。',
    toast: '模型响应超时：原输入已保留，请稍后重新发送。',
  }),
  provider_configuration_invalid: Object.freeze({
    assistantMessage:
      '当前模型配置无效。本次本地回退已保存；原输入已保留，请由管理员检查模型设置后重新发送。',
    toast: '模型配置无效：请检查供应商配置后重新发送。',
  }),
  provider_request_rejected: Object.freeze({
    assistantMessage:
      '模型供应商拒绝了本次请求。本次本地回退已保存；原输入已保留，请调整输入或确认模型可用性后重新发送。',
    toast: '供应商拒绝请求：请调整输入或检查模型可用性后重新发送。',
  }),
  provider_response_invalid: Object.freeze({
    assistantMessage:
      '模型返回的内容不符合当前结构要求，因此未被采用。本次本地回退已保存；原输入已保留，请重新发送，仍失败时可切换模型。',
    toast: '模型返回内容无效：请重新发送，仍失败时可切换模型。',
  }),
  provider_upstream_error: Object.freeze({
    assistantMessage:
      '模型供应商服务异常。本次本地回退已保存；原输入已保留，请稍后重新发送或切换模型。',
    toast: '供应商服务异常：请稍后重新发送或切换模型。',
  }),
  intent_mismatch: Object.freeze({
    assistantMessage:
      '模型回复与当前请求不匹配，因此未被采用。本次本地回退已保存；原输入已保留，请补充更具体的上下文后重新发送。',
    toast: '模型回复与请求不匹配：请补充更具体的上下文后重新发送。',
  }),
  post_safety_rejected: Object.freeze({
    assistantMessage:
      '模型回复未通过本地输出安全检查，因此未被采用。本次本地回退已保存；原输入已保留，请调整问题后重新发送。',
    toast: '模型回复未通过本地安全检查：请调整问题后重新发送。',
  }),
});

const genericProviderFallbackPresentation = Object.freeze({
  assistantMessage:
    '当前模型未能生成可采用的回答。本次本地回退已保存；原输入已保留，请稍后重新发送或切换模型。',
  toast: '模型回答未完成：原输入已保留，请重新发送或切换模型。',
});

const elements = Object.freeze({
  characterCount: requiredElement('character-count'),
  chatFeed: requiredElement('chat-feed'),
  childProfileAccessState: requiredElement('child-profile-access-state'),
  childProfileBirthDate: requiredElement('child-profile-birth-date'),
  childProfileConfirmedSummary: requiredElement('child-profile-confirmed-summary'),
  childProfileConfirmButton: requiredElement('child-profile-confirm-button'),
  childProfileDraftVersion: requiredElement('child-profile-draft-version'),
  childProfileForm: requiredElement('child-profile-form'),
  childProfileFormStatus: requiredElement('child-profile-form-status'),
  childProfileInterests: requiredElement('child-profile-interests'),
  childProfileNickname: requiredElement('child-profile-nickname'),
  childProfilePanelNote: requiredElement('child-profile-panel-note'),
  childProfileReloadButton: requiredElement('child-profile-reload-button'),
  childProfileRoutineCount: requiredElement('child-profile-routine-count'),
  childProfileRoutineNotes: requiredElement('child-profile-routine-notes'),
  childProfileSaveButton: requiredElement('child-profile-save-button'),
  childProfileSection: requiredElement('child-profile-section'),
  clearViewButton: requiredElement('clear-view-button'),
  connectionState: requiredElement('connection-state'),
  conversationGate: requiredElement('conversation-gate'),
  conversationGateAction: requiredElement('conversation-gate-action'),
  conversationGateDescription: requiredElement('conversation-gate-description'),
  conversationGateTitle: requiredElement('conversation-gate-title'),
  conversationDescription: requiredElement('conversation-description'),
  credentialState: requiredElement('credential-state'),
  emptyChat: requiredElement('empty-chat'),
  footerStatus: requiredElement('footer-status'),
  identitySummary: requiredElement('identity-summary'),
  lastSource: requiredElement('last-source'),
  loginButton: requiredElement('login-button'),
  loginMethods: requiredElement('login-methods'),
  logoutButton: requiredElement('logout-button'),
  logoutNote: requiredElement('logout-note'),
  memberAvatar: requiredElement('member-avatar'),
  memberLabel: requiredElement('member-label'),
  messageForm: requiredElement('message-form'),
  messageInput: requiredElement('message-input'),
  providerAccessState: requiredElement('provider-access-state'),
  providerGrid: requiredElement('provider-grid'),
  providerPanelNote: requiredElement('provider-panel-note'),
  providerSection: requiredElement('provider-section'),
  proofFile: requiredElement('proof-file'),
  proofForm: requiredElement('proof-form'),
  proofLoginDetails: requiredElement('proof-login-details'),
  providerState: requiredElement('provider-state'),
  quickLoginHusband: requiredElement('quick-login-husband'),
  quickLoginHusbandLabel: requiredElement('quick-login-husband-label'),
  quickLoginPanel: requiredElement('quick-login-panel'),
  quickLoginWife: requiredElement('quick-login-wife'),
  quickLoginWifeLabel: requiredElement('quick-login-wife-label'),
  refreshProvidersButton: requiredElement('refresh-providers-button'),
  replyState: requiredElement('reply-state'),
  selectedFile: requiredElement('selected-file'),
  sendButton: requiredElement('send-button'),
  sessionDescription: requiredElement('session-description'),
  sessionNote: requiredElement('session-note'),
  sessionTime: requiredElement('session-time'),
  toast: requiredElement('toast'),
});

const clientState = {
  authenticated: false,
  busy: false,
  childProfileBusy: false,
  childProfileCanConfirm: false,
  childProfileCanEdit: false,
  childProfileConflict: false,
  childProfileConfirmed: null,
  childProfileDraft: null,
  childProfileDirty: false,
  childProfileLoadState: 'idle',
  childProfileRequestGeneration: 0,
  childProfileVersion: 0,
  csrfToken: '',
  expiresAt: '',
  memberLabel: '已登录成员',
  quickLoginEnabled: false,
  providerBusy: false,
  providerCanManage: false,
  providerLoadState: 'idle',
  providerRequestGeneration: 0,
  providers: Object.freeze([]),
  retry: undefined,
  selectedProviderId: null,
  storageAvailable: false,
  timer: undefined,
  toastTimer: undefined,
};

class AlphaRequestError extends Error {
  constructor(status, code, publicMessage, networkFailure = false) {
    super(publicMessage);
    this.name = 'AlphaRequestError';
    this.status = status;
    this.code = code;
    this.publicMessage = publicMessage;
    this.networkFailure = networkFailure;
  }
}

function requiredElement(id) {
  const element = documentRef.getElementById(id);
  if (element === null) throw new Error(`Required Alpha Web element is missing: ${id}`);
  return element;
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringValue(value, fallback = '') {
  return typeof value === 'string' ? value : fallback;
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

function storageIsAvailable() {
  try {
    globalThis.sessionStorage.setItem(SESSION_STORAGE_PROBE_KEY, '1');
    globalThis.sessionStorage.removeItem(SESSION_STORAGE_PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

function validSession(value) {
  if (!isRecord(value)) return undefined;
  const csrfToken = stringValue(value.csrfToken);
  const expiresAt = stringValue(value.expiresAt);
  const memberLabel = safeMemberLabel(value.memberLabel);
  const expiryMs = Date.parse(expiresAt);
  if (!CSRF_PATTERN.test(csrfToken) || !Number.isFinite(expiryMs) || expiryMs <= Date.now()) {
    return undefined;
  }
  return Object.freeze({ csrfToken, expiresAt, memberLabel });
}

function safeMemberLabel(value) {
  if (typeof value !== 'string') return '已登录成员';
  const normalized = value.trim();
  return normalized.length >= 1 && normalized.length <= 80 ? normalized : '已登录成员';
}

function readStoredSession() {
  if (!clientState.storageAvailable) return undefined;
  try {
    const encoded = globalThis.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (encoded === null || encoded.length > 2_048) return undefined;
    return validSession(JSON.parse(encoded));
  } catch {
    return undefined;
  }
}

function persistSession(session) {
  if (!clientState.storageAvailable) return false;
  try {
    globalThis.sessionStorage.setItem(
      SESSION_STORAGE_KEY,
      JSON.stringify({
        csrfToken: session.csrfToken,
        expiresAt: session.expiresAt,
        memberLabel: session.memberLabel,
      }),
    );
    return true;
  } catch {
    return false;
  }
}

function clearStoredSession() {
  if (!clientState.storageAvailable) return;
  try {
    globalThis.sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // The in-memory session state is still cleared below.
  }
}

function sessionFromPayload(payload, fallbackLabel) {
  if (!isRecord(payload)) return undefined;
  return validSession({
    csrfToken: payload.csrfToken,
    expiresAt: payload.expiresAt,
    memberLabel:
      payload.memberLabel ?? payload.memberDisplayName ?? payload.actorLabel ?? fallbackLabel,
  });
}

function loginOptionsFromPayload(payload) {
  if (
    !isRecord(payload) ||
    typeof payload.quickLogin !== 'boolean' ||
    payload.proofLogin !== true
  ) {
    return undefined;
  }
  return Object.freeze({ quickLogin: payload.quickLogin });
}

function applyLoginOptions(quickLoginEnabled) {
  clientState.quickLoginEnabled = quickLoginEnabled;
  elements.quickLoginPanel.hidden = !quickLoginEnabled;
  elements.proofLoginDetails.open = !quickLoginEnabled;
  updateLoginMethodAvailability();
  updateConversationAvailability();
}

async function loadLoginOptions() {
  try {
    const payload = await requestJson('/pilot/v1/auth/login-options', { method: 'GET' });
    const options = loginOptionsFromPayload(payload);
    if (options === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '登录方式响应缺少必要字段。');
    }
    applyLoginOptions(options.quickLogin);
  } catch {
    // Older or temporarily unavailable services can still use the proof login path.
    applyLoginOptions(false);
  }
}

async function requestJson(path, options = {}) {
  const controller = new globalThis.AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response;
  try {
    response = await globalThis.fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...options,
      signal: controller.signal,
    });
  } catch {
    throw new AlphaRequestError(0, 'network_failure', '无法连接本地 Alpha 服务。', true);
  } finally {
    globalThis.clearTimeout(timeout);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new AlphaRequestError(response.status, 'invalid_response', '本地服务返回了无效响应。');
  }

  if (!response.ok) {
    const code = isRecord(payload) ? stringValue(payload.code, 'request_failed') : 'request_failed';
    throw new AlphaRequestError(response.status, code, errorMessage(response.status, code));
  }
  if (!isRecord(payload)) {
    throw new AlphaRequestError(response.status, 'invalid_response', '本地服务返回了无效响应。');
  }
  return payload;
}

function errorMessage(status, code) {
  if (code === 'provider_authentication_failed') return 'API Key 无效或没有调用该模型的权限。';
  if (code === 'provider_rate_limited') return '供应商限流或额度不足，请稍后重试或检查账户额度。';
  if (code === 'provider_timeout') return '供应商在限定时间内没有响应，请稍后重试。';
  if (code === 'provider_configuration_invalid')
    return '供应商配置无效，请检查 Key 和 Qwen Workspace ID。';
  if (code === 'provider_response_invalid') return '供应商返回内容不符合当前模型的结构化输出契约。';
  if (code === 'provider_upstream_error') return '供应商服务暂时不可用，请稍后重试。';
  if (status === 400) return '请求格式不正确，请检查输入后重试。';
  if (status === 401) return '会话无效或已过期，请重新登录。';
  if (status === 403) return '本地会话校验失败，请确认从固定 HTTPS 地址打开页面。';
  if (status === 404 && code === 'not_found') return '当前服务还不支持这项页面能力。';
  if (status === 409) return '请求状态冲突，请使用原请求重试。';
  if (status === 429) return '请求过于频繁，请稍后再试。';
  if (status === 502) return '模型供应商返回了无效响应。';
  if (status === 503) return 'Alpha 或模型服务暂时不可用。';
  if (status === 504) return '模型供应商响应超时。';
  return '请求失败，请检查本地服务状态。';
}

function postHeaders(csrfToken, idempotencyKey) {
  return {
    'content-type': 'application/json',
    ...(csrfToken.length > 0 ? { 'x-csrf-token': csrfToken } : {}),
    ...(idempotencyKey === undefined ? {} : { 'idempotency-key': idempotencyKey }),
  };
}

function currentUtcDateString(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function utf8ByteLength(value) {
  const encoded = new globalThis.TextEncoder().encode(value);
  try {
    return encoded.byteLength;
  } finally {
    encoded.fill(0);
  }
}

function hasDisallowedProfileControlCharacter(value, multiline = false) {
  return [...value].some((character) => {
    const point = character.codePointAt(0);
    if (multiline && point === 10) return false;
    return point !== undefined && (point <= 31 || point === 127);
  });
}

function validChildProfileBirthDate(value) {
  if (typeof value !== 'string') return false;
  const match = CHILD_PROFILE_DATE_PATTERN.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    value <= currentUtcDateString()
  );
}

function childProfileFromPayload(value) {
  if (!isRecord(value)) return undefined;
  const nickname = stringValue(value.nickname).trim();
  const birthDate = stringValue(value.birthDate);
  const routineNotes = stringValue(value.routineNotes).replaceAll('\r\n', '\n').trim();
  if (
    nickname.length < 1 ||
    utf8ByteLength(nickname) > CHILD_PROFILE_NICKNAME_MAX_BYTES ||
    hasDisallowedProfileControlCharacter(nickname) ||
    !validChildProfileBirthDate(birthDate) ||
    !Array.isArray(value.interests) ||
    value.interests.length > CHILD_PROFILE_INTEREST_MAX_COUNT ||
    utf8ByteLength(routineNotes) > CHILD_PROFILE_ROUTINE_MAX_BYTES ||
    hasDisallowedProfileControlCharacter(routineNotes, true)
  ) {
    return undefined;
  }

  const interests = [];
  const seenInterests = new Set();
  for (const rawInterest of value.interests) {
    const interest = stringValue(rawInterest).trim();
    if (
      interest.length < 1 ||
      utf8ByteLength(interest) > CHILD_PROFILE_INTEREST_MAX_BYTES ||
      hasDisallowedProfileControlCharacter(interest) ||
      seenInterests.has(interest)
    ) {
      return undefined;
    }
    interests.push(interest);
    seenInterests.add(interest);
  }

  return Object.freeze({
    nickname,
    birthDate,
    interests: Object.freeze(interests),
    routineNotes,
  });
}

function childProfileSnapshotFromPayload(value, expectedStatus) {
  if (!isRecord(value)) return undefined;
  const profile = childProfileFromPayload(value.profile);
  const updatedAt = stringValue(value.updatedAt);
  const confirmedAt = value.confirmedAt;
  if (
    !Number.isSafeInteger(value.version) ||
    value.version < 1 ||
    value.status !== expectedStatus ||
    profile === undefined ||
    !Number.isFinite(Date.parse(updatedAt)) ||
    (confirmedAt !== null &&
      (typeof confirmedAt !== 'string' || !Number.isFinite(Date.parse(confirmedAt)))) ||
    (expectedStatus === 'draft' && confirmedAt !== null)
  ) {
    return undefined;
  }
  return Object.freeze({
    version: value.version,
    status: expectedStatus,
    profile,
    updatedAt,
    confirmedAt,
  });
}

function childProfileStateFromPayload(payload) {
  if (
    !isRecord(payload) ||
    !Number.isSafeInteger(payload.version) ||
    payload.version < 0 ||
    typeof payload.canEdit !== 'boolean' ||
    typeof payload.canConfirm !== 'boolean'
  ) {
    return undefined;
  }

  const draft =
    payload.draft === null ? null : childProfileSnapshotFromPayload(payload.draft, 'draft');
  const confirmed =
    payload.confirmed === null
      ? null
      : childProfileSnapshotFromPayload(payload.confirmed, 'confirmed');
  if (
    draft === undefined ||
    confirmed === undefined ||
    (draft !== null && draft.version > payload.version) ||
    (confirmed !== null && confirmed.version > payload.version)
  ) {
    return undefined;
  }
  return Object.freeze({
    version: payload.version,
    canEdit: payload.canEdit,
    canConfirm: payload.canConfirm,
    draft,
    confirmed,
  });
}

function emptyChildProfile() {
  return Object.freeze({
    nickname: '',
    birthDate: '',
    interests: Object.freeze([]),
    routineNotes: '',
  });
}

function fillChildProfileForm(profile) {
  elements.childProfileNickname.value = profile.nickname;
  elements.childProfileBirthDate.value = profile.birthDate;
  elements.childProfileInterests.value = profile.interests.join('\n');
  elements.childProfileRoutineNotes.value = profile.routineNotes;
  updateChildProfileRoutineCount();
}

function renderChildProfileConfirmed(snapshot) {
  if (snapshot === null) {
    const empty = createElement('div', 'child-profile-empty');
    empty.append(
      createElement('strong', undefined, '还没有已确认资料'),
      createElement('span', undefined, '先保存草稿，再由妻子身份确认后启用。'),
    );
    elements.childProfileConfirmedSummary.replaceChildren(empty);
    return;
  }

  const meta = createElement('div', 'child-profile-confirmed__meta');
  meta.append(
    createElement('span', 'child-profile-version is-confirmed', `已启用 · v${snapshot.version}`),
    createElement(
      'time',
      undefined,
      snapshot.confirmedAt === null
        ? '确认时间未提供'
        : `确认于 ${formatProfileTimestamp(snapshot.confirmedAt)}`,
    ),
  );
  const facts = createElement('dl', 'child-profile-facts');
  appendChildProfileFact(facts, '昵称', snapshot.profile.nickname);
  appendChildProfileFact(facts, '出生日期', snapshot.profile.birthDate);
  appendChildProfileFact(
    facts,
    '兴趣与偏好',
    snapshot.profile.interests.length === 0 ? '未填写' : snapshot.profile.interests.join('、'),
  );
  appendChildProfileFact(
    facts,
    '作息备注',
    snapshot.profile.routineNotes.length === 0 ? '未填写' : snapshot.profile.routineNotes,
  );
  elements.childProfileConfirmedSummary.replaceChildren(meta, facts);
}

function appendChildProfileFact(list, label, value) {
  const row = createElement('div');
  row.append(createElement('dt', undefined, label), createElement('dd', undefined, value));
  list.append(row);
}

function formatProfileTimestamp(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function applyChildProfileState(state) {
  clientState.childProfileVersion = state.version;
  clientState.childProfileCanEdit = state.canEdit;
  clientState.childProfileCanConfirm = state.canConfirm;
  clientState.childProfileDraft = state.draft;
  clientState.childProfileConfirmed = state.confirmed;
  clientState.childProfileConflict = false;
  clientState.childProfileDirty = false;
  clientState.childProfileLoadState = 'ready';

  fillChildProfileForm(state.draft?.profile ?? state.confirmed?.profile ?? emptyChildProfile());
  renderChildProfileConfirmed(state.confirmed);
  setText(
    elements.childProfileDraftVersion,
    state.draft === null ? '没有待确认草稿' : `待确认 · v${state.draft.version}`,
  );
  elements.childProfileDraftVersion.className = `child-profile-version${
    state.draft === null ? '' : ' is-draft'
  }`;
  setText(
    elements.childProfileAccessState,
    state.canConfirm ? '妻子 · 可确认' : state.canEdit ? '可编辑草稿' : '当前为只读',
  );
  elements.childProfileAccessState.className = `connection-state${
    state.canEdit || state.canConfirm ? ' is-ready' : ''
  }`;

  if (state.draft !== null) {
    setText(
      elements.childProfileFormStatus,
      state.confirmed === null
        ? state.canConfirm
          ? '草稿已保存。确认后才会进入问答上下文。'
          : '草稿已保存；请切换到妻子身份完成确认。'
        : state.canConfirm
          ? `草稿 v${state.draft.version} 尚未确认；问答仍使用已确认的 v${state.confirmed.version}。`
          : `草稿 v${state.draft.version} 尚未确认；请切换到妻子身份确认。`,
    );
  } else if (state.confirmed !== null) {
    setText(
      elements.childProfileFormStatus,
      `当前 v${state.confirmed.version} 已启用。修改后保存会形成新的待确认草稿。`,
    );
  } else {
    setText(elements.childProfileFormStatus, '填写基本资料并保存为草稿；保存不会立即影响问答。');
  }
  setText(
    elements.childProfilePanelNote,
    state.canConfirm
      ? '当前身份可以编辑草稿并完成确认。确认是资料进入后续问答上下文的明确边界。'
      : state.canEdit
        ? '当前身份可以编辑草稿，但需要由妻子身份确认后才会启用。'
        : '当前身份只能查看资料状态。',
  );
  updateChildProfileControlAvailability();
}

function renderChildProfileUnavailable(title, description) {
  const empty = createElement('div', 'child-profile-empty');
  empty.append(
    createElement('strong', undefined, title),
    createElement('span', undefined, description),
  );
  elements.childProfileConfirmedSummary.replaceChildren(empty);
}

function clearChildProfile() {
  clientState.childProfileRequestGeneration += 1;
  clientState.childProfileBusy = false;
  clientState.childProfileCanConfirm = false;
  clientState.childProfileCanEdit = false;
  clientState.childProfileConflict = false;
  clientState.childProfileConfirmed = null;
  clientState.childProfileDraft = null;
  clientState.childProfileDirty = false;
  clientState.childProfileLoadState = 'idle';
  clientState.childProfileVersion = 0;
  elements.childProfileSection.setAttribute('aria-busy', 'false');
  fillChildProfileForm(emptyChildProfile());
  setText(elements.childProfileDraftVersion, '尚未载入');
  elements.childProfileDraftVersion.className = 'child-profile-version';
  setText(elements.childProfileAccessState, '等待登录');
  elements.childProfileAccessState.className = 'connection-state';
  setText(elements.childProfilePanelNote, '登录后，页面会读取当前草稿与已经确认的资料版本。');
  setText(elements.childProfileFormStatus, '登录后可以编辑资料草稿。');
  setText(elements.childProfileSaveButton, '保存草稿');
  setText(elements.childProfileConfirmButton, '妻子确认并启用');
  renderChildProfileUnavailable('尚未读取资料', '登录后会显示当前已确认版本。');
  updateChildProfileControlAvailability();
}

function updateChildProfileControlAvailability() {
  const ready =
    clientState.authenticated &&
    clientState.childProfileLoadState === 'ready' &&
    !clientState.childProfileConflict;
  const editingDisabled =
    !ready || !clientState.childProfileCanEdit || clientState.childProfileBusy || clientState.busy;
  for (const control of [
    elements.childProfileNickname,
    elements.childProfileBirthDate,
    elements.childProfileInterests,
    elements.childProfileRoutineNotes,
  ]) {
    control.disabled = editingDisabled;
  }
  elements.childProfileSaveButton.disabled = editingDisabled;
  elements.childProfileConfirmButton.disabled =
    !ready ||
    !clientState.childProfileCanConfirm ||
    clientState.childProfileDraft === null ||
    clientState.childProfileDirty ||
    clientState.childProfileBusy ||
    clientState.busy;
  elements.childProfileReloadButton.disabled =
    !clientState.authenticated || clientState.childProfileBusy || clientState.busy;
}

async function loadChildProfile(announce = false) {
  if (!clientState.authenticated || clientState.childProfileBusy) return;
  const generation = ++clientState.childProfileRequestGeneration;
  clientState.childProfileBusy = true;
  clientState.childProfileLoadState = 'loading';
  clientState.childProfileConflict = false;
  elements.childProfileSection.setAttribute('aria-busy', 'true');
  setText(elements.childProfileAccessState, '正在读取资料');
  elements.childProfileAccessState.className = 'connection-state';
  setText(elements.childProfileFormStatus, '正在读取资料草稿与确认版本…');
  updateChildProfileControlAvailability();
  try {
    const payload = await requestJson('/pilot/v1/child-profile', { method: 'GET' });
    if (!clientState.authenticated || generation !== clientState.childProfileRequestGeneration)
      return;
    const state = childProfileStateFromPayload(payload);
    if (state === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '宝宝资料响应缺少必要字段。');
    }
    applyChildProfileState(state);
    if (announce) showToast('宝宝资料已重新载入。');
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.childProfileRequestGeneration)
      return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
      return;
    }
    clientState.childProfileLoadState = 'error';
    clientState.childProfileCanEdit = false;
    clientState.childProfileCanConfirm = false;
    setText(elements.childProfileAccessState, '资料读取失败');
    elements.childProfileAccessState.className = 'connection-state is-error';
    setText(elements.childProfileFormStatus, `${normalized.publicMessage} 请重新载入。`);
    renderChildProfileUnavailable('无法读取已确认资料', normalized.publicMessage);
    if (announce) showToast(normalized.publicMessage, true);
  } finally {
    if (generation === clientState.childProfileRequestGeneration) {
      clientState.childProfileBusy = false;
      elements.childProfileSection.setAttribute('aria-busy', 'false');
      updateChildProfileControlAvailability();
    }
  }
}

function childProfileFromForm() {
  const nickname = elements.childProfileNickname.value.trim();
  const birthDate = elements.childProfileBirthDate.value;
  const interests = [
    ...new Set(
      elements.childProfileInterests.value
        .split(/[,，\n]+/u)
        .map((value) => value.trim())
        .filter((value) => value.length > 0),
    ),
  ];
  const routineNotes = elements.childProfileRoutineNotes.value
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .trim();

  if (
    nickname.length < 1 ||
    utf8ByteLength(nickname) > CHILD_PROFILE_NICKNAME_MAX_BYTES ||
    hasDisallowedProfileControlCharacter(nickname)
  ) {
    return Object.freeze({ error: '请填写 UTF-8 编码后不超过 64 字节的宝宝昵称。' });
  }
  if (!validChildProfileBirthDate(birthDate)) {
    return Object.freeze({ error: '请选择有效且不晚于今天的出生日期。' });
  }
  if (
    interests.length > CHILD_PROFILE_INTEREST_MAX_COUNT ||
    interests.some(
      (interest) =>
        utf8ByteLength(interest) > CHILD_PROFILE_INTEREST_MAX_BYTES ||
        hasDisallowedProfileControlCharacter(interest),
    )
  ) {
    return Object.freeze({ error: '兴趣最多 12 项，每项 UTF-8 编码后最多 80 字节。' });
  }
  if (
    utf8ByteLength(routineNotes) > CHILD_PROFILE_ROUTINE_MAX_BYTES ||
    hasDisallowedProfileControlCharacter(routineNotes, true)
  ) {
    return Object.freeze({ error: '作息备注 UTF-8 编码后不能超过 2000 字节。' });
  }
  return Object.freeze({
    profile: Object.freeze({ nickname, birthDate, interests, routineNotes }),
  });
}

function markChildProfileConflict() {
  clientState.childProfileConflict = true;
  clientState.childProfileLoadState = 'conflict';
  setText(elements.childProfileAccessState, '版本有冲突');
  elements.childProfileAccessState.className = 'connection-state is-error';
  setText(
    elements.childProfileFormStatus,
    '资料已被另一会话更新。当前输入仍保留在表单中；点击“重新载入”会用服务器版本替换它。',
  );
  updateChildProfileControlAvailability();
}

async function handleChildProfileSave(event) {
  event.preventDefault();
  if (
    clientState.childProfileBusy ||
    !clientState.authenticated ||
    !clientState.childProfileCanEdit ||
    clientState.childProfileLoadState !== 'ready'
  ) {
    return;
  }
  const formValue = childProfileFromForm();
  if (formValue.profile === undefined) {
    setText(elements.childProfileFormStatus, formValue.error);
    showToast(formValue.error, true);
    return;
  }

  const generation = ++clientState.childProfileRequestGeneration;
  clientState.childProfileBusy = true;
  elements.childProfileSection.setAttribute('aria-busy', 'true');
  setText(elements.childProfileSaveButton, '正在保存…');
  setText(elements.childProfileFormStatus, '正在加密保存资料草稿…');
  updateChildProfileControlAvailability();
  try {
    const payload = await requestJson('/pilot/v1/child-profile/draft', {
      method: 'PUT',
      headers: postHeaders(clientState.csrfToken, undefined),
      body: JSON.stringify({
        expectedVersion: clientState.childProfileVersion,
        profile: formValue.profile,
      }),
    });
    if (!clientState.authenticated || generation !== clientState.childProfileRequestGeneration)
      return;
    const state = childProfileStateFromPayload(payload);
    if (state === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '保存响应缺少有效宝宝资料状态。');
    }
    applyChildProfileState(state);
    showToast(`宝宝资料草稿 v${state.draft?.version ?? state.version} 已保存。`);
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.childProfileRequestGeneration)
      return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
    } else if (normalized.status === 409) {
      markChildProfileConflict();
      showToast('资料版本有冲突；当前输入已保留，请重新载入后核对。', true);
    } else {
      setText(elements.childProfileFormStatus, `${normalized.publicMessage} 当前输入仍保留。`);
      showToast(normalized.publicMessage, true);
    }
  } finally {
    if (generation === clientState.childProfileRequestGeneration) {
      clientState.childProfileBusy = false;
      elements.childProfileSection.setAttribute('aria-busy', 'false');
      setText(elements.childProfileSaveButton, '保存草稿');
      updateChildProfileControlAvailability();
    }
  }
}

async function handleChildProfileConfirm() {
  if (
    clientState.childProfileBusy ||
    !clientState.authenticated ||
    !clientState.childProfileCanConfirm ||
    clientState.childProfileDraft === null ||
    clientState.childProfileLoadState !== 'ready'
  ) {
    return;
  }

  const generation = ++clientState.childProfileRequestGeneration;
  clientState.childProfileBusy = true;
  elements.childProfileSection.setAttribute('aria-busy', 'true');
  setText(elements.childProfileConfirmButton, '正在确认…');
  setText(elements.childProfileFormStatus, '正在确认资料；完成后将用于后续问答。');
  updateChildProfileControlAvailability();
  try {
    const payload = await requestJson('/pilot/v1/child-profile/confirm', {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken, undefined),
      body: JSON.stringify({ expectedVersion: clientState.childProfileVersion }),
    });
    if (!clientState.authenticated || generation !== clientState.childProfileRequestGeneration)
      return;
    const state = childProfileStateFromPayload(payload);
    if (state === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '确认响应缺少有效宝宝资料状态。');
    }
    applyChildProfileState(state);
    showToast(`宝宝资料 v${state.confirmed?.version ?? state.version} 已确认并启用。`);
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.childProfileRequestGeneration)
      return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
    } else if (normalized.status === 409) {
      markChildProfileConflict();
      showToast('待确认版本已经变化；请重新载入后核对。', true);
    } else {
      setText(elements.childProfileFormStatus, normalized.publicMessage);
      showToast(normalized.publicMessage, true);
    }
  } finally {
    if (generation === clientState.childProfileRequestGeneration) {
      clientState.childProfileBusy = false;
      elements.childProfileSection.setAttribute('aria-busy', 'false');
      setText(elements.childProfileConfirmButton, '妻子确认并启用');
      updateChildProfileControlAvailability();
    }
  }
}

function markChildProfileDirty() {
  updateChildProfileRoutineCount();
  if (
    !clientState.authenticated ||
    clientState.childProfileLoadState !== 'ready' ||
    clientState.childProfileBusy
  ) {
    return;
  }
  clientState.childProfileDirty = true;
  setText(
    elements.childProfileFormStatus,
    '表单有尚未保存的修改；只有保存后的草稿才能由妻子确认。',
  );
  updateChildProfileControlAvailability();
}

function updateChildProfileRoutineCount() {
  setText(
    elements.childProfileRoutineCount,
    `${utf8ByteLength(elements.childProfileRoutineNotes.value)} / ${CHILD_PROFILE_ROUTINE_MAX_BYTES} 字节`,
  );
  elements.childProfileRoutineCount.className =
    utf8ByteLength(elements.childProfileRoutineNotes.value) > CHILD_PROFILE_ROUTINE_MAX_BYTES
      ? 'is-over-limit'
      : '';
}

function safeProviderText(value, maximumLength) {
  if (typeof value !== 'string') return '';
  const normalized = value.trim();
  return normalized.length >= 1 &&
    normalized.length <= maximumLength &&
    !hasAsciiControlCharacter(normalized)
    ? normalized
    : '';
}

function providerSettingsFromPayload(payload) {
  if (
    !isRecord(payload) ||
    typeof payload.canManage !== 'boolean' ||
    payload.persistence !== 'local_private_file' ||
    !Array.isArray(payload.providers) ||
    payload.providers.length !== 5
  ) {
    return undefined;
  }

  const selectedProvider =
    payload.selectedProvider === null ||
    PROVIDER_ID_PATTERN.test(stringValue(payload.selectedProvider))
      ? payload.selectedProvider
      : undefined;
  if (selectedProvider === undefined) return undefined;

  const identifiers = new Set();
  const providers = [];
  for (const value of payload.providers) {
    if (!isRecord(value)) return undefined;
    const id = stringValue(value.id);
    const fallback = providerPresentations[id];
    const label = safeProviderText(value.label, 80) || fallback?.label || id;
    const model = safeProviderText(value.model, PROVIDER_MODEL_MAX_LENGTH);
    const defaultModel = safeProviderText(value.defaultModel, PROVIDER_MODEL_MAX_LENGTH);
    const retention =
      value.retention === null || value.retention === 'none' || value.retention === 'contractual'
        ? value.retention
        : undefined;
    const workspaceId =
      value.workspaceId === null
        ? null
        : safeProviderText(value.workspaceId, PROVIDER_WORKSPACE_MAX_LENGTH);
    if (
      !PROVIDER_ID_PATTERN.test(id) ||
      identifiers.has(id) ||
      label.length < 1 ||
      typeof value.configured !== 'boolean' ||
      typeof value.selected !== 'boolean' ||
      typeof value.modelEditable !== 'boolean' ||
      typeof value.workspaceRequired !== 'boolean' ||
      retention === undefined ||
      workspaceId === '' ||
      (value.configured && retention === null) ||
      (!value.configured && (retention !== null || workspaceId !== null)) ||
      (!value.workspaceRequired && workspaceId !== null) ||
      defaultModel.length < 1
    ) {
      return undefined;
    }
    identifiers.add(id);
    providers.push(
      Object.freeze({
        id,
        label,
        configured: value.configured,
        selected: value.selected,
        model,
        defaultModel,
        modelEditable: value.modelEditable,
        workspaceRequired: value.workspaceRequired,
        retention,
        workspaceId,
      }),
    );
  }
  if (Object.keys(providerPresentations).some((id) => !identifiers.has(id))) return undefined;

  if (selectedProvider !== null) {
    const selected = providers.find((provider) => provider.id === selectedProvider);
    if (selected === undefined || !selected.configured || !selected.selected) return undefined;
  }
  if (
    providers.some(
      (provider) =>
        provider.selected !== (selectedProvider !== null && provider.id === selectedProvider),
    )
  ) {
    return undefined;
  }

  return Object.freeze({
    selectedProvider,
    canManage: payload.canManage,
    providers: Object.freeze(providers),
  });
}

function providerPresentation(provider) {
  const fallback = providerPresentations[provider.id];
  return Object.freeze({
    label: provider.label || fallback?.label || provider.id,
    mark: fallback?.mark || provider.label.slice(0, 2).toUpperCase(),
  });
}

function selectedProvider() {
  if (clientState.selectedProviderId === null) return undefined;
  return clientState.providers.find((provider) => provider.id === clientState.selectedProviderId);
}

function createProviderField(labelText, input, wide = false) {
  const label = createElement('label', `provider-field${wide ? ' provider-field--wide' : ''}`);
  label.append(createElement('span', undefined, labelText), input);
  return label;
}

function markBaseDisabled(control) {
  control.dataset.baseDisabled = String(control.disabled);
  return control;
}

function renderProviderEmpty(title, description) {
  const empty = createElement('div', 'provider-empty');
  empty.append(
    createElement('strong', undefined, title),
    createElement('span', undefined, description),
  );
  elements.providerGrid.replaceChildren(empty);
}

function renderProviderSettings() {
  const cards = clientState.providers.map((provider) => createProviderCard(provider));
  elements.providerGrid.replaceChildren(...cards);
  elements.providerGrid.setAttribute('aria-busy', 'false');
}

function createProviderCard(provider) {
  const presentation = providerPresentation(provider);
  const card = createElement('article', `provider-card${provider.selected ? ' is-selected' : ''}`);
  card.dataset.providerId = provider.id;

  const header = createElement('div', 'provider-card__header');
  const identity = createElement('div', 'provider-card__identity');
  const identityCopy = createElement('div');
  identityCopy.append(
    createElement('strong', undefined, presentation.label),
    createElement(
      'small',
      undefined,
      `默认模型：${provider.defaultModel}${provider.workspaceRequired ? ' · 支持可选 Workspace ID' : ''}`,
    ),
  );
  identity.append(createElement('span', 'provider-card__mark', presentation.mark), identityCopy);
  const badges = createElement('div', 'provider-card__badges');
  badges.append(
    createElement(
      'span',
      `provider-badge${provider.configured ? ' provider-badge--configured' : ''}`,
      provider.configured ? '已配置' : '未配置',
    ),
  );
  if (provider.selected) {
    badges.append(createElement('span', 'provider-badge provider-badge--selected', '当前使用'));
  }
  header.append(identity, badges);

  const form = createElement('form', 'provider-form');
  form.dataset.providerId = provider.id;
  form.noValidate = true;

  const keyInput = documentRef.createElement('input');
  keyInput.type = 'password';
  keyInput.name = 'apiKey';
  keyInput.autocomplete = 'new-password';
  keyInput.spellcheck = false;
  keyInput.maxLength = PROVIDER_KEY_MAX_LENGTH;
  keyInput.required = true;
  keyInput.disabled = !clientState.providerCanManage;
  keyInput.placeholder = provider.configured ? '输入新 Key 以更新' : '输入供应商 API Key';
  keyInput.setAttribute('aria-label', `${presentation.label} API Key`);

  const modelInput = documentRef.createElement('input');
  modelInput.type = 'text';
  modelInput.name = 'model';
  modelInput.autocomplete = 'off';
  modelInput.spellcheck = false;
  modelInput.maxLength = PROVIDER_MODEL_MAX_LENGTH;
  modelInput.required = true;
  modelInput.disabled = !clientState.providerCanManage || !provider.modelEditable;
  modelInput.value = provider.model || provider.defaultModel;

  const retentionSelect = documentRef.createElement('select');
  retentionSelect.name = 'retention';
  retentionSelect.disabled = !clientState.providerCanManage;
  retentionSelect.append(
    createElement('option', undefined, '不保留（none）'),
    createElement('option', undefined, '按合同约定（contractual）'),
  );
  retentionSelect.options[0].value = 'none';
  retentionSelect.options[1].value = 'contractual';
  retentionSelect.value = provider.retention ?? 'none';

  form.append(
    createProviderField('API Key（保存后立即清空）', keyInput, true),
    createProviderField(provider.modelEditable ? '模型名称' : '模型名称（固定）', modelInput),
    createProviderField('本次保存的数据保留声明', retentionSelect),
  );

  if (provider.workspaceRequired) {
    const workspaceInput = documentRef.createElement('input');
    workspaceInput.type = 'text';
    workspaceInput.name = 'workspaceId';
    workspaceInput.autocomplete = 'off';
    workspaceInput.spellcheck = false;
    workspaceInput.maxLength = PROVIDER_WORKSPACE_MAX_LENGTH;
    workspaceInput.disabled = !clientState.providerCanManage;
    workspaceInput.placeholder = '可选；留空使用 DashScope 公共兼容 endpoint';
    workspaceInput.value = provider.workspaceId ?? '';
    form.append(createProviderField('Workspace ID（可选）', workspaceInput, true));
  }

  const confirmation = createElement('label', 'provider-confirmation');
  const approvalInput = documentRef.createElement('input');
  approvalInput.type = 'checkbox';
  approvalInput.name = 'approvedForFamilyData';
  approvalInput.required = true;
  approvalInput.disabled = !clientState.providerCanManage;
  confirmation.append(
    approvalInput,
    createElement('span', undefined, '我已确认该供应商、账号区域及保留策略获准处理家庭数据。'),
  );
  form.append(confirmation);

  const buttons = createElement('div', 'provider-card__buttons');
  const saveButton = createElement('button', 'primary-button', '保存配置');
  saveButton.type = 'submit';
  saveButton.disabled = !clientState.providerCanManage;

  const selectButton = createElement(
    'button',
    `secondary-button provider-select-button${provider.selected ? ' is-selected' : ''}`,
    provider.selected ? '正在使用' : '设为当前模型',
  );
  selectButton.type = 'button';
  selectButton.disabled =
    !clientState.providerCanManage || !provider.configured || provider.selected;
  selectButton.addEventListener('click', () => handleProviderSelection(provider.id, selectButton));

  const testButton = createElement('button', 'secondary-button', '合成连接测试');
  testButton.type = 'button';
  testButton.disabled = !clientState.providerCanManage || !provider.configured;
  testButton.addEventListener('click', () => handleProviderTest(provider.id, testButton));
  buttons.append(saveButton, selectButton, testButton);
  form.append(buttons);

  const testResult = createElement('p', 'provider-test-result', '尚未执行连接测试。');
  testResult.dataset.providerResult = provider.id;
  form.append(testResult);

  if (!clientState.providerCanManage) {
    form.append(
      createElement(
        'p',
        'provider-readonly-note',
        '当前成员只有查看权限；请由本地管理员保存、选择或测试供应商。',
      ),
    );
  }

  for (const control of form.querySelectorAll('button, input, select')) markBaseDisabled(control);
  form.addEventListener('submit', handleProviderSave);
  card.append(header, form);
  return card;
}

function providerResultElement(providerId) {
  return [...elements.providerGrid.querySelectorAll('[data-provider-result]')].find(
    (element) => element.dataset.providerResult === providerId,
  );
}

function setProviderResult(providerId, message, state = 'idle') {
  const result = providerResultElement(providerId);
  if (result === undefined) return;
  setText(result, message);
  result.className = `provider-test-result${state === 'success' ? ' is-success' : ''}${
    state === 'error' ? ' is-error' : ''
  }`;
}

function updateProviderControlAvailability() {
  elements.refreshProvidersButton.disabled =
    clientState.providerBusy || clientState.busy || !clientState.authenticated;
  for (const control of elements.providerGrid.querySelectorAll('button, input, select')) {
    control.disabled =
      clientState.providerBusy || clientState.busy || control.dataset.baseDisabled === 'true';
  }
}

function setProviderControlsBusy(busy, activeButton, busyLabel) {
  clientState.providerBusy = busy;
  elements.providerSection.setAttribute('aria-busy', String(busy));
  elements.providerGrid.setAttribute('aria-busy', String(busy));
  updateProviderControlAvailability();
  updateConversationAvailability();
  if (activeButton !== undefined) {
    if (activeButton.dataset.idleLabel === undefined) {
      activeButton.dataset.idleLabel = activeButton.textContent ?? '';
    }
    setText(activeButton, busy ? busyLabel : activeButton.dataset.idleLabel);
  }
}

function applyProviderSettings(settings) {
  clientState.providerCanManage = settings.canManage;
  clientState.providerLoadState = 'ready';
  clientState.providers = settings.providers;
  clientState.selectedProviderId = settings.selectedProvider;
  renderProviderSettings();
  setText(elements.providerAccessState, settings.canManage ? '管理员可编辑' : '当前为只读');
  elements.providerAccessState.className = `connection-state${settings.canManage ? ' is-ready' : ''}`;
  setText(
    elements.providerPanelNote,
    settings.canManage
      ? '配置保存在后端本地私有文件中。已保存的 Key 永远不会返回页面；更新配置时需要重新输入。'
      : '配置保存在后端本地私有文件中。当前成员可以查看状态，但不能保存、选择或发起连接测试。',
  );
  updateProviderSelectionDisplay();
}

function updateProviderSelectionDisplay() {
  const provider = selectedProvider();
  if (!clientState.authenticated) {
    setText(elements.providerState, '当前模型：等待登录');
  } else if (provider === undefined) {
    setText(elements.providerState, '当前模型：未选择');
  } else {
    const presentation = providerPresentation(provider);
    setText(
      elements.providerState,
      `当前模型：${presentation.label} · ${provider.model || provider.defaultModel}`,
    );
  }
  updateConversationAvailability();
}

function updateConversationAvailability() {
  const provider = selectedProvider();
  const ready = clientState.authenticated && provider !== undefined && !clientState.providerBusy;
  elements.messageInput.disabled = !ready || clientState.busy;
  elements.sendButton.disabled = !ready || clientState.busy;
  elements.messageForm.setAttribute(
    'aria-busy',
    String(clientState.busy || clientState.providerBusy),
  );
  updateConversationGate(provider);
  if (!clientState.authenticated) {
    setText(elements.conversationDescription, '登录并选择模型供应商后可连续提问');
    elements.messageInput.placeholder = '登录后输入一条文字消息';
  } else if (provider === undefined) {
    setText(
      elements.conversationDescription,
      `${clientState.memberLabel} · 请先配置并选择模型供应商`,
    );
    elements.messageInput.placeholder = '请先在下方“模型设置”中选择供应商';
  } else {
    const presentation = providerPresentation(provider);
    setText(
      elements.conversationDescription,
      `${clientState.memberLabel} · ${presentation.label} / ${provider.model || provider.defaultModel}`,
    );
    elements.messageInput.placeholder = '输入一条文字消息';
  }
  if (elements.chatFeed.contains(elements.emptyChat)) {
    setText(
      elements.emptyChat.querySelector('h3'),
      !clientState.authenticated
        ? clientState.quickLoginEnabled
          ? '先选择本地身份登录'
          : '先用成员 proof 登录'
        : provider === undefined
          ? '先配置并选择模型供应商'
          : '可以开始测试',
    );
    setText(
      elements.emptyChat.querySelector('p'),
      !clientState.authenticated
        ? '会话建立后，这里会显示当前标签页产生的消息。'
        : provider === undefined
          ? '对话暂时禁用；请在下方模型设置中完成配置和选择。'
          : '先发送一条不含隐私的普通问题，并检查回复下方显示的处理来源。',
    );
  }
}

function updateConversationGate(provider) {
  delete elements.conversationGateAction.dataset.action;
  delete elements.conversationGateAction.dataset.providerId;
  elements.conversationGateAction.hidden = true;
  elements.conversationGateAction.disabled = true;

  if (provider !== undefined) {
    elements.conversationGate.hidden = true;
    return;
  }

  elements.conversationGate.hidden = false;
  if (!clientState.authenticated) {
    setConversationGateCopy('登录后选择模型', '建立本地会话后，页面会读取已配置的模型供应商。');
    return;
  }
  if (clientState.providerBusy || clientState.providerLoadState === 'loading') {
    setConversationGateCopy('正在读取模型配置…', '读取完成后，页面会显示下一步操作。');
    return;
  }
  if (clientState.providerLoadState === 'error') {
    setConversationGateCopy('模型设置读取失败', '重新读取配置；API Key 不会返回浏览器。');
    showConversationGateAction('重新读取模型设置', 'refresh');
    return;
  }
  if (clientState.providerLoadState !== 'ready') {
    setConversationGateCopy('正在准备模型设置…', '页面即将读取已配置的模型供应商。');
    return;
  }

  const configuredProviders = clientState.providers.filter(({ configured }) => configured);
  if (!clientState.providerCanManage) {
    setConversationGateCopy(
      '等待管理员选择模型',
      configuredProviders.length === 0
        ? '当前没有可用模型；请由丈夫管理员完成配置并选择后再开始对话。'
        : '模型已配置，但当前身份没有选择权限；请由丈夫管理员设为当前模型。',
    );
    return;
  }
  if (configuredProviders.length === 0) {
    setConversationGateCopy(
      '尚未配置模型供应商',
      '先在模型设置中保存一个 API Key，再明确选择本次对话使用的模型。',
    );
    showConversationGateAction('前往模型设置', 'scroll');
    return;
  }
  if (configuredProviders.length === 1) {
    const configuredProvider = configuredProviders[0];
    const presentation = providerPresentation(configuredProvider);
    setConversationGateCopy(
      '模型已配置，等待选择',
      `确认后会将 ${presentation.label} 设为当前模型；不会重新发送或显示 API Key。`,
    );
    showConversationGateAction(
      `使用 ${presentation.label} 开始对话`,
      'select',
      configuredProvider.id,
    );
    return;
  }
  setConversationGateCopy(
    '请选择本次对话使用的模型',
    `已有 ${configuredProviders.length} 个供应商完成配置，请在模型设置中明确选择一个。`,
  );
  showConversationGateAction('前往选择模型', 'scroll');
}

function setConversationGateCopy(title, description) {
  setText(elements.conversationGateTitle, title);
  setText(elements.conversationGateDescription, description);
}

function showConversationGateAction(label, action, providerId) {
  setText(elements.conversationGateAction, label);
  elements.conversationGateAction.dataset.action = action;
  if (providerId !== undefined) elements.conversationGateAction.dataset.providerId = providerId;
  elements.conversationGateAction.hidden = false;
  elements.conversationGateAction.disabled = clientState.busy || clientState.providerBusy;
}

function handleConversationGateAction() {
  if (clientState.busy || clientState.providerBusy || !clientState.authenticated) return;
  const action = elements.conversationGateAction.dataset.action;
  if (action === 'refresh') {
    void loadProviderSettings(true);
    return;
  }
  if (action === 'scroll') {
    elements.providerSection.focus({ preventScroll: true });
    elements.providerSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (action !== 'select' || !clientState.providerCanManage) return;
  const configuredProviders = clientState.providers.filter(({ configured }) => configured);
  const providerId = elements.conversationGateAction.dataset.providerId;
  if (configuredProviders.length !== 1 || configuredProviders[0]?.id !== providerId) {
    updateConversationAvailability();
    return;
  }
  void handleProviderSelection(providerId, elements.conversationGateAction);
}

function clearProviderSettings() {
  clientState.providerRequestGeneration += 1;
  clientState.providerBusy = false;
  clientState.providerCanManage = false;
  clientState.providerLoadState = 'idle';
  clientState.providers = Object.freeze([]);
  clientState.selectedProviderId = null;
  elements.providerGrid.setAttribute('aria-busy', 'false');
  elements.providerSection.setAttribute('aria-busy', 'false');
  renderProviderEmpty(
    '模型设置尚未载入',
    '登录后可以配置 OpenAI、MiniMax、Qwen、GLM 和 Kimi（默认模型 Kimi K3）。',
  );
  setText(elements.providerAccessState, '等待登录');
  elements.providerAccessState.className = 'connection-state';
  setText(elements.providerPanelNote, '登录后，页面会读取可用供应商及当前选择。');
  elements.refreshProvidersButton.disabled = true;
  updateProviderSelectionDisplay();
}

async function loadProviderSettings(announce = false) {
  if (!clientState.authenticated || clientState.providerBusy) return;
  const generation = ++clientState.providerRequestGeneration;
  clientState.providerBusy = true;
  clientState.providerCanManage = false;
  clientState.providerLoadState = 'loading';
  clientState.providers = Object.freeze([]);
  clientState.selectedProviderId = null;
  elements.providerGrid.setAttribute('aria-busy', 'true');
  elements.providerSection.setAttribute('aria-busy', 'true');
  elements.refreshProvidersButton.disabled = true;
  setText(elements.providerAccessState, '正在读取配置');
  elements.providerAccessState.className = 'connection-state';
  renderProviderEmpty('正在读取模型配置…', 'API Key 不会由后端返回，也不会出现在这个页面中。');
  setText(elements.providerState, '当前模型：正在读取');
  updateConversationAvailability();
  try {
    const payload = await requestJson('/pilot/v1/admin/generation-providers', { method: 'GET' });
    if (!clientState.authenticated || generation !== clientState.providerRequestGeneration) return;
    const settings = providerSettingsFromPayload(payload);
    if (settings === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '模型配置响应缺少必要字段。');
    }
    applyProviderSettings(settings);
    if (announce) showToast('模型供应商配置已刷新。');
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.providerRequestGeneration) return;
    const normalized = normalizeError(error);
    clientState.providerCanManage = false;
    clientState.providerLoadState = 'error';
    clientState.providers = Object.freeze([]);
    clientState.selectedProviderId = null;
    renderProviderEmpty('无法读取模型设置', normalized.publicMessage);
    setText(elements.providerAccessState, '配置读取失败');
    elements.providerAccessState.className = 'connection-state is-error';
    setText(
      elements.providerPanelNote,
      '对话已保持禁用。请检查本地服务后刷新配置；页面不会展示或记录任何 API Key。',
    );
    updateProviderSelectionDisplay();
    if (announce) showToast(normalized.publicMessage, true);
  } finally {
    if (generation === clientState.providerRequestGeneration) {
      clientState.providerBusy = false;
      elements.providerGrid.setAttribute('aria-busy', 'false');
      elements.providerSection.setAttribute('aria-busy', 'false');
      updateProviderControlAvailability();
      updateConversationAvailability();
    }
  }
}

function validProviderCredential(value) {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= PROVIDER_KEY_MAX_LENGTH &&
    value.trim() === value &&
    !hasAsciiControlCharacter(value)
  );
}

function validProviderSettingText(value, maximumLength, pattern) {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= maximumLength &&
    value.trim() === value &&
    !hasAsciiControlCharacter(value) &&
    pattern.test(value)
  );
}

async function handleProviderSave(event) {
  event.preventDefault();
  if (
    clientState.busy ||
    clientState.providerBusy ||
    !clientState.authenticated ||
    !clientState.providerCanManage
  )
    return;
  const form = event.currentTarget;
  const providerId = form.dataset.providerId;
  const provider = clientState.providers.find((candidate) => candidate.id === providerId);
  const keyInput = form.querySelector('input[name="apiKey"]');
  const modelInput = form.querySelector('input[name="model"]');
  const workspaceInput = form.querySelector('input[name="workspaceId"]');
  const retentionInput = form.querySelector('select[name="retention"]');
  const approvalInput = form.querySelector('input[name="approvedForFamilyData"]');
  const saveButton = form.querySelector('button[type="submit"]');
  if (
    provider === undefined ||
    keyInput === null ||
    modelInput === null ||
    retentionInput === null ||
    approvalInput === null ||
    saveButton === null
  ) {
    if (keyInput !== null) keyInput.value = '';
    showToast('模型配置表单不完整，请刷新页面。', true);
    return;
  }

  let apiKey = keyInput.value;
  const model = modelInput.value;
  const workspaceId = workspaceInput?.value;
  const retention = retentionInput.value;
  if (!validProviderCredential(apiKey)) {
    showToast('请输入有效的 API Key；不能包含首尾空格或控制字符。', true);
    keyInput.value = '';
    apiKey = '';
    return;
  }
  if (!validProviderSettingText(model, PROVIDER_MODEL_MAX_LENGTH, PROVIDER_MODEL_PATTERN)) {
    showToast('请输入有效模型名称。', true);
    keyInput.value = '';
    apiKey = '';
    return;
  }
  if (
    provider.workspaceRequired &&
    workspaceId !== undefined &&
    workspaceId.length > 0 &&
    !validProviderSettingText(
      workspaceId,
      PROVIDER_WORKSPACE_MAX_LENGTH,
      PROVIDER_WORKSPACE_PATTERN,
    )
  ) {
    showToast('Workspace ID 无效；可以留空使用公共兼容 endpoint。', true);
    keyInput.value = '';
    apiKey = '';
    return;
  }
  if (retention !== 'none' && retention !== 'contractual') {
    showToast('请选择有效的数据保留策略。', true);
    keyInput.value = '';
    apiKey = '';
    return;
  }
  if (!approvalInput.checked) {
    showToast('保存前需要确认该供应商获准处理家庭数据。', true);
    keyInput.value = '';
    apiKey = '';
    return;
  }

  setProviderControlsBusy(true, saveButton, '正在保存…');
  setProviderResult(provider.id, '正在将配置保存到后端本地私有文件…');
  const requestBody = JSON.stringify({
    apiKey,
    model,
    ...(workspaceId === undefined || workspaceId.length === 0 ? {} : { workspaceId }),
    retention,
    approvedForFamilyData: true,
  });
  keyInput.value = '';
  apiKey = '';
  try {
    await requestJson(`/pilot/v1/admin/generation-providers/${encodeURIComponent(provider.id)}`, {
      method: 'PUT',
      headers: postHeaders(clientState.csrfToken, undefined),
      body: requestBody,
    });
    setProviderResult(provider.id, '配置已保存；API Key 已从表单清空。', 'success');
    showToast(`${providerPresentation(provider).label} 配置已保存，API Key 已从页面清空。`);
    setProviderControlsBusy(false, saveButton, '');
    await loadProviderSettings();
  } catch (error) {
    const normalized = normalizeError(error);
    setProviderResult(provider.id, normalized.publicMessage, 'error');
    showToast(`${normalized.publicMessage} API Key 已从页面清空。`, true);
  } finally {
    apiKey = '';
    keyInput.value = '';
    if (clientState.providerBusy) setProviderControlsBusy(false, saveButton, '');
  }
}

async function handleProviderSelection(providerId, button) {
  if (
    clientState.busy ||
    clientState.providerBusy ||
    !clientState.authenticated ||
    !clientState.providerCanManage
  )
    return;
  const provider = clientState.providers.find((candidate) => candidate.id === providerId);
  if (provider === undefined || !provider.configured || provider.selected) return;
  setProviderControlsBusy(true, button, '正在切换…');
  setProviderResult(provider.id, '正在更新当前模型…');
  try {
    await requestJson('/pilot/v1/admin/generation-provider-selection', {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken, undefined),
      body: JSON.stringify({ providerId: provider.id }),
    });
    showToast(`已选择 ${providerPresentation(provider).label}。`);
    setProviderControlsBusy(false, button, '');
    await loadProviderSettings();
  } catch (error) {
    const normalized = normalizeError(error);
    setProviderResult(provider.id, normalized.publicMessage, 'error');
    showToast(normalized.publicMessage, true);
  } finally {
    if (clientState.providerBusy) setProviderControlsBusy(false, button, '');
  }
}

async function handleProviderTest(providerId, button) {
  if (
    clientState.busy ||
    clientState.providerBusy ||
    !clientState.authenticated ||
    !clientState.providerCanManage
  )
    return;
  const provider = clientState.providers.find((candidate) => candidate.id === providerId);
  if (provider === undefined || !provider.configured) return;
  setProviderControlsBusy(true, button, '正在测试…');
  setProviderResult(provider.id, '正在发送固定合成文本，不会读取聊天或家庭资料。');
  try {
    await requestJson(
      `/pilot/v1/admin/generation-providers/${encodeURIComponent(provider.id)}/test`,
      {
        method: 'POST',
        headers: postHeaders(clientState.csrfToken, undefined),
        body: JSON.stringify({}),
      },
    );
    setProviderResult(provider.id, '连接测试成功；未发送聊天或家庭资料。', 'success');
    showToast(`${providerPresentation(provider).label} 合成连接测试成功。`);
  } catch (error) {
    const normalized = normalizeError(error);
    setProviderResult(provider.id, normalized.publicMessage, 'error');
    showToast(normalized.publicMessage, true);
  } finally {
    setProviderControlsBusy(false, button, '');
  }
}

function deriveMemberLabel(fileName) {
  const normalized = fileName.toLowerCase();
  if (normalized === 'husband.proof') return '丈夫';
  if (normalized === 'wife.proof') return '妻子';
  return '已登录成员';
}

function localIdentityLabel(identity) {
  if (identity === 'husband') return '丈夫';
  if (identity === 'wife') return '妻子';
  return undefined;
}

function hasAsciiControlCharacter(value) {
  return [...value].some((character) => {
    const point = character.codePointAt(0);
    return point !== undefined && (point <= 31 || point === 127);
  });
}

function validProofFile(file) {
  return (
    file instanceof globalThis.File && file.size >= PROOF_MIN_BYTES && file.size <= PROOF_MAX_BYTES
  );
}

function validProofText(value) {
  return (
    typeof value === 'string' &&
    value.length >= PROOF_MIN_BYTES &&
    value.length <= PROOF_MAX_BYTES &&
    value.trim() === value &&
    !hasAsciiControlCharacter(value)
  );
}

async function handleQuickLogin(identity) {
  if (clientState.busy || clientState.authenticated || !clientState.quickLoginEnabled) return;
  const fallbackLabel = localIdentityLabel(identity);
  if (fallbackLabel === undefined) {
    showToast('本地身份无效，请刷新页面后重试。', true);
    return;
  }

  setBusy(true, 'login');
  try {
    const payload = await requestJson('/pilot/v1/auth/local-identity-sessions', {
      method: 'POST',
      headers: postHeaders('', undefined),
      body: JSON.stringify({ identity }),
    });
    const session = sessionFromPayload(payload, fallbackLabel);
    if (session === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '登录响应缺少有效会话。');
    }
    activateSession(session, 'quick');
    showToast(`${session.memberLabel}的本地快速会话已建立。`);
  } catch (error) {
    const normalized = normalizeError(error);
    setConnection('快速登录失败', 'error');
    showToast(normalized.publicMessage, true);
  } finally {
    setBusy(false, 'login');
  }
}

async function handleLogin(event) {
  event.preventDefault();
  if (clientState.busy || clientState.authenticated) return;
  const file = elements.proofFile.files?.[0];
  if (file === undefined || !validProofFile(file)) {
    showToast('请选择 bootstrap 生成的有效 proof 文件（32–2048 字节）。', true);
    return;
  }

  const fallbackLabel = deriveMemberLabel(file.name);
  setBusy(true, 'login');
  let proof = '';
  try {
    proof = await file.text();
    if (!validProofText(proof)) {
      throw new AlphaRequestError(400, 'invalid_proof_file', 'proof 文件内容无效。');
    }
    const payload = await requestJson('/pilot/v1/auth/sessions', {
      method: 'POST',
      headers: postHeaders('', undefined),
      body: JSON.stringify({ proof }),
    });
    const session = sessionFromPayload(payload, fallbackLabel);
    if (session === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '登录响应缺少有效会话。');
    }
    activateSession(session, 'proof');
    showToast(`${session.memberLabel}的本地会话已建立。`);
  } catch (error) {
    const normalized = normalizeError(error);
    setConnection('登录失败', 'error');
    const message =
      normalized.status === 401
        ? 'proof 无效、已使用或已过期，请补发后重试。'
        : `${normalized.publicMessage} 若请求已到达服务，proof 可能已经被消耗。`;
    showToast(message, true);
  } finally {
    proof = '';
    elements.proofFile.value = '';
    updateSelectedFile();
    setBusy(false, 'login');
  }
}

async function restoreSession() {
  const stored = readStoredSession();
  setConnection('正在恢复会话', 'idle');
  setBusy(true, 'login');
  try {
    const payload = await requestJson('/pilot/v1/auth/session', { method: 'GET' });
    const session = sessionFromPayload(payload, stored?.memberLabel ?? '已登录成员');
    if (session === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '恢复响应缺少有效会话。');
    }
    activateSession(session, 'restored');
    showToast('已恢复当前标签页的本地会话。');
  } catch (error) {
    const normalized = normalizeError(error);
    if (normalized.status === 404 && stored !== undefined) {
      activateSession(stored, 'restored');
      setText(elements.sessionNote, '当前服务未提供会话轮换；已使用当前标签页保存的未过期会话。');
      return;
    }
    if (normalized.networkFailure && stored !== undefined) {
      activateSession(stored, 'restored');
      setConnection('服务暂不可达', 'error');
      setText(elements.sessionNote, '已保留当前标签页会话；本地服务恢复后可继续尝试。');
      return;
    }
    clearSession(false);
    if (normalized.status >= 500 || normalized.networkFailure) {
      setConnection('服务暂不可达', 'error');
    }
  } finally {
    setBusy(false, 'login');
  }
}

function activateSession(session, source) {
  clientState.authenticated = true;
  clientState.csrfToken = session.csrfToken;
  clientState.expiresAt = session.expiresAt;
  clientState.memberLabel = session.memberLabel;
  clientState.retry = undefined;
  const persisted = persistSession(session);
  clearProviderSettings();
  clearChildProfile();

  elements.loginMethods.hidden = true;
  elements.identitySummary.hidden = false;
  elements.logoutButton.hidden = false;
  elements.logoutNote.hidden = false;
  setText(elements.memberLabel, session.memberLabel);
  setText(elements.memberAvatar, session.memberLabel.slice(0, 1));
  setText(
    elements.sessionDescription,
    source === 'proof'
      ? '一次性 proof 已兑换'
      : source === 'quick'
        ? '本地快速身份已选择'
        : '短会话已恢复并轮换',
  );
  setText(elements.credentialState, persisted ? '当前标签页' : '仅当前内存');
  setText(
    elements.sessionNote,
    persisted
      ? '刷新会尝试通过 HttpOnly cookie 恢复并轮换会话；对话正文不会写入浏览器存储。'
      : '浏览器未保存页面会话元数据；刷新时仍会尝试通过 HttpOnly cookie 恢复。',
  );
  if (elements.chatFeed.contains(elements.emptyChat)) {
    setText(elements.emptyChat.querySelector('h3'), '可以开始测试');
    setText(
      elements.emptyChat.querySelector('p'),
      '先发送一条不含隐私的普通问题，并检查回复下方显示的处理来源。',
    );
  }
  elements.clearViewButton.disabled = elements.chatFeed.querySelector('.message') === null;
  setConnection('会话已连接', 'ready');
  updateConversationAvailability();
  updateCountdown();
  if (clientState.timer !== undefined) globalThis.clearInterval(clientState.timer);
  clientState.timer = globalThis.setInterval(updateCountdown, 1_000);
  void loadProviderSettings();
  void loadChildProfile();
}

function clearSession(showExpired) {
  clientState.authenticated = false;
  clientState.csrfToken = '';
  clientState.expiresAt = '';
  clientState.memberLabel = '已登录成员';
  clientState.retry = undefined;
  if (clientState.timer !== undefined) {
    globalThis.clearInterval(clientState.timer);
    clientState.timer = undefined;
  }
  clearStoredSession();
  clearProviderSettings();
  clearChildProfile();
  elements.loginMethods.hidden = false;
  elements.identitySummary.hidden = true;
  elements.logoutButton.hidden = true;
  elements.logoutNote.hidden = true;
  elements.messageInput.disabled = true;
  elements.sendButton.disabled = true;
  elements.clearViewButton.disabled = true;
  setText(elements.credentialState, '未建立');
  setText(elements.sessionTime, showExpired ? '已过期' : '未开始');
  elements.sessionTime.className = `session-time${showExpired ? ' is-warning' : ''}`;
  setConnection(showExpired ? '会话已过期' : '等待登录', showExpired ? 'error' : 'idle');
  if (showExpired) {
    setText(
      elements.sessionNote,
      clientState.quickLoginEnabled
        ? '可以重新选择本地身份建立短会话；如需严格身份验证，也可以展开并使用新的 proof。'
        : '一次性 proof 已使用，不能再次登录；需要由本地操作者恢复有效会话或补发 proof。',
    );
  }
}

async function handleLogout() {
  if (clientState.busy || !clientState.authenticated) return;
  setBusy(true, 'logout');
  try {
    const payload = await requestJson('/pilot/v1/auth/session', {
      method: 'DELETE',
      headers: { 'x-csrf-token': clientState.csrfToken },
    });
    if (payload.status !== 'cookie_cleared') {
      throw new AlphaRequestError(500, 'invalid_response', '退出响应缺少确认状态。');
    }
    clearSession(false);
    clearView();
    setText(elements.lastSource, '尚未测试');
    setText(elements.replyState, '回复来源待验证');
    setText(elements.sessionNote, '浏览器会话凭据已清除；已写入本地数据库的请求与回复没有被删除。');
    showToast(
      clientState.quickLoginEnabled
        ? '已结束这个浏览器的登录，可以选择另一位本地身份。'
        : '已结束这个浏览器的登录，可以选择另一位成员的 proof。',
    );
  } catch (error) {
    const normalized = normalizeError(error);
    setConnection('退出失败，会话仍保留', 'error');
    showToast(`${normalized.publicMessage} 页面没有清除当前会话。`, true);
  } finally {
    setBusy(false, 'logout');
  }
}

function updateCountdown() {
  if (!clientState.authenticated) return;
  const remainingMs = Date.parse(clientState.expiresAt) - Date.now();
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    clearSession(true);
    showToast('本地会话已过期。', true);
    return;
  }
  const totalSeconds = Math.ceil(remainingMs / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  setText(elements.sessionTime, `${minutes}:${seconds}`);
  elements.sessionTime.className = `session-time ${remainingMs <= 60_000 ? 'is-warning' : 'is-active'}`;
}

function setConnection(label, state) {
  setText(elements.connectionState, label);
  elements.connectionState.className = 'connection-state';
  if (state === 'ready') elements.connectionState.classList.add('is-ready');
  if (state === 'error') elements.connectionState.classList.add('is-error');
}

function updateLoginMethodAvailability() {
  elements.loginMethods.hidden = clientState.authenticated;
  elements.loginMethods.setAttribute('aria-busy', String(clientState.busy));
  elements.proofFile.disabled = clientState.busy || clientState.authenticated;
  elements.loginButton.disabled = clientState.busy || clientState.authenticated;
  const quickLoginDisabled =
    clientState.busy || clientState.authenticated || !clientState.quickLoginEnabled;
  elements.quickLoginHusband.disabled = quickLoginDisabled;
  elements.quickLoginWife.disabled = quickLoginDisabled;
}

function setBusy(busy, scope) {
  clientState.busy = busy;
  if (scope === 'login') {
    setText(elements.loginButton.firstElementChild, busy ? '正在建立会话…' : '使用 proof 建立会话');
    setText(elements.quickLoginHusbandLabel, busy ? '正在建立会话…' : '以丈夫身份进入');
    setText(elements.quickLoginWifeLabel, busy ? '正在建立会话…' : '以妻子身份进入');
  }
  if (scope === 'turn') {
    updateConversationAvailability();
    setText(
      elements.sendButton.firstElementChild,
      busy ? '处理中…' : clientState.retry ? '重试' : '发送',
    );
  }
  if (scope === 'logout') {
    elements.logoutButton.disabled = busy;
    updateConversationAvailability();
    setText(elements.logoutButton, busy ? '正在结束登录…' : '结束本次登录');
  }
  if (scope === 'login') updateConversationAvailability();
  updateLoginMethodAvailability();
  updateProviderControlAvailability();
  updateChildProfileControlAvailability();
}

function randomIdempotencyKey() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  bytes.fill(0);
  return globalThis.btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function validTurnPayload(payload) {
  const requestId = stringValue(payload.requestId);
  const reply = stringValue(payload.reply);
  const createdAt = stringValue(payload.createdAt);
  const replayed = payload.replayed;
  if (
    requestId.length < 1 ||
    reply.length < 1 ||
    !Number.isFinite(Date.parse(createdAt)) ||
    typeof replayed !== 'boolean'
  ) {
    return undefined;
  }
  const source = normalizeReplySource(payload, replayed);
  const providerFailureCode = normalizeProviderFailureCode(payload.providerFailureCode, source);
  return Object.freeze({
    requestId,
    reply,
    createdAt,
    replayed,
    source,
    ...(providerFailureCode === undefined ? {} : { providerFailureCode }),
  });
}

function validTurnText(value) {
  if (typeof value !== 'string' || value.trim().length < 1 || value.length > TURN_MAX_LENGTH) {
    return false;
  }
  const encoded = new globalThis.TextEncoder().encode(JSON.stringify({ text: value }));
  try {
    return encoded.byteLength <= TURN_MAX_BODY_BYTES;
  } finally {
    encoded.fill(0);
  }
}

function normalizeReplySource(payload, replayed) {
  if (replayed === true) return 'stored_replay';
  const candidates = [payload.replySource, payload.responseSource, payload.source];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && Object.hasOwn(sourcePresentations, candidate)) {
      return candidate;
    }
  }
  return 'unknown';
}

function normalizeProviderFailureCode(value, source) {
  if (
    source !== 'provider_fallback' ||
    typeof value !== 'string' ||
    !Object.hasOwn(providerFailurePresentations, value)
  ) {
    return undefined;
  }
  return value;
}

function providerFallbackPresentation(turn) {
  if (turn.source !== 'provider_fallback') return undefined;
  return turn.providerFailureCode === undefined
    ? genericProviderFallbackPresentation
    : providerFailurePresentations[turn.providerFailureCode];
}

async function handleTurn(event) {
  event.preventDefault();
  if (clientState.busy || !clientState.authenticated || selectedProvider() === undefined) return;
  const text = elements.messageInput.value;
  if (!validTurnText(text)) {
    showToast('请输入有效文字；UTF-8 编码后的请求不能超过 17 KiB。', true);
    return;
  }
  const isRetry = clientState.retry?.text === text;
  const idempotencyKey = isRetry ? clientState.retry.idempotencyKey : randomIdempotencyKey();
  let assistantMessage;
  if (isRetry) {
    assistantMessage = clientState.retry.assistantMessage;
    markMessagePending(assistantMessage);
  } else {
    removeEmptyChat();
    appendMessage('user', text, undefined, new Date());
    assistantMessage = appendMessage('assistant', '正在处理…', undefined, new Date(), true);
  }
  clientState.retry = { text, idempotencyKey, assistantMessage };
  setBusy(true, 'turn');

  try {
    const payload = await requestJson('/pilot/v1/private-turns', {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken, idempotencyKey),
      body: JSON.stringify({ text }),
    });
    const turn = validTurnPayload(payload);
    if (turn === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '对话响应缺少必要字段。');
    }
    const fallbackPresentation = providerFallbackPresentation(turn);
    completeAssistantMessage(
      assistantMessage,
      turn,
      fallbackPresentation?.assistantMessage ?? turn.reply,
    );
    updateSourceStatus(turn.source);
    clientState.retry = undefined;
    if (fallbackPresentation === undefined) {
      elements.messageInput.value = '';
    } else {
      elements.messageInput.value = text;
      showToast(fallbackPresentation.toast, true);
    }
    updateCharacterCount();
  } catch (error) {
    const normalized = normalizeError(error);
    markMessageFailed(assistantMessage, normalized.publicMessage);
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
    } else {
      showToast(`${normalized.publicMessage} 可用同一内容重试，页面会复用请求标识。`, true);
    }
  } finally {
    setBusy(false, 'turn');
    scrollChatToBottom();
  }
}

function appendMessage(role, text, source, timestamp, pending = false) {
  const article = createElement(
    'article',
    `message message--${role}${pending ? ' is-pending' : ''}`,
  );
  const meta = createElement('div', 'message__meta');
  meta.append(
    createElement('span', undefined, role === 'user' ? clientState.memberLabel : '育儿助手'),
  );
  meta.append(createElement('time', undefined, formatTime(timestamp)));
  if (source !== undefined) meta.append(createSourceBadge(source));
  const bubble = createElement('div', 'message__bubble', text);
  article.append(meta, bubble);
  elements.chatFeed.append(article);
  elements.clearViewButton.disabled = false;
  scrollChatToBottom();
  return article;
}

function createSourceBadge(source) {
  const presentation = sourcePresentations[source] ?? sourcePresentations.unknown;
  return createElement('span', `reply-source ${presentation.className}`, presentation.label);
}

function markMessagePending(article) {
  article.classList.remove('is-error');
  article.classList.add('is-pending');
  const bubble = article.querySelector('.message__bubble');
  if (bubble !== null) setText(bubble, '正在重试原请求…');
  article.querySelector('.reply-source')?.remove();
}

function markMessageFailed(article, message) {
  article.classList.remove('is-pending');
  article.classList.add('is-error');
  const bubble = article.querySelector('.message__bubble');
  if (bubble !== null)
    setText(bubble, `${message}\n输入内容已保留；直接再次发送会复用同一请求标识。`);
  const meta = article.querySelector('.message__meta');
  if (meta !== null) meta.append(createSourceBadge('unknown'));
}

function completeAssistantMessage(article, turn, reply) {
  article.classList.remove('is-pending', 'is-error');
  const bubble = article.querySelector('.message__bubble');
  if (bubble !== null) setText(bubble, reply);
  const meta = article.querySelector('.message__meta');
  if (meta !== null) {
    meta.querySelector('.reply-source')?.remove();
    meta.append(createSourceBadge(turn.source));
    meta.title = `requestId: ${turn.requestId}`;
  }
}

function updateSourceStatus(source) {
  const presentation = sourcePresentations[source] ?? sourcePresentations.unknown;
  setText(elements.lastSource, presentation.label);
  setText(elements.replyState, presentation.runtime);
}

function removeEmptyChat() {
  if (elements.chatFeed.contains(elements.emptyChat)) elements.emptyChat.remove();
}

function clearView() {
  elements.chatFeed.replaceChildren(elements.emptyChat);
  setText(
    elements.emptyChat.querySelector('h3'),
    clientState.authenticated
      ? '本页视图已清空'
      : clientState.quickLoginEnabled
        ? '先选择本地身份登录'
        : '先用成员 proof 登录',
  );
  setText(
    elements.emptyChat.querySelector('p'),
    clientState.authenticated
      ? '这不会删除已加密写入本地数据库的请求与回复。'
      : '会话建立后，这里会显示当前标签页产生的消息。',
  );
  clientState.retry = undefined;
  elements.clearViewButton.disabled = true;
  elements.messageInput.value = '';
  updateCharacterCount();
  setText(elements.sendButton.firstElementChild, '发送');
}

function updateSelectedFile() {
  const file = elements.proofFile.files?.[0];
  setText(elements.selectedFile, file === undefined ? '尚未选择文件' : `已选择：${file.name}`);
}

function updateCharacterCount() {
  setText(elements.characterCount, `${elements.messageInput.value.length} / ${TURN_MAX_LENGTH}`);
  if (clientState.retry !== undefined && clientState.retry.text !== elements.messageInput.value) {
    clientState.retry = undefined;
    if (!clientState.busy) setText(elements.sendButton.firstElementChild, '发送');
  }
}

function formatTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function scrollChatToBottom() {
  globalThis.requestAnimationFrame(() => {
    elements.chatFeed.scrollTop = elements.chatFeed.scrollHeight;
  });
}

function normalizeError(error) {
  return error instanceof AlphaRequestError
    ? error
    : new AlphaRequestError(0, 'unexpected_failure', '页面处理失败，请刷新后重试。');
}

function showToast(message, isError = false) {
  if (clientState.toastTimer !== undefined) globalThis.clearTimeout(clientState.toastTimer);
  setText(elements.toast, message);
  elements.toast.className = `toast${isError ? ' is-error' : ''}`;
  elements.toast.hidden = false;
  clientState.toastTimer = globalThis.setTimeout(() => {
    elements.toast.hidden = true;
    clientState.toastTimer = undefined;
  }, 6_500);
}

elements.proofFile.addEventListener('change', updateSelectedFile);
elements.proofForm.addEventListener('submit', handleLogin);
elements.quickLoginHusband.addEventListener('click', () => void handleQuickLogin('husband'));
elements.quickLoginWife.addEventListener('click', () => void handleQuickLogin('wife'));
elements.childProfileForm.addEventListener('submit', handleChildProfileSave);
elements.childProfileConfirmButton.addEventListener(
  'click',
  () => void handleChildProfileConfirm(),
);
elements.childProfileReloadButton.addEventListener('click', () => void loadChildProfile(true));
for (const control of [
  elements.childProfileNickname,
  elements.childProfileBirthDate,
  elements.childProfileInterests,
  elements.childProfileRoutineNotes,
]) {
  control.addEventListener('input', markChildProfileDirty);
}
elements.conversationGateAction.addEventListener('click', handleConversationGateAction);
elements.messageForm.addEventListener('submit', handleTurn);
elements.messageInput.addEventListener('input', updateCharacterCount);
elements.messageInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    elements.messageForm.requestSubmit();
  }
});
elements.clearViewButton.addEventListener('click', clearView);
elements.logoutButton.addEventListener('click', handleLogout);
elements.refreshProvidersButton.addEventListener('click', () => void loadProviderSettings(true));

clientState.storageAvailable = storageIsAvailable();
elements.childProfileBirthDate.max = currentUtcDateString();
if (!clientState.storageAvailable) {
  setText(
    elements.sessionNote,
    '当前浏览器禁用了 sessionStorage；登录仍可继续，刷新时将仅依靠 HttpOnly cookie 恢复。',
  );
}

async function initialize() {
  await loadLoginOptions();
  await restoreSession();
}

void initialize();
