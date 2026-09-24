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
    expect(html).toContain('id="health-answer-state"');
    expect(html).toContain('<details class="proof-login-details" id="proof-login-details" open>');
    expect(html).toContain('高级：使用一次性成员 proof');
    expect(html).toContain('任何能访问本机服务的进程都可能选择丈夫管理员或妻子身份');
    expect(script).toContain("'/pilot/v1/auth/login-options'");
    expect(script).toContain("'/pilot/v1/auth/local-identity-sessions'");
    expect(script).toContain('body: JSON.stringify({ identity })');
    expect(script).toContain("handleQuickLogin('husband')");
    expect(script).toContain("handleQuickLogin('wife')");
    expect(script).toContain('elements.proofLoginDetails.open = !quickLoginEnabled');
    expect(script).toContain('applyLoginOptions(false, false)');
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
    expect(html).toContain('夫妻双方都可以保存基础资料和 ASQ-3 报告草稿；只有妻子确认后');
    expect(html).toContain('只有这里显示的确认版本会提供给育儿助手');
    expect(html).toContain('本页不会把内容写入 localStorage 或 sessionStorage');
    expect(html).toMatch(/ASQ-3\s+数据仍需对照原报告人工核对/u);
    expect(html).toContain('基础资料中的出生日期不会发送给模型');
    expect(html).toContain('aria-describedby="child-profile-nickname-help"');
    expect(html).toContain('aria-describedby="child-profile-interests-help"');
    expect(html).toContain('aria-describedby="child-profile-routine-count"');
    expect(html.match(/type="file"/gu)).toHaveLength(4);

    expect(script).toContain("requestJson('/pilot/v1/child-profile', { method: 'GET' })");
    expect(script).toContain("? '/pilot/v1/child-profile/draft'");
    expect(script).toContain("requestJson('/pilot/v1/child-profile/identity-draft'");
    expect(script).toContain("'/pilot/v1/child-profile/observation-draft'");
    expect(script).toContain("requestJson('/pilot/v1/child-profile/confirm'");
    expect(script).toContain("method: 'PUT'");
    expect(script).toContain("method: 'POST'");
    expect(script).toContain('expectedVersion: clientState.childProfileVersion');
    expect(script).toContain('identity: formValue.identity');
    expect(script).toContain('observation: formValue.observation');
    expect(script).toContain('profile: initialProfile');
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
    expect(script).toContain('currentUtcDateString()');
    expect(script).toContain('void loadChildProfile()');
    expect(script).toContain('clearChildProfile();');
    expect(script).not.toMatch(
      /(?:localStorage|sessionStorage)[\s\S]{0,120}childProfile|childProfile[\s\S]{0,120}(?:localStorage|sessionStorage)/u,
    );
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

  it('supports reviewed ASQ-3 reports, transient OCR suggestions and a longitudinal matrix', async () => {
    const [html, script, styles] = await Promise.all([
      asset('index.html'),
      asset('app.js'),
      asset('styles.css'),
    ]);

    for (const id of [
      'child-profile-tablist',
      'child-profile-tab-basic',
      'child-profile-tab-asq',
      'child-profile-panel-basic',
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
    expect(script).toContain("method: action === 'discard' ? 'DELETE' : 'POST'");
    expect(script).toContain('/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}/confirm');
    expect(script).toContain('/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}/draft');
    expect(script).toContain('/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}/deactivate');
    expect(script).toContain('/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}/source');
    expect(script).toContain('dataBase64');
    expect(script).toContain('reviewedAgainstSource: true');
    expect(script).toContain('expectedVersion: report.version');
    expect(script).toContain('randomIdempotencyKey()');
    expect(script).toContain('clientState.asqRetry?.file === formValue.file');
    expect(script).toContain("formValue.file === undefined\n      ? '正在保留已有原件并保存修改…'");
    expect(script).toContain('...(formValue.file === undefined');
    expect(script).toContain("? '重试保存'");
    expect(script).toContain(".filter(({ status }) => status === 'confirmed')");
    expect(script).toContain("createElement('table', 'asq-trend-table')");
    expect(script).toContain("typeof payload.canDeactivate !== 'boolean'");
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
    expect(script).toContain('全部结果只用于预填，不会自动保存');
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
    expect(script).toContain("requestJson('/pilot/v1/health-exams'");
    expect(script).toContain('handleHealthExamSave');
    expect(html).toContain('本地 Docling 更适合带表格的 PDF');
    expect(html).toContain('保存不会自动确认');
    expect(script).toMatch(
      /requestJson\('\/pilot\/v1\/health-exams\/processing\/status',\s*\{\s*method: 'GET',?\s*\}\)/u,
    );
    expect(script).toContain("requestJson('/pilot/v1/health-exams/preview'");
    expect(script).toContain('semanticAnalysisConsent: semanticConsent');
    expect(script).toContain("control.value !== ''");
    expect(script).toContain("candidate.status !== 'suggested'");
    expect(script).toContain('clearHealthExamTransientBrowserState');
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
    expect(script).toContain('fallbackPresentation?.assistantMessage ?? turn.reply');
    expect(script).toContain('clientState.retry = undefined');
    expect(script).toContain('elements.messageInput.value = text');
    expect(script).toContain('showToast(fallbackPresentation.toast, true)');
    expect(script).toContain('本次本地回退已保存');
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
    expect(html).toContain('<code id="knowledge-endpoint">http://127.0.0.1:3001</code>');
    expect(html).toContain('C2 会在需要模型回答的会话中检索最多 4 个有界片段');
    expect(html).toContain('在回复末尾列出实际召回的资料');
    expect(html).toContain('宝宝报告原件不会写入知识引擎');
    expect(html).toContain('知识引擎的 embedding/reranker');
    expect(html).toContain('已获准处理可能含宝宝信息的检索问题');
    expect(script).toContain("requestJson('/pilot/v1/admin/knowledge-engine'");
    expect(script).toContain("'/pilot/v1/admin/knowledge-engine/test'");
    expect(script).toContain("'/pilot/v1/admin/knowledge-retrieval-preview'");
    expect(script).toContain('approvedForLocalKnowledge: true');
    expect(script).toContain('engineId,');
    expect(script).toContain('targetId,');
    expect(script).toContain('handleKnowledgeEngineChange');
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
    expect(script).toContain(".filter(({ status }) => status === 'confirmed')");
    expect(script).toContain('clientState.newConversationAsq3Report');
    expect(script).toContain('? { asq3Report: requestedAsq3Report }');
    expect(script).toContain('targetConversationId === null && requestedAsq3Report !== null');
    expect(script).toContain('sameAsq3ReportReference(clientState.retry.asq3Report');
    expect(script).toContain('conversation.asq3Report === null');
    expect(script).toContain('elements.conversationAsqReport.disabled = true');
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
