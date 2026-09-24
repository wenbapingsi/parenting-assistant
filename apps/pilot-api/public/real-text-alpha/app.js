'use strict';

const documentRef = globalThis.document;
const SESSION_STORAGE_KEY = 'pa.local-real-text-alpha.session.v1';
const SESSION_STORAGE_PROBE_KEY = 'pa.local-real-text-alpha.storage-probe';
const PROOF_MIN_BYTES = 32;
const PROOF_MAX_BYTES = 2_048;
const TURN_MAX_LENGTH = 16_000;
const TURN_MAX_BODY_BYTES = 17 * 1_024;
const REQUEST_TIMEOUT_MS = 35_000;
const ALPHA_API_PATHS = Object.freeze({
  conversations: '/pilot/v1/private-conversations',
  legacyPrivateTurns: '/pilot/v1/private-turns',
});
const CSRF_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const PROVIDER_KEY_MAX_LENGTH = 4_096;
const PROVIDER_MODEL_MAX_LENGTH = 128;
const PROVIDER_WORKSPACE_MAX_LENGTH = 63;
const PROVIDER_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u;
const PROVIDER_WORKSPACE_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const KNOWLEDGE_ENGINE_IDS = new Set(['anythingllm', 'ragflow']);
const ANYTHINGLLM_WORKSPACE_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const RAGFLOW_DATASET_ID_PATTERN = /^[0-9a-f]{32}$/u;
const knowledgeEnginePresentations = Object.freeze({
  anythingllm: Object.freeze({
    label: 'AnythingLLM',
    endpoint: 'http://127.0.0.1:3001',
    targetLabel: 'Workspace Slug',
    targetPlaceholder: '例如 parenting-standards',
  }),
  ragflow: Object.freeze({
    label: 'RAGFlow',
    endpoint: 'http://127.0.0.1:9380',
    targetLabel: 'Dataset ID',
    targetPlaceholder: '32 位小写十六进制 Dataset ID',
  }),
});
const DOCUMENT_PARSER_IDS = new Set(['local_pipeline', 'docling_local', 'qwen_ocr']);
const CHILD_PROFILE_NICKNAME_MAX_BYTES = 64;
const CHILD_PROFILE_INTEREST_MAX_COUNT = 12;
const CHILD_PROFILE_INTEREST_MAX_BYTES = 80;
const CHILD_PROFILE_ROUTINE_MAX_BYTES = 2_000;
const CHILD_PROFILE_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/u;
const ASQ_SOURCE_MAX_BYTES = 8 * 1_024 * 1_024;
const ASQ_SOURCE_NAME_MAX_BYTES = 255;
const ASQ_NOTES_MAX_BYTES = 2_000;
const ASQ_REPORT_LIST_LIMIT = 256;
const OCR_REQUEST_TIMEOUT_MS = 150_000;
const ASQ_REPORT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const ASQ_INTERVALS = new Set([
  2, 4, 6, 8, 9, 10, 12, 14, 16, 18, 20, 22, 24, 27, 30, 33, 36, 42, 48, 54, 60,
]);
const ASQ_RESULTS = new Set(['on_schedule', 'above_cutoff', 'monitoring', 'below_cutoff']);
const ASQ_SOURCE_MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const ASQ_DOCUMENT_TYPES = new Set(['asq3_report', 'unknown']);
const ASQ_STORAGE_TARGETS = new Set(['asq3_report_draft']);
const ASQ_SEMANTIC_MODEL_STATUSES = new Set([
  'applied',
  'not_configured',
  'not_consented',
  'failed',
]);
const ASQ_FIELD_MAPPING_SOURCES = new Set([
  'deterministic',
  'document_parser',
  'semantic',
  'agreement',
  'conflict',
  'semantic_rejected',
  'none',
]);
const HEALTH_EXAM_PARSER_IDS = new Set(['local_pipeline', 'docling_local']);
const HEALTH_EXAM_DOCUMENT_TYPES = new Set(['child_health_exam', 'unknown']);
const HEALTH_EXAM_CANDIDATE_SOURCES = new Set([
  'deterministic',
  'semantic',
  'agreement',
  'conflict',
  'none',
]);
const HEALTH_EXAM_FIELD_PATHS = Object.freeze([
  'examDate',
  'ageMonths',
  'measurements.heightCm',
  'measurements.weightKg',
  'measurements.headCircumferenceCm',
  'measurements.teethCount',
  'assessment',
  'followUpDate',
]);
const DOCUMENT_INTAKE_TYPES = new Set(['asq3_report', 'child_health_exam', 'unknown']);
const DOCUMENT_INTAKE_TARGETS = new Set(['auto', 'asq3_report', 'child_health_exam']);
const DOCUMENT_INTAKE_ROUTE_SOURCES = new Set([
  'deterministic',
  'semantic',
  'document_parser',
  'manual',
  'unknown',
]);
const DOCUMENT_INTAKE_FIELD_STATUSES = new Set(['suggested', 'uncertain', 'missing']);
const DOCUMENT_INTAKE_FIELD_SOURCES = new Set([
  'deterministic',
  'document_parser',
  'semantic',
  'agreement',
  'conflict',
  'semantic_rejected',
  'none',
]);
const healthExamFieldPresentations = Object.freeze({
  examDate: '体检日期',
  ageMonths: '体检月龄',
  'measurements.heightCm': '身高/身长',
  'measurements.weightKg': '体重',
  'measurements.headCircumferenceCm': '头围',
  'measurements.teethCount': '出牙数',
  assessment: '检查结论/发育评价',
  followUpDate: '复查/下次体检日期',
});
const CONVERSATION_LIST_LIMIT = 20;
const CONVERSATION_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;

const providerPresentations = Object.freeze({
  openai: Object.freeze({ label: 'OpenAI', mark: 'OA' }),
  minimax: Object.freeze({ label: 'MiniMax', mark: 'MM' }),
  qwen: Object.freeze({ label: 'Qwen', mark: 'QW' }),
  glm: Object.freeze({ label: 'GLM', mark: 'GL' }),
  kimi: Object.freeze({ label: 'Kimi', mark: 'KM' }),
});

const documentParserPresentations = Object.freeze({
  local_pipeline: Object.freeze({
    label: '本地 OCR + 语义理解',
    providerId: null,
    model: null,
    execution: 'local',
    sourceLeavesDevice: false,
  }),
  docling_local: Object.freeze({
    label: '本地 Docling（PDF/图片，实验）',
    providerId: 'docling',
    model: 'docling-standard-pipeline',
    execution: 'local',
    sourceLeavesDevice: false,
  }),
  qwen_ocr: Object.freeze({
    label: 'Qwen OCR 文档解析',
    providerId: 'qwen',
    model: 'qwen3.5-ocr',
    execution: 'cloud',
    sourceLeavesDevice: true,
  }),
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
  legacy_unknown: Object.freeze({
    label: '历史来源未知',
    className: 'reply-source--unknown',
    runtime: '最近：历史来源未知',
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

const feedbackReasonPresentations = Object.freeze({
  incorrect: '内容不正确',
  not_relevant: '与问题无关',
  unclear: '表达不清楚',
  too_generic: '回答太泛泛',
  unsafe: '建议不安全',
  other: '其他原因',
});

const asqDomainPresentations = Object.freeze([
  Object.freeze({ key: 'communication', label: '沟通' }),
  Object.freeze({ key: 'grossMotor', label: '大运动' }),
  Object.freeze({ key: 'fineMotor', label: '精细运动' }),
  Object.freeze({ key: 'problemSolving', label: '解决问题' }),
  Object.freeze({ key: 'personalSocial', label: '个人-社会' }),
]);

const asqResultPresentations = Object.freeze({
  on_schedule: Object.freeze({ label: '符合阶段预期', className: 'is-on-schedule' }),
  above_cutoff: Object.freeze({ label: '高于界值', className: 'is-above-cutoff' }),
  monitoring: Object.freeze({ label: '监测区', className: 'is-monitoring' }),
  below_cutoff: Object.freeze({ label: '低于界值', className: 'is-below-cutoff' }),
});

const asqOcrFieldPresentations = Object.freeze({
  questionnaireIntervalMonths: '问卷阶段',
  assessmentDate: '评测日期',
  'domains.communication.score': '沟通分数',
  'domains.communication.result': '沟通报告区间',
  'domains.grossMotor.score': '大运动分数',
  'domains.grossMotor.result': '大运动报告区间',
  'domains.fineMotor.score': '精细运动分数',
  'domains.fineMotor.result': '精细运动报告区间',
  'domains.problemSolving.score': '解决问题分数',
  'domains.problemSolving.result': '解决问题报告区间',
  'domains.personalSocial.score': '个人-社会分数',
  'domains.personalSocial.result': '个人-社会报告区间',
});
const ASQ_OCR_FIELD_NAMES = new Set(Object.keys(asqOcrFieldPresentations));
const asqDocumentTypePresentations = Object.freeze({
  asq3_report: 'ASQ-3 评测报告',
  unknown: '未能确定资料类型',
});
const asqStorageTargetPresentations = Object.freeze({
  asq3_report_draft: '宝宝资料 › ASQ-3 评测 › 报告草稿',
});
const asqFieldMappingSourcePresentations = Object.freeze({
  deterministic: 'OCR 规则识别',
  document_parser: '结构化文档解析',
  semantic: '模型语义匹配',
  agreement: '识别结果与模型一致',
  conflict: '规则与模型冲突',
  semantic_rejected: '模型建议未通过校验',
  none: '未识别',
});

const asqDocumentParserFailurePresentations = Object.freeze({
  PROVIDER_REGION_NOT_APPROVED: '当前 Qwen 配置尚未获准处理家庭资料',
  PROVIDER_INPUT_INVALID: '上传文件未通过云端解析校验',
  PROVIDER_AUTHENTICATION_FAILED: '认证失败，请检查 API Key 或模型权限',
  PROVIDER_RATE_LIMITED: '请求被限流或账户额度不足',
  PROVIDER_TIMEOUT: '云端解析超时',
  PROVIDER_UPSTREAM_REJECTED: '云服务拒绝了本次请求',
  PROVIDER_INVALID_OUTPUT: '云端返回内容不符合结构要求',
  PROVIDER_CONFIGURATION_INVALID: 'Qwen OCR 配置无效',
  PROVIDER_UPSTREAM_UNAVAILABLE: '云服务暂时不可用',
  PROVIDER_PAYLOAD_TOO_LARGE: '文件超过云端解析大小限制',
  PROVIDER_CAPABILITY_UNAVAILABLE: '云端文档解析能力当前不可用',
  DOCUMENT_PARSER_NOT_CONSENTED: '未授权发送原件到云端',
  PROVIDER_LOCAL_EXECUTION_FAILED: '本地 Docling 服务未就绪或解析失败',
});

const asqDoclingFailurePresentations = Object.freeze({
  PROVIDER_INPUT_INVALID: '上传文件未通过本地解析校验',
  PROVIDER_PAYLOAD_TOO_LARGE: '文件超过本地 Docling 大小限制',
  PROVIDER_PAGE_LIMIT_EXCEEDED: '文件超过本地 Docling 页数限制',
  PROVIDER_CONFIGURATION_INVALID: '本地 Docling 尚未完成配置',
  PROVIDER_CAPABILITY_UNAVAILABLE: '本地 Docling 暂不支持该文件',
  PROVIDER_LOCAL_EXECUTION_FAILED: '本地 Docling 服务未就绪或解析失败',
  PROVIDER_TIMEOUT: '本地 Docling 解析超时',
  PROVIDER_UPSTREAM_UNAVAILABLE: '本地 Docling 服务当前不可访问',
  PROVIDER_UPSTREAM_REJECTED: '本地 Docling 拒绝了解析请求',
  PROVIDER_INVALID_OUTPUT: '本地 Docling 返回内容不符合结构要求',
});

const elements = Object.freeze({
  asqAccessState: requiredElement('asq-access-state'),
  asqAssessmentDate: requiredElement('asq-assessment-date'),
  asqDomains: requiredElement('asq-domains'),
  asqDetectedDocumentType: requiredElement('asq-detected-document-type'),
  asqDocumentParserOutcome: requiredElement('asq-document-parser-outcome'),
  asqFieldMappings: requiredElement('asq-field-mappings'),
  asqFormHelp: requiredElement('asq-form-help'),
  asqFormMode: requiredElement('asq-form-mode'),
  asqFormStatus: requiredElement('asq-form-status'),
  asqFormTitle: requiredElement('asq-form-title'),
  asqImagePreview: requiredElement('asq-source-image-preview'),
  asqNotes: requiredElement('asq-notes'),
  asqNotesCount: requiredElement('asq-notes-count'),
  asqOcrButton: requiredElement('asq-ocr-button'),
  asqOcrEngine: requiredElement('asq-ocr-engine'),
  asqOcrIssues: requiredElement('asq-ocr-issues'),
  asqOcrResult: requiredElement('asq-ocr-result'),
  asqOcrStatus: requiredElement('asq-ocr-status'),
  asqOcrSummary: requiredElement('asq-ocr-summary'),
  asqPanel: requiredElement('child-profile-panel-asq'),
  asqPdfPreview: requiredElement('asq-source-pdf-preview'),
  asqPreviewCloseButton: requiredElement('asq-preview-close-button'),
  asqReloadButton: requiredElement('asq-reload-button'),
  asqReportCount: requiredElement('asq-report-count'),
  asqReportForm: requiredElement('asq-report-form'),
  asqReportList: requiredElement('asq-report-list'),
  asqResetButton: requiredElement('asq-reset-button'),
  asqResultCommunication: requiredElement('asq-result-communication'),
  asqResultFineMotor: requiredElement('asq-result-fine-motor'),
  asqResultGrossMotor: requiredElement('asq-result-gross-motor'),
  asqResultPersonalSocial: requiredElement('asq-result-personal-social'),
  asqResultProblemSolving: requiredElement('asq-result-problem-solving'),
  asqReviewedAgainstSource: requiredElement('asq-reviewed-against-source'),
  asqSaveButton: requiredElement('asq-save-button'),
  asqScoreCommunication: requiredElement('asq-score-communication'),
  asqScoreFineMotor: requiredElement('asq-score-fine-motor'),
  asqScoreGrossMotor: requiredElement('asq-score-gross-motor'),
  asqScorePersonalSocial: requiredElement('asq-score-personal-social'),
  asqScoreProblemSolving: requiredElement('asq-score-problem-solving'),
  asqSemanticEngine: requiredElement('asq-semantic-engine'),
  asqSelectedFile: requiredElement('asq-selected-file'),
  asqSourceFile: requiredElement('asq-source-file'),
  asqSourcePreview: requiredElement('asq-source-preview'),
  asqSourcePreviewStatus: requiredElement('asq-source-preview-status'),
  asqSourcePreviewTitle: requiredElement('asq-source-preview-title'),
  asqStage: requiredElement('asq-stage'),
  asqSuggestedStorageTarget: requiredElement('asq-suggested-storage-target'),
  asqTrendContainer: requiredElement('asq-trend-container'),
  characterCount: requiredElement('character-count'),
  chatFeed: requiredElement('chat-feed'),
  childProfileAccessState: requiredElement('child-profile-access-state'),
  childProfileBirthDate: requiredElement('child-profile-birth-date'),
  childProfileCancelIdentityButton: requiredElement('child-profile-cancel-identity-button'),
  childProfileConfirmedSummary: requiredElement('child-profile-confirmed-summary'),
  childProfileConfirmButton: requiredElement('child-profile-confirm-button'),
  childProfileDeactivateButton: requiredElement('child-profile-deactivate-button'),
  childProfileDiscardButton: requiredElement('child-profile-discard-button'),
  childProfileDraftVersion: requiredElement('child-profile-draft-version'),
  childProfileEditIdentityButton: requiredElement('child-profile-edit-identity-button'),
  childProfileForm: requiredElement('child-profile-form'),
  childProfileFormStatus: requiredElement('child-profile-form-status'),
  childProfileInterests: requiredElement('child-profile-interests'),
  childProfileHistoryList: requiredElement('child-profile-history-list'),
  childProfileNewStageButton: requiredElement('child-profile-new-stage-button'),
  childProfileNickname: requiredElement('child-profile-nickname'),
  childProfileObservedAt: requiredElement('child-profile-observed-at'),
  childProfilePanelNote: requiredElement('child-profile-panel-note'),
  childProfileReloadButton: requiredElement('child-profile-reload-button'),
  childProfileRoutineCount: requiredElement('child-profile-routine-count'),
  childProfileRoutineNotes: requiredElement('child-profile-routine-notes'),
  childProfileSaveButton: requiredElement('child-profile-save-button'),
  childProfileSaveIdentityButton: requiredElement('child-profile-save-identity-button'),
  childProfileSection: requiredElement('child-profile-section'),
  childProfilePanelBasic: requiredElement('child-profile-panel-basic'),
  childProfileTabAsq: requiredElement('child-profile-tab-asq'),
  childProfileTabBasic: requiredElement('child-profile-tab-basic'),
  childProfileTabHealth: requiredElement('child-profile-tab-health'),
  childProfileTestButton: requiredElement('child-profile-test-button'),
  connectionState: requiredElement('connection-state'),
  conversationBinding: requiredElement('conversation-binding'),
  conversationAsqBinding: requiredElement('conversation-asq-binding'),
  conversationAsqReport: requiredElement('conversation-asq-report'),
  conversationAsqReportState: requiredElement('conversation-asq-report-state'),
  conversationGate: requiredElement('conversation-gate'),
  conversationGateAction: requiredElement('conversation-gate-action'),
  conversationGateDescription: requiredElement('conversation-gate-description'),
  conversationGateTitle: requiredElement('conversation-gate-title'),
  conversationDescription: requiredElement('conversation-description'),
  conversationList: requiredElement('conversation-list'),
  conversationListState: requiredElement('conversation-list-state'),
  credentialState: requiredElement('credential-state'),
  deleteConversationButton: requiredElement('delete-conversation-button'),
  documentParserLocalState: requiredElement('document-parser-local-state'),
  documentParserLocalStatus: requiredElement('document-parser-local-status'),
  documentParserDoclingState: requiredElement('document-parser-docling-state'),
  documentParserDoclingStatus: requiredElement('document-parser-docling-status'),
  documentParserQwenState: requiredElement('document-parser-qwen-state'),
  documentParserQwenStatus: requiredElement('document-parser-qwen-status'),
  documentParserSaveButton: requiredElement('document-parser-save-button'),
  documentParserSelect: requiredElement('document-parser-select'),
  documentParserSettings: requiredElement('document-parser-settings'),
  documentParserStatus: requiredElement('document-parser-status'),
  documentIntake: requiredElement('document-intake'),
  documentIntakeAnalyze: requiredElement('document-intake-analyze'),
  documentIntakeExportFeedback: requiredElement('document-intake-export-feedback'),
  documentIntakeFields: requiredElement('document-intake-fields'),
  documentIntakeFile: requiredElement('document-intake-file'),
  documentIntakeOpenTarget: requiredElement('document-intake-open-target'),
  documentIntakeParser: requiredElement('document-intake-parser'),
  documentIntakeResult: requiredElement('document-intake-result'),
  documentIntakeRoute: requiredElement('document-intake-route'),
  documentIntakeStatus: requiredElement('document-intake-status'),
  documentIntakeTarget: requiredElement('document-intake-target'),
  emptyChat: requiredElement('empty-chat'),
  footerStatus: requiredElement('footer-status'),
  healthExamAccessState: requiredElement('health-exam-access-state'),
  healthExamAgeMonths: requiredElement('health-exam-age-months'),
  healthExamAnalysisEngine: requiredElement('health-exam-analysis-engine'),
  healthExamAnalysisIssues: requiredElement('health-exam-analysis-issues'),
  healthExamAnalysisResult: requiredElement('health-exam-analysis-result'),
  healthExamAnalysisSummary: requiredElement('health-exam-analysis-summary'),
  healthExamAnalyzeButton: requiredElement('health-exam-analyze-button'),
  healthExamAssessment: requiredElement('health-exam-assessment'),
  healthExamDate: requiredElement('health-exam-date'),
  healthExamDocumentType: requiredElement('health-exam-document-type'),
  healthExamFollowUpDate: requiredElement('health-exam-follow-up-date'),
  healthExamForm: requiredElement('health-exam-form'),
  healthExamFormTitle: requiredElement('health-exam-form-title'),
  healthExamFormVersion: requiredElement('health-exam-form-version'),
  healthExamFormStatus: requiredElement('health-exam-form-status'),
  healthExamHeadCircumference: requiredElement('health-exam-head-circumference'),
  healthExamHeight: requiredElement('health-exam-height'),
  healthExamImagePreview: requiredElement('health-exam-source-image-preview'),
  healthExamPanel: requiredElement('child-profile-panel-health'),
  healthExamParserOutcome: requiredElement('health-exam-parser-outcome'),
  healthExamParserSelect: requiredElement('health-exam-parser-select'),
  healthExamPdfPreview: requiredElement('health-exam-source-pdf-preview'),
  healthExamPreviewCloseButton: requiredElement('health-exam-preview-close-button'),
  healthExamProcessingStatus: requiredElement('health-exam-processing-status'),
  healthExamReloadButton: requiredElement('health-exam-reload-button'),
  healthExamReportCount: requiredElement('health-exam-report-count'),
  healthExamReportList: requiredElement('health-exam-report-list'),
  healthExamReviewedAgainstSource: requiredElement('health-exam-reviewed-against-source'),
  healthExamResetButton: requiredElement('health-exam-reset-button'),
  healthExamSaveButton: requiredElement('health-exam-save-button'),
  healthExamSchemaTarget: requiredElement('health-exam-schema-target'),
  healthExamSelectedFile: requiredElement('health-exam-selected-file'),
  healthExamSemanticOutcome: requiredElement('health-exam-semantic-outcome'),
  healthExamSourceFile: requiredElement('health-exam-source-file'),
  healthExamSourcePreview: requiredElement('health-exam-source-preview'),
  healthExamTeethCount: requiredElement('health-exam-teeth-count'),
  healthExamTrendContainer: requiredElement('health-exam-trend-container'),
  healthExamWeight: requiredElement('health-exam-weight'),
  healthAnswerState: requiredElement('health-answer-state'),
  identitySummary: requiredElement('identity-summary'),
  knowledgeAccessState: requiredElement('knowledge-access-state'),
  knowledgeApiKey: requiredElement('knowledge-api-key'),
  knowledgeApproval: requiredElement('knowledge-approval'),
  knowledgeEndpoint: requiredElement('knowledge-endpoint'),
  knowledgeEngine: requiredElement('knowledge-engine'),
  knowledgeForm: requiredElement('knowledge-form'),
  knowledgePreviewButton: requiredElement('knowledge-preview-button'),
  knowledgePreviewResults: requiredElement('knowledge-preview-results'),
  knowledgeQuery: requiredElement('knowledge-query'),
  knowledgeResult: requiredElement('knowledge-result'),
  knowledgeSaveButton: requiredElement('knowledge-save-button'),
  knowledgeSection: requiredElement('knowledge-section'),
  knowledgeTargetId: requiredElement('knowledge-target-id'),
  knowledgeTargetLabel: requiredElement('knowledge-target-label'),
  knowledgeTestButton: requiredElement('knowledge-test-button'),
  lastSource: requiredElement('last-source'),
  loginButton: requiredElement('login-button'),
  loginMethods: requiredElement('login-methods'),
  logoutButton: requiredElement('logout-button'),
  logoutNote: requiredElement('logout-note'),
  memberAvatar: requiredElement('member-avatar'),
  memberLabel: requiredElement('member-label'),
  messageForm: requiredElement('message-form'),
  messageInput: requiredElement('message-input'),
  newConversationButton: requiredElement('new-conversation-button'),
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
  refreshConversationsButton: requiredElement('refresh-conversations-button'),
  refreshKnowledgeButton: requiredElement('refresh-knowledge-button'),
  refreshProvidersButton: requiredElement('refresh-providers-button'),
  replyState: requiredElement('reply-state'),
  selectedFile: requiredElement('selected-file'),
  sendButton: requiredElement('send-button'),
  sessionDescription: requiredElement('session-description'),
  sessionNote: requiredElement('session-note'),
  sessionTime: requiredElement('session-time'),
  toast: requiredElement('toast'),
});

const asqDomainControls = Object.freeze({
  communication: Object.freeze({
    score: elements.asqScoreCommunication,
    result: elements.asqResultCommunication,
  }),
  grossMotor: Object.freeze({
    score: elements.asqScoreGrossMotor,
    result: elements.asqResultGrossMotor,
  }),
  fineMotor: Object.freeze({
    score: elements.asqScoreFineMotor,
    result: elements.asqResultFineMotor,
  }),
  problemSolving: Object.freeze({
    score: elements.asqScoreProblemSolving,
    result: elements.asqResultProblemSolving,
  }),
  personalSocial: Object.freeze({
    score: elements.asqScorePersonalSocial,
    result: elements.asqResultPersonalSocial,
  }),
});

const healthExamControls = Object.freeze({
  examDate: elements.healthExamDate,
  ageMonths: elements.healthExamAgeMonths,
  'measurements.heightCm': elements.healthExamHeight,
  'measurements.weightKg': elements.healthExamWeight,
  'measurements.headCircumferenceCm': elements.healthExamHeadCircumference,
  'measurements.teethCount': elements.healthExamTeethCount,
  assessment: elements.healthExamAssessment,
  followUpDate: elements.healthExamFollowUpDate,
});

const clientState = {
  authenticated: false,
  activeConversation: null,
  asqBusy: false,
  asqCanConfirm: false,
  asqCanDeactivate: false,
  asqCanEdit: false,
  asqEditingReport: null,
  asqFormSourceFile: undefined,
  asqLoadState: 'idle',
  asqOcrAbortController: undefined,
  asqOcrBusy: false,
  asqOcrProvider: undefined,
  asqOcrRequestGeneration: 0,
  asqOcrStatusGeneration: 0,
  asqOcrStatusState: 'idle',
  asqPreviewObjectUrl: undefined,
  asqRetainedSourceFile: undefined,
  asqReports: Object.freeze([]),
  asqRequestGeneration: 0,
  asqRetry: undefined,
  busy: false,
  childProfileBusy: false,
  childProfileCanConfirm: false,
  childProfileCanDeactivateConfirmed: false,
  childProfileCanDiscardDraft: false,
  childProfileCanEdit: false,
  childProfileConflict: false,
  childProfileConfirmed: null,
  childProfileDraft: null,
  childProfileHistory: Object.freeze([]),
  childProfileDirty: false,
  childProfileIdentityDirty: false,
  childProfileIdentityEditing: false,
  childProfileLoadState: 'idle',
  childProfileObservationDirty: false,
  childProfileRequestGeneration: 0,
  childProfileVersion: 0,
  csrfToken: '',
  conversationDeleteBusy: false,
  conversationBindingVerified: false,
  conversationAsqBindingUnavailable: false,
  conversationDetailBusy: false,
  conversationDetailGeneration: 0,
  conversationListBusy: false,
  conversationListGeneration: 0,
  conversationLoadState: 'idle',
  conversations: Object.freeze([]),
  expiresAt: '',
  feedbackBusyRequestIds: new Set(),
  healthExamAbortController: undefined,
  healthExamBusy: false,
  healthExamCanConfirm: false,
  healthExamCanDeactivate: false,
  healthExamCanEdit: false,
  healthExamEditingReport: null,
  healthExamLoadState: 'idle',
  healthExamPreviewObjectUrl: undefined,
  healthExamRequestGeneration: 0,
  healthExamSourceFile: undefined,
  healthExamRetainedSourceFile: undefined,
  healthExamReports: Object.freeze([]),
  healthExamRetry: undefined,
  healthExamStatus: undefined,
  healthExamStatusGeneration: 0,
  healthExamStatusState: 'idle',
  healthAnswersEnabled: false,
  knowledgeBusy: false,
  knowledgeCanManage: false,
  knowledgeConfigured: false,
  knowledgeEngineId: 'anythingllm',
  knowledgeLoadState: 'idle',
  knowledgeRequestGeneration: 0,
  knowledgeTargetId: null,
  memberLabel: '已登录成员',
  newConversation: false,
  newConversationAsq3Report: null,
  quickLoginEnabled: false,
  providerBusy: false,
  providerCanManage: false,
  providerLoadState: 'idle',
  providerRequestGeneration: 0,
  providers: Object.freeze([]),
  documentParsers: Object.freeze([]),
  documentIntakeAbortController: undefined,
  documentIntakeBusy: false,
  documentIntakeFile: undefined,
  documentIntakeResult: undefined,
  documentIntakeReviewStartedAt: undefined,
  retry: undefined,
  selectedProviderId: null,
  selectedDocumentParserId: 'local_pipeline',
  sessionGeneration: 0,
  storageAvailable: false,
  timer: undefined,
  toastTimer: undefined,
  turnBusy: false,
  turnGeneration: 0,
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
    typeof payload.healthAnswers !== 'boolean' ||
    payload.proofLogin !== true
  ) {
    return undefined;
  }
  return Object.freeze({
    quickLogin: payload.quickLogin,
    healthAnswers: payload.healthAnswers,
  });
}

function applyLoginOptions(quickLoginEnabled, healthAnswersEnabled) {
  clientState.quickLoginEnabled = quickLoginEnabled;
  clientState.healthAnswersEnabled = healthAnswersEnabled;
  elements.quickLoginPanel.hidden = !quickLoginEnabled;
  elements.proofLoginDetails.open = !quickLoginEnabled;
  setText(
    elements.healthAnswerState,
    healthAnswersEnabled ? '实验性健康回答：已开启' : '实验性健康回答：已关闭',
  );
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
    applyLoginOptions(options.quickLogin, options.healthAnswers);
  } catch {
    // Older or temporarily unavailable services can still use the proof login path.
    applyLoginOptions(false, false);
  }
}

async function requestJson(path, options = {}) {
  const { timeoutMs = REQUEST_TIMEOUT_MS, signal: externalSignal, ...fetchOptions } = options;
  const controller = new globalThis.AbortController();
  let timedOut = false;
  const timeout = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const abortFromCaller = () => controller.abort();
  if (externalSignal?.aborted) controller.abort();
  else externalSignal?.addEventListener('abort', abortFromCaller, { once: true });
  let response;
  try {
    response = await globalThis.fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...fetchOptions,
      signal: controller.signal,
    });
  } catch {
    if (timedOut) {
      throw new AlphaRequestError(0, 'request_timeout', 'OCR 在限定时间内没有完成。', true);
    }
    throw new AlphaRequestError(0, 'network_failure', '无法连接本地 Alpha 服务。', true);
  } finally {
    globalThis.clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', abortFromCaller);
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
  if (code === 'generation_provider_not_selected') return '新对话还没有可用的当前模型。';
  if (code === 'conversation_provider_unavailable')
    return '这个对话原先绑定的模型配置已不可用；请恢复原配置或新建对话。';
  if (code === 'conversation_read_only') return '这条历史对话只能查看，不能继续发送。';
  if (code === 'provider_authentication_failed') return 'API Key 无效或没有调用该模型的权限。';
  if (code === 'provider_rate_limited') return '供应商限流或额度不足，请稍后重试或检查账户额度。';
  if (code === 'provider_timeout') return '供应商在限定时间内没有响应，请稍后重试。';
  if (code === 'provider_configuration_invalid')
    return '供应商配置无效，请检查 Key 和 Qwen Workspace ID。';
  if (code === 'provider_response_invalid') return '供应商返回内容不符合当前模型的结构化输出契约。';
  if (code === 'provider_upstream_error') return '供应商服务暂时不可用，请稍后重试。';
  if (code === 'asq3_report_capacity_reached')
    return 'ASQ-3 报告最多保留 256 份，请先整理已有报告；放弃草稿或停用报告仍算保留历史，不会释放名额。';
  if (code === 'asq3_report_version_conflict')
    return '这份 ASQ-3 报告已被其他操作更新；当前输入仍保留，请重新载入后核对。';
  if (code === 'asq3_report_binding_unavailable')
    return '这个对话绑定的 ASQ-3 报告已不可用；历史仍可查看，但不能继续发送。';
  if (code === 'health_exam_capacity_reached') return '体检报告最多保留 256 份，请先整理已有记录。';
  if (code === 'health_exam_version_conflict')
    return '这份体检报告已被其他操作更新；当前输入仍保留，请重新载入后核对。';
  if (code === 'ocr_disabled') return '当前未启用 OCR，仍可以对照原件手工录入。';
  if (code === 'ocr_local_unavailable') return '本地 OCR 引擎暂不可用，请检查本机环境或手工录入。';
  if (code === 'ocr_pdf_unsupported') return '当前云端 OCR 只支持 JPG/PNG，PDF 原件不会上传。';
  if (code === 'ocr_pdf_limit_exceeded') return 'PDF 页数超过本地 OCR 上限，请手工录入。';
  if (code === 'ocr_pdf_render_failed') return 'PDF 无法在本机安全转换为 OCR 图像，请手工录入。';
  if (code === 'ocr_not_approved') return '云端 OCR 尚未通过家庭数据批准，原件未发送。';
  if (code === 'ocr_disclosure_consent_required') return '云端 OCR 需要对这一次原件外发单独确认。';
  if (code === 'ocr_source_too_large') return '这份原件超过当前 OCR 引擎的大小上限。';
  if (code === 'ocr_unsupported_media') return '当前 OCR 不支持这种原件格式。';
  if (code === 'ocr_authentication_failed') return '云端 OCR 认证失败，原件未获得有效识别。';
  if (code === 'ocr_rate_limited') return '云端 OCR 当前限流，请稍后手动重试。';
  if (code === 'ocr_timeout') return 'OCR 识别超时，当前表单和原件仍保留。';
  if (code === 'ocr_response_invalid') return 'OCR 返回的候选数据无效，未预填任何字段。';
  if (code === 'ocr_upstream_unavailable') return '云端 OCR 服务暂不可用，请稍后手动重试。';
  if (code === 'ocr_unavailable') return 'OCR 请求已取消，当前表单未改变。';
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

function currentLocalDateString(date = new Date()) {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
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

function validChildProfileObservedAt(value, birthDate) {
  if (!validChildProfileBirthDate(value) || !validChildProfileBirthDate(birthDate)) return false;
  return value >= birthDate;
}

function childAgeMonthsAt(birthDate, observedAt) {
  if (!validChildProfileObservedAt(observedAt, birthDate)) return undefined;
  const [birthYear, birthMonth, birthDay] = birthDate.split('-').map(Number);
  const [observedYear, observedMonth, observedDay] = observedAt.split('-').map(Number);
  const months = (observedYear - birthYear) * 12 + observedMonth - birthMonth;
  return months - (observedDay < birthDay ? 1 : 0);
}

function childProfileStageLabel(profile) {
  const ageMonths = childAgeMonthsAt(profile.birthDate, profile.observedAt);
  return ageMonths === undefined ? profile.observedAt : `${profile.observedAt} · ${ageMonths} 月龄`;
}

function validAsqAssessmentDate(value) {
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
    value <= currentLocalDateString()
  );
}

function validProfileTimestamp(value) {
  if (typeof value !== 'string') return false;
  const timestamp = new Date(value);
  return Number.isFinite(timestamp.getTime()) && timestamp.toISOString() === value;
}

function childProfileFromPayload(value) {
  if (!isRecord(value)) return undefined;
  const nickname = stringValue(value.nickname).trim();
  const birthDate = stringValue(value.birthDate);
  const observedAt = stringValue(value.observedAt);
  const routineNotes = stringValue(value.routineNotes).replaceAll('\r\n', '\n').trim();
  if (
    nickname.length < 1 ||
    utf8ByteLength(nickname) > CHILD_PROFILE_NICKNAME_MAX_BYTES ||
    hasDisallowedProfileControlCharacter(nickname) ||
    !validChildProfileBirthDate(birthDate) ||
    !validChildProfileObservedAt(observedAt, birthDate) ||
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
    observedAt,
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
    value.version > 2_147_483_647 ||
    value.status !== expectedStatus ||
    profile === undefined ||
    !validProfileTimestamp(updatedAt) ||
    (confirmedAt !== null && !validProfileTimestamp(confirmedAt)) ||
    (expectedStatus === 'draft' && confirmedAt !== null) ||
    (expectedStatus === 'confirmed' && confirmedAt === null) ||
    (confirmedAt !== null && confirmedAt > updatedAt)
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

const childProfileHistoryStatuses = new Set(['draft', 'confirmed', 'superseded']);
const childProfileRetirementReasons = new Set([
  'replaced_draft',
  'replaced_confirmed',
  'discarded_draft',
  'deactivated_confirmed',
  'legacy_superseded',
]);

function childProfileHistoryEntryFromPayload(value) {
  if (!isRecord(value)) return undefined;
  const profile = childProfileFromPayload(value.profile);
  const updatedAt = stringValue(value.updatedAt);
  const confirmedAt = value.confirmedAt ?? null;
  const retiredAt = value.retiredAt ?? null;
  const retirementReason = value.retirementReason ?? null;
  const active = value.status === 'draft' || value.status === 'confirmed';
  const supersededDraft =
    retirementReason === 'replaced_draft' || retirementReason === 'discarded_draft';
  const supersededConfirmed =
    retirementReason === 'replaced_confirmed' || retirementReason === 'deactivated_confirmed';
  if (
    !Number.isSafeInteger(value.version) ||
    value.version < 1 ||
    value.version > 2_147_483_647 ||
    !childProfileHistoryStatuses.has(value.status) ||
    profile === undefined ||
    !validProfileTimestamp(updatedAt) ||
    (confirmedAt !== null && !validProfileTimestamp(confirmedAt)) ||
    (retiredAt !== null && !validProfileTimestamp(retiredAt)) ||
    (retirementReason !== null && !childProfileRetirementReasons.has(retirementReason)) ||
    (active && (retiredAt !== null || retirementReason !== null)) ||
    (value.status === 'draft' && confirmedAt !== null) ||
    (value.status === 'confirmed' && confirmedAt === null) ||
    (value.status === 'superseded' && (retiredAt === null || retirementReason === null)) ||
    (supersededDraft && confirmedAt !== null) ||
    (supersededConfirmed && confirmedAt === null) ||
    (confirmedAt !== null && confirmedAt > updatedAt) ||
    (retiredAt !== null && retiredAt > updatedAt) ||
    (confirmedAt !== null && retiredAt !== null && confirmedAt > retiredAt)
  ) {
    return undefined;
  }
  return Object.freeze({
    version: value.version,
    status: value.status,
    profile,
    updatedAt,
    confirmedAt,
    retiredAt,
    retirementReason,
  });
}

function childProfileStateFromPayload(payload) {
  if (
    !isRecord(payload) ||
    !Number.isSafeInteger(payload.version) ||
    payload.version < 0 ||
    payload.version > 2_147_483_647 ||
    typeof payload.canEdit !== 'boolean' ||
    typeof payload.canConfirm !== 'boolean' ||
    typeof payload.canDiscardDraft !== 'boolean' ||
    typeof payload.canDeactivateConfirmed !== 'boolean'
  ) {
    return undefined;
  }

  const draft =
    payload.draft === null ? null : childProfileSnapshotFromPayload(payload.draft, 'draft');
  const confirmed =
    payload.confirmed === null
      ? null
      : childProfileSnapshotFromPayload(payload.confirmed, 'confirmed');
  const history = [];
  if (!Array.isArray(payload.history) || payload.history.length > 10) return undefined;
  for (const value of payload.history) {
    const entry = childProfileHistoryEntryFromPayload(value);
    if (
      entry === undefined ||
      entry.version > payload.version ||
      history.some(({ version }) => version === entry.version) ||
      (history.length > 0 && history[history.length - 1].version <= entry.version)
    ) {
      return undefined;
    }
    history.push(entry);
  }
  if (
    draft === undefined ||
    confirmed === undefined ||
    (draft !== null && draft.version > payload.version) ||
    (confirmed !== null && confirmed.version > payload.version) ||
    (payload.version === 0 ? history.length !== 0 : history[0]?.version !== payload.version) ||
    payload.canDiscardDraft !== (draft !== null) ||
    (confirmed === null && payload.canDeactivateConfirmed)
  ) {
    return undefined;
  }
  return Object.freeze({
    version: payload.version,
    canEdit: payload.canEdit,
    canConfirm: payload.canConfirm,
    canDiscardDraft: payload.canDiscardDraft,
    canDeactivateConfirmed: payload.canDeactivateConfirmed,
    draft,
    confirmed,
    history: Object.freeze(history),
  });
}

function emptyChildProfile() {
  return Object.freeze({
    nickname: '',
    birthDate: '',
    observedAt: currentUtcDateString(),
    interests: Object.freeze([]),
    routineNotes: '',
  });
}

function currentChildProfileSource() {
  return (
    clientState.childProfileDraft?.profile ?? clientState.childProfileConfirmed?.profile ?? null
  );
}

function syncChildProfileDirtyState() {
  clientState.childProfileDirty =
    clientState.childProfileIdentityDirty || clientState.childProfileObservationDirty;
}

function fillChildProfileForm(profile) {
  elements.childProfileNickname.value = profile.nickname;
  elements.childProfileBirthDate.value = profile.birthDate;
  elements.childProfileObservedAt.value = profile.observedAt;
  elements.childProfileObservedAt.min = profile.birthDate;
  elements.childProfileObservedAt.max = currentUtcDateString();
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
  appendChildProfileFact(facts, '阶段记录', childProfileStageLabel(snapshot.profile));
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

const childProfileHistoryStatusLabels = Object.freeze({
  draft: '草稿',
  confirmed: '已确认',
  superseded: '已退役',
});
const childProfileRetirementLabels = Object.freeze({
  replaced_draft: '被新草稿替代',
  replaced_confirmed: '被新确认版本替代',
  discarded_draft: '草稿已放弃',
  deactivated_confirmed: '已停止后续使用',
  legacy_superseded: '历史版本',
});

function childProfileTimelineStatus(entry) {
  if (entry.status === 'confirmed') return '当前已确认阶段';
  if (entry.retirementReason === 'replaced_confirmed') return '已确认历史阶段';
  if (entry.retirementReason === 'deactivated_confirmed') return '已停用历史阶段';
  return childProfileHistoryStatusLabels[entry.status];
}

function childProfileDifferenceSummary(current, adjacent) {
  if (adjacent === undefined) return '这是列表中最早的版本';
  const changed = [];
  if (current.nickname !== adjacent.nickname) changed.push('昵称');
  if (current.birthDate !== adjacent.birthDate) changed.push('出生日期');
  if (current.observedAt !== adjacent.observedAt) changed.push('阶段日期');
  if (current.interests.join('\u0000') !== adjacent.interests.join('\u0000')) changed.push('兴趣');
  if (current.routineNotes !== adjacent.routineNotes) changed.push('作息备注');
  return changed.length === 0 ? '与相邻版本内容相同' : `相较相邻版本变更：${changed.join('、')}`;
}

function renderChildProfileHistory(history) {
  if (history.length === 0) {
    const empty = createElement('div', 'child-profile-empty child-profile-empty--compact');
    empty.append(createElement('strong', undefined, '还没有版本历史'));
    elements.childProfileHistoryList.replaceChildren(empty);
    return;
  }
  const fragment = documentRef.createDocumentFragment();
  const timeline = [...history].sort(
    (left, right) =>
      right.profile.observedAt.localeCompare(left.profile.observedAt) ||
      right.version - left.version,
  );
  for (const [index, entry] of timeline.entries()) {
    const details = createElement('details', 'child-profile-history-entry');
    const summary = createElement('summary');
    summary.append(
      createElement(
        'strong',
        undefined,
        `v${entry.version} · ${childProfileTimelineStatus(entry)}`,
      ),
      createElement(
        'span',
        undefined,
        entry.retiredAt === null
          ? entry.confirmedAt === null
            ? formatProfileTimestamp(entry.updatedAt)
            : `确认于 ${formatProfileTimestamp(entry.confirmedAt)}`
          : `${childProfileRetirementLabels[entry.retirementReason] ?? '已退役'} · ${formatProfileTimestamp(entry.retiredAt)}`,
      ),
    );
    const difference = createElement(
      'p',
      'child-profile-history-entry__difference',
      childProfileDifferenceSummary(entry.profile, timeline[index + 1]?.profile),
    );
    const facts = createElement('dl', 'child-profile-facts');
    appendChildProfileFact(facts, '昵称', entry.profile.nickname);
    appendChildProfileFact(facts, '出生日期', entry.profile.birthDate);
    appendChildProfileFact(facts, '阶段记录', childProfileStageLabel(entry.profile));
    appendChildProfileFact(
      facts,
      '兴趣与偏好',
      entry.profile.interests.length === 0 ? '未填写' : entry.profile.interests.join('、'),
    );
    appendChildProfileFact(
      facts,
      '作息备注',
      entry.profile.routineNotes.length === 0 ? '未填写' : entry.profile.routineNotes,
    );
    details.append(summary, difference, facts);
    fragment.append(details);
  }
  elements.childProfileHistoryList.replaceChildren(fragment);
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
  clientState.childProfileCanDiscardDraft = state.canDiscardDraft;
  clientState.childProfileCanDeactivateConfirmed = state.canDeactivateConfirmed;
  clientState.childProfileDraft = state.draft;
  clientState.childProfileConfirmed = state.confirmed;
  clientState.childProfileHistory = state.history;
  clientState.childProfileConflict = false;
  clientState.childProfileDirty = false;
  clientState.childProfileIdentityDirty = false;
  clientState.childProfileIdentityEditing = false;
  clientState.childProfileLoadState = 'ready';
  clientState.childProfileObservationDirty = false;

  fillChildProfileForm(state.draft?.profile ?? state.confirmed?.profile ?? emptyChildProfile());
  renderChildProfileConfirmed(state.confirmed);
  renderChildProfileHistory(state.history);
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
  clientState.childProfileCanDeactivateConfirmed = false;
  clientState.childProfileCanDiscardDraft = false;
  clientState.childProfileCanEdit = false;
  clientState.childProfileConflict = false;
  clientState.childProfileConfirmed = null;
  clientState.childProfileDraft = null;
  clientState.childProfileHistory = Object.freeze([]);
  clientState.childProfileDirty = false;
  clientState.childProfileIdentityDirty = false;
  clientState.childProfileIdentityEditing = false;
  clientState.childProfileLoadState = 'idle';
  clientState.childProfileObservationDirty = false;
  clientState.childProfileVersion = 0;
  elements.childProfileSection.setAttribute('aria-busy', 'false');
  fillChildProfileForm(emptyChildProfile());
  setText(elements.childProfileDraftVersion, '尚未载入');
  elements.childProfileDraftVersion.className = 'child-profile-version';
  setText(elements.childProfileAccessState, '等待登录');
  elements.childProfileAccessState.className = 'connection-state';
  setText(elements.childProfilePanelNote, '登录后，页面会读取当前草稿与已经确认的资料版本。');
  setText(elements.childProfileFormStatus, '登录后可以编辑资料草稿。');
  setText(elements.childProfileSaveButton, '保存初始资料草稿');
  setText(elements.childProfileSaveIdentityButton, '保存基础资料草稿');
  setText(elements.childProfileConfirmButton, '妻子确认并启用');
  setText(elements.childProfileDiscardButton, '放弃草稿');
  setText(elements.childProfileDeactivateButton, '停用当前资料');
  renderChildProfileUnavailable('尚未读取资料', '登录后会显示当前已确认版本。');
  renderChildProfileHistory([]);
  updateChildProfileControlAvailability();
}

function updateChildProfileControlAvailability() {
  const ready =
    clientState.authenticated &&
    clientState.childProfileLoadState === 'ready' &&
    !clientState.childProfileConflict;
  const editingDisabled =
    !ready || !clientState.childProfileCanEdit || clientState.childProfileBusy || clientState.busy;
  const hasProfile = currentChildProfileSource() !== null;
  const identityEditing = hasProfile && clientState.childProfileIdentityEditing;
  elements.childProfileNickname.disabled = editingDisabled || (hasProfile && !identityEditing);
  elements.childProfileBirthDate.disabled = editingDisabled || (hasProfile && !identityEditing);
  for (const control of [
    elements.childProfileObservedAt,
    elements.childProfileInterests,
    elements.childProfileRoutineNotes,
  ]) {
    control.disabled = editingDisabled || identityEditing;
  }
  elements.childProfileEditIdentityButton.hidden = !hasProfile || identityEditing;
  elements.childProfileSaveIdentityButton.hidden = !identityEditing;
  elements.childProfileCancelIdentityButton.hidden = !identityEditing;
  elements.childProfileEditIdentityButton.disabled =
    editingDisabled || clientState.childProfileObservationDirty;
  elements.childProfileSaveIdentityButton.disabled =
    editingDisabled || !clientState.childProfileIdentityDirty;
  elements.childProfileCancelIdentityButton.disabled = editingDisabled;
  elements.childProfileSaveButton.disabled = editingDisabled || identityEditing;
  elements.childProfileNewStageButton.disabled = editingDisabled || identityEditing;
  setText(elements.childProfileSaveButton, hasProfile ? '保存阶段记录草稿' : '保存初始资料草稿');
  elements.childProfileConfirmButton.disabled =
    !ready ||
    !clientState.childProfileCanConfirm ||
    clientState.childProfileDraft === null ||
    clientState.childProfileDirty ||
    clientState.childProfileIdentityEditing ||
    clientState.childProfileBusy ||
    clientState.busy;
  elements.childProfileDiscardButton.disabled =
    !ready ||
    !clientState.childProfileCanDiscardDraft ||
    clientState.childProfileDraft === null ||
    clientState.childProfileBusy ||
    clientState.busy;
  elements.childProfileDeactivateButton.disabled =
    !ready ||
    !clientState.childProfileCanDeactivateConfirmed ||
    clientState.childProfileConfirmed === null ||
    clientState.childProfileBusy ||
    clientState.busy;
  elements.childProfileTestButton.disabled =
    !ready ||
    clientState.childProfileConfirmed === null ||
    clientState.childProfileBusy ||
    clientState.busy ||
    clientState.turnBusy ||
    clientState.conversationListBusy ||
    clientState.conversationDeleteBusy;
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
    clientState.childProfileCanDiscardDraft = false;
    clientState.childProfileCanDeactivateConfirmed = false;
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

function childProfileIdentityFromForm() {
  const nickname = elements.childProfileNickname.value.trim();
  const birthDate = elements.childProfileBirthDate.value;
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
  return Object.freeze({ identity: Object.freeze({ nickname, birthDate }) });
}

function childProfileObservationFromForm(birthDate) {
  const observedAt = elements.childProfileObservedAt.value;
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
  if (!validChildProfileObservedAt(observedAt, birthDate)) {
    return Object.freeze({ error: '阶段记录日期不能早于出生日期，也不能晚于今天。' });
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
    observation: Object.freeze({ observedAt, interests, routineNotes }),
  });
}

function childProfileFromForm() {
  const identityValue = childProfileIdentityFromForm();
  if (identityValue.identity === undefined) return identityValue;
  const observationValue = childProfileObservationFromForm(identityValue.identity.birthDate);
  if (observationValue.observation === undefined) return observationValue;
  return Object.freeze({
    profile: Object.freeze({ ...identityValue.identity, ...observationValue.observation }),
  });
}

function startNewChildProfileStage() {
  if (
    !clientState.authenticated ||
    !clientState.childProfileCanEdit ||
    clientState.childProfileLoadState !== 'ready' ||
    clientState.childProfileBusy ||
    clientState.busy
  ) {
    return;
  }
  elements.childProfileObservedAt.value = currentUtcDateString();
  elements.childProfileInterests.value = '';
  elements.childProfileRoutineNotes.value = '';
  markChildProfileObservationDirty();
  elements.childProfileInterests.focus();
  showToast('已保留基础资料并新建今天的阶段记录；填写后保存并确认即可进入时间线。');
}

function beginChildProfileIdentityEdit() {
  if (
    currentChildProfileSource() === null ||
    clientState.childProfileObservationDirty ||
    clientState.childProfileBusy ||
    clientState.busy
  ) {
    return;
  }
  clientState.childProfileIdentityEditing = true;
  clientState.childProfileIdentityDirty = false;
  syncChildProfileDirtyState();
  setText(
    elements.childProfileFormStatus,
    '正在单独修改昵称或出生日期；阶段日期、兴趣和作息已锁定，不会随本次提交改变。',
  );
  updateChildProfileControlAvailability();
  elements.childProfileNickname.focus();
}

function cancelChildProfileIdentityEdit() {
  const source = currentChildProfileSource();
  if (source === null || clientState.childProfileBusy) return;
  elements.childProfileNickname.value = source.nickname;
  elements.childProfileBirthDate.value = source.birthDate;
  elements.childProfileObservedAt.min = source.birthDate;
  clientState.childProfileIdentityDirty = false;
  clientState.childProfileIdentityEditing = false;
  syncChildProfileDirtyState();
  setText(elements.childProfileFormStatus, '已取消基础资料修改；阶段记录未发生变化。');
  updateChildProfileControlAvailability();
}

async function handleChildProfileIdentitySave() {
  if (
    !clientState.childProfileIdentityEditing ||
    !clientState.childProfileIdentityDirty ||
    currentChildProfileSource() === null ||
    clientState.childProfileBusy ||
    !clientState.authenticated ||
    !clientState.childProfileCanEdit ||
    clientState.childProfileLoadState !== 'ready'
  ) {
    return;
  }
  const formValue = childProfileIdentityFromForm();
  if (formValue.identity === undefined) {
    setText(elements.childProfileFormStatus, formValue.error);
    showToast(formValue.error, true);
    return;
  }

  const generation = ++clientState.childProfileRequestGeneration;
  clientState.childProfileBusy = true;
  elements.childProfileSection.setAttribute('aria-busy', 'true');
  setText(elements.childProfileSaveIdentityButton, '正在保存…');
  setText(elements.childProfileFormStatus, '正在单独保存基础资料草稿…');
  updateChildProfileControlAvailability();
  try {
    const payload = await requestJson('/pilot/v1/child-profile/identity-draft', {
      method: 'PUT',
      headers: postHeaders(clientState.csrfToken, undefined),
      body: JSON.stringify({
        expectedVersion: clientState.childProfileVersion,
        identity: formValue.identity,
      }),
    });
    if (!clientState.authenticated || generation !== clientState.childProfileRequestGeneration)
      return;
    const state = childProfileStateFromPayload(payload);
    if (state === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '保存响应缺少有效宝宝资料状态。');
    }
    applyChildProfileState(state);
    showToast(`基础资料草稿 v${state.draft?.version ?? state.version} 已保存。`);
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
      setText(elements.childProfileSaveIdentityButton, '保存基础资料草稿');
      updateChildProfileControlAvailability();
    }
  }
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
  if (clientState.childProfileIdentityEditing) return;
  const source = currentChildProfileSource();
  const formValue =
    source === null ? childProfileFromForm() : childProfileObservationFromForm(source.birthDate);
  if (formValue.profile === undefined && formValue.observation === undefined) {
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
    const initialProfile = formValue.profile;
    const payload = await requestJson(
      source === null
        ? '/pilot/v1/child-profile/draft'
        : '/pilot/v1/child-profile/observation-draft',
      {
        method: 'PUT',
        headers: postHeaders(clientState.csrfToken, undefined),
        body: JSON.stringify(
          source === null
            ? {
                expectedVersion: clientState.childProfileVersion,
                profile: initialProfile,
              }
            : {
                expectedVersion: clientState.childProfileVersion,
                observation: formValue.observation,
              },
        ),
      },
    );
    if (!clientState.authenticated || generation !== clientState.childProfileRequestGeneration)
      return;
    const state = childProfileStateFromPayload(payload);
    if (state === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '保存响应缺少有效宝宝资料状态。');
    }
    applyChildProfileState(state);
    showToast(
      source === null
        ? `宝宝初始资料草稿 v${state.draft?.version ?? state.version} 已保存。`
        : `兴趣与作息阶段草稿 v${state.draft?.version ?? state.version} 已保存。`,
    );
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
      setText(
        elements.childProfileSaveButton,
        currentChildProfileSource() === null ? '保存初始资料草稿' : '保存阶段记录草稿',
      );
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

async function mutateChildProfileState({
  path,
  method,
  expectedVersion,
  pendingText,
  successText,
}) {
  const generation = ++clientState.childProfileRequestGeneration;
  clientState.childProfileBusy = true;
  elements.childProfileSection.setAttribute('aria-busy', 'true');
  setText(elements.childProfileFormStatus, pendingText);
  updateChildProfileControlAvailability();
  try {
    const payload = await requestJson(path, {
      method,
      headers: postHeaders(clientState.csrfToken, undefined),
      body: JSON.stringify({ expectedVersion }),
    });
    if (!clientState.authenticated || generation !== clientState.childProfileRequestGeneration)
      return;
    const state = childProfileStateFromPayload(payload);
    if (state === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '操作响应缺少有效宝宝资料状态。');
    }
    applyChildProfileState(state);
    showToast(successText);
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.childProfileRequestGeneration)
      return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
    } else if (normalized.status === 409) {
      markChildProfileConflict();
      showToast('资料版本已经变化；请重新载入后核对。', true);
    } else {
      setText(elements.childProfileFormStatus, normalized.publicMessage);
      showToast(normalized.publicMessage, true);
    }
  } finally {
    if (generation === clientState.childProfileRequestGeneration) {
      clientState.childProfileBusy = false;
      elements.childProfileSection.setAttribute('aria-busy', 'false');
      setText(elements.childProfileDiscardButton, '放弃草稿');
      setText(elements.childProfileDeactivateButton, '停用当前资料');
      updateChildProfileControlAvailability();
    }
  }
}

function handleChildProfileDiscard() {
  if (
    clientState.childProfileBusy ||
    !clientState.authenticated ||
    !clientState.childProfileCanDiscardDraft ||
    clientState.childProfileDraft === null ||
    clientState.childProfileLoadState !== 'ready'
  ) {
    return;
  }
  if (
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm(
      '确定放弃当前待确认草稿吗？\n\n已确认资料不会改变，后续问答仍会使用当前已启用版本。',
    )
  ) {
    return;
  }
  setText(elements.childProfileDiscardButton, '正在放弃…');
  void mutateChildProfileState({
    path: '/pilot/v1/child-profile/draft',
    method: 'DELETE',
    expectedVersion: clientState.childProfileVersion,
    pendingText: '正在放弃待确认草稿…',
    successText: '待确认草稿已放弃。',
  });
}

function handleChildProfileDeactivate() {
  if (
    clientState.childProfileBusy ||
    !clientState.authenticated ||
    !clientState.childProfileCanDeactivateConfirmed ||
    clientState.childProfileConfirmed === null ||
    clientState.childProfileLoadState !== 'ready'
  ) {
    return;
  }
  if (
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm(
      '确定停用当前已确认资料吗？\n\n停用成功后，新请求不再注入这份结构化资料；版本历史和已有对话都会保留。要干净验证停用效果，请开始新对话。',
    )
  ) {
    return;
  }
  setText(elements.childProfileDeactivateButton, '正在停用…');
  void mutateChildProfileState({
    path: '/pilot/v1/child-profile/deactivate',
    method: 'POST',
    expectedVersion: clientState.childProfileConfirmed.version,
    pendingText: '正在停用资料；已有对话不会删除…',
    successText: '当前资料已停用；请开始新对话验证不再带入这份结构化资料。',
  });
}

function testConfirmedChildProfile() {
  if (
    clientState.childProfileConfirmed === null ||
    clientState.childProfileBusy ||
    clientState.busy ||
    clientState.turnBusy ||
    clientState.conversationListBusy ||
    clientState.conversationDeleteBusy
  ) {
    return;
  }
  if (elements.messageInput.value.length > 0) {
    showToast('当前输入框已有未发送内容；请先发送或清空，再准备资料测试。', true);
    return;
  }
  if (!startNewConversation()) {
    showToast('当前正在处理其他对话操作，请完成后再测试此版本。', true);
    return;
  }
  elements.messageInput.value = '根据宝宝现在的年龄和兴趣，推荐一个十分钟亲子活动。';
  updateCharacterCount();
  elements.messageInput.focus();
  showToast(
    `已按当前 v${clientState.childProfileConfirmed.version} 预填新对话；发送时会读取最新已确认资料，请以回答旁的版本标记为准。`,
  );
}

function markChildProfileIdentityDirty() {
  if (
    !clientState.childProfileIdentityEditing ||
    !clientState.authenticated ||
    clientState.childProfileLoadState !== 'ready' ||
    clientState.childProfileBusy
  ) {
    return;
  }
  clientState.childProfileIdentityDirty = true;
  syncChildProfileDirtyState();
  setText(
    elements.childProfileFormStatus,
    '基础资料有尚未保存的修改；阶段记录不会随本次提交改变。',
  );
  updateChildProfileControlAvailability();
}

function markChildProfileObservationDirty() {
  updateChildProfileRoutineCount();
  if (
    !clientState.authenticated ||
    clientState.childProfileLoadState !== 'ready' ||
    clientState.childProfileBusy
  ) {
    return;
  }
  clientState.childProfileObservationDirty = true;
  syncChildProfileDirtyState();
  setText(
    elements.childProfileFormStatus,
    currentChildProfileSource() === null
      ? '初始资料有尚未保存的修改；首次建档会一并保存基础资料和第一条阶段记录。'
      : '阶段记录有尚未保存的修改；昵称和出生日期不会随本次提交改变。',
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

function selectChildProfileTab(tabName, focusTab = false) {
  const selectedTab = ['basic', 'asq', 'health'].includes(tabName) ? tabName : 'basic';
  for (const [tab, selected] of [
    [elements.childProfileTabBasic, selectedTab === 'basic'],
    [elements.childProfileTabAsq, selectedTab === 'asq'],
    [elements.childProfileTabHealth, selectedTab === 'health'],
  ]) {
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    tab.classList.toggle('is-active', selected);
  }
  elements.childProfilePanelBasic.hidden = selectedTab !== 'basic';
  elements.asqPanel.hidden = selectedTab !== 'asq';
  elements.healthExamPanel.hidden = selectedTab !== 'health';
  if (focusTab) {
    const target =
      selectedTab === 'asq'
        ? elements.childProfileTabAsq
        : selectedTab === 'health'
          ? elements.childProfileTabHealth
          : elements.childProfileTabBasic;
    target.focus();
  }
}

function documentIntakeResultFromPayload(value) {
  if (
    !isRecord(value) ||
    value.intakeVersion !== 'local-document-intake-v1' ||
    value.registryVersion !== 'local-business-schema-registry-v1' ||
    !Array.isArray(value.stages) ||
    value.stages.join(',') !== 'extract,classify,map,evidence,review,persist' ||
    !isRecord(value.documentParsing) ||
    !DOCUMENT_PARSER_IDS.has(value.documentParsing.selectedParser) ||
    !DOCUMENT_PARSER_IDS.has(value.documentParsing.appliedParser) ||
    !['applied', 'fallback'].includes(value.documentParsing.status) ||
    !isRecord(value.routing) ||
    !DOCUMENT_INTAKE_TYPES.has(value.routing.documentType) ||
    !DOCUMENT_INTAKE_ROUTE_SOURCES.has(value.routing.source) ||
    typeof value.routing.confidence !== 'number' ||
    !Number.isFinite(value.routing.confidence) ||
    value.routing.confidence < 0 ||
    value.routing.confidence > 100 ||
    typeof value.routing.targetAvailable !== 'boolean' ||
    !isRecord(value.model) ||
    !ASQ_SEMANTIC_MODEL_STATUSES.has(value.model.status) ||
    !Number.isSafeInteger(value.recognizedLineCount) ||
    value.recognizedLineCount < 0 ||
    !Number.isSafeInteger(value.candidateCount) ||
    value.candidateCount < 0 ||
    value.candidateCount > 12 ||
    !Array.isArray(value.fields) ||
    !Array.isArray(value.uncertainFields) ||
    !Array.isArray(value.missingFields)
  ) {
    return undefined;
  }
  const expectedPaths =
    value.routing.documentType === 'asq3_report'
      ? [...ASQ_OCR_FIELD_NAMES]
      : value.routing.documentType === 'child_health_exam'
        ? [...HEALTH_EXAM_FIELD_PATHS]
        : [];
  if (
    value.fields.length !== expectedPaths.length ||
    value.routing.targetAvailable !== (value.routing.documentType !== 'unknown') ||
    (value.routing.documentType === 'asq3_report' &&
      (value.routing.schemaId !== 'asq3-report/v1' ||
        value.routing.storageTarget !== 'asq3_report_draft')) ||
    (value.routing.documentType === 'child_health_exam' &&
      (value.routing.schemaId !== 'child-health-exam/v1' ||
        value.routing.storageTarget !== 'child_health_exam_draft')) ||
    (value.routing.documentType === 'unknown' &&
      (value.routing.schemaId !== null || value.routing.storageTarget !== null))
  ) {
    return undefined;
  }
  const fields = [];
  const paths = new Set();
  for (const field of value.fields) {
    if (
      !isRecord(field) ||
      !expectedPaths.includes(field.path) ||
      paths.has(field.path) ||
      typeof field.label !== 'string' ||
      !DOCUMENT_INTAKE_FIELD_STATUSES.has(field.status) ||
      !DOCUMENT_INTAKE_FIELD_SOURCES.has(field.source) ||
      (field.value !== null &&
        typeof field.value !== 'string' &&
        (typeof field.value !== 'number' || !Number.isFinite(field.value))) ||
      (field.confidence !== null &&
        (typeof field.confidence !== 'number' ||
          !Number.isFinite(field.confidence) ||
          field.confidence < 0 ||
          field.confidence > 100)) ||
      !Array.isArray(field.evidence) ||
      field.evidence.length > 3
    ) {
      return undefined;
    }
    const evidence = [];
    for (const item of field.evidence) {
      if (
        !isRecord(item) ||
        typeof item.id !== 'string' ||
        !/^[LH][0-9]{4}$/u.test(item.id) ||
        typeof item.text !== 'string' ||
        item.text.length < 1 ||
        item.text.length > 1_000 ||
        (item.page !== null && (!Number.isSafeInteger(item.page) || item.page < 1)) ||
        (item.confidence !== null &&
          (typeof item.confidence !== 'number' ||
            !Number.isFinite(item.confidence) ||
            item.confidence < 0 ||
            item.confidence > 100))
      ) {
        return undefined;
      }
      evidence.push(Object.freeze({ ...item }));
    }
    paths.add(field.path);
    fields.push(Object.freeze({ ...field, evidence: Object.freeze(evidence) }));
  }
  return Object.freeze({
    provider: value.provider,
    documentParsing: Object.freeze({ ...value.documentParsing }),
    routing: Object.freeze({ ...value.routing }),
    model: Object.freeze({ ...value.model }),
    recognizedLineCount: value.recognizedLineCount,
    candidateCount: value.candidateCount,
    uncertainFields: Object.freeze([...value.uncertainFields]),
    missingFields: Object.freeze([...value.missingFields]),
    fields: Object.freeze(fields),
  });
}

function clearDocumentIntake() {
  clientState.documentIntakeAbortController?.abort();
  clientState.documentIntakeAbortController = undefined;
  clientState.documentIntakeBusy = false;
  clientState.documentIntakeFile = undefined;
  clientState.documentIntakeResult = undefined;
  clientState.documentIntakeReviewStartedAt = undefined;
  elements.documentIntakeFile.value = '';
  elements.documentIntakeTarget.value = 'auto';
  elements.documentIntakeResult.hidden = true;
  elements.documentIntakeFields.replaceChildren();
  elements.documentIntake.setAttribute('aria-busy', 'false');
  setText(elements.documentIntakeRoute, '尚未识别');
  setText(
    elements.documentIntakeStatus,
    clientState.authenticated
      ? '请选择一份资料；点击解析前不会读取或上传文件。'
      : '登录后可使用当前已应用的资料解析方式。',
  );
  updateDocumentIntakeAvailability();
}

function updateDocumentIntakeAvailability() {
  const parser = selectedDocumentParser();
  const parserLabel = parser?.label ?? documentParserPresentations.local_pipeline.label;
  setText(
    elements.documentIntakeParser,
    clientState.authenticated ? `当前：${parserLabel}` : '等待登录',
  );
  elements.documentIntakeParser.className = `connection-state${
    clientState.authenticated && parser?.available !== false ? ' is-ready' : ''
  }`;
  const available =
    clientState.authenticated && !clientState.documentIntakeBusy && !clientState.busy;
  elements.documentIntakeFile.disabled = !available;
  elements.documentIntakeTarget.disabled = !available;
  elements.documentIntakeAnalyze.disabled =
    !available ||
    clientState.documentIntakeFile === undefined ||
    !validAsqSourceFile(clientState.documentIntakeFile);
  const routed = clientState.documentIntakeResult?.routing.documentType !== 'unknown';
  elements.documentIntakeOpenTarget.disabled = !available || !routed;
  elements.documentIntakeExportFeedback.disabled =
    !available || clientState.documentIntakeResult === undefined;
}

function updateDocumentIntakeFile() {
  clientState.documentIntakeAbortController?.abort();
  clientState.documentIntakeResult = undefined;
  clientState.documentIntakeReviewStartedAt = undefined;
  elements.documentIntakeResult.hidden = true;
  elements.documentIntakeFields.replaceChildren();
  const file = elements.documentIntakeFile.files?.[0];
  clientState.documentIntakeFile = file;
  setText(
    elements.documentIntakeStatus,
    file === undefined
      ? '请选择一份资料；点击解析前不会读取或上传文件。'
      : validAsqSourceFile(file)
        ? `已选择 ${file.name}；将使用当前资料解析方式，尚未开始解析。`
        : '文件类型、名称或大小不符合要求，请选择不超过 8 MiB 的 PDF、JPG 或 PNG。',
  );
  updateDocumentIntakeAvailability();
}

function documentIntakeTypeLabel(documentType) {
  if (documentType === 'asq3_report') return 'ASQ-3 评测报告';
  if (documentType === 'child_health_exam') return '儿童健康体检报告';
  return '未能确定资料类型';
}

function renderDocumentIntakeResult(result) {
  const parsing = asqDocumentParsingResultLabel(result.documentParsing);
  setText(
    elements.documentIntakeRoute,
    `${documentIntakeTypeLabel(result.routing.documentType)} · ${result.routing.confidence}% · ${parsing}`,
  );
  const rows = result.fields.map((field) => {
    const row = createElement('li', 'document-intake__field');
    row.dataset.intakeField = field.path;
    const heading = createElement('strong', undefined, field.label);
    const value = createElement(
      'span',
      undefined,
      field.value === null ? '未识别到候选值' : `建议：${String(field.value)}`,
    );
    const evidenceText =
      field.evidence.length === 0
        ? '没有可展示的直接文字证据'
        : field.evidence
            .map(
              (item) => `${item.page === null ? '页码未知' : `第 ${item.page} 页`}：${item.text}`,
            )
            .join('；');
    const evidence = createElement('small', undefined, evidenceText);
    value.append(evidence);
    const decision = createElement('select');
    decision.dataset.intakeDecision = field.path;
    decision.setAttribute('aria-label', `${field.label}处理方式`);
    for (const [key, label] of [
      ['accept', '接受建议'],
      ['modify', '预填后修改'],
      ['reject', '拒绝建议'],
    ]) {
      const option = createElement('option', undefined, label);
      option.value = key;
      decision.append(option);
    }
    decision.value = field.status === 'suggested' ? 'accept' : 'reject';
    row.append(heading, value, decision);
    return row;
  });
  elements.documentIntakeFields.replaceChildren(
    ...(rows.length > 0
      ? rows
      : [
          createElement(
            'li',
            'document-intake__field',
            '当前无法自动确定资料类型。请在上方手工选择 ASQ-3 或儿童健康体检后重新解析。',
          ),
        ]),
  );
  elements.documentIntakeResult.hidden = false;
  updateDocumentIntakeAvailability();
}

async function handleDocumentIntakeAnalyze() {
  if (!clientState.authenticated || clientState.documentIntakeBusy) return;
  const file = clientState.documentIntakeFile;
  const targetDocumentType = elements.documentIntakeTarget.value;
  const parser = selectedDocumentParser();
  if (
    file === undefined ||
    !validAsqSourceFile(file) ||
    !DOCUMENT_INTAKE_TARGETS.has(targetDocumentType) ||
    parser === undefined ||
    !DOCUMENT_PARSER_IDS.has(parser.id)
  ) {
    setText(elements.documentIntakeStatus, '请选择有效资料，并等待当前解析方式载入。');
    return;
  }
  const cloudDisclosureConsent =
    parser.id !== 'qwen_ocr' ||
    globalThis.confirm('这一次会把完整报告原件发送给已配置的 Qwen3.5-OCR。是否继续？');
  if (!cloudDisclosureConsent) {
    setText(elements.documentIntakeStatus, '已取消：报告原件没有发送给云端。');
    return;
  }
  const semanticAnalysisConsent =
    clientState.selectedProviderId !== null &&
    globalThis.confirm('是否允许当前所选模型读取本次解析出的文字，用于资料分类和近义字段匹配？');
  const controller = new globalThis.AbortController();
  clientState.documentIntakeAbortController?.abort();
  clientState.documentIntakeAbortController = controller;
  clientState.documentIntakeBusy = true;
  elements.documentIntake.setAttribute('aria-busy', 'true');
  setText(elements.documentIntakeStatus, '正在解析一次原件并匹配已注册的业务 Schema…');
  updateDocumentIntakeAvailability();
  let dataBase64 = '';
  try {
    dataBase64 = await asqFileToBase64(file);
    const payload = await requestJson('/pilot/v1/documents/intake-preview', {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken),
      body: JSON.stringify({
        parser: parser.id,
        targetDocumentType,
        source: {
          fileName: file.name,
          mimeType: normalizedAsqSourceMimeType(file),
          dataBase64,
        },
        cloudDisclosureConsent,
        semanticAnalysisConsent,
      }),
      timeoutMs: OCR_REQUEST_TIMEOUT_MS,
      signal: controller.signal,
    });
    if (file !== clientState.documentIntakeFile || controller.signal.aborted) return;
    const result = documentIntakeResultFromPayload(payload);
    if (result === undefined || result.documentParsing.selectedParser !== parser.id) {
      throw new AlphaRequestError(500, 'invalid_response', '统一资料导入响应缺少必要字段。');
    }
    clientState.documentIntakeResult = result;
    clientState.documentIntakeReviewStartedAt = new Date().toISOString();
    renderDocumentIntakeResult(result);
    setText(
      elements.documentIntakeStatus,
      result.routing.documentType === 'unknown'
        ? `已识别 ${result.recognizedLineCount} 行文字，但无法确定资料类型；请选择目标类型后重新解析。`
        : `已路由到${documentIntakeTypeLabel(result.routing.documentType)}，得到 ${result.candidateCount} 个字段候选；尚未保存。`,
    );
  } catch (error) {
    if (controller.signal.aborted) return;
    const normalizedError = normalizeError(error);
    if (normalizedError.status === 401) {
      clearSession(true);
      return;
    }
    setText(elements.documentIntakeStatus, normalizedError.publicMessage);
    showToast(normalizedError.publicMessage, true);
  } finally {
    dataBase64 = '';
    if (clientState.documentIntakeAbortController === controller) {
      clientState.documentIntakeAbortController = undefined;
      clientState.documentIntakeBusy = false;
      elements.documentIntake.setAttribute('aria-busy', 'false');
      updateDocumentIntakeAvailability();
    }
  }
}

function documentIntakeDecision(path) {
  return [...elements.documentIntakeFields.querySelectorAll('[data-intake-decision]')].find(
    (control) => control.dataset.intakeDecision === path,
  )?.value;
}

function documentIntakeControl(documentType, path) {
  return documentType === 'asq3_report' ? asqOcrControl(path) : healthExamControls[path];
}

function openDocumentIntakeTarget() {
  const result = clientState.documentIntakeResult;
  const file = clientState.documentIntakeFile;
  if (result === undefined || file === undefined || result.routing.documentType === 'unknown')
    return;
  const documentType = result.routing.documentType;
  let applied = 0;
  if (documentType === 'asq3_report') {
    clientState.asqFormSourceFile = file;
    setText(elements.asqSelectedFile, `统一导入原件：${file.name}`);
    showAsqSourcePreview(file, file.name);
  } else {
    clientState.healthExamSourceFile = file;
    setText(elements.healthExamSelectedFile, `统一导入原件：${file.name}`);
    showHealthExamPreview(file);
  }
  for (const field of result.fields) {
    const decision = documentIntakeDecision(field.path);
    const control = documentIntakeControl(documentType, field.path);
    if (
      decision === 'reject' ||
      control === undefined ||
      control.value !== '' ||
      field.status !== 'suggested' ||
      field.value === null ||
      ['conflict', 'semantic_rejected', 'none'].includes(field.source)
    ) {
      continue;
    }
    control.value = String(field.value);
    control.classList.add('is-ocr-suggested');
    control.setAttribute('data-ocr-suggestion', 'true');
    applied += 1;
  }
  selectChildProfileTab(documentType === 'asq3_report' ? 'asq' : 'health');
  const targetForm =
    documentType === 'asq3_report' ? elements.asqReportForm : elements.healthExamForm;
  targetForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
  setText(
    documentType === 'asq3_report' ? elements.asqFormStatus : elements.healthExamFormStatus,
    `统一资料导入已预填 ${applied} 项；请对照原件逐项核对，勾选确认后再保存草稿。`,
  );
  updateAsqControlAvailability();
  updateHealthExamControlAvailability();
}

function exportDocumentIntakeFeedback() {
  const result = clientState.documentIntakeResult;
  if (result === undefined) return;
  const feedback = {
    format: 'local-document-intake-feedback/v1',
    intakeVersion: 'local-document-intake-v1',
    reviewedAt: new Date().toISOString(),
    reviewStartedAt: clientState.documentIntakeReviewStartedAt ?? null,
    documentType: result.routing.documentType,
    schemaId: result.routing.schemaId,
    parser: result.documentParsing.appliedParser,
    fields: result.fields.map((field) => {
      const selectedDecision = documentIntakeDecision(field.path) ?? 'reject';
      const control = documentIntakeControl(result.routing.documentType, field.path);
      const finalValue = control?.value ?? '';
      const decision =
        selectedDecision === 'reject'
          ? 'reject'
          : finalValue.length > 0 && finalValue !== String(field.value ?? '')
            ? 'modify'
            : selectedDecision;
      return {
        path: field.path,
        source: field.source,
        suggestedValue: field.value,
        finalValue: finalValue.length === 0 ? null : finalValue,
        decision,
        evidence: field.evidence.map(({ text, page }) => ({ text, page })),
      };
    }),
  };
  const blob = new globalThis.Blob([JSON.stringify(feedback, null, 2)], {
    type: 'application/json',
  });
  const url = globalThis.URL.createObjectURL(blob);
  const link = createElement('a');
  link.href = url;
  link.download = `document-intake-feedback-${Date.now()}.json`;
  documentRef.body.append(link);
  link.click();
  link.remove();
  globalThis.URL.revokeObjectURL(url);
  showToast('字段接受、修改和拒绝反馈已导出为 JSON；原件本身不包含在文件中。');
}

function handleChildProfileTabKeydown(event) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === 'Home') {
    selectChildProfileTab('basic', true);
    return;
  }
  if (event.key === 'End') {
    selectChildProfileTab('health', true);
    return;
  }
  const tabs = ['basic', 'asq', 'health'];
  const current =
    event.currentTarget === elements.childProfileTabAsq
      ? 1
      : event.currentTarget === elements.childProfileTabHealth
        ? 2
        : 0;
  const direction = event.key === 'ArrowLeft' ? -1 : 1;
  selectChildProfileTab(tabs[(current + direction + tabs.length) % tabs.length], true);
}

function healthExamStatusFromPayload(value) {
  if (
    !isRecord(value) ||
    value.schemaId !== 'child-health-exam/v1' ||
    value.registryVersion !== 'local-business-schema-registry-v1' ||
    value.persistenceAvailable !== true ||
    !Number.isSafeInteger(value.maxInputBytes) ||
    value.maxInputBytes < 1 ||
    !Array.isArray(value.supportedMimeTypes) ||
    value.supportedMimeTypes.some((mimeType) => !ASQ_SOURCE_MIME_TYPES.has(mimeType)) ||
    !Array.isArray(value.parsers) ||
    value.parsers.length !== 2 ||
    !isRecord(value.semanticAnalysis) ||
    typeof value.semanticAnalysis.available !== 'boolean' ||
    typeof value.semanticAnalysis.recognizedTextLeavesDevice !== 'boolean'
  ) {
    return undefined;
  }
  const parsers = value.parsers.map((parser) => {
    if (
      !isRecord(parser) ||
      !HEALTH_EXAM_PARSER_IDS.has(parser.id) ||
      typeof parser.label !== 'string' ||
      typeof parser.available !== 'boolean'
    ) {
      return undefined;
    }
    return Object.freeze({ id: parser.id, label: parser.label, available: parser.available });
  });
  if (
    parsers.some((parser) => parser === undefined) ||
    new Set(parsers.map(({ id }) => id)).size !== 2
  ) {
    return undefined;
  }
  const selectedProvider = value.semanticAnalysis.selectedProvider;
  if (
    selectedProvider !== null &&
    (typeof selectedProvider !== 'string' || !PROVIDER_ID_PATTERN.test(selectedProvider))
  ) {
    return undefined;
  }
  return Object.freeze({
    parsers: Object.freeze(parsers),
    semanticAvailable: value.semanticAnalysis.available,
    selectedProvider,
    recognizedTextLeavesDevice: value.semanticAnalysis.recognizedTextLeavesDevice,
    maxInputBytes: value.maxInputBytes,
  });
}

function healthExamCandidateFromPayload(value, validator) {
  if (
    !isRecord(value) ||
    !['suggested', 'uncertain', 'missing'].includes(value.status) ||
    (value.confidence !== null &&
      (typeof value.confidence !== 'number' ||
        !Number.isFinite(value.confidence) ||
        value.confidence < 0 ||
        value.confidence > 100)) ||
    !Array.isArray(value.pages) ||
    value.pages.length > 3 ||
    value.pages.some((page) => !Number.isSafeInteger(page) || page < 1 || page > 1_000) ||
    !HEALTH_EXAM_CANDIDATE_SOURCES.has(value.source)
  ) {
    return undefined;
  }
  const hasValue = Object.hasOwn(value, 'value');
  if ((value.status === 'missing' && hasValue) || (hasValue && !validator(value.value))) {
    return undefined;
  }
  if (value.status === 'suggested' && !hasValue) {
    return undefined;
  }
  return Object.freeze({
    status: value.status,
    ...(hasValue ? { value: value.value } : {}),
    confidence: value.confidence,
    pages: Object.freeze([...value.pages]),
    source: value.source,
  });
}

function healthExamPreviewFromPayload(value) {
  if (
    !isRecord(value) ||
    value.analysisVersion !== 'local-health-exam-understanding-v1' ||
    value.registryVersion !== 'local-business-schema-registry-v1' ||
    value.schemaId !== 'child-health-exam/v1' ||
    !isRecord(value.documentParsing) ||
    !HEALTH_EXAM_PARSER_IDS.has(value.documentParsing.selectedParser) ||
    !HEALTH_EXAM_PARSER_IDS.has(value.documentParsing.appliedParser) ||
    !['applied', 'fallback'].includes(value.documentParsing.status) ||
    (value.documentParsing.failureCode !== null &&
      typeof value.documentParsing.failureCode !== 'string') ||
    !isRecord(value.routing) ||
    !HEALTH_EXAM_DOCUMENT_TYPES.has(value.routing.documentType) ||
    typeof value.routing.confidence !== 'number' ||
    !Number.isFinite(value.routing.confidence) ||
    value.routing.confidence < 0 ||
    value.routing.confidence > 100 ||
    (value.routing.storageTarget !== null &&
      value.routing.storageTarget !== 'child_health_exam_draft') ||
    typeof value.routing.targetAvailable !== 'boolean' ||
    !isRecord(value.model) ||
    !ASQ_SEMANTIC_MODEL_STATUSES.has(value.model.status) ||
    !Number.isSafeInteger(value.recognizedLineCount) ||
    value.recognizedLineCount < 0 ||
    !Number.isSafeInteger(value.candidateCount) ||
    value.candidateCount < 0 ||
    value.candidateCount > HEALTH_EXAM_FIELD_PATHS.length ||
    !isRecord(value.suggestions) ||
    !isRecord(value.suggestions.measurements) ||
    !Array.isArray(value.uncertainFields) ||
    !Array.isArray(value.missingFields)
  ) {
    return undefined;
  }
  const date = (candidate) =>
    healthExamCandidateFromPayload(
      candidate,
      (item) => typeof item === 'string' && CHILD_PROFILE_DATE_PATTERN.test(item),
    );
  const number = (candidate, minimum, maximum, integer = false) =>
    healthExamCandidateFromPayload(
      candidate,
      (item) =>
        typeof item === 'number' &&
        Number.isFinite(item) &&
        item >= minimum &&
        item <= maximum &&
        (!integer || Number.isSafeInteger(item)),
    );
  const candidates = new Map([
    ['examDate', date(value.suggestions.examDate)],
    ['ageMonths', number(value.suggestions.ageMonths, 0, 216, true)],
    ['measurements.heightCm', number(value.suggestions.measurements.heightCm, 20, 220)],
    ['measurements.weightKg', number(value.suggestions.measurements.weightKg, 0.5, 150)],
    [
      'measurements.headCircumferenceCm',
      number(value.suggestions.measurements.headCircumferenceCm, 15, 80),
    ],
    ['measurements.teethCount', number(value.suggestions.measurements.teethCount, 0, 32, true)],
    [
      'assessment',
      healthExamCandidateFromPayload(
        value.suggestions.assessment,
        (item) => typeof item === 'string' && item.length >= 1 && item.length <= 500,
      ),
    ],
    ['followUpDate', date(value.suggestions.followUpDate)],
  ]);
  if ([...candidates.values()].some((candidate) => candidate === undefined)) return undefined;
  if (
    value.uncertainFields.some((field) => !HEALTH_EXAM_FIELD_PATHS.includes(field)) ||
    value.missingFields.some((field) => !HEALTH_EXAM_FIELD_PATHS.includes(field))
  ) {
    return undefined;
  }
  return Object.freeze({
    provider: value.provider,
    documentParsing: Object.freeze({ ...value.documentParsing }),
    routing: Object.freeze({ ...value.routing }),
    model: Object.freeze({ ...value.model }),
    recognizedLineCount: value.recognizedLineCount,
    candidateCount: value.candidateCount,
    candidates,
    uncertainFields: Object.freeze([...value.uncertainFields]),
    missingFields: Object.freeze([...value.missingFields]),
  });
}

function updateHealthExamControlAvailability() {
  const editable =
    clientState.authenticated &&
    clientState.healthExamLoadState === 'ready' &&
    clientState.healthExamCanEdit &&
    !clientState.healthExamBusy &&
    !clientState.busy;
  elements.healthExamSourceFile.disabled = !editable;
  elements.healthExamParserSelect.disabled =
    !editable || clientState.healthExamStatusState !== 'ready';
  for (const control of Object.values(healthExamControls)) control.disabled = !editable;
  elements.healthExamReviewedAgainstSource.disabled = !editable;
  elements.healthExamSaveButton.disabled = !editable;
  elements.healthExamResetButton.disabled = !editable;
  elements.healthExamReloadButton.disabled =
    !clientState.authenticated ||
    clientState.healthExamBusy ||
    clientState.healthExamEditingReport !== null;
  const file = clientState.healthExamSourceFile ?? elements.healthExamSourceFile.files?.[0];
  elements.healthExamAnalyzeButton.disabled =
    !editable ||
    clientState.healthExamStatusState !== 'ready' ||
    clientState.healthExamStatus === undefined ||
    file === undefined ||
    !validAsqSourceFile(file);
  for (const button of elements.healthExamReportList.querySelectorAll(
    '[data-health-exam-action]',
  )) {
    const action = button.dataset.healthExamAction;
    button.disabled =
      !editable ||
      (action === 'confirm' && !clientState.healthExamCanConfirm) ||
      (action === 'deactivate' && !clientState.healthExamCanDeactivate);
  }
}

function clearHealthExamSuggestions() {
  for (const control of Object.values(healthExamControls)) {
    control.value = '';
    control.classList.remove('is-ocr-suggested');
    control.removeAttribute('data-ocr-suggestion');
    control.removeAttribute('title');
  }
  elements.healthExamAnalysisResult.hidden = true;
  elements.healthExamAnalysisIssues.replaceChildren();
  setText(elements.healthExamAnalysisSummary, '');
  setText(elements.healthExamDocumentType, '尚未判断');
  setText(elements.healthExamParserOutcome, '等待开始识别');
  setText(elements.healthExamSemanticOutcome, '尚未调用');
}

function revokeHealthExamPreview() {
  if (clientState.healthExamPreviewObjectUrl !== undefined) {
    globalThis.URL.revokeObjectURL(clientState.healthExamPreviewObjectUrl);
    clientState.healthExamPreviewObjectUrl = undefined;
  }
  elements.healthExamPdfPreview.removeAttribute('data');
  elements.healthExamPdfPreview.hidden = true;
  elements.healthExamImagePreview.removeAttribute('src');
  elements.healthExamImagePreview.hidden = true;
  elements.healthExamSourcePreview.hidden = true;
}

function showHealthExamPreview(file) {
  const mimeType = normalizedAsqSourceMimeType(file);
  if (mimeType === undefined) return;
  revokeHealthExamPreview();
  const objectUrl = globalThis.URL.createObjectURL(file);
  clientState.healthExamPreviewObjectUrl = objectUrl;
  elements.healthExamSourcePreview.hidden = false;
  if (mimeType === 'application/pdf') {
    elements.healthExamPdfPreview.data = objectUrl;
    elements.healthExamPdfPreview.hidden = false;
  } else {
    elements.healthExamImagePreview.src = objectUrl;
    elements.healthExamImagePreview.alt = `${file.name} 儿童体检报告原件预览`;
    elements.healthExamImagePreview.hidden = false;
  }
}

function abortHealthExamRequest() {
  clientState.healthExamRequestGeneration += 1;
  clientState.healthExamAbortController?.abort();
  clientState.healthExamAbortController = undefined;
}

function clearHealthExamTransientBrowserState() {
  abortHealthExamRequest();
  revokeHealthExamPreview();
  clientState.healthExamSourceFile = undefined;
  clientState.healthExamRetainedSourceFile = undefined;
}

function clearHealthExam() {
  abortHealthExamRequest();
  revokeHealthExamPreview();
  clientState.healthExamBusy = false;
  clientState.healthExamCanConfirm = false;
  clientState.healthExamCanDeactivate = false;
  clientState.healthExamCanEdit = false;
  clientState.healthExamEditingReport = null;
  clientState.healthExamLoadState = 'idle';
  clientState.healthExamSourceFile = undefined;
  clientState.healthExamRetainedSourceFile = undefined;
  clientState.healthExamReports = Object.freeze([]);
  clientState.healthExamRetry = undefined;
  clientState.healthExamStatus = undefined;
  clientState.healthExamStatusGeneration += 1;
  clientState.healthExamStatusState = 'idle';
  elements.healthExamSourceFile.value = '';
  elements.healthExamPanel.setAttribute('aria-busy', 'false');
  setText(elements.healthExamSelectedFile, '尚未选择体检报告');
  setText(elements.healthExamAccessState, '等待登录');
  elements.healthExamAccessState.className = 'connection-state';
  setText(elements.healthExamAnalysisEngine, '等待登录');
  elements.healthExamAnalysisEngine.className = 'connection-state';
  setText(elements.healthExamProcessingStatus, '登录后读取本机解析能力。');
  setText(elements.healthExamFormStatus, '登录后可以上传并测试体检报告识别。');
  setText(elements.healthExamReportCount, '尚未载入');
  setText(elements.healthExamFormTitle, '新增体检报告草稿');
  setText(elements.healthExamFormVersion, 'child-health-exam/v1');
  elements.healthExamReviewedAgainstSource.checked = false;
  clearHealthExamSuggestions();
  renderHealthExamUnavailable('尚未读取体检报告', '登录后会显示草稿、已确认记录和测量轨迹。');
  updateHealthExamControlAvailability();
}

async function loadHealthExamStatus() {
  if (!clientState.authenticated) return;
  const generation = ++clientState.healthExamStatusGeneration;
  clientState.healthExamStatusState = 'loading';
  clientState.healthExamStatus = undefined;
  setText(elements.healthExamAccessState, '正在读取能力');
  setText(elements.healthExamAnalysisEngine, '正在读取');
  updateHealthExamControlAvailability();
  try {
    const payload = await requestJson('/pilot/v1/health-exams/processing/status', {
      method: 'GET',
    });
    if (!clientState.authenticated || generation !== clientState.healthExamStatusGeneration) return;
    const status = healthExamStatusFromPayload(payload);
    if (status === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '体检资料解析能力响应无效。');
    }
    clientState.healthExamStatus = status;
    clientState.healthExamStatusState = 'ready';
    const docling = status.parsers.find(({ id }) => id === 'docling_local');
    if (docling?.available !== true) elements.healthExamParserSelect.value = 'local_pipeline';
    setText(elements.healthExamAccessState, '解析与保存可用');
    elements.healthExamAccessState.className = 'connection-state is-ready';
    setText(
      elements.healthExamProcessingStatus,
      docling?.available === true
        ? '本地 Docling 与基础 OCR 已组合；Docling 开始解析时会进行实际探活。'
        : '本地 Docling 未组合，当前使用基础本地 OCR。',
    );
    setText(
      elements.healthExamAnalysisEngine,
      status.semanticAvailable
        ? `${providerLabel(status.selectedProvider)} 语义匹配可用`
        : '本地规则匹配',
    );
    elements.healthExamAnalysisEngine.className = 'connection-state is-ready';
    if (clientState.healthExamLoadState === 'ready') {
      setText(elements.healthExamFormStatus, '请选择体检报告，核对预填字段后保存草稿。');
    }
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.healthExamStatusGeneration) return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      return;
    }
    clientState.healthExamStatusState = 'error';
    setText(elements.healthExamAccessState, '能力读取失败');
    elements.healthExamAccessState.className = 'connection-state is-error';
    setText(elements.healthExamProcessingStatus, normalized.publicMessage);
    setText(elements.healthExamFormStatus, '当前无法启动识别，请重新载入页面或检查服务。');
  } finally {
    if (generation === clientState.healthExamStatusGeneration)
      updateHealthExamControlAvailability();
  }
}

function updateHealthExamSelectedFile() {
  abortHealthExamRequest();
  clearHealthExamSuggestions();
  const file = elements.healthExamSourceFile.files?.[0];
  clientState.healthExamSourceFile = file;
  clientState.healthExamRetainedSourceFile = undefined;
  clientState.healthExamRetry = undefined;
  elements.healthExamReviewedAgainstSource.checked = false;
  if (file === undefined) {
    revokeHealthExamPreview();
    setText(elements.healthExamSelectedFile, '尚未选择体检报告');
    setText(elements.healthExamFormStatus, '请选择不超过 8 MiB 的 PDF、JPG 或 PNG。');
  } else if (!validAsqSourceFile(file)) {
    revokeHealthExamPreview();
    setText(elements.healthExamSelectedFile, `无法使用：${file.name}`);
    setText(elements.healthExamFormStatus, '文件类型、名称或大小不符合要求。');
  } else {
    setText(
      elements.healthExamSelectedFile,
      `已选择：${file.name} · ${(file.size / 1_024).toFixed(file.size < 1_024 * 1_024 ? 0 : 1)} KiB`,
    );
    setText(elements.healthExamFormStatus, '可以开始识别；核对预填字段后可保存草稿。');
    showHealthExamPreview(file);
  }
  updateHealthExamControlAvailability();
}

function healthExamParserLabel(value) {
  return value === 'docling_local' ? '本地 Docling' : '基础本地 OCR';
}

function applyHealthExamSuggestions(extraction) {
  let applied = 0;
  for (const [field, candidate] of extraction.candidates) {
    const control = healthExamControls[field];
    if (
      control === undefined ||
      control.value !== '' ||
      candidate.status !== 'suggested' ||
      candidate.value === undefined ||
      ['conflict', 'none'].includes(candidate.source)
    ) {
      continue;
    }
    control.value = String(candidate.value);
    control.classList.add('is-ocr-suggested');
    control.setAttribute('data-ocr-suggestion', 'true');
    const pages = candidate.pages.length === 0 ? '' : `；原件第 ${candidate.pages.join('、')} 页`;
    control.title = `${healthExamFieldPresentations[field]}：${candidate.source}${pages}`;
    applied += 1;
  }
  return applied;
}

function renderHealthExamExtraction(extraction, applied) {
  elements.healthExamAnalysisResult.hidden = false;
  const confirmed = extraction.routing.documentType === 'child_health_exam';
  setText(elements.healthExamDocumentType, confirmed ? '儿童健康体检报告' : '未能确定资料类型');
  setText(
    elements.healthExamSchemaTarget,
    confirmed ? 'child-health-exam/v1（可核对后保存）' : '未路由',
  );
  const parsing = extraction.documentParsing;
  setText(
    elements.healthExamParserOutcome,
    parsing.status === 'fallback'
      ? `${healthExamParserLabel(parsing.selectedParser)} 未完成，已回退基础本地 OCR`
      : `${healthExamParserLabel(parsing.appliedParser)} 已完成`,
  );
  setText(
    elements.healthExamSemanticOutcome,
    extraction.model.status === 'applied'
      ? `${stringValue(extraction.model.provider, '当前模型')} 已完成近义匹配`
      : extraction.model.status === 'not_consented'
        ? '本次未授权模型分析'
        : extraction.model.status === 'not_configured'
          ? '未配置可用模型，使用本地规则'
          : '模型分析未完成，保留本地结果',
  );
  setText(
    elements.healthExamAnalysisSummary,
    confirmed
      ? `在 ${extraction.recognizedLineCount} 行证据中找到 ${extraction.candidateCount} 个字段候选，已预填 ${applied} 项。`
      : `已识别 ${extraction.recognizedLineCount} 行文字，但未能确认这是儿童健康体检报告，没有自动预填。`,
  );
  const issues = [];
  if (extraction.uncertainFields.length > 0) {
    issues.push(
      `存在冲突或不确定：${extraction.uncertainFields.map((field) => healthExamFieldPresentations[field]).join('、')}`,
    );
  }
  if (extraction.missingFields.length > 0) {
    issues.push(
      `未识别：${extraction.missingFields.map((field) => healthExamFieldPresentations[field]).join('、')}`,
    );
  }
  if (parsing.status === 'fallback')
    issues.unshift('本地 Docling 未完成，本次结果来自基础本地 OCR 回退。');
  elements.healthExamAnalysisIssues.replaceChildren(
    ...issues.map((message) => createElement('li', undefined, message)),
  );
  setText(
    elements.healthExamFormStatus,
    confirmed
      ? '预填完成，请对照原件修正，勾选核对确认后保存草稿。'
      : '无法确认资料类型，你仍可以手工录入字段用于页面内核对。',
  );
}

async function handleHealthExamAnalyze() {
  if (
    !clientState.authenticated ||
    clientState.healthExamBusy ||
    clientState.healthExamStatusState !== 'ready' ||
    clientState.healthExamStatus === undefined
  ) {
    return;
  }
  const file = clientState.healthExamSourceFile ?? elements.healthExamSourceFile.files?.[0];
  if (file === undefined || !validAsqSourceFile(file)) {
    setText(elements.healthExamFormStatus, '请先选择有效的 PDF、JPG 或 PNG 体检报告。');
    elements.healthExamSourceFile.focus();
    return;
  }
  const parser = elements.healthExamParserSelect.value;
  if (!HEALTH_EXAM_PARSER_IDS.has(parser)) return;
  const semanticConsent =
    clientState.healthExamStatus.semanticAvailable &&
    clientState.healthExamStatus.recognizedTextLeavesDevice
      ? globalThis.confirm(
          `原件将留在本机完成 OCR/版面解析；识别出的有界文字会发送给 ${providerLabel(
            clientState.healthExamStatus.selectedProvider,
          )}，用于判断资料类型和匹配体检字段。取消仍会继续使用本地规则匹配。\n\n本次确认只对这一次分析有效。是否允许发送识别文字？`,
        )
      : false;
  abortHealthExamRequest();
  const generation = ++clientState.healthExamRequestGeneration;
  const sessionGeneration = clientState.sessionGeneration;
  const controller = new globalThis.AbortController();
  clientState.healthExamAbortController = controller;
  clientState.healthExamBusy = true;
  elements.healthExamPanel.setAttribute('aria-busy', 'true');
  setText(
    elements.healthExamFormStatus,
    parser === 'docling_local'
      ? '正在等待本地 Docling 提取版面、表格和文字；失败时会回退基础本地 OCR…'
      : '正在使用基础本地 OCR 识别体检报告…',
  );
  updateHealthExamControlAvailability();
  let dataBase64 = '';
  try {
    dataBase64 = await asqFileToBase64(file);
    if (
      !clientState.authenticated ||
      generation !== clientState.healthExamRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration ||
      file !== clientState.healthExamSourceFile
    ) {
      return;
    }
    const mimeType = normalizedAsqSourceMimeType(file);
    if (mimeType === undefined) return;
    const payload = await requestJson('/pilot/v1/health-exams/preview', {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken),
      body: JSON.stringify({
        parser,
        source: { fileName: file.name, mimeType, dataBase64 },
        semanticAnalysisConsent: semanticConsent,
      }),
      timeoutMs: OCR_REQUEST_TIMEOUT_MS,
      signal: controller.signal,
    });
    if (
      !clientState.authenticated ||
      generation !== clientState.healthExamRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration ||
      file !== clientState.healthExamSourceFile
    ) {
      return;
    }
    const extraction = healthExamPreviewFromPayload(payload);
    if (extraction === undefined || extraction.documentParsing.selectedParser !== parser) {
      throw new AlphaRequestError(500, 'invalid_response', '体检资料识别响应无效。');
    }
    const applied = applyHealthExamSuggestions(extraction);
    renderHealthExamExtraction(extraction, applied);
    showToast(`体检报告识别完成，已预填 ${applied} 项。`);
  } catch (error) {
    if (
      generation !== clientState.healthExamRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      return;
    }
    setText(elements.healthExamFormStatus, `${normalized.publicMessage} 原件和手工输入仍保留。`);
    showToast(normalized.publicMessage, true);
  } finally {
    dataBase64 = '';
    if (generation === clientState.healthExamRequestGeneration) {
      clientState.healthExamAbortController = undefined;
      clientState.healthExamBusy = false;
      elements.healthExamPanel.setAttribute('aria-busy', 'false');
      updateHealthExamControlAvailability();
    }
  }
}

function resetHealthExamForm(statusText) {
  revokeHealthExamPreview();
  clientState.healthExamSourceFile = undefined;
  clientState.healthExamRetainedSourceFile = undefined;
  clientState.healthExamEditingReport = null;
  clientState.healthExamRetry = undefined;
  elements.healthExamSourceFile.value = '';
  setText(elements.healthExamSelectedFile, '尚未选择体检报告');
  clearHealthExamSuggestions();
  elements.healthExamReviewedAgainstSource.checked = false;
  setText(elements.healthExamFormTitle, '新增体检报告草稿');
  setText(elements.healthExamFormVersion, 'child-health-exam/v1');
  setText(elements.healthExamFormStatus, statusText);
  updateHealthExamControlAvailability();
}

function handleHealthExamReset() {
  abortHealthExamRequest();
  resetHealthExamForm('当前输入已清空；已保存的报告不受影响。');
}

function healthExamDataFromPayload(value) {
  if (!isRecord(value) || !isRecord(value.measurements)) return undefined;
  const { examDate, ageMonths, assessment, followUpDate } = value;
  const { heightCm, weightKg, headCircumferenceCm, teethCount } = value.measurements;
  if (
    !validAsqAssessmentDate(examDate) ||
    !Number.isSafeInteger(ageMonths) ||
    ageMonths < 0 ||
    ageMonths > 216 ||
    !finiteNumberInRange(heightCm, 20, 220) ||
    !finiteNumberInRange(weightKg, 0.5, 150) ||
    (headCircumferenceCm !== null && !finiteNumberInRange(headCircumferenceCm, 15, 80)) ||
    (teethCount !== null &&
      (!Number.isSafeInteger(teethCount) || teethCount < 0 || teethCount > 32)) ||
    typeof assessment !== 'string' ||
    assessment !== assessment.trim() ||
    utf8ByteLength(assessment) > 2_000 ||
    hasDisallowedProfileControlCharacter(assessment, true) ||
    (followUpDate !== null &&
      (!CHILD_PROFILE_DATE_PATTERN.test(followUpDate) || followUpDate < examDate))
  ) {
    return undefined;
  }
  return Object.freeze({
    examDate,
    ageMonths,
    measurements: Object.freeze({ heightCm, weightKg, headCircumferenceCm, teethCount }),
    assessment,
    followUpDate,
  });
}

function finiteNumberInRange(value, minimum, maximum) {
  return (
    typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum
  );
}

function healthExamFromPayload(value) {
  if (!isRecord(value)) return undefined;
  const id = stringValue(value.id);
  const source = asqSourceFromPayload(value.source);
  const exam = healthExamDataFromPayload(value.exam);
  const confirmedAt = value.confirmedAt ?? null;
  const retiredAt = value.retiredAt ?? null;
  if (
    !ASQ_REPORT_ID_PATTERN.test(id) ||
    value.schemaId !== 'child-health-exam/v1' ||
    !Number.isSafeInteger(value.version) ||
    value.version < 1 ||
    value.version > 2_147_483_647 ||
    !asqReportStatuses.has(value.status) ||
    source === undefined ||
    exam === undefined ||
    !validProfileTimestamp(value.createdAt) ||
    !validProfileTimestamp(value.updatedAt) ||
    (confirmedAt !== null && !validProfileTimestamp(confirmedAt)) ||
    (retiredAt !== null && !validProfileTimestamp(retiredAt)) ||
    (value.status === 'draft' && confirmedAt !== null) ||
    (value.status === 'confirmed' && confirmedAt === null) ||
    (value.status === 'superseded' && retiredAt === null)
  ) {
    return undefined;
  }
  return Object.freeze({
    id,
    version: value.version,
    status: value.status,
    source,
    exam,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    confirmedAt,
    retiredAt,
  });
}

function healthExamCollectionFromPayload(value) {
  if (
    !isRecord(value) ||
    typeof value.canEdit !== 'boolean' ||
    typeof value.canConfirm !== 'boolean' ||
    typeof value.canDeactivate !== 'boolean' ||
    !Array.isArray(value.reports) ||
    value.reports.length > ASQ_REPORT_LIST_LIMIT
  ) {
    return undefined;
  }
  const reports = [];
  const identifiers = new Set();
  for (const candidate of value.reports) {
    const report = healthExamFromPayload(candidate);
    if (report === undefined || identifiers.has(report.id)) return undefined;
    identifiers.add(report.id);
    reports.push(report);
  }
  reports.sort((left, right) => {
    const date = right.exam.examDate.localeCompare(left.exam.examDate);
    return date === 0 ? right.updatedAt.localeCompare(left.updatedAt) : date;
  });
  return Object.freeze({
    canEdit: value.canEdit,
    canConfirm: value.canConfirm,
    canDeactivate: value.canDeactivate,
    reports: Object.freeze(reports),
  });
}

function renderHealthExamUnavailable(title, description) {
  for (const container of [elements.healthExamReportList, elements.healthExamTrendContainer]) {
    const empty = createElement('div', 'child-profile-empty child-profile-empty--compact');
    empty.append(
      createElement('strong', undefined, title),
      createElement('span', undefined, description),
    );
    container.replaceChildren(empty);
  }
}

function healthExamStatusBadge(report) {
  return createElement(
    'span',
    `asq-result-badge ${report.status === 'draft' ? 'is-monitoring' : report.status === 'confirmed' ? 'is-on-schedule' : 'is-retired'}`,
    report.status === 'draft'
      ? '待妻子确认'
      : report.status === 'confirmed'
        ? '已确认'
        : '历史记录',
  );
}

function renderHealthExamReports() {
  setText(elements.healthExamReportCount, `${clientState.healthExamReports.length} 份记录`);
  if (clientState.healthExamReports.length === 0) {
    renderHealthExamUnavailable('还没有体检报告', '选择原件、核对结构化字段后保存第一份草稿。');
    return;
  }
  const fragment = documentRef.createDocumentFragment();
  for (const report of clientState.healthExamReports) {
    const details = createElement('details', 'asq-report-entry');
    const summary = createElement('summary');
    const identity = createElement('span', 'asq-report-entry__identity');
    identity.append(
      createElement('strong', undefined, `健康体检 · ${report.exam.ageMonths} 月龄`),
      createElement(
        'span',
        undefined,
        `${formatAsqAssessmentDate(report.exam.examDate)} · ${report.source.fileName}`,
      ),
    );
    summary.append(identity, healthExamStatusBadge(report));
    const detail = createElement('div', 'asq-report-entry__detail');
    const measurements = createElement('dl', 'asq-report-domains');
    const values = [
      ['身高/身长', `${report.exam.measurements.heightCm} cm`],
      ['体重', `${report.exam.measurements.weightKg} kg`],
      [
        '头围',
        report.exam.measurements.headCircumferenceCm === null
          ? '未记录'
          : `${report.exam.measurements.headCircumferenceCm} cm`,
      ],
      [
        '出牙数',
        report.exam.measurements.teethCount === null
          ? '未记录'
          : `${report.exam.measurements.teethCount} 颗`,
      ],
    ];
    for (const [label, value] of values) {
      const row = createElement('div');
      row.append(createElement('dt', undefined, label), createElement('dd', undefined, value));
      measurements.append(row);
    }
    detail.append(measurements);
    if (report.exam.assessment.length > 0) {
      detail.append(
        createElement('p', 'asq-report-entry__notes', `检查结论：${report.exam.assessment}`),
      );
    }
    const actions = createElement('div', 'asq-report-entry__actions');
    for (const [action, label, handler] of [
      ['preview', '预览原件', () => void previewHealthExamSource(report)],
      ['download', '下载原件', () => void downloadHealthExamSource(report)],
    ]) {
      const button = createElement('button', 'secondary-button', label);
      button.type = 'button';
      button.dataset.healthExamAction = action;
      button.addEventListener('click', handler);
      actions.append(button);
    }
    if (report.status === 'draft') {
      for (const [action, label, className, handler] of [
        ['edit', '编辑草稿', 'secondary-button', () => void editHealthExam(report)],
        ['confirm', '妻子确认', 'secondary-button', () => void mutateHealthExam(report, 'confirm')],
        ['discard', '放弃草稿', 'danger-button', () => void discardHealthExam(report)],
      ]) {
        const button = createElement('button', className, label);
        button.type = 'button';
        button.dataset.healthExamAction = action;
        button.addEventListener('click', handler);
        actions.append(button);
      }
    } else if (report.status === 'confirmed') {
      const button = createElement('button', 'danger-button', '停用记录');
      button.type = 'button';
      button.dataset.healthExamAction = 'deactivate';
      button.addEventListener('click', () => void deactivateHealthExam(report));
      actions.append(button);
    }
    detail.append(actions);
    details.append(summary, detail);
    fragment.append(details);
  }
  elements.healthExamReportList.replaceChildren(fragment);
  renderHealthExamTrend();
  updateHealthExamControlAvailability();
}

function renderHealthExamTrend() {
  const reports = clientState.healthExamReports
    .filter(({ status }) => status === 'confirmed')
    .toSorted((left, right) => left.exam.examDate.localeCompare(right.exam.examDate));
  if (reports.length === 0) {
    const empty = createElement('div', 'child-profile-empty child-profile-empty--compact');
    empty.append(
      createElement('strong', undefined, '还没有已确认记录'),
      createElement('span', undefined, '妻子确认后，这里会展示生长测量轨迹。'),
    );
    elements.healthExamTrendContainer.replaceChildren(empty);
    return;
  }
  const table = createElement('table', 'asq-trend-table');
  const head = createElement('thead');
  const row = createElement('tr');
  for (const label of ['日期 / 月龄', '身高/身长', '体重', '头围', '出牙数']) {
    const cell = createElement('th', undefined, label);
    cell.scope = 'col';
    row.append(cell);
  }
  head.append(row);
  const body = createElement('tbody');
  for (const report of reports) {
    const dataRow = createElement('tr');
    const identity = createElement('th');
    identity.scope = 'row';
    identity.append(
      createElement('strong', undefined, `${report.exam.ageMonths} 月龄`),
      createElement('span', undefined, formatAsqAssessmentDate(report.exam.examDate)),
    );
    dataRow.append(
      identity,
      createElement('td', undefined, `${report.exam.measurements.heightCm} cm`),
      createElement('td', undefined, `${report.exam.measurements.weightKg} kg`),
      createElement(
        'td',
        undefined,
        report.exam.measurements.headCircumferenceCm === null
          ? '—'
          : `${report.exam.measurements.headCircumferenceCm} cm`,
      ),
      createElement(
        'td',
        undefined,
        report.exam.measurements.teethCount === null
          ? '—'
          : `${report.exam.measurements.teethCount} 颗`,
      ),
    );
    body.append(dataRow);
  }
  table.append(head, body);
  elements.healthExamTrendContainer.replaceChildren(table);
}

function applyHealthExamCollection(collection) {
  clientState.healthExamCanEdit = collection.canEdit;
  clientState.healthExamCanConfirm = collection.canConfirm;
  clientState.healthExamCanDeactivate = collection.canDeactivate;
  clientState.healthExamReports = collection.reports;
  clientState.healthExamLoadState = 'ready';
  setText(elements.healthExamAccessState, collection.canConfirm ? '妻子 · 可确认' : '可保存草稿');
  elements.healthExamAccessState.className = 'connection-state is-ready';
  renderHealthExamReports();
}

async function loadHealthExamReports(announce = false) {
  if (!clientState.authenticated || clientState.healthExamBusy) return;
  const generation = ++clientState.healthExamRequestGeneration;
  clientState.healthExamBusy = true;
  clientState.healthExamLoadState = 'loading';
  elements.healthExamPanel.setAttribute('aria-busy', 'true');
  updateHealthExamControlAvailability();
  try {
    const payload = await requestJson('/pilot/v1/health-exams', { method: 'GET' });
    if (!clientState.authenticated || generation !== clientState.healthExamRequestGeneration)
      return;
    const collection = healthExamCollectionFromPayload(payload);
    if (collection === undefined)
      throw new AlphaRequestError(500, 'invalid_response', '体检报告响应无效。');
    applyHealthExamCollection(collection);
    setText(elements.healthExamFormStatus, '可新增报告草稿；已确认记录会进入测量轨迹。');
    if (announce) showToast('体检报告已重新载入。');
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.healthExamRequestGeneration)
      return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) clearSession(true);
    else {
      clientState.healthExamLoadState = 'error';
      setText(elements.healthExamFormStatus, `${normalized.publicMessage} 请重新载入体检报告。`);
      renderHealthExamUnavailable('无法读取体检报告', normalized.publicMessage);
    }
  } finally {
    if (generation === clientState.healthExamRequestGeneration) {
      clientState.healthExamBusy = false;
      elements.healthExamPanel.setAttribute('aria-busy', 'false');
      updateHealthExamControlAvailability();
    }
  }
}

function healthExamFormValue() {
  const file = clientState.healthExamSourceFile;
  if (
    (file === undefined && clientState.healthExamEditingReport === null) ||
    (file !== undefined && !validAsqSourceFile(file))
  ) {
    return Object.freeze({
      error: '请选择不超过 8 MiB 的 PDF、JPG 或 PNG 原件。',
      control: elements.healthExamSourceFile,
    });
  }
  const examDate = elements.healthExamDate.value;
  const ageMonths = Number(elements.healthExamAgeMonths.value);
  const heightCm = Number(elements.healthExamHeight.value);
  const weightKg = Number(elements.healthExamWeight.value);
  const headText = elements.healthExamHeadCircumference.value.trim();
  const teethText = elements.healthExamTeethCount.value.trim();
  const headCircumferenceCm = headText === '' ? null : Number(headText);
  const teethCount = teethText === '' ? null : Number(teethText);
  const assessment = elements.healthExamAssessment.value
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .trim();
  const followUpDate = elements.healthExamFollowUpDate.value || null;
  const exam = healthExamDataFromPayload({
    examDate,
    ageMonths,
    measurements: { heightCm, weightKg, headCircumferenceCm, teethCount },
    assessment,
    followUpDate,
  });
  if (exam === undefined)
    return Object.freeze({
      error: '请检查日期、月龄和测量值；体检日期不能晚于今天，复查日期不能早于体检日期。',
      control: elements.healthExamDate,
    });
  if (!elements.healthExamReviewedAgainstSource.checked)
    return Object.freeze({
      error: '保存前请确认已经逐项对照原件核对。',
      control: elements.healthExamReviewedAgainstSource,
    });
  return Object.freeze({ file, exam });
}

async function handleHealthExamSave(event) {
  event.preventDefault();
  if (
    !clientState.authenticated ||
    clientState.healthExamBusy ||
    !clientState.healthExamCanEdit ||
    clientState.healthExamLoadState !== 'ready'
  )
    return;
  const form = healthExamFormValue();
  if (form.exam === undefined) {
    setText(elements.healthExamFormStatus, form.error);
    form.control.focus();
    showToast(form.error, true);
    return;
  }
  const editing = clientState.healthExamEditingReport;
  const replacementFile = elements.healthExamSourceFile.files?.[0];
  const uploadedFile = editing === null ? form.file : replacementFile;
  const target = editing === null ? 'create' : `edit:${editing.id}:${editing.version}`;
  const signature = JSON.stringify(form.exam);
  const idempotencyKey =
    clientState.healthExamRetry?.target === target &&
    clientState.healthExamRetry?.signature === signature &&
    clientState.healthExamRetry?.file === uploadedFile
      ? clientState.healthExamRetry.idempotencyKey
      : randomIdempotencyKey();
  clientState.healthExamRetry = Object.freeze({
    target,
    signature,
    file: uploadedFile,
    idempotencyKey,
  });
  const generation = ++clientState.healthExamRequestGeneration;
  clientState.healthExamBusy = true;
  elements.healthExamPanel.setAttribute('aria-busy', 'true');
  updateHealthExamControlAvailability();
  let dataBase64 = '';
  try {
    if (uploadedFile !== undefined) dataBase64 = await asqFileToBase64(uploadedFile);
    const payload = await requestJson(
      editing === null
        ? '/pilot/v1/health-exams'
        : `/pilot/v1/health-exams/${encodeURIComponent(editing.id)}/draft`,
      {
        method: editing === null ? 'POST' : 'PATCH',
        headers: postHeaders(clientState.csrfToken, idempotencyKey),
        body: JSON.stringify({
          ...(editing === null ? {} : { expectedVersion: editing.version }),
          ...(uploadedFile === undefined
            ? {}
            : {
                source: {
                  fileName: uploadedFile.name,
                  mimeType: normalizedAsqSourceMimeType(uploadedFile),
                  dataBase64,
                },
              }),
          exam: form.exam,
          reviewedAgainstSource: true,
        }),
      },
    );
    if (!clientState.authenticated || generation !== clientState.healthExamRequestGeneration)
      return;
    const collection = healthExamCollectionFromPayload(payload);
    if (collection === undefined)
      throw new AlphaRequestError(500, 'invalid_response', '保存响应中的体检报告无效。');
    applyHealthExamCollection(collection);
    resetHealthExamForm('体检报告草稿已加密保存；需要妻子确认后才会用于后续问答。');
    showToast('体检报告草稿已保存。');
  } catch (error) {
    const normalized = normalizeError(error);
    if (normalized.status === 401) clearSession(true);
    else
      setText(elements.healthExamFormStatus, `${normalized.publicMessage} 当前输入和原件仍保留。`);
    showToast(normalized.publicMessage, true);
  } finally {
    dataBase64 = '';
    if (generation === clientState.healthExamRequestGeneration) {
      clientState.healthExamBusy = false;
      elements.healthExamPanel.setAttribute('aria-busy', 'false');
      updateHealthExamControlAvailability();
    }
  }
}

async function mutateHealthExam(report, action) {
  if (!clientState.authenticated || clientState.healthExamBusy) return;
  const path =
    action === 'discard'
      ? `/pilot/v1/health-exams/${encodeURIComponent(report.id)}/draft`
      : `/pilot/v1/health-exams/${encodeURIComponent(report.id)}/${action}`;
  const generation = ++clientState.healthExamRequestGeneration;
  clientState.healthExamBusy = true;
  updateHealthExamControlAvailability();
  try {
    const payload = await requestJson(path, {
      method: action === 'discard' ? 'DELETE' : 'POST',
      headers: postHeaders(clientState.csrfToken, randomIdempotencyKey()),
      body: JSON.stringify({ expectedVersion: report.version }),
    });
    if (!clientState.authenticated || generation !== clientState.healthExamRequestGeneration)
      return;
    const collection = healthExamCollectionFromPayload(payload);
    if (collection === undefined)
      throw new AlphaRequestError(500, 'invalid_response', '操作响应中的体检报告无效。');
    applyHealthExamCollection(collection);
    showToast(
      action === 'confirm'
        ? '体检报告已确认；最新记录可用于后续问答。'
        : action === 'discard'
          ? '体检报告草稿已放弃。'
          : '体检报告已停用。',
    );
  } catch (error) {
    const normalized = normalizeError(error);
    if (normalized.status === 401) clearSession(true);
    showToast(normalized.publicMessage, true);
  } finally {
    if (generation === clientState.healthExamRequestGeneration) {
      clientState.healthExamBusy = false;
      updateHealthExamControlAvailability();
    }
  }
}

async function fetchHealthExamSourceFile(report) {
  const response = await globalThis.fetch(
    `/pilot/v1/health-exams/${encodeURIComponent(report.id)}/source`,
    { method: 'GET', credentials: 'same-origin', cache: 'no-store' },
  );
  if (!response.ok)
    throw new AlphaRequestError(
      response.status,
      'request_failed',
      errorMessage(response.status, 'request_failed'),
    );
  const blob = await response.blob();
  const responseMimeType = stringValue(response.headers.get('content-type'))
    .split(';', 1)[0]
    .trim()
    .toLowerCase();
  if (blob.size !== report.source.sizeBytes || responseMimeType !== report.source.mimeType)
    throw new AlphaRequestError(500, 'invalid_response', '读取的体检报告原件无效。');
  return new globalThis.File([blob], report.source.fileName, { type: report.source.mimeType });
}

async function previewHealthExamSource(report) {
  try {
    const file = await fetchHealthExamSourceFile(report);
    showHealthExamPreview(file);
    elements.healthExamSourcePreview.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (error) {
    showToast(normalizeError(error).publicMessage, true);
  }
}

async function downloadHealthExamSource(report) {
  try {
    const file = await fetchHealthExamSourceFile(report);
    const objectUrl = globalThis.URL.createObjectURL(file);
    const anchor = createElement('a');
    anchor.href = objectUrl;
    anchor.download = file.name;
    anchor.hidden = true;
    documentRef.body.append(anchor);
    anchor.click();
    anchor.remove();
    globalThis.URL.revokeObjectURL(objectUrl);
  } catch (error) {
    showToast(normalizeError(error).publicMessage, true);
  }
}

async function editHealthExam(report) {
  if (report.status !== 'draft' || !clientState.healthExamCanEdit) return;
  try {
    const file = await fetchHealthExamSourceFile(report);
    handleHealthExamReset();
    clientState.healthExamEditingReport = report;
    clientState.healthExamSourceFile = file;
    clientState.healthExamRetainedSourceFile = file;
    elements.healthExamDate.value = report.exam.examDate;
    elements.healthExamAgeMonths.value = String(report.exam.ageMonths);
    elements.healthExamHeight.value = String(report.exam.measurements.heightCm);
    elements.healthExamWeight.value = String(report.exam.measurements.weightKg);
    elements.healthExamHeadCircumference.value = report.exam.measurements.headCircumferenceCm ?? '';
    elements.healthExamTeethCount.value = report.exam.measurements.teethCount ?? '';
    elements.healthExamAssessment.value = report.exam.assessment;
    elements.healthExamFollowUpDate.value = report.exam.followUpDate ?? '';
    setText(
      elements.healthExamSelectedFile,
      `沿用已保存原件：${file.name}；主动选择新文件才会替换。`,
    );
    setText(elements.healthExamFormTitle, '编辑体检报告草稿');
    setText(elements.healthExamFormVersion, `v${report.version} · child-health-exam/v1`);
    showHealthExamPreview(file);
    updateHealthExamControlAvailability();
  } catch (error) {
    showToast(normalizeError(error).publicMessage, true);
  }
}

async function discardHealthExam(report) {
  if (globalThis.confirm(`确定放弃 ${report.exam.ageMonths} 月龄的体检报告草稿吗？`))
    await mutateHealthExam(report, 'discard');
}

async function deactivateHealthExam(report) {
  if (globalThis.confirm('确定停用这份已确认体检报告吗？历史记录仍会保留。'))
    await mutateHealthExam(report, 'deactivate');
}

function normalizedAsqSourceMimeType(file) {
  const declared = stringValue(file.type).toLowerCase();
  if (ASQ_SOURCE_MIME_TYPES.has(declared)) return declared;
  const fileName = stringValue(file.name).toLowerCase();
  if (fileName.endsWith('.pdf')) return 'application/pdf';
  if (fileName.endsWith('.jpg') || fileName.endsWith('.jpeg')) return 'image/jpeg';
  if (fileName.endsWith('.png')) return 'image/png';
  return undefined;
}

function validAsqSourceFile(file) {
  return (
    file instanceof globalThis.File &&
    file.size >= 1 &&
    file.size <= ASQ_SOURCE_MAX_BYTES &&
    file.name.trim() === file.name &&
    file.name !== '.' &&
    file.name !== '..' &&
    !file.name.includes('/') &&
    !file.name.includes('\\') &&
    utf8ByteLength(file.name) <= ASQ_SOURCE_NAME_MAX_BYTES &&
    !hasDisallowedProfileControlCharacter(file.name) &&
    normalizedAsqSourceMimeType(file) !== undefined
  );
}

function currentAsqOcrSourceFile() {
  return (
    clientState.asqFormSourceFile ??
    elements.asqSourceFile.files?.[0] ??
    clientState.asqRetainedSourceFile
  );
}

function unavailableAsqSemanticStatus(declared = false) {
  return Object.freeze({
    available: false,
    selectedProvider: null,
    providerLabel: '',
    model: '',
    execution: 'cloud',
    textLeavesDevice: true,
    declared,
  });
}

function asqSemanticStatusFromPayload(value) {
  if (value === undefined) return unavailableAsqSemanticStatus();
  if (!isRecord(value) || typeof value.available !== 'boolean') {
    return unavailableAsqSemanticStatus(true);
  }
  const metadata = isRecord(value.metadata)
    ? value.metadata
    : isRecord(value.provider)
      ? value.provider
      : undefined;
  const selectedProvider = stringValue(value.selectedProvider ?? value.providerId ?? metadata?.id);
  const providerLabel = stringValue(
    value.providerLabel ?? metadata?.label,
    selectedProvider,
  ).trim();
  const model = stringValue(value.model ?? metadata?.model).trim();
  const declaredExecution = value.execution ?? metadata?.execution;
  const declaredLeavesDevice =
    value.recognizedTextLeavesDevice ?? value.sourceLeavesDevice ?? metadata?.sourceLeavesDevice;
  const execution =
    declaredExecution === 'local' || declaredExecution === 'cloud' ? declaredExecution : 'cloud';
  const textLeavesDevice =
    typeof declaredLeavesDevice === 'boolean' ? declaredLeavesDevice : execution === 'cloud';
  if (
    !value.available ||
    !Object.hasOwn(providerPresentations, selectedProvider) ||
    providerLabel.length < 1 ||
    providerLabel.length > 96 ||
    hasAsciiControlCharacter(providerLabel) ||
    model.length > PROVIDER_MODEL_MAX_LENGTH ||
    (model.length > 0 && hasAsciiControlCharacter(model)) ||
    textLeavesDevice !== (execution === 'cloud')
  ) {
    return unavailableAsqSemanticStatus(true);
  }
  return Object.freeze({
    available: true,
    selectedProvider,
    providerLabel,
    model,
    execution,
    textLeavesDevice,
    declared: true,
  });
}

function catalogAsqSemanticStatus() {
  const provider = selectedProvider();
  if (provider === undefined || !provider.configured) return unavailableAsqSemanticStatus();
  return Object.freeze({
    available: true,
    selectedProvider: provider.id,
    providerLabel: provider.label,
    model: provider.model || provider.defaultModel,
    execution: 'cloud',
    textLeavesDevice: true,
    declared: false,
  });
}

function effectiveAsqSemanticStatus(provider) {
  return provider.semanticAnalysis.declared
    ? provider.semanticAnalysis
    : catalogAsqSemanticStatus();
}

function asqSemanticProviderLabel(status) {
  if (!status.available) return '当前模型未启用语义分析';
  const configured = clientState.providers.find(({ id }) => id === status.selectedProvider);
  const label = configured?.label || status.providerLabel || status.selectedProvider;
  const model = status.model || configured?.model || configured?.defaultModel || '';
  return `${label}${model.length > 0 ? ` · ${model}` : ''}`;
}

function legacyAsqDocumentParsingStatus(provider) {
  return Object.freeze({
    selectedParser: 'local_pipeline',
    available: true,
    label: provider.providerLabel,
    providerId: provider.providerId,
    model: null,
    execution: provider.mode,
    sourceLeavesDevice: provider.sourceLeavesDevice,
    supportedMimeTypes: provider.supportedMimeTypes,
    maxInputBytes: provider.maxInputBytes,
    fallbackParser: 'local_pipeline',
    legacy: true,
  });
}

function asqDocumentParsingStatusFromPayload(value, provider) {
  if (value === undefined) return legacyAsqDocumentParsingStatus(provider);
  if (!isRecord(value)) return undefined;
  const selectedParser = stringValue(value.selectedParser);
  const label = safeProviderText(value.label, 96);
  const providerId = value.providerId === null ? null : safeProviderText(value.providerId, 96);
  const model =
    value.model === null ? null : safeProviderText(value.model, PROVIDER_MODEL_MAX_LENGTH);
  const supportedMimeTypes = value.supportedMimeTypes;
  if (
    !DOCUMENT_PARSER_IDS.has(selectedParser) ||
    typeof value.available !== 'boolean' ||
    label.length < 1 ||
    (value.providerId !== null && providerId.length < 1) ||
    (value.model !== null && model.length < 1) ||
    !['local', 'cloud'].includes(value.execution) ||
    typeof value.sourceLeavesDevice !== 'boolean' ||
    value.sourceLeavesDevice !== (value.execution === 'cloud') ||
    !Array.isArray(supportedMimeTypes) ||
    supportedMimeTypes.length < 1 ||
    supportedMimeTypes.some(
      (mimeType) => typeof mimeType !== 'string' || !ASQ_SOURCE_MIME_TYPES.has(mimeType),
    ) ||
    !Number.isSafeInteger(value.maxInputBytes) ||
    value.maxInputBytes < 1 ||
    value.fallbackParser !== 'local_pipeline'
  ) {
    return undefined;
  }
  if (
    selectedParser === 'qwen_ocr' &&
    (providerId === null || model === null || value.execution !== 'cloud')
  ) {
    return undefined;
  }
  if (
    selectedParser === 'docling_local' &&
    (providerId !== 'docling' ||
      model !== 'docling-standard-pipeline' ||
      value.execution !== 'local' ||
      value.sourceLeavesDevice)
  ) {
    return undefined;
  }
  return Object.freeze({
    selectedParser,
    available: value.available,
    label,
    providerId,
    model,
    execution: value.execution,
    sourceLeavesDevice: value.sourceLeavesDevice,
    supportedMimeTypes: Object.freeze([...new Set(supportedMimeTypes)]),
    maxInputBytes: value.maxInputBytes,
    fallbackParser: 'local_pipeline',
    legacy: false,
  });
}

function asqOcrStatusFromPayload(value) {
  if (!isRecord(value)) return undefined;
  const capabilities = isRecord(value.capabilities) ? value.capabilities : value;
  const providerRecord = isRecord(value.provider) ? value.provider : undefined;
  const mode = stringValue(
    value.effectiveMode ?? value.mode ?? value.execution ?? providerRecord?.execution,
  );
  const providerId = stringValue(
    value.providerId ??
      (typeof value.provider === 'string' ? value.provider : undefined) ??
      providerRecord?.id ??
      providerRecord?.provider,
  );
  const providerLabel = stringValue(
    value.providerLabel ?? providerRecord?.label ?? providerRecord?.displayName,
    providerId,
  ).trim();
  const sourceLeavesDevice = capabilities.sourceLeavesDevice ?? providerRecord?.sourceLeavesDevice;
  const supportedMimeTypes = capabilities.supportedMimeTypes;
  const maxInputBytes = capabilities.maxInputBytes;
  if (
    !['local', 'cloud'].includes(mode) ||
    providerId.length < 1 ||
    providerId.length > 96 ||
    providerLabel.length < 1 ||
    providerLabel.length > 96 ||
    typeof sourceLeavesDevice !== 'boolean' ||
    sourceLeavesDevice !== (mode === 'cloud') ||
    !Array.isArray(supportedMimeTypes) ||
    supportedMimeTypes.length < 1 ||
    supportedMimeTypes.some(
      (mimeType) => typeof mimeType !== 'string' || !ASQ_SOURCE_MIME_TYPES.has(mimeType),
    ) ||
    !Number.isSafeInteger(maxInputBytes) ||
    maxInputBytes < 1
  ) {
    return undefined;
  }
  const provider = Object.freeze({
    mode,
    providerId,
    providerLabel,
    sourceLeavesDevice,
    supportedMimeTypes: Object.freeze([...new Set(supportedMimeTypes)]),
    maxInputBytes,
    semanticAnalysis: asqSemanticStatusFromPayload(value.semanticAnalysis),
  });
  const documentParsing = asqDocumentParsingStatusFromPayload(value.documentParsing, provider);
  if (documentParsing === undefined) return undefined;
  return Object.freeze({ ...provider, documentParsing });
}

function parseAsqOcrCandidate(value, isValid) {
  const hasValue = isRecord(value) && Object.hasOwn(value, 'value');
  if (
    !isRecord(value) ||
    !['suggested', 'uncertain', 'missing'].includes(value.status) ||
    (value.confidence !== null &&
      (typeof value.confidence !== 'number' ||
        !Number.isFinite(value.confidence) ||
        value.confidence < 0 ||
        value.confidence > 100)) ||
    !Array.isArray(value.locations) ||
    value.locations.some(
      (location) =>
        !isRecord(location) ||
        (location.page !== null &&
          (!Number.isSafeInteger(location.page) || location.page < 1 || location.page > 1_000)),
    ) ||
    (hasValue && !isValid(value.value)) ||
    (value.status === 'suggested' && !hasValue)
  ) {
    return undefined;
  }
  return Object.freeze({
    status: value.status,
    ...(hasValue ? { value: value.value } : {}),
    confidence: value.confidence,
    locations: Object.freeze(
      value.locations.map((location) => Object.freeze({ page: location.page ?? null })),
    ),
  });
}

function defaultAsqRouting() {
  return Object.freeze({
    documentType: 'asq3_report',
    confidence: null,
    storageTarget: 'asq3_report_draft',
    targetAvailable: true,
    legacy: true,
  });
}

function unknownAsqRouting() {
  return Object.freeze({
    documentType: 'unknown',
    confidence: null,
    storageTarget: null,
    targetAvailable: false,
    legacy: false,
  });
}

function asqRoutingFromPayload(value) {
  if (value === undefined) return defaultAsqRouting();
  if (!isRecord(value) || !ASQ_DOCUMENT_TYPES.has(value.documentType)) {
    return unknownAsqRouting();
  }
  const confidence = value.confidence;
  const validConfidence =
    confidence === null ||
    (typeof confidence === 'number' &&
      Number.isFinite(confidence) &&
      confidence >= 0 &&
      confidence <= 100);
  if (!validConfidence || typeof value.targetAvailable !== 'boolean') {
    return unknownAsqRouting();
  }
  if (value.documentType === 'unknown') {
    return value.storageTarget === null && !value.targetAvailable
      ? Object.freeze({
          documentType: 'unknown',
          confidence,
          storageTarget: null,
          targetAvailable: false,
          legacy: false,
        })
      : unknownAsqRouting();
  }
  if (
    !ASQ_STORAGE_TARGETS.has(value.storageTarget) ||
    value.storageTarget !== 'asq3_report_draft' ||
    !value.targetAvailable
  ) {
    return unknownAsqRouting();
  }
  return Object.freeze({
    documentType: 'asq3_report',
    confidence,
    storageTarget: value.storageTarget,
    targetAvailable: true,
    legacy: false,
  });
}

function fallbackAsqSemanticModel() {
  return Object.freeze({
    status: 'not_configured',
    providerId: '',
    providerLabel: '',
    model: '',
    legacy: true,
  });
}

function asqSemanticModelFromPayload(value) {
  if (value === undefined) return fallbackAsqSemanticModel();
  if (!isRecord(value) || !ASQ_SEMANTIC_MODEL_STATUSES.has(value.status)) {
    return Object.freeze({ ...fallbackAsqSemanticModel(), status: 'failed', legacy: false });
  }
  const metadata = isRecord(value.metadata) ? value.metadata : undefined;
  const providerId = stringValue(metadata?.provider ?? metadata?.providerId ?? metadata?.id);
  const providerLabel = stringValue(metadata?.providerLabel ?? metadata?.label, providerId).trim();
  const model = stringValue(metadata?.model).trim();
  if (
    (providerId.length > 0 && !PROVIDER_ID_PATTERN.test(providerId)) ||
    providerLabel.length > 96 ||
    hasAsciiControlCharacter(providerLabel) ||
    model.length > PROVIDER_MODEL_MAX_LENGTH ||
    hasAsciiControlCharacter(model)
  ) {
    return Object.freeze({ ...fallbackAsqSemanticModel(), status: 'failed', legacy: false });
  }
  if (
    value.status === 'applied' &&
    (metadata === undefined || providerId.length < 1 || model.length < 1)
  ) {
    return Object.freeze({ ...fallbackAsqSemanticModel(), status: 'failed', legacy: false });
  }
  return Object.freeze({
    status: value.status,
    providerId,
    providerLabel,
    model,
    legacy: false,
  });
}

function derivedAsqFieldMapping(field, candidate) {
  return Object.freeze({
    field,
    source:
      candidate.status === 'missing'
        ? 'none'
        : candidate.status === 'uncertain'
          ? 'conflict'
          : 'deterministic',
    literalVerified: candidate.status === 'suggested',
    ocrConfidence: candidate.confidence,
    locations: candidate.locations,
  });
}

function parseAsqFieldMappings(value, candidatesByField, semanticModel) {
  if (value === undefined) {
    return Object.freeze(
      Object.fromEntries(
        [...candidatesByField].map(([field, candidate]) => [
          field,
          semanticModel.status === 'applied'
            ? Object.freeze({
                field,
                source: 'semantic_rejected',
                literalVerified: false,
                ocrConfidence: candidate.confidence,
                locations: Object.freeze([]),
              })
            : derivedAsqFieldMapping(field, candidate),
        ]),
      ),
    );
  }
  if (!Array.isArray(value) || value.length > ASQ_OCR_FIELD_NAMES.size) return undefined;
  const mappings = {};
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      typeof entry.field !== 'string' ||
      !ASQ_OCR_FIELD_NAMES.has(entry.field) ||
      Object.hasOwn(mappings, entry.field) ||
      !ASQ_FIELD_MAPPING_SOURCES.has(entry.source) ||
      typeof entry.literalVerified !== 'boolean'
    ) {
      return undefined;
    }
    const ocrConfidence = entry.ocrConfidence;
    if (
      ocrConfidence !== undefined &&
      ocrConfidence !== null &&
      (typeof ocrConfidence !== 'number' ||
        !Number.isFinite(ocrConfidence) ||
        ocrConfidence < 0 ||
        ocrConfidence > 100)
    ) {
      return undefined;
    }
    const locations = entry.locations;
    if (
      locations !== undefined &&
      (!Array.isArray(locations) ||
        locations.length > 3 ||
        locations.some(
          (location) =>
            !isRecord(location) ||
            (location.page !== null &&
              (!Number.isSafeInteger(location.page) || location.page < 1 || location.page > 1_000)),
        ))
    ) {
      return undefined;
    }
    mappings[entry.field] = Object.freeze({
      field: entry.field,
      source: entry.source,
      literalVerified: entry.literalVerified,
      ocrConfidence: ocrConfidence ?? candidatesByField.get(entry.field)?.confidence ?? null,
      locations: Object.freeze(
        (locations ?? candidatesByField.get(entry.field)?.locations ?? []).map((location) =>
          Object.freeze({ page: location.page ?? null }),
        ),
      ),
    });
  }
  for (const [field, candidate] of candidatesByField) {
    if (!Object.hasOwn(mappings, field)) {
      mappings[field] =
        semanticModel.status === 'applied'
          ? Object.freeze({
              field,
              source: 'semantic_rejected',
              literalVerified: false,
              ocrConfidence: candidate.confidence,
              locations: Object.freeze([]),
            })
          : derivedAsqFieldMapping(field, candidate);
    }
  }
  return Object.freeze(mappings);
}

function parseAsqOcrFieldList(value) {
  if (
    !Array.isArray(value) ||
    value.some((field) => typeof field !== 'string' || !ASQ_OCR_FIELD_NAMES.has(field))
  ) {
    return undefined;
  }
  return Object.freeze([...new Set(value)]);
}

function asqDocumentParsingResultFromPayload(value) {
  if (value === undefined) {
    return Object.freeze({
      selectedParser: 'local_pipeline',
      appliedParser: 'local_pipeline',
      status: 'applied',
      failureCode: null,
      legacy: true,
    });
  }
  if (!isRecord(value)) return undefined;
  const failureCode = value.failureCode;
  if (
    !DOCUMENT_PARSER_IDS.has(value.selectedParser) ||
    !DOCUMENT_PARSER_IDS.has(value.appliedParser) ||
    !['applied', 'fallback'].includes(value.status) ||
    (failureCode !== null &&
      (typeof failureCode !== 'string' || safeProviderText(failureCode, 96) !== failureCode))
  ) {
    return undefined;
  }
  if (
    (value.status === 'applied' && value.appliedParser !== value.selectedParser) ||
    (value.status === 'fallback' &&
      (value.selectedParser === 'local_pipeline' || value.appliedParser !== 'local_pipeline'))
  ) {
    return undefined;
  }
  return Object.freeze({
    selectedParser: value.selectedParser,
    appliedParser: value.appliedParser,
    status: value.status,
    failureCode,
    legacy: false,
  });
}

function asqOcrExtractionFromPayload(value) {
  if (
    !isRecord(value) ||
    !isRecord(value.provider) ||
    !isRecord(value.suggestions) ||
    !['asq3-ocr-mapper-v1', 'asq3-ocr-mapper-v2'].includes(value.mapperVersion) ||
    !Number.isSafeInteger(value.recognizedLineCount) ||
    value.recognizedLineCount < 0 ||
    !Number.isSafeInteger(value.candidateCount) ||
    value.candidateCount < 0 ||
    value.candidateCount > ASQ_OCR_FIELD_NAMES.size
  ) {
    return undefined;
  }
  const mode = stringValue(value.provider.execution);
  const providerId = stringValue(value.provider.id);
  const sourceLeavesDevice = value.provider.sourceLeavesDevice;
  const uncertainFields = parseAsqOcrFieldList(value.uncertainFields);
  const missingFields = parseAsqOcrFieldList(value.missingFields);
  if (
    !['local', 'cloud'].includes(mode) ||
    providerId.length < 1 ||
    providerId.length > 96 ||
    typeof sourceLeavesDevice !== 'boolean' ||
    sourceLeavesDevice !== (mode === 'cloud') ||
    uncertainFields === undefined ||
    missingFields === undefined
  ) {
    return undefined;
  }

  const suggestions = value.suggestions;
  const parsed = {};
  const suggestedFields = [];
  const candidateStatuses = {};
  const candidatesByField = new Map();
  const interval = parseAsqOcrCandidate(
    suggestions.questionnaireIntervalMonths,
    (candidate) => Number.isSafeInteger(candidate) && ASQ_INTERVALS.has(candidate),
  );
  const assessmentDate = parseAsqOcrCandidate(
    suggestions.assessmentDate,
    (candidate) => typeof candidate === 'string' && validAsqAssessmentDate(candidate),
  );
  if (interval === undefined || assessmentDate === undefined) return undefined;
  candidatesByField.set('questionnaireIntervalMonths', interval);
  candidatesByField.set('assessmentDate', assessmentDate);
  candidateStatuses.questionnaireIntervalMonths = interval.status;
  candidateStatuses.assessmentDate = assessmentDate.status;
  if (interval.status === 'suggested') {
    parsed.questionnaireIntervalMonths = interval.value;
    suggestedFields.push('questionnaireIntervalMonths');
  }
  if (assessmentDate.status === 'suggested') {
    parsed.assessmentDate = assessmentDate.value;
    suggestedFields.push('assessmentDate');
  }

  const domainSuggestions = suggestions.domains;
  if (!isRecord(domainSuggestions)) return undefined;
  parsed.domains = {};
  for (const { key } of asqDomainPresentations) {
    const domain = domainSuggestions[key];
    if (!isRecord(domain)) return undefined;
    const score = parseAsqOcrCandidate(
      domain.score,
      (candidate) =>
        typeof candidate === 'number' &&
        Number.isFinite(candidate) &&
        candidate >= 0 &&
        candidate <= 60,
    );
    const result = parseAsqOcrCandidate(
      domain.result,
      (candidate) => typeof candidate === 'string' && ASQ_RESULTS.has(candidate),
    );
    if (score === undefined || result === undefined) return undefined;
    const parsedDomain = {};
    const scoreField = `domains.${key}.score`;
    const resultField = `domains.${key}.result`;
    candidatesByField.set(scoreField, score);
    candidatesByField.set(resultField, result);
    candidateStatuses[scoreField] = score.status;
    candidateStatuses[resultField] = result.status;
    if (score.status === 'suggested') {
      parsedDomain.score = score.value;
      suggestedFields.push(scoreField);
    }
    if (result.status === 'suggested') {
      parsedDomain.result = result.value;
      suggestedFields.push(resultField);
    }
    parsed.domains[key] = Object.freeze(parsedDomain);
  }

  for (const field of ASQ_OCR_FIELD_NAMES) {
    const expectedList =
      candidateStatuses[field] === 'uncertain'
        ? uncertainFields
        : candidateStatuses[field] === 'missing'
          ? missingFields
          : suggestedFields;
    if (!expectedList.includes(field)) return undefined;
  }
  if (value.candidateCount !== suggestedFields.length + uncertainFields.length) return undefined;
  const routing = asqRoutingFromPayload(value.routing);
  const semanticModel = asqSemanticModelFromPayload(value.model);
  const fieldMappings = parseAsqFieldMappings(
    value.fieldMappings,
    candidatesByField,
    semanticModel,
  );
  const documentParsing = asqDocumentParsingResultFromPayload(value.documentParsing);
  if (fieldMappings === undefined || documentParsing === undefined) return undefined;
  return Object.freeze({
    mode,
    providerId,
    recognizedLineCount: value.recognizedLineCount,
    suggestions: Object.freeze(parsed),
    suggestedFields: Object.freeze(suggestedFields),
    uncertainFields,
    missingFields,
    candidatesByField,
    routing,
    semanticModel,
    fieldMappings,
    documentParsing,
  });
}

function asqOcrControl(field) {
  if (field === 'questionnaireIntervalMonths') return elements.asqStage;
  if (field === 'assessmentDate') return elements.asqAssessmentDate;
  const match = /^domains\.([A-Za-z]+)\.(score|result)$/u.exec(field);
  if (match === null) return undefined;
  return asqDomainControls[match[1]]?.[match[2]];
}

function clearAsqOcrSuggestionMarks() {
  for (const field of ASQ_OCR_FIELD_NAMES) {
    const control = asqOcrControl(field);
    control?.classList.remove('is-ocr-suggested');
    control?.removeAttribute('data-ocr-suggestion');
  }
}

function abortAsqOcrRequest() {
  clientState.asqOcrRequestGeneration += 1;
  clientState.asqOcrAbortController?.abort();
  clientState.asqOcrAbortController = undefined;
  clientState.asqOcrBusy = false;
}

function clearAsqOcrResult(abortRequest = true) {
  if (abortRequest) abortAsqOcrRequest();
  clearAsqOcrSuggestionMarks();
  elements.asqOcrResult.hidden = true;
  setText(elements.asqOcrSummary, '');
  setText(elements.asqDetectedDocumentType, '尚未判断');
  setText(elements.asqSuggestedStorageTarget, '尚未建议');
  setText(elements.asqSemanticEngine, '等待模型分析');
  setText(elements.asqDocumentParserOutcome, '等待开始识别');
  elements.asqFieldMappings.replaceChildren(
    createElement('li', undefined, '完成分析后会显示原报告评估项与系统字段的对应关系。'),
  );
  elements.asqOcrIssues.replaceChildren();
  elements.asqReviewedAgainstSource.checked = false;
}

function asqCapabilitiesSupport(capabilities, mimeType, sizeBytes) {
  return (
    mimeType !== undefined &&
    capabilities.supportedMimeTypes.includes(mimeType) &&
    sizeBytes <= capabilities.maxInputBytes
  );
}

function asqDocumentParsingPlan(provider, file) {
  const mimeType = normalizedAsqSourceMimeType(file);
  const parser = provider.documentParsing;
  if (parser.selectedParser !== 'local_pipeline') {
    if (parser.available && asqCapabilitiesSupport(parser, mimeType, file.size)) {
      return Object.freeze({
        selectedParser: parser.selectedParser,
        expectedParser: parser.selectedParser,
        mimeType,
        sourceLeavesDevice: parser.sourceLeavesDevice,
        execution: parser.execution,
        label: parser.label,
        plannedFallback: false,
      });
    }
    if (asqCapabilitiesSupport(provider, mimeType, file.size)) {
      return Object.freeze({
        selectedParser: parser.selectedParser,
        expectedParser: 'local_pipeline',
        mimeType,
        sourceLeavesDevice: provider.sourceLeavesDevice,
        execution: provider.mode,
        label: provider.providerLabel,
        plannedFallback: true,
      });
    }
    return undefined;
  }
  if (!parser.available || !asqCapabilitiesSupport(parser, mimeType, file.size)) return undefined;
  return Object.freeze({
    selectedParser: 'local_pipeline',
    expectedParser: 'local_pipeline',
    mimeType,
    sourceLeavesDevice: parser.sourceLeavesDevice,
    execution: parser.execution,
    label: parser.label,
    plannedFallback: false,
  });
}

function updateAsqOcrGuidance() {
  const provider = clientState.asqOcrProvider;
  const file = currentAsqOcrSourceFile();
  if (clientState.asqOcrStatusState === 'loading') {
    setText(elements.asqOcrStatus, '正在读取 OCR 引擎能力…');
    return;
  }
  if (provider === undefined) {
    if (clientState.asqOcrStatusState !== 'error') {
      setText(elements.asqOcrStatus, '登录后会读取当前 OCR 引擎。');
    }
    return;
  }
  const semantic = effectiveAsqSemanticStatus(provider);
  const parser = provider.documentParsing;
  if (file === undefined || !validAsqSourceFile(file)) {
    if (parser.selectedParser === 'qwen_ocr') {
      setText(
        elements.asqOcrStatus,
        parser.available
          ? `已选 ${parser.label} · ${parser.model}。PDF、JPG、PNG 原件只在逐次确认后发送；识别文字可继续由当前所选模型按含义匹配 ASQ-3 字段。`
          : `${parser.label} 当前不可用；请由管理员配置并批准 Qwen，现有原件仍可走本地 OCR 回退。`,
      );
      return;
    }
    if (parser.selectedParser === 'docling_local') {
      setText(
        elements.asqOcrStatus,
        parser.available
          ? `已选 ${parser.label}。原件会交给本机 Docling 提取版面、表格与文字；开始解析时检查本地服务，失败会自动回退基础本地 OCR。先选择 PDF、JPG 或 PNG 原件。`
          : `${parser.label} 当前未组合；仍可切换到基础本地 OCR 手工测试。`,
      );
      return;
    }
    const semanticLabel = semantic.available
      ? `，随后由 ${asqSemanticProviderLabel(semantic)} 理解识别文字`
      : '；当前模型语义分析未启用，将使用 OCR 规则匹配';
    setText(
      elements.asqOcrStatus,
      parser.execution === 'local'
        ? `原图将在本机处理${semanticLabel}。先选择 PDF、JPG 或 PNG 原件。`
        : `当前使用云端 OCR${semanticLabel}。先选择 JPG 或 PNG，每次识别前都会再次确认。`,
    );
    return;
  }
  const mimeType = normalizedAsqSourceMimeType(file);
  const plan = asqDocumentParsingPlan(provider, file);
  if (plan === undefined) {
    setText(
      elements.asqOcrStatus,
      '当前资料解析方式和本地回退都不支持这份原件；原件不会发送，可继续预览并手工录入。',
    );
    return;
  }
  if (plan.plannedFallback) {
    if (parser.selectedParser === 'docling_local') {
      setText(
        elements.asqOcrStatus,
        '这份原件未满足本地 Docling 解析条件，将使用基础本地 OCR；原件不会离开本机。',
      );
      return;
    }
    setText(
      elements.asqOcrStatus,
      mimeType === 'application/pdf'
        ? '这份 PDF 未满足当前 Qwen 云端解析条件，将使用本地 OCR，原件不会发送给 Qwen。'
        : '这份图片未满足当前 Qwen 云端解析条件，将使用本地 OCR，原件不会发送给 Qwen。',
    );
    return;
  }
  if (parser.selectedParser === 'qwen_ocr') {
    const semanticLabel = semantic.available
      ? `，随后由 ${asqSemanticProviderLabel(semantic)} 匹配近义评估项`
      : '；当前模型语义匹配未启用';
    setText(
      elements.asqOcrStatus,
      mimeType === 'application/pdf'
        ? `点击后会逐次确认，再把 PDF 原件直接发送给 ${parser.label} · ${parser.model} 进行原生解析${semanticLabel}；失败时自动回退本地 OCR。`
        : `点击后会逐次确认，再把图片原件发送给 ${parser.label} · ${parser.model} 进行 OCR${semanticLabel}；失败时自动回退本地 OCR。`,
    );
    return;
  }
  if (parser.selectedParser === 'docling_local') {
    setText(
      elements.asqOcrStatus,
      semantic.available
        ? `点击后由本机 Docling 提取版面、表格与文字；原件不离开本机。随后可逐次确认，把识别文字交给 ${asqSemanticProviderLabel(
            semantic,
          )} 做资料类型和近义字段匹配；Docling 失败时自动回退基础本地 OCR。`
        : '点击后由本机 Docling 提取版面、表格与文字；原件不离开本机。当前模型分析未启用，将使用本地字段匹配；Docling 失败时自动回退基础本地 OCR。',
    );
    return;
  }
  setText(
    elements.asqOcrStatus,
    plan.execution === 'local'
      ? semantic.available
        ? `原图留在本机识别；确认后，识别文字会发送给 ${asqSemanticProviderLabel(semantic)} 分析。`
        : '原图将在本机识别；当前模型分析未启用，将使用 OCR 规则匹配。'
      : semantic.available
        ? `点击后会一次确认原图云端 OCR 与识别文字交给 ${asqSemanticProviderLabel(semantic)} 分析。`
        : '点击后会先请你确认，然后才把该图片发送给云端 OCR。',
  );
}

function renderAsqOcrEngineStatus() {
  const provider = clientState.asqOcrProvider;
  if (clientState.asqOcrStatusState !== 'ready' || provider === undefined) return;
  const semantic = effectiveAsqSemanticStatus(provider);
  const parser = provider.documentParsing;
  setText(
    elements.asqOcrEngine,
    parser.selectedParser === 'qwen_ocr'
      ? `${parser.available ? '云端' : '不可用'} · ${parser.label}${
          parser.model === null ? '' : ` · ${parser.model}`
        } · ${
          semantic.available ? `${asqSemanticProviderLabel(semantic)} 近义匹配` : '直接解析'
        } · 本地回退`
      : parser.selectedParser === 'docling_local'
        ? `本地实验 · ${parser.label} · 运行时探活 · ${
            semantic.available ? `${asqSemanticProviderLabel(semantic)} 理解` : '本地字段匹配'
          } · 基础 OCR 回退`
        : `${parser.execution === 'local' ? '本地' : '云端'} · ${parser.label} · ${
            semantic.available ? `${asqSemanticProviderLabel(semantic)} 理解` : 'OCR 规则匹配'
          }`,
  );
  elements.asqOcrEngine.className = `connection-state${parser.available ? ' is-ready' : ' is-error'}`;
}

function clearAsqOcrStatus() {
  clientState.asqOcrStatusGeneration += 1;
  clientState.asqOcrStatusState = 'idle';
  clientState.asqOcrProvider = undefined;
  clearAsqOcrResult();
  setText(elements.asqOcrEngine, '等待登录');
  elements.asqOcrEngine.className = 'connection-state';
  updateAsqOcrGuidance();
}

async function loadAsqOcrStatus() {
  if (!clientState.authenticated) return;
  const generation = ++clientState.asqOcrStatusGeneration;
  clientState.asqOcrStatusState = 'loading';
  clientState.asqOcrProvider = undefined;
  setText(elements.asqOcrEngine, '正在读取');
  elements.asqOcrEngine.className = 'connection-state';
  updateAsqOcrGuidance();
  updateAsqControlAvailability();
  try {
    const payload = await requestJson('/pilot/v1/asq3-reports/ocr/status', { method: 'GET' });
    if (!clientState.authenticated || generation !== clientState.asqOcrStatusGeneration) return;
    const provider = asqOcrStatusFromPayload(payload);
    if (provider === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', 'OCR 引擎响应缺少必要字段。');
    }
    clientState.asqOcrProvider = provider;
    clientState.asqOcrStatusState = 'ready';
    renderAsqOcrEngineStatus();
    updateAsqOcrGuidance();
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.asqOcrStatusGeneration) return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      return;
    }
    clientState.asqOcrStatusState = 'error';
    clientState.asqOcrProvider = undefined;
    setText(elements.asqOcrEngine, 'OCR 不可用');
    elements.asqOcrEngine.className = 'connection-state is-error';
    setText(elements.asqOcrStatus, `${normalized.publicMessage} 仍可以手工录入。`);
  } finally {
    if (generation === clientState.asqOcrStatusGeneration) updateAsqControlAvailability();
  }
}

function asqOcrSuggestedEntries(extraction) {
  const entries = [];
  if (Object.hasOwn(extraction.suggestions, 'questionnaireIntervalMonths')) {
    entries.push([
      'questionnaireIntervalMonths',
      extraction.suggestions.questionnaireIntervalMonths,
    ]);
  }
  if (Object.hasOwn(extraction.suggestions, 'assessmentDate')) {
    entries.push(['assessmentDate', extraction.suggestions.assessmentDate]);
  }
  for (const { key } of asqDomainPresentations) {
    const domain = extraction.suggestions.domains[key];
    if (Object.hasOwn(domain, 'score')) entries.push([`domains.${key}.score`, domain.score]);
    if (Object.hasOwn(domain, 'result')) entries.push([`domains.${key}.result`, domain.result]);
  }
  return entries;
}

function asqFieldCanBePrefilled(extraction, field) {
  if (
    extraction.routing.documentType !== 'asq3_report' ||
    extraction.routing.storageTarget !== 'asq3_report_draft' ||
    !extraction.routing.targetAvailable
  ) {
    return false;
  }
  const mapping = extraction.fieldMappings[field];
  if (
    mapping === undefined ||
    !mapping.literalVerified ||
    ['conflict', 'semantic_rejected', 'none'].includes(mapping.source)
  ) {
    return false;
  }
  if (mapping.source === 'semantic' || mapping.source === 'agreement') {
    return extraction.semanticModel.status === 'applied';
  }
  if (mapping.source === 'document_parser') {
    return (
      extraction.documentParsing.status === 'applied' &&
      ['qwen_ocr', 'docling_local'].includes(extraction.documentParsing.appliedParser)
    );
  }
  return mapping.source === 'deterministic';
}

function asqRoutingConfidenceLabel(confidence) {
  if (confidence === null) return '';
  return ` · ${Math.round(confidence)}%`;
}

function asqSemanticResultLabel(model) {
  if (model.status === 'not_consented') return '未发送识别文字 · 已保留直接解析/规则结果';
  if (model.status === 'failed') return '模型分析未完成 · 已保留直接解析/规则结果';
  if (model.status === 'not_configured') return '模型分析未启用 · 已使用直接解析/规则匹配';
  const configured = clientState.providers.find(({ id }) => id === model.providerId);
  const providerLabel =
    configured?.label || model.providerLabel || model.providerId || '当前所选模型';
  const modelName = model.model || configured?.model || configured?.defaultModel || '';
  return `${providerLabel}${modelName.length > 0 ? ` · ${modelName}` : ''} · 已完成语义匹配`;
}

function asqDocumentParserFailureLabel(failureCode, selectedParser = 'qwen_ocr') {
  if (
    selectedParser === 'docling_local' &&
    typeof failureCode === 'string' &&
    Object.hasOwn(asqDoclingFailurePresentations, failureCode)
  ) {
    return asqDoclingFailurePresentations[failureCode];
  }
  return typeof failureCode === 'string' &&
    Object.hasOwn(asqDocumentParserFailurePresentations, failureCode)
    ? asqDocumentParserFailurePresentations[failureCode]
    : selectedParser === 'docling_local'
      ? '本地 Docling 解析失败'
      : '云端解析失败';
}

function asqDocumentParsingResultLabel(result) {
  if (result.status === 'fallback') {
    return result.selectedParser === 'docling_local'
      ? `本地 Docling 未完成 · ${asqDocumentParserFailureLabel(
          result.failureCode,
          result.selectedParser,
        )} · 已自动回退基础本地 OCR`
      : `Qwen3.5-OCR 未完成 · ${asqDocumentParserFailureLabel(
          result.failureCode,
          result.selectedParser,
        )} · 已自动回退本地 OCR`;
  }
  if (result.appliedParser === 'qwen_ocr') return 'Qwen3.5-OCR · 云端解析已应用';
  if (result.appliedParser === 'docling_local') {
    return '本地 Docling · 版面与表格解析已应用';
  }
  return '本地 OCR 流程 · 已应用';
}

function asqMappingEvidenceLabel(mapping, candidate) {
  const pages = [
    ...new Set(
      [...mapping.locations, ...candidate.locations]
        .map(({ page }) => page)
        .filter((page) => page !== null),
    ),
  ].sort((left, right) => left - right);
  const locationLabel = pages.length > 0 ? ` · 第 ${pages.join('、')} 页` : '';
  const confidenceLabel =
    mapping.ocrConfidence === null ? '' : ` · OCR 置信度 ${Math.round(mapping.ocrConfidence)}%`;
  return `${asqFieldMappingSourcePresentations[mapping.source]}${locationLabel}${confidenceLabel}`;
}

function renderAsqUnderstanding(extraction, appliedFields, preservedFields, withheldFields) {
  setText(
    elements.asqDetectedDocumentType,
    `${asqDocumentTypePresentations[extraction.routing.documentType]}${asqRoutingConfidenceLabel(
      extraction.routing.confidence,
    )}`,
  );
  setText(
    elements.asqSuggestedStorageTarget,
    extraction.routing.storageTarget === null
      ? '未选择存储位置'
      : asqStorageTargetPresentations[extraction.routing.storageTarget],
  );
  setText(elements.asqSemanticEngine, asqSemanticResultLabel(extraction.semanticModel));
  setText(
    elements.asqDocumentParserOutcome,
    asqDocumentParsingResultLabel(extraction.documentParsing),
  );

  const rows = [];
  for (const field of ASQ_OCR_FIELD_NAMES) {
    const candidate = extraction.candidatesByField.get(field);
    const mapping = extraction.fieldMappings[field];
    if (
      candidate === undefined ||
      mapping === undefined ||
      (candidate.status === 'missing' && mapping.source === 'none')
    ) {
      continue;
    }
    const outcome = appliedFields.includes(field)
      ? '已预填'
      : preservedFields.includes(field)
        ? '已保留现有输入'
        : withheldFields.includes(field)
          ? extraction.routing.documentType === 'unknown'
            ? '资料类型未确认，未预填'
            : '建议不确定，未预填'
          : candidate.status === 'uncertain'
            ? '存在不确定项，未预填'
            : '未预填';
    const summary = `${asqOcrFieldPresentations[field]} · ${asqMappingEvidenceLabel(
      mapping,
      candidate,
    )}`;
    const row = createElement('li', undefined, `${summary} · ${outcome}`);
    row.dataset.asqField = field;
    row.dataset.mappingSummary = summary;
    rows.push(row);
  }
  elements.asqFieldMappings.replaceChildren(
    ...(rows.length > 0
      ? rows
      : [createElement('li', undefined, '本次没有可展示的字段映射，请对照原件手工填写。')]),
  );
}

function applyAsqOcrSuggestions(extraction) {
  clearAsqOcrSuggestionMarks();
  elements.asqReviewedAgainstSource.checked = false;
  clearAsqRetry();
  const appliedFields = [];
  const preservedFields = [];
  const withheldFields = [];
  for (const [field, value] of asqOcrSuggestedEntries(extraction)) {
    const control = asqOcrControl(field);
    if (control === undefined) continue;
    if (!asqFieldCanBePrefilled(extraction, field)) {
      withheldFields.push(field);
      continue;
    }
    if (control.value !== '') {
      preservedFields.push(field);
      continue;
    }
    control.value = String(value);
    control.classList.add('is-ocr-suggested');
    control.setAttribute('data-ocr-suggestion', 'true');
    appliedFields.push(field);
  }

  const issues = [];
  for (const field of extraction.suggestedFields) {
    const outcome = appliedFields.includes(field)
      ? '已预填'
      : preservedFields.includes(field)
        ? '已保留现有输入'
        : extraction.routing.documentType === 'unknown'
          ? '资料类型未确认，未预填'
          : '映射未通过校验，未预填';
    issues.push(`${outcome}：${asqOcrFieldPresentations[field]}`);
  }
  for (const field of extraction.uncertainFields) {
    issues.push(`不确定，未预填：${asqOcrFieldPresentations[field]}`);
  }
  for (const field of extraction.missingFields) {
    issues.push(`未识别，需手工填写：${asqOcrFieldPresentations[field]}`);
  }
  elements.asqOcrIssues.replaceChildren(
    ...issues.map((message) => createElement('li', undefined, message)),
  );
  renderAsqUnderstanding(extraction, appliedFields, preservedFields, withheldFields);
  setText(
    elements.asqOcrSummary,
    extraction.routing.documentType === 'unknown'
      ? `OCR 识别了 ${extraction.recognizedLineCount} 行文字，但未能确认这是 ASQ-3 报告，因此没有自动预填。`
      : `OCR 在 ${extraction.recognizedLineCount} 行识别证据中找到 ${extraction.suggestedFields.length} 个候选，已预填 ${appliedFields.length} 项；${extraction.uncertainFields.length} 项不确定，${extraction.missingFields.length} 项未识别。`,
  );
  elements.asqOcrResult.hidden = false;
  setText(
    elements.asqFormStatus,
    extraction.routing.documentType === 'unknown'
      ? '资料类型未确认，未应用自动预填；什么都尚未保存，仍可对照原件手工录入。'
      : '已应用通过校验的识别与模型建议；什么都尚未保存。请对照原件核对全部字段后，再单独勾选确认。',
  );
  return Object.freeze({
    applied: appliedFields.length,
    preserved: preservedFields.length,
    withheld: withheldFields.length,
    documentType: extraction.routing.documentType,
    semanticStatus: extraction.semanticModel.status,
  });
}

function requestAsqAnalysisConsent(provider, plan) {
  const semantic = effectiveAsqSemanticStatus(provider);
  if (plan.selectedParser === 'qwen_ocr') {
    if (!plan.sourceLeavesDevice) {
      if (!semantic.available || !semantic.textLeavesDevice) {
        return Object.freeze({
          cloudDisclosureConsent: false,
          semanticAnalysisConsent: semantic.available,
        });
      }
      const approved = globalThis.confirm(
        `这份原件将使用本地 OCR 回退，不会发送给 Qwen；识别出的文字将发送给 ${asqSemanticProviderLabel(
          semantic,
        )}，按含义匹配 ASQ-3 字段。选择“取消”仍会仅使用本地 OCR 规则匹配。\n\n本次确认只对这一次分析有效。是否允许发送识别文字？`,
      );
      return Object.freeze({
        cloudDisclosureConsent: false,
        semanticAnalysisConsent: approved,
      });
    }
    const sourceDescription =
      plan.mimeType === 'application/pdf' ? '这份 PDF 原件直接发送' : '这份报告图片原件发送';
    const semanticStep = semantic.available
      ? `随后会把识别出的有界文字发送给 ${asqSemanticProviderLabel(
          semantic,
        )}，分析原报告的近义评估项并匹配 ASQ-3 字段。`
      : '当前所选对话模型未启用语义匹配，将只采用 Qwen 的直接解析与本地规则结果。';
    const approved = globalThis.confirm(
      `当前会把${sourceDescription}给 ${plan.label} · qwen3.5-ocr，完成文字识别和直接字段提取。${semanticStep}失败时只回退本地 OCR；全部结果只用于预填，不会自动保存。\n\n本次确认只对这一次分析有效。是否继续？`,
    );
    if (!approved) return undefined;
    return Object.freeze({
      cloudDisclosureConsent: true,
      semanticAnalysisConsent: semantic.available,
    });
  }

  const cloudOcr = plan.sourceLeavesDevice;
  const cloudSemantic = semantic.available && semantic.textLeavesDevice;
  if (!cloudOcr && !cloudSemantic) {
    return Object.freeze({
      cloudDisclosureConsent: false,
      semanticAnalysisConsent: semantic.available,
    });
  }

  const semanticLabel = asqSemanticProviderLabel(semantic);
  const message = cloudOcr
    ? cloudSemantic
      ? `当前会把报告图片发送给云端 OCR（${plan.label}），并把识别出的文字发送给 ${semanticLabel} 进行资料类型判断和字段匹配。\n\n本次确认只对这一次分析有效。是否继续？`
      : `当前使用云端 OCR（${plan.label}）。继续会把这份报告图片发送离开本机，交由云服务识别。\n\n本次确认只对这一次识别有效。是否继续？`
    : `报告原图会留在本机，由 ${plan.label} 识别；识别出的文字将发送给 ${semanticLabel} 进行资料类型判断和字段匹配。\n\n选择“取消”仍会仅使用本地 OCR 规则匹配。本次确认只对这一次分析有效。是否允许发送识别文字？`;
  const approved = globalThis.confirm(message);
  if (!approved && cloudOcr) return undefined;
  return Object.freeze({
    cloudDisclosureConsent: cloudOcr && approved,
    semanticAnalysisConsent: semantic.available && (!cloudSemantic || approved),
  });
}

async function handleAsqOcr() {
  if (
    !clientState.authenticated ||
    !clientState.asqCanEdit ||
    clientState.asqLoadState !== 'ready' ||
    clientState.asqBusy ||
    clientState.busy ||
    clientState.asqOcrStatusState !== 'ready' ||
    clientState.asqOcrProvider === undefined
  ) {
    return;
  }
  const file = currentAsqOcrSourceFile();
  if (file === undefined || !validAsqSourceFile(file)) {
    setText(elements.asqOcrStatus, '请先选择一份有效的 PDF、JPG 或 PNG 原件。');
    elements.asqSourceFile.focus();
    return;
  }
  const provider = clientState.asqOcrProvider;
  const mimeType = normalizedAsqSourceMimeType(file);
  const plan = asqDocumentParsingPlan(provider, file);
  if (mimeType === undefined || plan === undefined) {
    setText(
      elements.asqOcrStatus,
      '当前资料解析方式和本地回退都不支持这份原件；原件未发送，可继续手工录入。',
    );
    showToast('当前资料解析方式和本地回退都不支持这份原件。', true);
    return;
  }
  const semantic = effectiveAsqSemanticStatus(provider);
  const consent = requestAsqAnalysisConsent(provider, plan);
  if (consent === undefined) {
    if (plan.sourceLeavesDevice) {
      setText(elements.asqOcrStatus, '已取消云端资料解析；原件未离开本机。');
    }
    return;
  }
  if (semantic.available && !consent.semanticAnalysisConsent) {
    setText(elements.asqOcrStatus, '未发送识别文字；本次将仅使用本地 OCR 规则匹配。');
  }

  abortAsqOcrRequest();
  const generation = ++clientState.asqOcrRequestGeneration;
  const sessionGeneration = clientState.sessionGeneration;
  const controller = new globalThis.AbortController();
  clientState.asqOcrAbortController = controller;
  clientState.asqOcrBusy = true;
  clientState.asqBusy = true;
  elements.asqPanel.setAttribute('aria-busy', 'true');
  setText(
    elements.asqOcrStatus,
    plan.selectedParser === 'qwen_ocr'
      ? plan.plannedFallback
        ? consent.semanticAnalysisConsent
          ? '正在使用本地 OCR 回退，随后由当前所选模型做近义字段匹配；原件不会发送给 Qwen…'
          : '正在使用本地 OCR 规则回退；原件不会发送给 Qwen，PDF 可能需要几十秒…'
        : mimeType === 'application/pdf'
          ? consent.semanticAnalysisConsent
            ? '正在等待 Qwen3.5-OCR 原生解析 PDF，随后由当前所选模型做近义字段匹配…'
            : '正在等待 Qwen3.5-OCR 原生解析 PDF 并返回结构化结果；失败时会自动回退本地 OCR…'
          : consent.semanticAnalysisConsent
            ? '正在等待 Qwen3.5-OCR 识别图片，随后由当前所选模型做近义字段匹配…'
            : '正在等待 Qwen3.5-OCR 完成文字识别与结构化；失败时会自动回退本地 OCR…'
      : plan.selectedParser === 'docling_local'
        ? plan.plannedFallback
          ? consent.semanticAnalysisConsent
            ? '正在使用基础本地 OCR 回退，随后由当前所选模型做近义字段匹配；原件不会离开本机…'
            : '正在使用基础本地 OCR 规则回退；原件不会离开本机，PDF 可能需要几十秒…'
          : consent.semanticAnalysisConsent
            ? '正在等待本地 Docling 提取版面、表格与文字，随后由当前所选模型做资料类型与近义字段匹配…'
            : '正在等待本地 Docling 提取版面、表格与文字并完成本地字段匹配；失败时会自动回退基础本地 OCR…'
        : plan.execution === 'local'
          ? consent.semanticAnalysisConsent
            ? '正在本机识别，随后由当前所选模型理解并匹配字段，PDF 可能需要一些时间…'
            : '正在本机识别并使用 OCR 规则匹配，PDF 可能需要几十秒…'
          : consent.semanticAnalysisConsent
            ? '正在等待云端 OCR 与模型理解结果…'
            : '正在等待云端 OCR 返回…',
  );
  updateAsqControlAvailability();
  let dataBase64 = '';
  try {
    dataBase64 = await asqFileToBase64(file);
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.asqOcrRequestGeneration ||
      file !== currentAsqOcrSourceFile()
    ) {
      return;
    }
    const payload = await requestJson('/pilot/v1/asq3-reports/ocr-preview', {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken),
      body: JSON.stringify({
        source: { fileName: file.name, mimeType, dataBase64 },
        cloudDisclosureConsent: consent.cloudDisclosureConsent,
        semanticAnalysisConsent: consent.semanticAnalysisConsent,
      }),
      timeoutMs: OCR_REQUEST_TIMEOUT_MS,
      signal: controller.signal,
    });
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.asqOcrRequestGeneration ||
      file !== currentAsqOcrSourceFile()
    ) {
      return;
    }
    const extraction = asqOcrExtractionFromPayload(payload);
    if (
      extraction === undefined ||
      extraction.documentParsing.selectedParser !== plan.selectedParser ||
      (plan.plannedFallback && extraction.documentParsing.appliedParser !== 'local_pipeline') ||
      (extraction.documentParsing.appliedParser === 'qwen_ocr' && extraction.mode !== 'cloud') ||
      (extraction.documentParsing.appliedParser === 'docling_local' &&
        extraction.mode !== 'local') ||
      (extraction.documentParsing.status === 'fallback' && extraction.mode !== 'local') ||
      (plan.selectedParser === 'local_pipeline' &&
        (extraction.mode !== provider.mode || extraction.providerId !== provider.providerId))
    ) {
      throw new AlphaRequestError(
        500,
        'ocr_response_invalid',
        'OCR 返回的候选数据无效，未预填任何字段。',
      );
    }
    const result = applyAsqOcrSuggestions(extraction);
    const processingLabel =
      extraction.documentParsing.status === 'fallback'
        ? extraction.documentParsing.selectedParser === 'docling_local'
          ? `本地 Docling 未完成（${asqDocumentParserFailureLabel(
              extraction.documentParsing.failureCode,
              extraction.documentParsing.selectedParser,
            )}），已自动回退基础本地 OCR`
          : `Qwen3.5-OCR 未完成（${asqDocumentParserFailureLabel(
              extraction.documentParsing.failureCode,
              extraction.documentParsing.selectedParser,
            )}），已自动回退本地 OCR`
        : extraction.documentParsing.appliedParser === 'qwen_ocr'
          ? `Qwen3.5-OCR 云端解析${result.semanticStatus === 'applied' ? '与模型近义字段匹配' : ''}`
          : extraction.documentParsing.appliedParser === 'docling_local'
            ? `本地 Docling 版面与表格解析${
                result.semanticStatus === 'applied' ? '与模型近义字段匹配' : '及本地字段匹配'
              }`
            : `${extraction.mode === 'local' ? '本地' : '云端'} OCR ${
                result.semanticStatus === 'applied' ? '与模型理解' : '规则匹配'
              }`;
    const completionLabel =
      extraction.documentParsing.status === 'fallback'
        ? `${processingLabel}；本地 OCR 已完成`
        : `${processingLabel}已完成`;
    setText(
      elements.asqOcrStatus,
      result.documentType === 'unknown'
        ? `${completionLabel}，但未能确认这是 ASQ-3 报告；没有自动预填，仍可手工录入。`
        : `${completionLabel}；已预填 ${result.applied} 项，${result.preserved} 项现有输入未被覆盖。`,
    );
    showToast(
      result.documentType === 'unknown'
        ? '资料类型未确认，已保留原件与手工录入路径。'
        : extraction.documentParsing.status === 'fallback'
          ? extraction.documentParsing.selectedParser === 'docling_local'
            ? '本地 Docling 未完成，已返回基础本地 OCR 建议；请检查本地服务并对照原件人工核对。'
            : '云端解析未完成，已返回本地 OCR 建议，请对照原件人工核对。'
          : '识别与匹配建议已返回，请对照原件人工核对。',
    );
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.asqOcrRequestGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
      return;
    }
    setText(elements.asqOcrStatus, `${normalized.publicMessage} 当前表单和原件仍保留。`);
    showToast(normalized.publicMessage, true);
  } finally {
    dataBase64 = '';
    if (generation === clientState.asqOcrRequestGeneration) {
      clientState.asqOcrAbortController = undefined;
      clientState.asqOcrBusy = false;
      clientState.asqBusy = false;
      elements.asqPanel.setAttribute('aria-busy', 'false');
      updateAsqFormMode();
      updateAsqControlAvailability();
    }
  }
}

function revokeAsqPreview() {
  if (clientState.asqPreviewObjectUrl !== undefined) {
    globalThis.URL.revokeObjectURL(clientState.asqPreviewObjectUrl);
    clientState.asqPreviewObjectUrl = undefined;
  }
  elements.asqPdfPreview.removeAttribute('data');
  elements.asqPdfPreview.hidden = true;
  elements.asqImagePreview.removeAttribute('src');
  elements.asqImagePreview.hidden = true;
  elements.asqSourcePreview.hidden = true;
  setText(elements.asqSourcePreviewStatus, '选择原件后可在这里对照录入。');
}

function clearAsqTransientBrowserState() {
  abortAsqOcrRequest();
  revokeAsqPreview();
  clientState.asqFormSourceFile = undefined;
  clientState.asqRetainedSourceFile = undefined;
}

function showAsqSourcePreview(source, label) {
  const mimeType = normalizedAsqSourceMimeType(source);
  if (mimeType === undefined) return;
  const objectUrl = globalThis.URL.createObjectURL(source);
  revokeAsqPreview();
  clientState.asqPreviewObjectUrl = objectUrl;
  setText(elements.asqSourcePreviewTitle, `报告原件预览 · ${label}`);
  setText(
    elements.asqSourcePreviewStatus,
    '预览仅存在于当前页面内存；关闭、重置或退出会立即撤销。',
  );
  elements.asqSourcePreview.hidden = false;
  if (mimeType === 'application/pdf') {
    elements.asqPdfPreview.data = objectUrl;
    elements.asqPdfPreview.hidden = false;
  } else {
    elements.asqImagePreview.src = objectUrl;
    elements.asqImagePreview.alt = `${label} ASQ-3 报告原件预览`;
    elements.asqImagePreview.hidden = false;
  }
}

function updateAsqFormMode() {
  const editing = clientState.asqEditingReport;
  setText(elements.asqFormTitle, editing === null ? '新增报告草稿' : '编辑报告草稿');
  setText(
    elements.asqFormHelp,
    editing === null
      ? '保存前请逐项对照原件；妻子确认后才会进入成长轨迹。'
      : '正在编辑既有草稿；默认沿用已保存原件，仅主动选择新文件时替换。',
  );
  setText(
    elements.asqFormMode,
    editing === null ? 'ASQ-3 · 人工核对' : `草稿 v${editing.version} · 人工校正`,
  );
  setText(
    elements.asqSaveButton,
    clientState.asqBusy
      ? '正在保存…'
      : clientState.asqRetry
        ? '重试保存'
        : editing === null
          ? '保存报告草稿'
          : '保存草稿修改',
  );
  setText(elements.asqResetButton, editing === null ? '清空未保存内容' : '取消编辑');
}

function updateAsqSelectedFile() {
  clientState.asqRetry = undefined;
  clearAsqOcrResult();
  const file = elements.asqSourceFile.files?.[0];
  clientState.asqFormSourceFile = file;
  if (file === undefined || !validAsqSourceFile(file)) {
    revokeAsqPreview();
    setText(
      elements.asqSelectedFile,
      clientState.asqEditingReport !== null && clientState.asqRetainedSourceFile !== undefined
        ? `沿用已保存原件：${clientState.asqRetainedSourceFile.name}；可重新选择 PDF、JPG 或 PNG 替换。`
        : '尚未选择报告原件',
    );
    if (file !== undefined) {
      setText(elements.asqSelectedFile, '文件无效：请选择不超过 8 MiB 的 PDF、JPG 或 PNG。');
    } else if (clientState.asqRetainedSourceFile !== undefined) {
      showAsqSourcePreview(
        clientState.asqRetainedSourceFile,
        clientState.asqRetainedSourceFile.name,
      );
    }
    updateAsqFormMode();
    updateAsqOcrGuidance();
    updateAsqControlAvailability();
    return;
  }
  setText(
    elements.asqSelectedFile,
    `已选择：${file.name} · ${(file.size / 1_024).toFixed(file.size < 1_024 * 1_024 ? 0 : 1)} KiB`,
  );
  showAsqSourcePreview(file, file.name);
  updateAsqFormMode();
  updateAsqOcrGuidance();
  updateAsqControlAvailability();
}

function updateAsqNotesCount() {
  const bytes = utf8ByteLength(elements.asqNotes.value);
  setText(elements.asqNotesCount, `${bytes} / ${ASQ_NOTES_MAX_BYTES} 字节`);
  elements.asqNotesCount.className = bytes > ASQ_NOTES_MAX_BYTES ? 'is-over-limit' : '';
}

function resetAsqEntryForm() {
  clientState.asqRetry = undefined;
  clientState.asqEditingReport = null;
  clientState.asqFormSourceFile = undefined;
  clientState.asqRetainedSourceFile = undefined;
  elements.asqReportForm.reset();
  elements.asqSourceFile.value = '';
  clearAsqOcrResult();
  revokeAsqPreview();
  setText(elements.asqSelectedFile, '尚未选择报告原件');
  updateAsqNotesCount();
  updateAsqFormMode();
  updateAsqOcrGuidance();
}

function handleAsqReset() {
  if (clientState.asqBusy || !clientState.asqCanEdit) return;
  const cancelledEdit = clientState.asqEditingReport !== null;
  resetAsqEntryForm();
  setText(
    elements.asqFormStatus,
    cancelledEdit ? '已取消草稿编辑。' : '未保存的 ASQ-3 表单内容已清空。',
  );
  elements.asqSourceFile.focus();
}

function clearAsqRetry() {
  clientState.asqRetry = undefined;
  updateAsqFormMode();
}

function asqOcrFieldForControl(control) {
  if (control === elements.asqStage) return 'questionnaireIntervalMonths';
  if (control === elements.asqAssessmentDate) return 'assessmentDate';
  for (const { key } of asqDomainPresentations) {
    if (control === asqDomainControls[key].score) return `domains.${key}.score`;
    if (control === asqDomainControls[key].result) return `domains.${key}.result`;
  }
  return undefined;
}

function markAsqReviewedFieldChanged(event) {
  clearAsqRetry();
  event.currentTarget.classList.remove('is-ocr-suggested');
  event.currentTarget.removeAttribute('data-ocr-suggestion');
  elements.asqReviewedAgainstSource.checked = false;
  const field = asqOcrFieldForControl(event.currentTarget);
  if (field === undefined) return;
  const row = [...elements.asqFieldMappings.children].find(
    (candidate) => candidate.dataset.asqField === field,
  );
  if (row?.dataset.mappingSummary !== undefined) {
    setText(row, `${row.dataset.mappingSummary} · 已人工修改`);
  }
}

function asqDomainFromPayload(value) {
  if (
    !isRecord(value) ||
    typeof value.score !== 'number' ||
    !Number.isFinite(value.score) ||
    value.score < 0 ||
    value.score > 60 ||
    !ASQ_RESULTS.has(value.result)
  ) {
    return undefined;
  }
  return Object.freeze({ score: value.score, result: value.result });
}

function asqReportDataFromPayload(value) {
  if (
    !isRecord(value) ||
    !Number.isSafeInteger(value.questionnaireIntervalMonths) ||
    !ASQ_INTERVALS.has(value.questionnaireIntervalMonths) ||
    !validAsqAssessmentDate(value.assessmentDate) ||
    !isRecord(value.domains) ||
    typeof value.notes !== 'string' ||
    utf8ByteLength(value.notes) > ASQ_NOTES_MAX_BYTES ||
    hasDisallowedProfileControlCharacter(value.notes, true)
  ) {
    return undefined;
  }
  const domains = {};
  for (const { key } of asqDomainPresentations) {
    const domain = asqDomainFromPayload(value.domains[key]);
    if (domain === undefined) return undefined;
    domains[key] = domain;
  }
  return Object.freeze({
    questionnaireIntervalMonths: value.questionnaireIntervalMonths,
    assessmentDate: value.assessmentDate,
    domains: Object.freeze(domains),
    notes: value.notes,
  });
}

function asqSourceFromPayload(value) {
  if (!isRecord(value)) return undefined;
  const fileName = stringValue(value.fileName);
  const mimeType = stringValue(value.mimeType).toLowerCase();
  if (
    fileName.length < 1 ||
    fileName === '.' ||
    fileName === '..' ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    utf8ByteLength(fileName) > ASQ_SOURCE_NAME_MAX_BYTES ||
    hasDisallowedProfileControlCharacter(fileName) ||
    !ASQ_SOURCE_MIME_TYPES.has(mimeType) ||
    !Number.isSafeInteger(value.sizeBytes) ||
    value.sizeBytes < 1 ||
    value.sizeBytes > ASQ_SOURCE_MAX_BYTES
  ) {
    return undefined;
  }
  return Object.freeze({ fileName, mimeType, sizeBytes: value.sizeBytes });
}

const asqReportStatuses = new Set(['draft', 'confirmed', 'superseded']);

function asqReportFromPayload(value) {
  if (!isRecord(value)) return undefined;
  const id = stringValue(value.id ?? value.reportId);
  const source = asqSourceFromPayload(value.source);
  const report = asqReportDataFromPayload(value.report);
  const createdAt = stringValue(value.createdAt);
  const updatedAt = stringValue(value.updatedAt);
  const confirmedAt = value.confirmedAt ?? null;
  const retiredAt = value.retiredAt ?? null;
  if (
    !ASQ_REPORT_ID_PATTERN.test(id) ||
    !Number.isSafeInteger(value.version) ||
    value.version < 1 ||
    value.version > 2_147_483_647 ||
    !asqReportStatuses.has(value.status) ||
    source === undefined ||
    report === undefined ||
    !validProfileTimestamp(createdAt) ||
    !validProfileTimestamp(updatedAt) ||
    (confirmedAt !== null && !validProfileTimestamp(confirmedAt)) ||
    (retiredAt !== null && !validProfileTimestamp(retiredAt)) ||
    (value.status === 'draft' && confirmedAt !== null) ||
    (value.status === 'confirmed' && confirmedAt === null) ||
    (value.status === 'superseded' && retiredAt === null) ||
    createdAt > updatedAt
  ) {
    return undefined;
  }
  return Object.freeze({
    id,
    version: value.version,
    status: value.status,
    source,
    report,
    createdAt,
    updatedAt,
    confirmedAt,
    retiredAt,
  });
}

function asqReportCollectionFromPayload(payload) {
  if (
    !isRecord(payload) ||
    typeof payload.canEdit !== 'boolean' ||
    typeof payload.canConfirm !== 'boolean' ||
    typeof payload.canDeactivate !== 'boolean' ||
    !Array.isArray(payload.reports) ||
    payload.reports.length > ASQ_REPORT_LIST_LIMIT
  ) {
    return undefined;
  }
  const reports = [];
  const identifiers = new Set();
  for (const value of payload.reports) {
    const report = asqReportFromPayload(value);
    if (report === undefined || identifiers.has(report.id)) return undefined;
    identifiers.add(report.id);
    reports.push(report);
  }
  reports.sort((left, right) => {
    const dateOrder = right.report.assessmentDate.localeCompare(left.report.assessmentDate);
    if (dateOrder !== 0) return dateOrder;
    const updateOrder = Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
    return updateOrder === 0 ? right.id.localeCompare(left.id) : updateOrder;
  });
  return Object.freeze({
    canEdit: payload.canEdit,
    canConfirm: payload.canConfirm,
    canDeactivate: payload.canDeactivate,
    reports: Object.freeze(reports),
  });
}

function formatAsqAssessmentDate(value) {
  const [year, month, day] = value.split('-');
  return `${year}年${month}月${day}日`;
}

function createAsqResultBadge(result) {
  const presentation = asqResultPresentations[result];
  return createElement('span', `asq-result-badge ${presentation.className}`, presentation.label);
}

function createAsqReportStatusBadge(report) {
  if (report.status === 'draft') {
    return createElement('span', 'asq-result-badge is-monitoring', '待妻子确认');
  }
  if (report.status === 'confirmed') {
    return createElement('span', 'asq-result-badge is-on-schedule', '已确认');
  }
  return createElement('span', 'asq-result-badge is-retired', '历史记录');
}

function renderAsqReports() {
  setText(
    elements.asqReportCount,
    clientState.asqReports.length === 0 ? '0 份报告' : `${clientState.asqReports.length} 份报告`,
  );
  if (clientState.asqReports.length === 0) {
    const empty = createElement('div', 'child-profile-empty child-profile-empty--compact');
    empty.append(
      createElement('strong', undefined, '还没有 ASQ-3 报告'),
      createElement('span', undefined, '选择原件并手工核对五领域结果后保存第一份草稿。'),
    );
    elements.asqReportList.replaceChildren(empty);
    return;
  }

  const fragment = documentRef.createDocumentFragment();
  for (const report of clientState.asqReports) {
    const details = createElement('details', 'asq-report-entry');
    const summary = createElement('summary');
    const identity = createElement('span', 'asq-report-entry__identity');
    identity.append(
      createElement(
        'strong',
        undefined,
        `ASQ-3 · ${report.report.questionnaireIntervalMonths} 月龄`,
      ),
      createElement(
        'span',
        undefined,
        `${formatAsqAssessmentDate(report.report.assessmentDate)} · ${report.source.fileName}`,
      ),
    );
    summary.append(identity, createAsqReportStatusBadge(report));

    const detail = createElement('div', 'asq-report-entry__detail');
    const domains = createElement('dl', 'asq-report-domains');
    for (const { key, label } of asqDomainPresentations) {
      const domain = report.report.domains[key];
      const row = createElement('div');
      const value = createElement('dd');
      value.append(
        documentRef.createTextNode(`${domain.score} 分 `),
        createAsqResultBadge(domain.result),
      );
      row.append(createElement('dt', undefined, label), value);
      domains.append(row);
    }
    detail.append(domains);
    if (report.report.notes.length > 0) {
      detail.append(
        createElement('p', 'asq-report-entry__notes', `报告备注：${report.report.notes}`),
      );
    }
    detail.append(
      createElement(
        'p',
        'asq-report-entry__source',
        `原件：${report.source.fileName} · ${report.source.mimeType}`,
      ),
    );

    const actions = createElement('div', 'asq-report-entry__actions');
    const previewButton = createElement('button', 'secondary-button', '预览原件');
    previewButton.type = 'button';
    previewButton.dataset.asqAction = 'preview';
    previewButton.dataset.asqReportId = report.id;
    previewButton.setAttribute(
      'aria-label',
      `预览 ${report.report.questionnaireIntervalMonths} 月龄 ASQ-3 报告原件`,
    );
    previewButton.addEventListener('click', () => void previewAsqSource(report));
    const downloadButton = createElement('button', 'secondary-button', '下载原件');
    downloadButton.type = 'button';
    downloadButton.dataset.asqAction = 'download';
    downloadButton.setAttribute(
      'aria-label',
      `下载 ${report.report.questionnaireIntervalMonths} 月龄 ASQ-3 报告原件`,
    );
    downloadButton.addEventListener('click', () => void downloadAsqSource(report));
    actions.append(previewButton, downloadButton);

    if (report.status === 'draft') {
      const editButton = createElement('button', 'secondary-button', '编辑草稿');
      editButton.type = 'button';
      editButton.dataset.asqAction = 'edit';
      editButton.setAttribute(
        'aria-label',
        `编辑 ${report.report.questionnaireIntervalMonths} 月龄 ASQ-3 报告草稿`,
      );
      editButton.disabled = !clientState.asqCanEdit;
      editButton.addEventListener('click', () => void handleAsqEdit(report));
      const confirmButton = createElement('button', 'secondary-button', '妻子确认报告');
      confirmButton.type = 'button';
      confirmButton.dataset.asqAction = 'confirm';
      confirmButton.setAttribute(
        'aria-label',
        `确认 ${report.report.questionnaireIntervalMonths} 月龄 ASQ-3 报告`,
      );
      confirmButton.disabled = !clientState.asqCanConfirm;
      confirmButton.addEventListener('click', () => void handleAsqConfirm(report));
      const discardButton = createElement('button', 'danger-button', '放弃草稿');
      discardButton.type = 'button';
      discardButton.dataset.asqAction = 'discard';
      discardButton.setAttribute(
        'aria-label',
        `放弃 ${report.report.questionnaireIntervalMonths} 月龄 ASQ-3 报告草稿`,
      );
      discardButton.disabled = !clientState.asqCanEdit;
      discardButton.addEventListener('click', () => void handleAsqDiscard(report));
      actions.append(editButton, confirmButton, discardButton);
    } else if (report.status === 'confirmed') {
      const deactivateButton = createElement('button', 'danger-button', '停用报告');
      deactivateButton.type = 'button';
      deactivateButton.dataset.asqAction = 'deactivate';
      deactivateButton.setAttribute(
        'aria-label',
        `停用 ${report.report.questionnaireIntervalMonths} 月龄 ASQ-3 报告`,
      );
      deactivateButton.disabled = !clientState.asqCanDeactivate;
      deactivateButton.addEventListener('click', () => void handleAsqDeactivate(report));
      actions.append(deactivateButton);
    }
    detail.append(actions);
    details.append(summary, detail);
    fragment.append(details);
  }
  elements.asqReportList.replaceChildren(fragment);
  updateAsqControlAvailability();
}

function renderAsqTrend() {
  const reports = clientState.asqReports
    .filter(({ status }) => status === 'confirmed')
    .toSorted((left, right) => {
      const dateOrder = left.report.assessmentDate.localeCompare(right.report.assessmentDate);
      return dateOrder === 0 ? left.id.localeCompare(right.id) : dateOrder;
    });
  if (reports.length === 0) {
    const empty = createElement('div', 'child-profile-empty child-profile-empty--compact');
    empty.append(
      createElement('strong', undefined, '还没有已确认报告'),
      createElement('span', undefined, '妻子确认报告后，这里会按评测日期显示五领域轨迹。'),
    );
    elements.asqTrendContainer.replaceChildren(empty);
    return;
  }

  const table = createElement('table', 'asq-trend-table');
  const caption = createElement(
    'caption',
    undefined,
    'ASQ-3 已确认阶段报告的五领域分数和原报告区间',
  );
  const head = createElement('thead');
  const headRow = createElement('tr');
  const stageHeading = createElement('th', undefined, '阶段与日期');
  stageHeading.scope = 'col';
  headRow.append(stageHeading);
  for (const { label } of asqDomainPresentations) {
    const heading = createElement('th', undefined, label);
    heading.scope = 'col';
    headRow.append(heading);
  }
  head.append(headRow);
  const body = createElement('tbody');
  for (const report of reports) {
    const row = createElement('tr');
    const stage = createElement('th');
    stage.scope = 'row';
    stage.append(
      createElement('strong', undefined, `${report.report.questionnaireIntervalMonths} 月龄`),
      createElement('span', undefined, formatAsqAssessmentDate(report.report.assessmentDate)),
    );
    row.append(stage);
    for (const { key } of asqDomainPresentations) {
      const domain = report.report.domains[key];
      const cell = createElement('td', 'asq-trend-value');
      cell.append(
        createElement('strong', undefined, `${domain.score} 分`),
        createElement('span', undefined, asqResultPresentations[domain.result].label),
      );
      row.append(cell);
    }
    body.append(row);
  }
  table.append(caption, head, body);
  elements.asqTrendContainer.replaceChildren(table);
}

function renderAsqUnavailable(title, description) {
  const empty = createElement('div', 'child-profile-empty child-profile-empty--compact');
  empty.append(
    createElement('strong', undefined, title),
    createElement('span', undefined, description),
  );
  elements.asqReportList.replaceChildren(empty);
  const trendEmpty = createElement('div', 'child-profile-empty child-profile-empty--compact');
  trendEmpty.append(
    createElement('strong', undefined, title),
    createElement('span', undefined, description),
  );
  elements.asqTrendContainer.replaceChildren(trendEmpty);
}

function applyAsqReportCollection(collection) {
  clientState.asqCanEdit = collection.canEdit;
  clientState.asqCanConfirm = collection.canConfirm;
  clientState.asqCanDeactivate = collection.canDeactivate;
  clientState.asqReports = collection.reports;
  clientState.asqLoadState = 'ready';
  setText(
    elements.asqAccessState,
    collection.canConfirm ? '妻子 · 可确认' : collection.canEdit ? '可保存草稿' : '当前为只读',
  );
  elements.asqAccessState.className = `connection-state${
    collection.canEdit || collection.canConfirm ? ' is-ready' : ''
  }`;
  setText(
    elements.asqFormStatus,
    collection.canEdit
      ? '选择原件并手工核对全部字段后，可以保存一份独立报告草稿。'
      : '当前身份只能查看 ASQ-3 报告。',
  );
  renderAsqReports();
  renderAsqTrend();
  updateAsqControlAvailability();
  renderConversationAsqBinding();
  updateConversationAvailability();
}

function clearAsqReports() {
  clientState.asqRequestGeneration += 1;
  clientState.asqBusy = false;
  clientState.asqCanConfirm = false;
  clientState.asqCanDeactivate = false;
  clientState.asqCanEdit = false;
  clientState.asqLoadState = 'idle';
  clientState.asqReports = Object.freeze([]);
  clientState.asqRetry = undefined;
  clientState.newConversationAsq3Report = null;
  elements.asqPanel.setAttribute('aria-busy', 'false');
  setText(elements.asqAccessState, '等待登录');
  elements.asqAccessState.className = 'connection-state';
  setText(elements.asqReportCount, '尚未载入');
  setText(elements.asqFormStatus, '登录后可以新增 ASQ-3 报告草稿。');
  clearAsqOcrStatus();
  resetAsqEntryForm();
  renderAsqUnavailable('尚未读取 ASQ-3 报告', '登录后会显示报告草稿、确认记录和成长轨迹。');
  updateAsqControlAvailability();
  renderConversationAsqBinding();
}

function updateAsqControlAvailability() {
  const ready = clientState.authenticated && clientState.asqLoadState === 'ready';
  const editingDisabled =
    !ready ||
    !clientState.asqCanEdit ||
    clientState.asqBusy ||
    clientState.asqOcrBusy ||
    clientState.busy;
  elements.asqSourceFile.disabled = editingDisabled;
  elements.asqStage.disabled = editingDisabled;
  elements.asqAssessmentDate.disabled = editingDisabled;
  elements.asqDomains.disabled = editingDisabled;
  elements.asqNotes.disabled = editingDisabled;
  elements.asqReviewedAgainstSource.disabled = editingDisabled;
  elements.asqSaveButton.disabled = editingDisabled;
  elements.asqResetButton.disabled = editingDisabled;
  const ocrFile = currentAsqOcrSourceFile();
  elements.asqOcrButton.disabled =
    editingDisabled ||
    clientState.asqOcrStatusState !== 'ready' ||
    clientState.asqOcrProvider === undefined ||
    ocrFile === undefined ||
    !validAsqSourceFile(ocrFile);
  setText(
    elements.asqOcrButton,
    clientState.asqOcrBusy
      ? '正在识别…'
      : clientState.asqOcrProvider?.documentParsing.selectedParser === 'docling_local'
        ? '用本地 Docling 解析并预填'
        : clientState.asqOcrProvider?.mode === 'local'
          ? '本地识别、理解并预填'
          : clientState.asqOcrProvider?.mode === 'cloud'
            ? '云端识别、理解并预填'
            : '识别、理解并预填',
  );
  elements.asqReloadButton.disabled =
    !clientState.authenticated ||
    clientState.asqBusy ||
    clientState.busy ||
    clientState.asqEditingReport !== null;
  for (const button of elements.asqReportList.querySelectorAll('[data-asq-action]')) {
    const action = button.dataset.asqAction;
    button.disabled =
      !ready ||
      clientState.asqBusy ||
      clientState.busy ||
      (clientState.asqEditingReport !== null &&
        (action === 'edit' || action === 'confirm' || action === 'discard')) ||
      (action === 'preview' &&
        clientState.asqEditingReport !== null &&
        button.dataset.asqReportId !== clientState.asqEditingReport.id) ||
      (action === 'confirm' && !clientState.asqCanConfirm) ||
      (action === 'edit' && !clientState.asqCanEdit) ||
      (action === 'discard' && !clientState.asqCanEdit) ||
      (action === 'deactivate' && !clientState.asqCanDeactivate);
  }
}

async function loadAsqReports(announce = false) {
  if (!clientState.authenticated || clientState.asqBusy) return;
  const generation = ++clientState.asqRequestGeneration;
  clientState.asqBusy = true;
  clientState.asqLoadState = 'loading';
  elements.asqPanel.setAttribute('aria-busy', 'true');
  setText(elements.asqAccessState, '正在读取报告');
  elements.asqAccessState.className = 'connection-state';
  setText(elements.asqFormStatus, '正在读取 ASQ-3 报告…');
  updateAsqControlAvailability();
  try {
    const payload = await requestJson('/pilot/v1/asq3-reports', { method: 'GET' });
    if (!clientState.authenticated || generation !== clientState.asqRequestGeneration) return;
    const collection = asqReportCollectionFromPayload(payload);
    if (collection === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', 'ASQ-3 报告响应缺少必要字段。');
    }
    applyAsqReportCollection(collection);
    if (announce) showToast('ASQ-3 报告已重新载入。');
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.asqRequestGeneration) return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
      return;
    }
    clientState.asqLoadState = 'error';
    clientState.asqCanEdit = false;
    clientState.asqCanConfirm = false;
    clientState.asqCanDeactivate = false;
    setText(elements.asqAccessState, '报告读取失败');
    elements.asqAccessState.className = 'connection-state is-error';
    setText(elements.asqFormStatus, `${normalized.publicMessage} 请重新载入报告。`);
    renderAsqUnavailable('无法读取 ASQ-3 报告', normalized.publicMessage);
    if (announce) showToast(normalized.publicMessage, true);
  } finally {
    if (generation === clientState.asqRequestGeneration) {
      clientState.asqBusy = false;
      elements.asqPanel.setAttribute('aria-busy', 'false');
      updateAsqControlAvailability();
    }
  }
}

function invalidAsqForm(error, control) {
  return Object.freeze({ error, control });
}

function asqFormValue() {
  const file = clientState.asqFormSourceFile ?? elements.asqSourceFile.files?.[0];
  if (
    (file === undefined && clientState.asqEditingReport === null) ||
    (file !== undefined && !validAsqSourceFile(file))
  ) {
    return invalidAsqForm('请选择不超过 8 MiB 的 PDF、JPG 或 PNG 原件。', elements.asqSourceFile);
  }
  const questionnaireIntervalMonths = Number(elements.asqStage.value);
  if (!ASQ_INTERVALS.has(questionnaireIntervalMonths)) {
    return invalidAsqForm('请选择报告对应的 ASQ-3 问卷阶段。', elements.asqStage);
  }
  const assessmentDate = elements.asqAssessmentDate.value;
  if (!validAsqAssessmentDate(assessmentDate)) {
    return invalidAsqForm('请选择有效且不晚于今天的评测日期。', elements.asqAssessmentDate);
  }
  const domains = {};
  for (const { key, label } of asqDomainPresentations) {
    const controls = asqDomainControls[key];
    const score = Number(controls.score.value);
    if (
      controls.score.value.trim().length === 0 ||
      !Number.isFinite(score) ||
      score < 0 ||
      score > 60
    ) {
      return invalidAsqForm(`${label}分数必须是 0–60 之间的数字。`, controls.score);
    }
    if (!ASQ_RESULTS.has(controls.result.value)) {
      return invalidAsqForm(`请选择${label}在原报告中标注的区间。`, controls.result);
    }
    domains[key] = Object.freeze({ score, result: controls.result.value });
  }
  const notes = elements.asqNotes.value.replaceAll('\r\n', '\n').replaceAll('\r', '\n').trim();
  if (
    utf8ByteLength(notes) > ASQ_NOTES_MAX_BYTES ||
    hasDisallowedProfileControlCharacter(notes, true)
  ) {
    return invalidAsqForm('报告备注 UTF-8 编码后不能超过 2000 字节。', elements.asqNotes);
  }
  if (!elements.asqReviewedAgainstSource.checked) {
    return invalidAsqForm(
      '保存前请确认已经逐项对照原报告核对。',
      elements.asqReviewedAgainstSource,
    );
  }
  return Object.freeze({
    file,
    ...(file === undefined ? {} : { mimeType: normalizedAsqSourceMimeType(file) }),
    report: Object.freeze({
      questionnaireIntervalMonths,
      assessmentDate,
      domains: Object.freeze(domains),
      notes,
    }),
  });
}

async function asqFileToBase64(file) {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  try {
    const chunkSize = 32_768;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return globalThis.btoa(binary);
  } finally {
    bytes.fill(0);
    binary = '';
  }
}

async function handleAsqSave(event) {
  event.preventDefault();
  if (
    clientState.asqBusy ||
    !clientState.authenticated ||
    !clientState.asqCanEdit ||
    clientState.asqLoadState !== 'ready'
  ) {
    return;
  }
  const formValue = asqFormValue();
  if (formValue.report === undefined) {
    setText(elements.asqFormStatus, formValue.error);
    formValue.control.focus();
    showToast(formValue.error, true);
    return;
  }

  const generation = ++clientState.asqRequestGeneration;
  clientState.asqBusy = true;
  elements.asqPanel.setAttribute('aria-busy', 'true');
  const editingReport = clientState.asqEditingReport;
  updateAsqFormMode();
  setText(
    elements.asqFormStatus,
    formValue.file === undefined
      ? '正在保留已有原件并保存修改…'
      : '正在读取原件并加密保存报告草稿…',
  );
  updateAsqControlAvailability();
  let dataBase64 = '';
  const reportSignature = JSON.stringify(formValue.report);
  const targetSignature =
    editingReport === null ? 'create' : `edit:${editingReport.id}:${editingReport.version}`;
  const idempotencyKey =
    clientState.asqRetry?.file === formValue.file &&
    clientState.asqRetry.reportSignature === reportSignature &&
    clientState.asqRetry.targetSignature === targetSignature
      ? clientState.asqRetry.idempotencyKey
      : randomIdempotencyKey();
  clientState.asqRetry = Object.freeze({
    file: formValue.file,
    reportSignature,
    targetSignature,
    idempotencyKey,
  });
  try {
    if (formValue.file !== undefined) dataBase64 = await asqFileToBase64(formValue.file);
    if (!clientState.authenticated || generation !== clientState.asqRequestGeneration) return;
    const payload = await requestJson(
      editingReport === null
        ? '/pilot/v1/asq3-reports'
        : `/pilot/v1/asq3-reports/${encodeURIComponent(editingReport.id)}/draft`,
      {
        method: editingReport === null ? 'POST' : 'PATCH',
        headers: postHeaders(clientState.csrfToken, idempotencyKey),
        body: JSON.stringify({
          ...(editingReport === null ? {} : { expectedVersion: editingReport.version }),
          ...(formValue.file === undefined
            ? {}
            : {
                source: {
                  fileName: formValue.file.name,
                  mimeType: formValue.mimeType,
                  dataBase64,
                },
              }),
          report: formValue.report,
          reviewedAgainstSource: true,
        }),
      },
    );
    if (!clientState.authenticated || generation !== clientState.asqRequestGeneration) return;
    const collection = asqReportCollectionFromPayload(payload);
    if (collection === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '保存响应缺少有效 ASQ-3 报告集合。');
    }
    applyAsqReportCollection(collection);
    resetAsqEntryForm();
    setText(
      elements.asqFormStatus,
      editingReport === null
        ? '报告草稿已保存；需要妻子确认后才会进入成长轨迹。'
        : '报告草稿修改已保存；需要妻子确认后才会进入成长轨迹。',
    );
    showToast(editingReport === null ? 'ASQ-3 报告草稿已保存。' : 'ASQ-3 草稿修改已保存。');
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.asqRequestGeneration) return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
    } else {
      setText(elements.asqFormStatus, `${normalized.publicMessage} 当前输入和所选原件仍保留。`);
      showToast(normalized.publicMessage, true);
    }
  } finally {
    dataBase64 = '';
    if (generation === clientState.asqRequestGeneration) {
      clientState.asqBusy = false;
      elements.asqPanel.setAttribute('aria-busy', 'false');
      updateAsqFormMode();
      updateAsqControlAvailability();
    }
  }
}

async function mutateAsqReport(report, action) {
  if (clientState.asqBusy || !clientState.authenticated) return;
  const paths = {
    confirm: `/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}/confirm`,
    discard: `/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}/draft`,
    deactivate: `/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}/deactivate`,
  };
  const generation = ++clientState.asqRequestGeneration;
  clientState.asqBusy = true;
  elements.asqPanel.setAttribute('aria-busy', 'true');
  setText(
    elements.asqFormStatus,
    action === 'confirm'
      ? '正在确认报告…'
      : action === 'discard'
        ? '正在放弃报告草稿…'
        : '正在停用报告…',
  );
  updateAsqControlAvailability();
  let reloadAfterConflict = false;
  try {
    const payload = await requestJson(paths[action], {
      method: action === 'discard' ? 'DELETE' : 'POST',
      headers: postHeaders(clientState.csrfToken, randomIdempotencyKey()),
      body: JSON.stringify({ expectedVersion: report.version }),
    });
    if (!clientState.authenticated || generation !== clientState.asqRequestGeneration) return;
    const collection = asqReportCollectionFromPayload(payload);
    if (collection === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '操作响应缺少有效 ASQ-3 报告集合。');
    }
    applyAsqReportCollection(collection);
    showToast(
      action === 'confirm'
        ? 'ASQ-3 报告已确认并加入成长轨迹。'
        : action === 'discard'
          ? 'ASQ-3 报告草稿已放弃。'
          : 'ASQ-3 报告已停用，历史记录仍保留。',
    );
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.asqRequestGeneration) return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
    } else {
      reloadAfterConflict = normalized.status === 409;
      setText(elements.asqFormStatus, `${normalized.publicMessage} 请重新载入报告后核对。`);
      showToast(normalized.publicMessage, true);
    }
  } finally {
    if (generation === clientState.asqRequestGeneration) {
      clientState.asqBusy = false;
      elements.asqPanel.setAttribute('aria-busy', 'false');
      updateAsqControlAvailability();
    }
  }
  if (reloadAfterConflict && clientState.authenticated) void loadAsqReports();
}

async function fetchAsqSourceBlob(report, signal) {
  const response = await globalThis.fetch(
    `/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}/source`,
    {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    },
  );
  if (!response.ok) {
    let code = 'request_failed';
    try {
      const payload = await response.json();
      if (isRecord(payload)) code = stringValue(payload.code, code);
    } catch {
      // The public status mapping below is sufficient for a non-JSON failure.
    }
    throw new AlphaRequestError(response.status, code, errorMessage(response.status, code));
  }
  const blob = await response.blob();
  const responseMimeType = stringValue(response.headers.get('content-type'))
    .split(';', 1)[0]
    .trim()
    .toLowerCase();
  if (
    blob.size !== report.source.sizeBytes ||
    blob.size < 1 ||
    blob.size > ASQ_SOURCE_MAX_BYTES ||
    responseMimeType !== report.source.mimeType
  ) {
    throw new AlphaRequestError(500, 'invalid_response', '读取的报告原件大小或类型无效。');
  }
  return blob;
}

async function previewAsqSource(report) {
  if (clientState.asqBusy || !clientState.authenticated) return;
  const generation = ++clientState.asqRequestGeneration;
  clientState.asqBusy = true;
  elements.asqPanel.setAttribute('aria-busy', 'true');
  setText(elements.asqFormStatus, '正在安全读取报告原件以供预览…');
  updateAsqControlAvailability();
  const controller = new globalThis.AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const blob = await fetchAsqSourceBlob(report, controller.signal);
    if (!clientState.authenticated || generation !== clientState.asqRequestGeneration) return;
    showAsqSourcePreview(blob, report.source.fileName);
    elements.asqSourcePreview.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    setText(elements.asqFormStatus, '报告原件预览已载入；关闭预览会撤销临时地址。');
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.asqRequestGeneration) return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) clearSession(true);
    showToast(normalized.publicMessage, true);
  } finally {
    globalThis.clearTimeout(timeout);
    if (generation === clientState.asqRequestGeneration) {
      clientState.asqBusy = false;
      elements.asqPanel.setAttribute('aria-busy', 'false');
      updateAsqControlAvailability();
      updateAsqFormMode();
    }
  }
}

async function handleAsqEdit(report) {
  if (
    clientState.asqBusy ||
    !clientState.authenticated ||
    !clientState.asqCanEdit ||
    report.status !== 'draft'
  ) {
    return;
  }
  const generation = ++clientState.asqRequestGeneration;
  clientState.asqBusy = true;
  elements.asqPanel.setAttribute('aria-busy', 'true');
  setText(elements.asqFormStatus, '正在载入报告草稿与原件…');
  updateAsqControlAvailability();
  const controller = new globalThis.AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const blob = await fetchAsqSourceBlob(report, controller.signal);
    if (!clientState.authenticated || generation !== clientState.asqRequestGeneration) return;
    const sourceFile = new globalThis.File([blob], report.source.fileName, {
      type: report.source.mimeType,
    });
    resetAsqEntryForm();
    clientState.asqEditingReport = report;
    clientState.asqRetainedSourceFile = sourceFile;
    elements.asqStage.value = String(report.report.questionnaireIntervalMonths);
    elements.asqAssessmentDate.value = report.report.assessmentDate;
    for (const { key } of asqDomainPresentations) {
      asqDomainControls[key].score.value = String(report.report.domains[key].score);
      asqDomainControls[key].result.value = report.report.domains[key].result;
    }
    elements.asqNotes.value = report.report.notes;
    elements.asqReviewedAgainstSource.checked = false;
    setText(
      elements.asqSelectedFile,
      `沿用已保存原件：${sourceFile.name}；只有主动选择新文件才会在保存时替换。`,
    );
    updateAsqNotesCount();
    showAsqSourcePreview(sourceFile, sourceFile.name);
    updateAsqFormMode();
    updateAsqOcrGuidance();
    setText(elements.asqFormStatus, '草稿字段和原件已载入。修改后请再次逐项核对，并保存草稿修改。');
    elements.asqReportForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
    elements.asqStage.focus();
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.asqRequestGeneration) return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) clearSession(true);
    else setText(elements.asqFormStatus, `${normalized.publicMessage} 无法开始编辑草稿。`);
    showToast(normalized.publicMessage, true);
  } finally {
    globalThis.clearTimeout(timeout);
    if (generation === clientState.asqRequestGeneration) {
      clientState.asqBusy = false;
      elements.asqPanel.setAttribute('aria-busy', 'false');
      updateAsqControlAvailability();
      updateAsqFormMode();
    }
  }
}

async function handleAsqConfirm(report) {
  if (!clientState.asqCanConfirm || report.status !== 'draft') return;
  await mutateAsqReport(report, 'confirm');
}

async function handleAsqDiscard(report) {
  if (!clientState.asqCanEdit || report.status !== 'draft') return;
  if (
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm(
      `确定放弃 ${report.report.questionnaireIntervalMonths} 月龄的这份报告草稿吗？`,
    )
  ) {
    return;
  }
  await mutateAsqReport(report, 'discard');
}

async function handleAsqDeactivate(report) {
  if (!clientState.asqCanDeactivate || report.status !== 'confirmed') return;
  if (
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm(
      `确定停用 ${report.report.questionnaireIntervalMonths} 月龄的这份已确认报告吗？\n\n停用后不会再出现在成长轨迹中，原件和历史记录仍会保留。`,
    )
  ) {
    return;
  }
  await mutateAsqReport(report, 'deactivate');
}

async function downloadAsqSource(report) {
  if (clientState.asqBusy || !clientState.authenticated) return;
  const generation = ++clientState.asqRequestGeneration;
  clientState.asqBusy = true;
  elements.asqPanel.setAttribute('aria-busy', 'true');
  updateAsqControlAvailability();
  const controller = new globalThis.AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let objectUrl;
  try {
    const blob = await fetchAsqSourceBlob(report, controller.signal);
    if (!clientState.authenticated || generation !== clientState.asqRequestGeneration) return;
    objectUrl = globalThis.URL.createObjectURL(blob);
    const anchor = createElement('a');
    anchor.href = objectUrl;
    anchor.download = report.source.fileName;
    anchor.hidden = true;
    documentRef.body.append(anchor);
    anchor.click();
    anchor.remove();
    showToast('报告原件已开始下载。');
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.asqRequestGeneration) return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) clearSession(true);
    showToast(normalized.publicMessage, true);
  } finally {
    globalThis.clearTimeout(timeout);
    if (objectUrl !== undefined) globalThis.URL.revokeObjectURL(objectUrl);
    if (generation === clientState.asqRequestGeneration) {
      clientState.asqBusy = false;
      elements.asqPanel.setAttribute('aria-busy', 'false');
      updateAsqControlAvailability();
    }
  }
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

function legacyDocumentParserSettings() {
  return Object.freeze([
    Object.freeze({
      id: 'local_pipeline',
      ...documentParserPresentations.local_pipeline,
      selected: true,
      available: true,
      legacy: true,
    }),
    Object.freeze({
      id: 'docling_local',
      ...documentParserPresentations.docling_local,
      selected: false,
      available: false,
      legacy: true,
    }),
    Object.freeze({
      id: 'qwen_ocr',
      ...documentParserPresentations.qwen_ocr,
      selected: false,
      available: false,
      legacy: true,
    }),
  ]);
}

function documentParserSettingsFromPayload(payload) {
  if (payload.selectedDocumentParser === undefined && payload.documentParsers === undefined) {
    return Object.freeze({
      selectedDocumentParser: 'local_pipeline',
      documentParsers: legacyDocumentParserSettings(),
    });
  }
  if (
    !DOCUMENT_PARSER_IDS.has(payload.selectedDocumentParser) ||
    !Array.isArray(payload.documentParsers) ||
    payload.documentParsers.length !== DOCUMENT_PARSER_IDS.size
  ) {
    return undefined;
  }

  const identifiers = new Set();
  const documentParsers = [];
  for (const value of payload.documentParsers) {
    if (!isRecord(value) || !DOCUMENT_PARSER_IDS.has(value.id) || identifiers.has(value.id)) {
      return undefined;
    }
    const expected = documentParserPresentations[value.id];
    const label = safeProviderText(value.label, 96) || expected.label;
    const providerId = value.providerId === null ? null : safeProviderText(value.providerId, 96);
    const model =
      value.model === null ? null : safeProviderText(value.model, PROVIDER_MODEL_MAX_LENGTH);
    if (
      label.length < 1 ||
      typeof value.selected !== 'boolean' ||
      typeof value.available !== 'boolean' ||
      providerId !== expected.providerId ||
      model !== expected.model ||
      value.execution !== expected.execution ||
      value.sourceLeavesDevice !== expected.sourceLeavesDevice ||
      value.selected !== (value.id === payload.selectedDocumentParser) ||
      (value.selected && !value.available)
    ) {
      return undefined;
    }
    identifiers.add(value.id);
    documentParsers.push(
      Object.freeze({
        id: value.id,
        label,
        selected: value.selected,
        available: value.available,
        providerId,
        model,
        execution: value.execution,
        sourceLeavesDevice: value.sourceLeavesDevice,
        legacy: false,
      }),
    );
  }
  if ([...DOCUMENT_PARSER_IDS].some((id) => !identifiers.has(id))) return undefined;
  return Object.freeze({
    selectedDocumentParser: payload.selectedDocumentParser,
    documentParsers: Object.freeze(documentParsers),
  });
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
  const documentParserSettings = documentParserSettingsFromPayload(payload);
  if (documentParserSettings === undefined) return undefined;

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
    selectedDocumentParser: documentParserSettings.selectedDocumentParser,
    canManage: payload.canManage,
    providers: Object.freeze(providers),
    documentParsers: documentParserSettings.documentParsers,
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

function selectedDocumentParser() {
  return clientState.documentParsers.find(
    (parser) => parser.id === clientState.selectedDocumentParserId,
  );
}

function chosenDocumentParser() {
  return clientState.documentParsers.find(
    (parser) => parser.id === elements.documentParserSelect.value,
  );
}

function qwenDocumentParserUnavailableReason() {
  if (!clientState.authenticated) return '登录后读取可用状态';
  if (clientState.providerLoadState === 'loading') return '正在读取可用状态';
  if (clientState.providerLoadState === 'error') return '暂时无法读取可用状态';
  const provider = clientState.providers.find((candidate) => candidate.id === 'qwen');
  return provider?.configured
    ? '不可用：请重新保存并批准 Qwen 配置'
    : '不可用：请先在下方模型设置中配置并批准 Qwen';
}

function doclingDocumentParserUnavailableReason() {
  if (!clientState.authenticated) return '登录后读取可用状态';
  if (clientState.providerLoadState === 'loading') return '正在读取可用状态';
  if (clientState.providerLoadState === 'error') return '暂时无法读取可用状态';
  return '不可用：请确认本地 Docling 已启用后重新载入';
}

function documentParserUnavailableReason(parser) {
  return parser?.id === 'docling_local'
    ? doclingDocumentParserUnavailableReason()
    : qwenDocumentParserUnavailableReason();
}

function documentParserChoiceStatus(parser) {
  if (parser === undefined) return '状态不可用';
  if (!parser.available) return documentParserUnavailableReason(parser);
  const chosen = parser.id === elements.documentParserSelect.value;
  const selected = parser.id === clientState.selectedDocumentParserId;
  const prefix = chosen && !selected ? '待应用' : selected ? '当前使用' : '可选择';
  if (parser.id === 'qwen_ocr') return `${prefix}；识别时会再次确认原件外发`;
  if (parser.id === 'docling_local') {
    return `${prefix}；原件留在本机，开始解析时检查 Docling 服务`;
  }
  return `${prefix}；原件留在本机`;
}

function renderDocumentParserCatalog(parsers) {
  const localParser = parsers.find((parser) => parser.id === 'local_pipeline');
  const doclingParser = parsers.find((parser) => parser.id === 'docling_local');
  const qwenParser = parsers.find((parser) => parser.id === 'qwen_ocr');
  const choices = [
    [elements.documentParserLocalState, elements.documentParserLocalStatus, localParser],
    [elements.documentParserDoclingState, elements.documentParserDoclingStatus, doclingParser],
    [elements.documentParserQwenState, elements.documentParserQwenStatus, qwenParser],
  ];
  for (const [container, status, parser] of choices) {
    setText(status, documentParserChoiceStatus(parser));
    container.className =
      `${parser?.id === elements.documentParserSelect.value ? 'is-selected' : ''}${
        parser?.available === false ? ' is-unavailable' : ''
      }`.trim();
  }
}

function documentParserStatusMessage(parser, pending = false) {
  if (parser === undefined) {
    return '登录后会读取当前资料解析方式；切换不会改变对话模型。';
  }
  const prefix = pending ? '尚未应用：' : '当前：';
  if (!parser.available) {
    return `${prefix}${parser.label} ${documentParserUnavailableReason(parser)}。`;
  }
  if (parser.id === 'qwen_ocr') {
    return `${prefix}${parser.label} · ${parser.model}。每次仅在你确认后发送 PDF、JPG 或 PNG 原件；识别文字可继续交给当前所选模型匹配近义评估项。失败时自动回退本地 OCR，且不会改用另一家 OCR 服务。`;
  }
  if (parser.id === 'docling_local') {
    return `${prefix}${parser.label}。PDF、JPG、PNG 原件留在本机，由 Docling 提取版面、表格与文字；开始识别时检查服务，未就绪或解析失败会自动回退基础本地 OCR。识别文字是否交给当前对话模型分析会另行逐次确认。`;
  }
  return `${prefix}${parser.label}。原件留在本机；识别文字是否交给当前对话模型分析会另行逐次确认。`;
}

function renderDocumentParserSettings() {
  const parsers =
    clientState.documentParsers.length > 0
      ? clientState.documentParsers
      : legacyDocumentParserSettings();
  const options = parsers.map((parser) => {
    const suffix = parser.available ? '' : `（${documentParserUnavailableReason(parser)}）`;
    const option = createElement('option', undefined, `${parser.label}${suffix}`);
    option.value = parser.id;
    option.disabled = !parser.available;
    return option;
  });
  elements.documentParserSelect.replaceChildren(...options);
  elements.documentParserSelect.value = clientState.selectedDocumentParserId;
  renderDocumentParserCatalog(parsers);
  const parser = selectedDocumentParser();
  setText(elements.documentParserStatus, documentParserStatusMessage(parser));
  elements.documentParserSettings.classList.toggle(
    'is-cloud-selected',
    parser?.sourceLeavesDevice === true,
  );
}

function handleDocumentParserChoiceChange() {
  const parser = chosenDocumentParser();
  const pending = parser !== undefined && parser.id !== clientState.selectedDocumentParserId;
  setText(elements.documentParserStatus, documentParserStatusMessage(parser, pending));
  elements.documentParserSettings.classList.toggle(
    'is-cloud-selected',
    parser?.sourceLeavesDevice === true,
  );
  renderDocumentParserCatalog(clientState.documentParsers);
  updateProviderControlAvailability();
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
  renderDocumentParserSettings();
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
  const unavailable =
    clientState.providerBusy ||
    clientState.busy ||
    clientState.turnBusy ||
    !clientState.authenticated;
  elements.refreshProvidersButton.disabled = unavailable;
  for (const control of elements.providerGrid.querySelectorAll('button, input, select')) {
    control.disabled =
      clientState.providerBusy ||
      clientState.busy ||
      clientState.turnBusy ||
      control.dataset.baseDisabled === 'true';
  }
  const chosenParser = chosenDocumentParser();
  elements.documentParserSelect.disabled =
    unavailable || !clientState.providerCanManage || clientState.providerLoadState !== 'ready';
  elements.documentParserSaveButton.disabled =
    unavailable ||
    !clientState.providerCanManage ||
    clientState.providerLoadState !== 'ready' ||
    chosenParser === undefined ||
    !chosenParser.available ||
    chosenParser.id === clientState.selectedDocumentParserId;
  updateDocumentIntakeAvailability();
}

function setProviderControlsBusy(busy, activeButton, busyLabel) {
  clientState.providerBusy = busy;
  elements.providerSection.setAttribute('aria-busy', String(busy));
  elements.providerGrid.setAttribute('aria-busy', String(busy));
  elements.documentParserSettings.setAttribute('aria-busy', String(busy));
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
  clientState.documentParsers = settings.documentParsers;
  clientState.selectedDocumentParserId = settings.selectedDocumentParser;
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
  renderAsqOcrEngineStatus();
  updateAsqOcrGuidance();
}

function updateProviderSelectionDisplay() {
  if (!clientState.authenticated) {
    setText(elements.providerState, '当前模型：等待登录');
  } else if (selectedProvider() === undefined) {
    setText(elements.providerState, '当前模型：未选择');
  } else {
    const provider = selectedProvider();
    const presentation = providerPresentation(provider);
    setText(
      elements.providerState,
      `当前模型：${presentation.label} · ${provider.model || provider.defaultModel}`,
    );
  }
  updateConversationBinding();
  updateConversationAvailability();
}

function updateConversationAvailability() {
  const activeConversation = clientState.activeConversation?.conversation;
  if (
    activeConversation?.asq3Report !== null &&
    activeConversation?.asq3Report !== undefined &&
    clientState.asqLoadState === 'ready' &&
    !clientState.asqReports.some(
      ({ id, version, status }) =>
        id === activeConversation.asq3Report.id &&
        version === activeConversation.asq3Report.version &&
        status === 'confirmed',
    )
  ) {
    clientState.conversationAsqBindingUnavailable = true;
  }
  const activeConversationLoaded =
    activeConversation === undefined ||
    activeConversation === null ||
    (clientState.activeConversation?.turns.length ?? 0) > 0;
  const activeBindingVerified =
    activeConversation === undefined ||
    activeConversation === null ||
    activeConversation.legacy ||
    clientState.conversationBindingVerified;
  const hasPersistedConversation = activeConversation !== undefined && activeConversation !== null;
  const providerStateReady = hasPersistedConversation || clientState.providerLoadState === 'ready';
  const workspaceSelected = hasPersistedConversation || clientState.newConversation;
  const provider =
    activeConversation === undefined || activeConversation === null
      ? selectedProvider()
      : configuredProviderForConversation(activeConversation);
  const legacy = activeConversation?.legacy === true;
  const asqBindingUnavailable =
    hasPersistedConversation && clientState.conversationAsqBindingUnavailable;
  const ready =
    clientState.authenticated &&
    provider !== undefined &&
    !legacy &&
    workspaceSelected &&
    activeConversationLoaded &&
    activeBindingVerified &&
    providerStateReady &&
    !asqBindingUnavailable &&
    (!clientState.providerBusy || hasPersistedConversation) &&
    (!clientState.conversationListBusy || hasPersistedConversation) &&
    !clientState.conversationDetailBusy &&
    !clientState.conversationDeleteBusy;
  elements.messageInput.disabled = !ready || clientState.busy || clientState.turnBusy;
  elements.sendButton.disabled = !ready || clientState.busy || clientState.turnBusy;
  elements.messageForm.setAttribute(
    'aria-busy',
    String(clientState.turnBusy || clientState.conversationDetailBusy),
  );
  elements.newConversationButton.disabled =
    !clientState.authenticated ||
    clientState.busy ||
    clientState.turnBusy ||
    clientState.conversationListBusy ||
    clientState.conversationDeleteBusy;
  elements.refreshConversationsButton.disabled =
    !clientState.authenticated ||
    clientState.busy ||
    clientState.conversationListBusy ||
    clientState.turnBusy ||
    clientState.conversationDeleteBusy;
  elements.deleteConversationButton.hidden = !hasPersistedConversation;
  elements.deleteConversationButton.disabled =
    !hasPersistedConversation ||
    clientState.busy ||
    clientState.turnBusy ||
    clientState.conversationDetailBusy ||
    clientState.conversationDeleteBusy;
  for (const control of elements.chatFeed.querySelectorAll('[data-feedback-control]')) {
    const requestId = control.closest('[data-request-id]')?.dataset.requestId;
    control.disabled =
      clientState.busy ||
      clientState.conversationDeleteBusy ||
      (requestId !== undefined && clientState.feedbackBusyRequestIds.has(requestId));
  }
  renderConversationAsqBinding();
  updateConversationListAvailability();
  updateConversationGate(provider);
  if (!clientState.authenticated) {
    setText(elements.conversationDescription, '登录后会恢复当前成员最近使用的对话');
    elements.messageInput.placeholder = '登录后输入一条文字消息';
  } else if (clientState.conversationDetailBusy) {
    setText(elements.conversationDescription, `${clientState.memberLabel} · 正在读取对话`);
    elements.messageInput.placeholder = '对话读取完成后可以继续';
  } else if (legacy) {
    setText(elements.conversationDescription, `${clientState.memberLabel} · 历史单轮记录（只读）`);
    elements.messageInput.placeholder = '历史记录不能继续，请新建对话';
  } else if (asqBindingUnavailable) {
    setText(
      elements.conversationDescription,
      `${clientState.memberLabel} · ASQ-3 绑定报告已失效（只读）`,
    );
    elements.messageInput.placeholder = '绑定报告已不可用，请新建对话';
  } else if (provider === undefined) {
    setText(
      elements.conversationDescription,
      hasPersistedConversation
        ? `${clientState.memberLabel} · 原会话模型当前不可用`
        : `${clientState.memberLabel} · 请先配置并选择新对话模型`,
    );
    elements.messageInput.placeholder = hasPersistedConversation
      ? '请恢复原模型配置，或新建对话'
      : '请先在下方“模型设置”中选择供应商';
  } else {
    const presentation = providerPresentation(provider);
    setText(
      elements.conversationDescription,
      hasPersistedConversation
        ? `${clientState.memberLabel} · ${activeConversation.title}`
        : `${clientState.memberLabel} · 新对话将使用 ${presentation.label}`,
    );
    elements.messageInput.placeholder = hasPersistedConversation
      ? '继续这个私有对话'
      : '发送第一条消息来创建对话';
  }
  if (elements.chatFeed.contains(elements.emptyChat)) {
    setText(
      elements.emptyChat.querySelector('h3'),
      !clientState.authenticated
        ? clientState.quickLoginEnabled
          ? '先选择本地身份登录'
          : '先用成员 proof 登录'
        : clientState.newConversation
          ? '开始一个新对话'
          : clientState.conversationLoadState === 'loading'
            ? '正在恢复最近对话'
            : clientState.conversationLoadState === 'error'
              ? '对话读取失败'
              : provider === undefined
                ? '先配置并选择模型供应商'
                : '开始一个新对话',
    );
    setText(
      elements.emptyChat.querySelector('p'),
      !clientState.authenticated
        ? '会话建立后，这里会显示当前标签页产生的消息。'
        : clientState.newConversation
          ? '发送第一条消息后，服务端会同时创建会话并保存完整回复。'
          : clientState.conversationLoadState === 'loading'
            ? '正文只从当前认证的本地服务读取，不会写入浏览器存储。'
            : clientState.conversationLoadState === 'error'
              ? '请使用左侧刷新按钮重新读取，页面不会把失败当成空历史。'
              : provider === undefined
                ? '对话暂时禁用；请在下方模型设置中完成配置和选择。'
                : '发送第一条消息后，服务端会同时创建会话并保存完整回复。',
    );
  }
  updateChildProfileControlAvailability();
}

function updateConversationGate(provider) {
  delete elements.conversationGateAction.dataset.action;
  delete elements.conversationGateAction.dataset.providerId;
  elements.conversationGateAction.hidden = true;
  elements.conversationGateAction.disabled = true;

  const activeConversation = clientState.activeConversation?.conversation;
  if (activeConversation?.legacy === true) {
    elements.conversationGate.hidden = false;
    setConversationGateCopy(
      '这是一条历史单轮记录',
      '它没有可验证的原始模型绑定，仍可查看和删除，但不能继续或作为模型上下文。',
    );
    return;
  }

  if (
    activeConversation !== undefined &&
    activeConversation !== null &&
    clientState.conversationAsqBindingUnavailable
  ) {
    elements.conversationGate.hidden = false;
    setConversationGateCopy(
      'ASQ-3 绑定报告已不可用',
      '原对话和每轮披露记录仍可查看，但不会静默切换报告或无报告继续。请新建对话。',
    );
    showConversationGateAction('开始新对话', 'new-conversation');
    return;
  }

  if (
    clientState.authenticated &&
    activeConversation !== undefined &&
    activeConversation !== null &&
    (clientState.activeConversation?.turns.length ?? 0) === 0
  ) {
    elements.conversationGate.hidden = false;
    if (clientState.conversationDetailBusy) {
      setConversationGateCopy('正在读取对话…', '读取完成后会恢复消息和冻结的模型绑定。');
    } else {
      setConversationGateCopy(
        '对话内容读取失败',
        '历史没有被当成空对话；重新读取成功前不会发送续写。',
      );
      showConversationGateAction('重新读取当前对话', 'reload-conversation');
    }
    return;
  }

  if (
    clientState.authenticated &&
    activeConversation !== undefined &&
    activeConversation !== null &&
    !activeConversation.legacy &&
    !clientState.conversationBindingVerified
  ) {
    elements.conversationGate.hidden = false;
    if (clientState.conversationListBusy) {
      setConversationGateCopy(
        '正在核对模型绑定…',
        '首轮回复已经保存；继续发送前，页面会从服务端读取冻结的供应商和模型。',
      );
    } else {
      setConversationGateCopy(
        '模型绑定尚未核对',
        '回复已经保存，但当前无法确认服务端冻结的供应商和模型；请刷新对话后继续。',
      );
      showConversationGateAction('刷新并核对当前对话', 'refresh-conversations');
    }
    return;
  }

  if (
    clientState.authenticated &&
    activeConversation === null &&
    !clientState.newConversation &&
    clientState.conversationLoadState === 'loading'
  ) {
    elements.conversationGate.hidden = false;
    setConversationGateCopy('正在恢复最近对话…', '读取完成后可以继续历史，或开始一个新对话。');
    return;
  }

  if (
    clientState.authenticated &&
    activeConversation === null &&
    !clientState.newConversation &&
    clientState.conversationLoadState === 'error'
  ) {
    elements.conversationGate.hidden = false;
    setConversationGateCopy('对话列表读取失败', '历史没有被判定为空；请重新读取，或明确新建对话。');
    showConversationGateAction('重新读取对话列表', 'refresh-conversations');
    return;
  }

  if (provider !== undefined) {
    elements.conversationGate.hidden = true;
    return;
  }

  elements.conversationGate.hidden = false;
  if (!clientState.authenticated) {
    setConversationGateCopy('登录后选择模型', '建立本地会话后，页面会读取已配置的模型供应商。');
    return;
  }
  if (activeConversation !== undefined && activeConversation !== null) {
    setConversationGateCopy(
      '原会话模型当前不可用',
      `${providerLabel(activeConversation.providerId)} / ${activeConversation.model} 是这个对话冻结的模型。请恢复该配置，或新建对话使用当前选择。`,
    );
    showConversationGateAction('前往模型设置', 'scroll');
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
      '先在模型设置中保存一个 API Key，再明确选择新对话使用的模型。',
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
    '请选择新对话使用的模型',
    `已有 ${configuredProviders.length} 个供应商完成配置，请为下一条新对话明确选择一个。`,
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
  if (action === 'refresh-conversations') {
    void loadConversations(true);
    return;
  }
  if (action === 'reload-conversation') {
    const conversation = clientState.activeConversation?.conversation;
    if (conversation !== undefined) void loadConversation(conversation, true);
    return;
  }
  if (action === 'new-conversation') {
    startNewConversation();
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
  clientState.documentParsers = Object.freeze([]);
  clientState.selectedDocumentParserId = 'local_pipeline';
  elements.providerGrid.setAttribute('aria-busy', 'false');
  elements.providerSection.setAttribute('aria-busy', 'false');
  elements.documentParserSettings.setAttribute('aria-busy', 'false');
  renderProviderEmpty(
    '模型设置尚未载入',
    '登录后可以配置 OpenAI、MiniMax、Qwen、GLM 和 Kimi（默认模型 Kimi K3）。',
  );
  setText(elements.providerAccessState, '等待登录');
  elements.providerAccessState.className = 'connection-state';
  setText(elements.providerPanelNote, '登录后，页面会读取可用供应商及当前选择。');
  renderDocumentParserSettings();
  elements.refreshProvidersButton.disabled = true;
  updateProviderSelectionDisplay();
  renderAsqOcrEngineStatus();
  updateAsqOcrGuidance();
}

async function loadProviderSettings(announce = false) {
  if (!clientState.authenticated || clientState.providerBusy) return;
  const sessionGeneration = clientState.sessionGeneration;
  const generation = ++clientState.providerRequestGeneration;
  const hadCachedSettings = clientState.providers.length > 0;
  const cachedCanManage = clientState.providerCanManage;
  clientState.providerBusy = true;
  clientState.providerLoadState = 'loading';
  if (!hadCachedSettings) {
    clientState.providerCanManage = false;
    clientState.providers = Object.freeze([]);
    clientState.selectedProviderId = null;
    clientState.documentParsers = Object.freeze([]);
    clientState.selectedDocumentParserId = 'local_pipeline';
  }
  elements.providerGrid.setAttribute('aria-busy', 'true');
  elements.providerSection.setAttribute('aria-busy', 'true');
  elements.documentParserSettings.setAttribute('aria-busy', 'true');
  elements.refreshProvidersButton.disabled = true;
  setText(elements.providerAccessState, '正在读取配置');
  elements.providerAccessState.className = 'connection-state';
  if (hadCachedSettings) {
    setText(elements.providerPanelNote, '正在刷新模型配置；已绑定的现有对话仍可继续使用。');
  } else {
    renderProviderEmpty('正在读取模型配置…', 'API Key 不会由后端返回，也不会出现在这个页面中。');
    setText(elements.providerState, '当前模型：正在读取');
  }
  updateConversationAvailability();
  try {
    const payload = await requestJson('/pilot/v1/admin/generation-providers', { method: 'GET' });
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.providerRequestGeneration
    ) {
      return;
    }
    const settings = providerSettingsFromPayload(payload);
    if (settings === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '模型配置响应缺少必要字段。');
    }
    applyProviderSettings(settings);
    if (announce) showToast('模型供应商配置已刷新。');
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.providerRequestGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    clientState.providerLoadState = 'error';
    clientState.providerCanManage = hadCachedSettings ? cachedCanManage : false;
    if (!hadCachedSettings) {
      clientState.providers = Object.freeze([]);
      clientState.selectedProviderId = null;
      clientState.documentParsers = Object.freeze([]);
      clientState.selectedDocumentParserId = 'local_pipeline';
      renderProviderEmpty('无法读取模型设置', normalized.publicMessage);
      renderDocumentParserSettings();
    }
    setText(
      elements.providerAccessState,
      hadCachedSettings ? '刷新失败 · 使用已载入状态' : '配置读取失败',
    );
    elements.providerAccessState.className = 'connection-state is-error';
    setText(
      elements.providerPanelNote,
      hadCachedSettings
        ? '已绑定的现有对话仍可使用已载入配置；新对话请在刷新成功后开始。'
        : '对话已保持禁用。请检查本地服务后刷新配置；页面不会展示或记录任何 API Key。',
    );
    updateProviderSelectionDisplay();
    if (announce) showToast(normalized.publicMessage, true);
  } finally {
    if (
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.providerRequestGeneration
    ) {
      clientState.providerBusy = false;
      elements.providerGrid.setAttribute('aria-busy', 'false');
      elements.providerSection.setAttribute('aria-busy', 'false');
      elements.documentParserSettings.setAttribute('aria-busy', 'false');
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
    clientState.turnBusy ||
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

  const sessionGeneration = clientState.sessionGeneration;
  const generation = ++clientState.providerRequestGeneration;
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
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.providerRequestGeneration
    ) {
      return;
    }
    setProviderResult(provider.id, '配置已保存；API Key 已从表单清空。', 'success');
    showToast(`${providerPresentation(provider).label} 配置已保存，API Key 已从页面清空。`);
    setProviderControlsBusy(false, saveButton, '');
    await loadProviderSettings();
    await loadAsqOcrStatus();
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.providerRequestGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    setProviderResult(provider.id, normalized.publicMessage, 'error');
    showToast(`${normalized.publicMessage} API Key 已从页面清空。`, true);
  } finally {
    apiKey = '';
    keyInput.value = '';
    if (
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.providerRequestGeneration &&
      clientState.providerBusy
    ) {
      setProviderControlsBusy(false, saveButton, '');
    }
  }
}

async function handleProviderSelection(providerId, button) {
  if (
    clientState.busy ||
    clientState.turnBusy ||
    clientState.providerBusy ||
    !clientState.authenticated ||
    !clientState.providerCanManage
  )
    return;
  const provider = clientState.providers.find((candidate) => candidate.id === providerId);
  if (provider === undefined || !provider.configured || provider.selected) return;
  const sessionGeneration = clientState.sessionGeneration;
  const generation = ++clientState.providerRequestGeneration;
  setProviderControlsBusy(true, button, '正在切换…');
  setProviderResult(provider.id, '正在更新当前模型…');
  try {
    await requestJson('/pilot/v1/admin/generation-provider-selection', {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken, undefined),
      body: JSON.stringify({ providerId: provider.id }),
    });
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.providerRequestGeneration
    ) {
      return;
    }
    showToast(`已选择 ${providerPresentation(provider).label}。`);
    setProviderControlsBusy(false, button, '');
    await loadProviderSettings();
    await loadAsqOcrStatus();
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.providerRequestGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    setProviderResult(provider.id, normalized.publicMessage, 'error');
    showToast(normalized.publicMessage, true);
  } finally {
    if (
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.providerRequestGeneration &&
      clientState.providerBusy
    ) {
      setProviderControlsBusy(false, button, '');
    }
  }
}

async function handleDocumentParserSelection() {
  if (
    clientState.busy ||
    clientState.turnBusy ||
    clientState.providerBusy ||
    !clientState.authenticated ||
    !clientState.providerCanManage ||
    clientState.providerLoadState !== 'ready'
  ) {
    return;
  }
  const parser = chosenDocumentParser();
  if (
    parser === undefined ||
    !parser.available ||
    parser.id === clientState.selectedDocumentParserId
  ) {
    return;
  }

  const sessionGeneration = clientState.sessionGeneration;
  const generation = ++clientState.providerRequestGeneration;
  setProviderControlsBusy(true, elements.documentParserSaveButton, '正在切换…');
  setText(elements.documentParserStatus, `正在应用 ${parser.label}；对话模型不会改变…`);
  try {
    await requestJson('/pilot/v1/admin/document-parser-selection', {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken, undefined),
      body: JSON.stringify({ parserId: parser.id }),
    });
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.providerRequestGeneration
    ) {
      return;
    }
    showToast(`资料解析方式已切换为 ${parser.label}；对话模型保持不变。`);
    setProviderControlsBusy(false, elements.documentParserSaveButton, '');
    await loadProviderSettings();
    await loadAsqOcrStatus();
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.providerRequestGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    setText(elements.documentParserStatus, normalized.publicMessage);
    showToast(normalized.publicMessage, true);
  } finally {
    if (
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.providerRequestGeneration &&
      clientState.providerBusy
    ) {
      setProviderControlsBusy(false, elements.documentParserSaveButton, '');
    }
  }
}

async function handleProviderTest(providerId, button) {
  if (
    clientState.busy ||
    clientState.turnBusy ||
    clientState.providerBusy ||
    !clientState.authenticated ||
    !clientState.providerCanManage
  )
    return;
  const provider = clientState.providers.find((candidate) => candidate.id === providerId);
  if (provider === undefined || !provider.configured) return;
  const sessionGeneration = clientState.sessionGeneration;
  const generation = ++clientState.providerRequestGeneration;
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
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.providerRequestGeneration
    ) {
      return;
    }
    setProviderResult(provider.id, '连接测试成功；未发送聊天或家庭资料。', 'success');
    showToast(`${providerPresentation(provider).label} 合成连接测试成功。`);
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.providerRequestGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    setProviderResult(provider.id, normalized.publicMessage, 'error');
    showToast(normalized.publicMessage, true);
  } finally {
    if (
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.providerRequestGeneration
    ) {
      setProviderControlsBusy(false, button, '');
    }
  }
}

function knowledgeSettingsFromPayload(payload) {
  const presentation = isRecord(payload)
    ? knowledgeEnginePresentations[stringValue(payload.engineId)]
    : undefined;
  if (
    !isRecord(payload) ||
    presentation === undefined ||
    payload.label !== presentation.label ||
    typeof payload.configured !== 'boolean' ||
    typeof payload.canManage !== 'boolean' ||
    payload.endpoint !== presentation.endpoint ||
    payload.targetLabel !== presentation.targetLabel ||
    payload.persistence !== 'local_private_file' ||
    payload.usage !== 'conversation_and_preview' ||
    !Array.isArray(payload.engines) ||
    payload.engines.length !== KNOWLEDGE_ENGINE_IDS.size ||
    !validKnowledgeTarget(payload.engineId, payload.targetId, true) ||
    payload.configured !== (payload.targetId !== null)
  ) {
    return undefined;
  }
  const catalogIds = new Set();
  for (const value of payload.engines) {
    const catalogPresentation = isRecord(value)
      ? knowledgeEnginePresentations[stringValue(value.id)]
      : undefined;
    if (
      !isRecord(value) ||
      catalogPresentation === undefined ||
      value.label !== catalogPresentation.label ||
      value.endpoint !== catalogPresentation.endpoint ||
      value.targetLabel !== catalogPresentation.targetLabel ||
      catalogIds.has(value.id)
    ) {
      return undefined;
    }
    catalogIds.add(value.id);
  }
  return Object.freeze({
    engineId: payload.engineId,
    label: payload.label,
    configured: payload.configured,
    canManage: payload.canManage,
    targetId: payload.targetId,
  });
}

function validKnowledgeTarget(engineId, value, nullable = false) {
  if (nullable && value === null) return true;
  if (typeof value !== 'string') return false;
  if (engineId === 'anythingllm') return ANYTHINGLLM_WORKSPACE_PATTERN.test(value);
  return engineId === 'ragflow' && RAGFLOW_DATASET_ID_PATTERN.test(value);
}

function applyKnowledgeEnginePresentation(engineId) {
  const presentation = knowledgeEnginePresentations[engineId];
  if (presentation === undefined) return false;
  clientState.knowledgeEngineId = engineId;
  elements.knowledgeEngine.value = engineId;
  setText(elements.knowledgeEndpoint, presentation.endpoint);
  setText(elements.knowledgeTargetLabel, presentation.targetLabel);
  elements.knowledgeTargetId.placeholder = presentation.targetPlaceholder;
  elements.knowledgeTargetId.maxLength = engineId === 'anythingllm' ? 63 : 32;
  elements.knowledgeTargetId.pattern =
    engineId === 'anythingllm' ? '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?' : '[0-9a-f]{32}';
  return true;
}

function handleKnowledgeEngineChange() {
  const engineId = elements.knowledgeEngine.value;
  if (!KNOWLEDGE_ENGINE_IDS.has(engineId) || engineId === clientState.knowledgeEngineId) return;
  applyKnowledgeEnginePresentation(engineId);
  clientState.knowledgeConfigured = false;
  clientState.knowledgeTargetId = null;
  elements.knowledgeApiKey.value = '';
  elements.knowledgeTargetId.value = '';
  elements.knowledgeApproval.checked = false;
  elements.knowledgePreviewResults.replaceChildren(
    createElement(
      'p',
      undefined,
      `保存 ${knowledgeEnginePresentations[engineId].label} 配置后可检索。`,
    ),
  );
  setKnowledgeResult(`已切换到 ${knowledgeEnginePresentations[engineId].label}；保存后生效。`);
  updateKnowledgeAvailability();
}

function updateKnowledgeAvailability() {
  const unavailable =
    !clientState.authenticated ||
    clientState.busy ||
    clientState.turnBusy ||
    clientState.knowledgeBusy ||
    clientState.knowledgeLoadState !== 'ready';
  elements.refreshKnowledgeButton.disabled =
    !clientState.authenticated || clientState.busy || clientState.knowledgeBusy;
  elements.knowledgeEngine.disabled = unavailable || !clientState.knowledgeCanManage;
  elements.knowledgeApiKey.disabled = unavailable || !clientState.knowledgeCanManage;
  elements.knowledgeTargetId.disabled = unavailable || !clientState.knowledgeCanManage;
  elements.knowledgeApproval.disabled = unavailable || !clientState.knowledgeCanManage;
  elements.knowledgeSaveButton.disabled = unavailable || !clientState.knowledgeCanManage;
  elements.knowledgeTestButton.disabled =
    unavailable || !clientState.knowledgeCanManage || !clientState.knowledgeConfigured;
  elements.knowledgeQuery.disabled = unavailable || !clientState.knowledgeConfigured;
  elements.knowledgePreviewButton.disabled = unavailable || !clientState.knowledgeConfigured;
}

function setKnowledgeResult(message, state = 'idle') {
  setText(elements.knowledgeResult, message);
  elements.knowledgeResult.className = `provider-test-result${
    state === 'success' ? ' is-success' : ''
  }${state === 'error' ? ' is-error' : ''}`;
}

function clearKnowledgeSettings() {
  clientState.knowledgeRequestGeneration += 1;
  clientState.knowledgeBusy = false;
  clientState.knowledgeCanManage = false;
  clientState.knowledgeConfigured = false;
  clientState.knowledgeTargetId = null;
  clientState.knowledgeLoadState = 'idle';
  applyKnowledgeEnginePresentation('anythingllm');
  elements.knowledgeApiKey.value = '';
  elements.knowledgeTargetId.value = '';
  elements.knowledgeApproval.checked = false;
  elements.knowledgeQuery.value = '';
  elements.knowledgeSection.setAttribute('aria-busy', 'false');
  setText(elements.knowledgeAccessState, '等待登录');
  elements.knowledgeAccessState.className = 'connection-state';
  setKnowledgeResult('登录后读取知识库配置。');
  elements.knowledgePreviewResults.replaceChildren(
    createElement('p', undefined, '配置并测试知识引擎后，可以在这里查看最多 6 个召回片段。'),
  );
  updateKnowledgeAvailability();
}

function applyKnowledgeSettings(settings) {
  clientState.knowledgeCanManage = settings.canManage;
  clientState.knowledgeConfigured = settings.configured;
  clientState.knowledgeTargetId = settings.targetId;
  clientState.knowledgeLoadState = 'ready';
  applyKnowledgeEnginePresentation(settings.engineId);
  elements.knowledgeTargetId.value = settings.targetId ?? '';
  setText(
    elements.knowledgeAccessState,
    settings.configured
      ? settings.canManage
        ? '已配置 · 管理员可编辑'
        : '已配置 · 当前为只读'
      : settings.canManage
        ? '尚未配置'
        : '尚未配置 · 当前为只读',
  );
  elements.knowledgeAccessState.className = `connection-state${
    settings.configured ? ' is-ready' : ''
  }`;
  setKnowledgeResult(
    settings.configured
      ? `已连接 ${settings.label}：${knowledgeEnginePresentations[settings.engineId].targetLabel} ${settings.targetId}；API Key 不会返回页面。`
      : settings.canManage
        ? `填写本地 ${settings.label} API Key 与 ${knowledgeEnginePresentations[settings.engineId].targetLabel} 后保存。`
        : `请由本地管理员完成 ${settings.label} 配置。`,
    settings.configured ? 'success' : 'idle',
  );
  updateKnowledgeAvailability();
}

async function loadKnowledgeSettings(announce = false) {
  if (!clientState.authenticated || clientState.knowledgeBusy) return;
  const sessionGeneration = clientState.sessionGeneration;
  const generation = ++clientState.knowledgeRequestGeneration;
  clientState.knowledgeBusy = true;
  clientState.knowledgeLoadState = 'loading';
  elements.knowledgeSection.setAttribute('aria-busy', 'true');
  setText(elements.knowledgeAccessState, '正在读取配置');
  elements.knowledgeAccessState.className = 'connection-state';
  updateKnowledgeAvailability();
  try {
    const payload = await requestJson('/pilot/v1/admin/knowledge-engine', { method: 'GET' });
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.knowledgeRequestGeneration
    ) {
      return;
    }
    const settings = knowledgeSettingsFromPayload(payload);
    if (settings === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '知识库配置响应缺少必要字段。');
    }
    applyKnowledgeSettings(settings);
    if (announce) showToast('知识库配置已刷新。');
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.knowledgeRequestGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    clientState.knowledgeLoadState = 'error';
    setText(elements.knowledgeAccessState, '配置读取失败');
    elements.knowledgeAccessState.className = 'connection-state is-error';
    setKnowledgeResult(normalized.publicMessage, 'error');
    if (announce) showToast(normalized.publicMessage, true);
  } finally {
    if (
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.knowledgeRequestGeneration
    ) {
      clientState.knowledgeBusy = false;
      elements.knowledgeSection.setAttribute('aria-busy', 'false');
      updateKnowledgeAvailability();
    }
  }
}

async function handleKnowledgeSave(event) {
  event.preventDefault();
  if (!clientState.authenticated || !clientState.knowledgeCanManage || clientState.knowledgeBusy) {
    return;
  }
  let apiKey = elements.knowledgeApiKey.value;
  const engineId = elements.knowledgeEngine.value;
  const presentation = knowledgeEnginePresentations[engineId];
  const targetId = elements.knowledgeTargetId.value;
  if (presentation === undefined) {
    showToast('请选择受支持的知识引擎。', true);
    elements.knowledgeApiKey.value = '';
    return;
  }
  if (!validProviderCredential(apiKey)) {
    showToast(`请输入有效的 ${presentation.label} API Key。`, true);
    elements.knowledgeApiKey.value = '';
    return;
  }
  if (!validKnowledgeTarget(engineId, targetId)) {
    showToast(
      engineId === 'anythingllm'
        ? 'Workspace Slug 只能包含小写字母、数字和中划线，且不能以中划线开头或结尾。'
        : 'Dataset ID 必须是 32 位小写十六进制字符。',
      true,
    );
    elements.knowledgeApiKey.value = '';
    return;
  }
  if (!elements.knowledgeApproval.checked) {
    showToast('保存前需要确认该知识范围只包含已获准知识资料。', true);
    elements.knowledgeApiKey.value = '';
    return;
  }
  const sessionGeneration = clientState.sessionGeneration;
  const generation = ++clientState.knowledgeRequestGeneration;
  clientState.knowledgeBusy = true;
  elements.knowledgeSection.setAttribute('aria-busy', 'true');
  updateKnowledgeAvailability();
  setText(elements.knowledgeSaveButton, '正在保存…');
  setKnowledgeResult(`正在将 ${presentation.label} 配置保存到后端本地私有文件…`);
  const body = JSON.stringify({
    engineId,
    apiKey,
    targetId,
    approvedForLocalKnowledge: true,
  });
  elements.knowledgeApiKey.value = '';
  apiKey = '';
  try {
    await requestJson('/pilot/v1/admin/knowledge-engine', {
      method: 'PUT',
      headers: postHeaders(clientState.csrfToken, undefined),
      body,
    });
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.knowledgeRequestGeneration
    ) {
      return;
    }
    showToast(`${presentation.label} 配置已保存，API Key 已从页面清空。`);
  } catch (error) {
    if (
      clientState.authenticated &&
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.knowledgeRequestGeneration
    ) {
      const normalized = normalizeError(error);
      setKnowledgeResult(normalized.publicMessage, 'error');
      showToast(`${normalized.publicMessage} API Key 已从页面清空。`, true);
    }
  } finally {
    apiKey = '';
    elements.knowledgeApiKey.value = '';
    if (
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.knowledgeRequestGeneration
    ) {
      clientState.knowledgeBusy = false;
      elements.knowledgeSection.setAttribute('aria-busy', 'false');
      setText(elements.knowledgeSaveButton, '保存知识引擎配置');
      updateKnowledgeAvailability();
      await loadKnowledgeSettings();
    }
  }
}

async function handleKnowledgeTest() {
  if (
    !clientState.authenticated ||
    !clientState.knowledgeCanManage ||
    !clientState.knowledgeConfigured ||
    clientState.knowledgeBusy
  ) {
    return;
  }
  const sessionGeneration = clientState.sessionGeneration;
  const generation = ++clientState.knowledgeRequestGeneration;
  clientState.knowledgeBusy = true;
  elements.knowledgeSection.setAttribute('aria-busy', 'true');
  setText(elements.knowledgeTestButton, '正在测试…');
  setKnowledgeResult('正在发送固定合成检索词，不会读取聊天或家庭资料。');
  updateKnowledgeAvailability();
  try {
    await requestJson('/pilot/v1/admin/knowledge-engine/test', {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken, undefined),
      body: JSON.stringify({}),
    });
    if (
      clientState.authenticated &&
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.knowledgeRequestGeneration
    ) {
      const label = knowledgeEnginePresentations[clientState.knowledgeEngineId].label;
      setKnowledgeResult('连接测试成功；知识范围可检索。', 'success');
      showToast(`${label} 合成连接测试成功。`);
    }
  } catch (error) {
    if (
      clientState.authenticated &&
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.knowledgeRequestGeneration
    ) {
      const normalized = normalizeError(error);
      setKnowledgeResult(normalized.publicMessage, 'error');
      showToast(normalized.publicMessage, true);
    }
  } finally {
    if (
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.knowledgeRequestGeneration
    ) {
      clientState.knowledgeBusy = false;
      elements.knowledgeSection.setAttribute('aria-busy', 'false');
      setText(elements.knowledgeTestButton, '合成连接测试');
      updateKnowledgeAvailability();
    }
  }
}

function knowledgePreviewFromPayload(payload) {
  if (
    !isRecord(payload) ||
    !KNOWLEDGE_ENGINE_IDS.has(payload.engine) ||
    !validKnowledgeTarget(payload.engine, payload.targetId) ||
    !Number.isSafeInteger(payload.total) ||
    payload.total < 0 ||
    !Array.isArray(payload.chunks) ||
    payload.chunks.length > 6
  ) {
    return undefined;
  }
  const chunks = [];
  for (const value of payload.chunks) {
    if (
      !isRecord(value) ||
      typeof value.id !== 'string' ||
      value.id.length < 1 ||
      value.id.length > 256 ||
      typeof value.documentId !== 'string' ||
      value.documentId.length < 1 ||
      value.documentId.length > 64 ||
      typeof value.documentName !== 'string' ||
      value.documentName.length < 1 ||
      value.documentName.length > 1_024 ||
      typeof value.content !== 'string' ||
      value.content.length < 1 ||
      value.content.length > 24_000 ||
      typeof value.similarity !== 'number' ||
      !Number.isFinite(value.similarity) ||
      value.similarity < 0 ||
      value.similarity > 1
    ) {
      return undefined;
    }
    chunks.push(
      Object.freeze({
        id: value.id,
        documentId: value.documentId,
        documentName: value.documentName,
        content: value.content,
        similarity: value.similarity,
      }),
    );
  }
  return Object.freeze({
    engine: payload.engine,
    targetId: payload.targetId,
    total: payload.total,
    chunks: Object.freeze(chunks),
  });
}

function renderKnowledgePreview(result) {
  if (result.chunks.length === 0) {
    elements.knowledgePreviewResults.replaceChildren(
      createElement(
        'p',
        undefined,
        '没有召回片段。请检查资料是否已完成解析并加入当前知识范围，或优化切分和测试问题。',
      ),
    );
    return;
  }
  const cards = result.chunks.map((chunk, index) => {
    const card = createElement('article', 'knowledge-chunk');
    const meta = createElement('div', 'knowledge-chunk__meta');
    meta.append(
      createElement('strong', undefined, `${index + 1}. ${chunk.documentName}`),
      createElement('span', undefined, `相似度 ${(chunk.similarity * 100).toFixed(1)}%`),
    );
    card.append(meta, createElement('p', undefined, chunk.content));
    return card;
  });
  elements.knowledgePreviewResults.replaceChildren(...cards);
}

async function handleKnowledgePreview() {
  if (!clientState.authenticated || !clientState.knowledgeConfigured || clientState.knowledgeBusy) {
    return;
  }
  const query = elements.knowledgeQuery.value.trim();
  if (query.length < 1 || query.length > 4_000 || hasAsciiControlCharacter(query)) {
    showToast('请输入有效的知识库测试问题。', true);
    return;
  }
  const sessionGeneration = clientState.sessionGeneration;
  const generation = ++clientState.knowledgeRequestGeneration;
  clientState.knowledgeBusy = true;
  elements.knowledgeSection.setAttribute('aria-busy', 'true');
  setText(elements.knowledgePreviewButton, '正在检索…');
  elements.knowledgePreviewResults.replaceChildren(
    createElement(
      'p',
      undefined,
      `正在检索本地 ${knowledgeEnginePresentations[clientState.knowledgeEngineId].label}…`,
    ),
  );
  updateKnowledgeAvailability();
  try {
    const payload = await requestJson('/pilot/v1/admin/knowledge-retrieval-preview', {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken, undefined),
      body: JSON.stringify({ query }),
    });
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.knowledgeRequestGeneration
    ) {
      return;
    }
    const result = knowledgePreviewFromPayload(payload);
    if (result === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '知识库检索响应缺少必要字段。');
    }
    renderKnowledgePreview(result);
    showToast(`知识库检索完成，显示 ${result.chunks.length} 个片段。`);
  } catch (error) {
    if (
      clientState.authenticated &&
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.knowledgeRequestGeneration
    ) {
      const normalized = normalizeError(error);
      elements.knowledgePreviewResults.replaceChildren(
        createElement('p', undefined, normalized.publicMessage),
      );
      showToast(normalized.publicMessage, true);
    }
  } finally {
    if (
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.knowledgeRequestGeneration
    ) {
      clientState.knowledgeBusy = false;
      elements.knowledgeSection.setAttribute('aria-busy', 'false');
      setText(elements.knowledgePreviewButton, '预览检索结果');
      updateKnowledgeAvailability();
    }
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
  clientState.sessionGeneration += 1;
  clientState.authenticated = true;
  clientState.csrfToken = session.csrfToken;
  clientState.expiresAt = session.expiresAt;
  clientState.memberLabel = session.memberLabel;
  clientState.retry = undefined;
  const persisted = persistSession(session);
  clearConversationWorkspace('loading');
  clearProviderSettings();
  clearKnowledgeSettings();
  clearChildProfile();
  clearAsqReports();
  clearHealthExam();
  clearDocumentIntake();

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
  setConnection('会话已连接', 'ready');
  updateConversationAvailability();
  updateCountdown();
  if (clientState.timer !== undefined) globalThis.clearInterval(clientState.timer);
  clientState.timer = globalThis.setInterval(updateCountdown, 1_000);
  void loadProviderSettings();
  void loadKnowledgeSettings();
  void loadChildProfile();
  void loadAsqReports();
  void loadAsqOcrStatus();
  void loadHealthExamStatus();
  void loadHealthExamReports();
  void loadConversations();
}

function clearSession(showExpired) {
  clientState.sessionGeneration += 1;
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
  clearConversationWorkspace('idle');
  clearProviderSettings();
  clearKnowledgeSettings();
  clearChildProfile();
  clearAsqReports();
  clearHealthExam();
  clearDocumentIntake();
  elements.loginMethods.hidden = false;
  elements.identitySummary.hidden = true;
  elements.logoutButton.hidden = true;
  elements.logoutNote.hidden = true;
  elements.messageInput.disabled = true;
  elements.sendButton.disabled = true;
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
  if (scope === 'turn') clientState.turnBusy = busy;
  else clientState.busy = busy;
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
  updateKnowledgeAvailability();
  updateChildProfileControlAvailability();
  updateAsqControlAvailability();
}

function randomIdempotencyKey() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  bytes.fill(0);
  return globalThis.btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function validConversationIdentifier(value) {
  return typeof value === 'string' && CONVERSATION_ID_PATTERN.test(value) ? value : undefined;
}

function validRequestIdentifier(value) {
  return typeof value === 'string' && REQUEST_ID_PATTERN.test(value) ? value : undefined;
}

function validAsq3ReportReference(value) {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !ASQ_REPORT_ID_PATTERN.test(value.id) ||
    !Number.isSafeInteger(value.version) ||
    value.version < 1 ||
    value.version > 2_147_483_647
  ) {
    return undefined;
  }
  return Object.freeze({ id: value.id, version: value.version });
}

function nullableAsq3ReportReference(value) {
  return value === null ? null : validAsq3ReportReference(value);
}

function sameAsq3ReportReference(left, right) {
  return (
    (left === null && right === null) ||
    (left !== null && right !== null && left.id === right.id && left.version === right.version)
  );
}

function validOriginalReplySource(value) {
  return value === 'provider' ||
    value === 'local_safety' ||
    value === 'local_policy' ||
    value === 'provider_fallback' ||
    value === 'legacy_unknown'
    ? value
    : undefined;
}

function validConversationSummary(value) {
  if (!isRecord(value)) return undefined;
  const conversationId = validConversationIdentifier(value.conversationId);
  const title = stringValue(value.title).trim();
  const providerId = stringValue(value.providerId);
  const model = stringValue(value.model).trim();
  const createdAt = stringValue(value.createdAt);
  const lastActivityAt = stringValue(value.lastActivityAt);
  const turnCount = value.turnCount;
  const legacy = value.legacy;
  const lastReplySource =
    value.lastReplySource === null ? null : validOriginalReplySource(value.lastReplySource);
  const hasAsq3Report = Object.hasOwn(value, 'asq3Report');
  const asq3Report = nullableAsq3ReportReference(value.asq3Report);
  if (
    conversationId === undefined ||
    title.length < 1 ||
    title.length > 240 ||
    !PROVIDER_ID_PATTERN.test(providerId) ||
    model.length < 1 ||
    model.length > PROVIDER_MODEL_MAX_LENGTH ||
    !Number.isFinite(Date.parse(createdAt)) ||
    !Number.isFinite(Date.parse(lastActivityAt)) ||
    !Number.isSafeInteger(turnCount) ||
    turnCount < 1 ||
    typeof legacy !== 'boolean' ||
    lastReplySource === undefined ||
    (legacy && providerId !== 'legacy') ||
    (!legacy && providerId === 'legacy') ||
    (legacy && lastReplySource !== 'legacy_unknown') ||
    (!legacy && lastReplySource === 'legacy_unknown') ||
    !hasAsq3Report ||
    asq3Report === undefined ||
    (legacy && asq3Report !== null)
  ) {
    return undefined;
  }
  return Object.freeze({
    conversationId,
    title,
    providerId,
    model,
    createdAt,
    lastActivityAt,
    turnCount,
    legacy,
    lastReplySource,
    asq3Report,
  });
}

function validConversationListPayload(payload) {
  if (
    !isRecord(payload) ||
    !Array.isArray(payload.conversations) ||
    payload.conversations.length > CONVERSATION_LIST_LIMIT
  ) {
    return undefined;
  }
  const conversations = [];
  const ids = new Set();
  for (const value of payload.conversations) {
    const conversation = validConversationSummary(value);
    if (conversation === undefined || ids.has(conversation.conversationId)) return undefined;
    ids.add(conversation.conversationId);
    conversations.push(conversation);
  }
  conversations.sort((left, right) => {
    const timeOrder = Date.parse(right.lastActivityAt) - Date.parse(left.lastActivityAt);
    return timeOrder === 0 ? right.conversationId.localeCompare(left.conversationId) : timeOrder;
  });
  return Object.freeze(conversations);
}

function validFeedbackProjection(feedback, reason) {
  const normalizedReason = reason === undefined ? null : reason;
  if (feedback === null && normalizedReason === null) {
    return Object.freeze({ feedback: null, feedbackReason: null });
  }
  if (feedback === 'helpful' && normalizedReason === null) {
    return Object.freeze({ feedback, feedbackReason: null });
  }
  if (
    feedback === 'not_helpful' &&
    (normalizedReason === null ||
      (typeof normalizedReason === 'string' &&
        Object.hasOwn(feedbackReasonPresentations, normalizedReason)))
  ) {
    return Object.freeze({ feedback, feedbackReason: normalizedReason });
  }
  return undefined;
}

function validAsq3ReportContext(value) {
  if (value === null) return null;
  const reference = validAsq3ReportReference(value);
  if (
    reference === undefined ||
    !isRecord(value) ||
    !['disclosed', 'not_disclosed'].includes(value.disclosure)
  ) {
    return undefined;
  }
  return Object.freeze({ ...reference, disclosure: value.disclosure });
}

function validHealthExamContext(value) {
  if (value === null) return null;
  const reference = validAsq3ReportReference(value);
  if (
    reference === undefined ||
    !isRecord(value) ||
    !['disclosed', 'not_disclosed'].includes(value.disclosure)
  ) {
    return undefined;
  }
  return Object.freeze({ ...reference, disclosure: value.disclosure });
}

function validTurnPayload(payload, expectedConversationId) {
  if (!isRecord(payload)) return undefined;
  const conversationId = validConversationIdentifier(payload.conversationId);
  const requestId = validRequestIdentifier(payload.requestId);
  const request = stringValue(payload.request);
  const reply = stringValue(payload.reply);
  const createdAt = stringValue(payload.createdAt);
  const replayed = payload.replayed;
  const hasChildProfileVersionUsed = Object.hasOwn(payload, 'childProfileVersionUsed');
  const childProfileVersionUsed = payload.childProfileVersionUsed ?? null;
  const hasAsq3ReportContext = Object.hasOwn(payload, 'asq3ReportContext');
  const asq3ReportContext = validAsq3ReportContext(payload.asq3ReportContext);
  const hasHealthExamContext = Object.hasOwn(payload, 'healthExamContext');
  const healthExamContext = validHealthExamContext(payload.healthExamContext);
  if (
    conversationId === undefined ||
    (expectedConversationId !== undefined && conversationId !== expectedConversationId) ||
    requestId === undefined ||
    !validTurnText(request) ||
    reply.length < 1 ||
    reply.length > TURN_MAX_LENGTH ||
    !Number.isFinite(Date.parse(createdAt)) ||
    typeof replayed !== 'boolean' ||
    !hasAsq3ReportContext ||
    asq3ReportContext === undefined ||
    !hasHealthExamContext ||
    healthExamContext === undefined ||
    (childProfileVersionUsed !== null &&
      (!Number.isSafeInteger(childProfileVersionUsed) || childProfileVersionUsed < 1))
  ) {
    return undefined;
  }
  const source = normalizeReplySource(payload, replayed);
  if (source === 'unknown' || source === 'stored_replay') return undefined;
  if (!hasChildProfileVersionUsed && source !== 'legacy_unknown') return undefined;
  const providerFailureCode = normalizeProviderFailureCode(payload.providerFailureCode, source);
  if (
    payload.providerFailureCode !== undefined &&
    payload.providerFailureCode !== null &&
    providerFailureCode === undefined
  ) {
    return undefined;
  }
  const feedback = validFeedbackProjection(payload.feedback, payload.feedbackReason);
  if (feedback === undefined) return undefined;
  return Object.freeze({
    conversationId,
    requestId,
    request,
    reply,
    createdAt,
    replayed,
    source,
    feedback: feedback.feedback,
    feedbackReason: feedback.feedbackReason,
    childProfileVersionUsed,
    asq3ReportContext,
    healthExamContext,
    ...(providerFailureCode === undefined ? {} : { providerFailureCode }),
  });
}

function validConversationDetailPayload(payload, expectedConversationId) {
  if (!isRecord(payload) || !Array.isArray(payload.turns) || payload.turns.length > 50) {
    return undefined;
  }
  const conversation = validConversationSummary(payload.conversation);
  if (conversation === undefined || conversation.conversationId !== expectedConversationId) {
    return undefined;
  }
  const turns = [];
  const requestIds = new Set();
  for (const value of payload.turns) {
    const turn = validTurnPayload(value, expectedConversationId);
    const turnAsq3Report =
      turn?.asq3ReportContext === null
        ? null
        : turn === undefined
          ? undefined
          : Object.freeze({
              id: turn.asq3ReportContext.id,
              version: turn.asq3ReportContext.version,
            });
    if (
      turn === undefined ||
      requestIds.has(turn.requestId) ||
      (conversation.legacy && turn.source !== 'legacy_unknown') ||
      (!conversation.legacy && turn.source === 'legacy_unknown') ||
      turnAsq3Report === undefined ||
      !sameAsq3ReportReference(conversation.asq3Report, turnAsq3Report)
    ) {
      return undefined;
    }
    requestIds.add(turn.requestId);
    turns.push(turn);
  }
  turns.sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
  if (turns.length < 1 || turns.length > conversation.turnCount) return undefined;
  return Object.freeze({ conversation, turns: Object.freeze(turns) });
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
  void replayed;
  const candidates = [payload.replySource, payload.responseSource, payload.source];
  for (const candidate of candidates) {
    if (validOriginalReplySource(candidate) !== undefined) return candidate;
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

function providerLabel(providerId) {
  return (
    providerPresentations[providerId]?.label ?? (providerId === 'legacy' ? '历史记录' : providerId)
  );
}

function configuredProviderForConversation(conversation) {
  if (conversation.legacy) return undefined;
  return clientState.providers.find(
    (provider) =>
      provider.id === conversation.providerId &&
      provider.configured &&
      (provider.model || provider.defaultModel) === conversation.model,
  );
}

function updateConversationListAvailability() {
  const disabled =
    !clientState.authenticated ||
    clientState.busy ||
    clientState.turnBusy ||
    clientState.conversationListBusy ||
    clientState.conversationDeleteBusy;
  const activeId = clientState.activeConversation?.conversation.conversationId;
  for (const button of elements.conversationList.querySelectorAll('[data-conversation-id]')) {
    button.disabled = disabled || clientState.conversationDetailBusy;
    button.setAttribute(
      'aria-current',
      button.dataset.conversationId === activeId ? 'true' : 'false',
    );
  }
}

function renderConversationList() {
  if (clientState.conversations.length === 0) {
    const empty = createElement('div', 'conversation-list-empty');
    empty.append(
      createElement('strong', undefined, '还没有已保存对话'),
      createElement('span', undefined, '点击“新对话”，发送第一条消息后才会创建记录。'),
    );
    elements.conversationList.replaceChildren(empty);
    updateConversationListAvailability();
    return;
  }

  const fragment = documentRef.createDocumentFragment();
  for (const conversation of clientState.conversations) {
    const button = createElement('button', 'conversation-list-item');
    button.type = 'button';
    button.dataset.conversationId = conversation.conversationId;
    button.setAttribute(
      'aria-label',
      `${conversation.title}，${providerLabel(conversation.providerId)}，${conversation.turnCount} 轮`,
    );
    const title = createElement('strong', 'conversation-list-item__title', conversation.title);
    const binding = createElement(
      'span',
      'conversation-list-item__binding',
      conversationBindingLabel(conversation, '历史来源未知 · 只读'),
    );
    const meta = createElement('span', 'conversation-list-item__meta');
    meta.append(
      createElement('time', undefined, formatConversationTime(conversation.lastActivityAt)),
      createElement('span', undefined, `${conversation.turnCount} 轮`),
      createSourceBadge(conversation.lastReplySource),
    );
    button.append(title, binding, meta);
    button.addEventListener('click', () => void selectConversation(conversation.conversationId));
    fragment.append(button);
  }
  elements.conversationList.replaceChildren(fragment);
  updateConversationListAvailability();
}

function renderConversationListError() {
  if (clientState.conversations.length > 0) {
    renderConversationList();
    return;
  }
  const empty = createElement('div', 'conversation-list-empty is-error');
  empty.append(
    createElement('strong', undefined, '对话列表读取失败'),
    createElement('span', undefined, '没有把失败当成空历史；请点击“刷新”重新读取。'),
  );
  elements.conversationList.replaceChildren(empty);
}

function showEmptyConversation(title, description) {
  elements.chatFeed.replaceChildren(elements.emptyChat);
  const heading = elements.emptyChat.querySelector('h3');
  const paragraph = elements.emptyChat.querySelector('p');
  if (heading !== null) setText(heading, title);
  if (paragraph !== null) setText(paragraph, description);
}

function asq3ReportReferenceLabel(reference) {
  const report = clientState.asqReports.find(
    (candidate) => candidate.id === reference.id && candidate.version === reference.version,
  );
  return report === undefined
    ? `ASQ-3 已绑定报告 · v${reference.version}`
    : `ASQ-3 ${report.report.questionnaireIntervalMonths} 月龄 · ${report.report.assessmentDate} · v${reference.version}`;
}

function renderConversationAsqBinding() {
  const conversation = clientState.activeConversation?.conversation;
  const show =
    clientState.authenticated &&
    (clientState.newConversation || (conversation !== undefined && conversation !== null));
  elements.conversationAsqBinding.hidden = !show;
  if (!show) {
    elements.conversationAsqReport.disabled = true;
    elements.conversationAsqReport.replaceChildren(
      createElement('option', undefined, '不带入 ASQ-3 报告'),
    );
    setText(elements.conversationAsqReportState, '新对话可选择一份已确认报告。');
    return;
  }

  if (conversation !== undefined && conversation !== null) {
    const option = createElement(
      'option',
      undefined,
      conversation.asq3Report === null
        ? '本对话未绑定 ASQ-3 报告'
        : asq3ReportReferenceLabel(conversation.asq3Report),
    );
    option.value = conversation.asq3Report?.id ?? '';
    elements.conversationAsqReport.replaceChildren(option);
    elements.conversationAsqReport.value = option.value;
    elements.conversationAsqReport.disabled = true;
    setText(
      elements.conversationAsqReportState,
      conversation.asq3Report === null
        ? '该对话创建时选择了 0/1 份报告；建立后不可修改。'
        : clientState.conversationAsqBindingUnavailable
          ? '该 1/1 份绑定报告已不可用；历史可查看，对话现为只读。'
          : '该对话已冻结绑定 1/1 份报告；不会跟随后续报告切换。',
    );
    return;
  }

  const confirmedReports = clientState.asqReports.filter(({ status }) => status === 'confirmed');
  if (
    clientState.newConversationAsq3Report !== null &&
    !confirmedReports.some(
      ({ id, version }) =>
        id === clientState.newConversationAsq3Report.id &&
        version === clientState.newConversationAsq3Report.version,
    )
  ) {
    clientState.newConversationAsq3Report = null;
    clientState.retry = undefined;
  }
  const emptyOption = createElement('option', undefined, '不带入 ASQ-3 报告（0/1）');
  emptyOption.value = '';
  const options = [emptyOption];
  for (const report of confirmedReports) {
    const option = createElement(
      'option',
      undefined,
      `${report.report.questionnaireIntervalMonths} 月龄 · ${report.report.assessmentDate} · v${report.version}`,
    );
    option.value = report.id;
    options.push(option);
  }
  elements.conversationAsqReport.replaceChildren(...options);
  elements.conversationAsqReport.value = clientState.newConversationAsq3Report?.id ?? '';
  elements.conversationAsqReport.disabled =
    clientState.asqLoadState !== 'ready' ||
    clientState.busy ||
    clientState.turnBusy ||
    clientState.conversationDetailBusy ||
    clientState.conversationDeleteBusy;
  setText(
    elements.conversationAsqReportState,
    clientState.asqLoadState === 'loading'
      ? '正在读取可选的已确认报告…'
      : clientState.asqLoadState === 'error'
        ? '报告列表读取失败；本次可不绑定报告，或先刷新宝宝资料。'
        : clientState.newConversationAsq3Report === null
          ? `已选择 0/1 份；当前有 ${confirmedReports.length} 份已确认报告可选。`
          : '已选择 1/1 份；发送首条消息后绑定将冻结。',
  );
}

function handleConversationAsqReportChange() {
  if (!clientState.newConversation || clientState.activeConversation !== null) return;
  const report = clientState.asqReports.find(
    ({ id, status }) => id === elements.conversationAsqReport.value && status === 'confirmed',
  );
  clientState.newConversationAsq3Report =
    report === undefined ? null : Object.freeze({ id: report.id, version: report.version });
  clientState.retry = undefined;
  setText(elements.sendButton.firstElementChild, '发送');
  renderConversationAsqBinding();
  updateConversationBinding();
}

function updateConversationBinding() {
  renderConversationAsqBinding();
  const conversation = clientState.activeConversation?.conversation;
  if (conversation !== undefined && conversation !== null) {
    setText(
      elements.conversationBinding,
      conversationBindingLabel(conversation, '历史来源未知 · 只读'),
    );
    elements.conversationBinding.hidden = false;
    return;
  }
  const provider = selectedProvider();
  if (clientState.newConversation && provider !== undefined) {
    setText(
      elements.conversationBinding,
      `新对话 · ${providerPresentation(provider).label} · ${provider.model || provider.defaultModel} · ${clientState.newConversationAsq3Report === null ? '未绑定 ASQ-3' : `ASQ-3 v${clientState.newConversationAsq3Report.version} 待绑定`}`,
    );
    elements.conversationBinding.hidden = false;
    return;
  }
  elements.conversationBinding.hidden = true;
}

function conversationBindingLabel(conversation, legacyLabel = '历史模型未知') {
  if (conversation.legacy) return legacyLabel;
  if (
    clientState.activeConversation?.conversation.conversationId === conversation.conversationId &&
    !clientState.conversationBindingVerified
  ) {
    return '模型绑定待服务端核对';
  }
  return `${providerLabel(conversation.providerId)} · ${conversation.model} · ${conversation.asq3Report === null ? '未绑定 ASQ-3' : `ASQ-3 v${conversation.asq3Report.version} 已绑定`}`;
}

function refreshRenderedBindingBadges() {
  const conversation = clientState.activeConversation?.conversation;
  if (conversation === undefined) return;
  const label = conversationBindingLabel(conversation);
  for (const badge of elements.chatFeed.querySelectorAll('.message-binding')) setText(badge, label);
}

function clearConversationWorkspace(loadState) {
  clientState.conversationListGeneration += 1;
  clientState.conversationDetailGeneration += 1;
  clientState.turnGeneration += 1;
  clientState.conversationDeleteBusy = false;
  clientState.conversationDetailBusy = false;
  clientState.conversationListBusy = false;
  clientState.conversationLoadState = loadState;
  clientState.conversations = Object.freeze([]);
  clientState.activeConversation = null;
  clientState.conversationBindingVerified = false;
  clientState.conversationAsqBindingUnavailable = false;
  clientState.newConversation = false;
  clientState.newConversationAsq3Report = null;
  clientState.retry = undefined;
  clientState.turnBusy = false;
  clientState.feedbackBusyRequestIds = new Set();
  elements.conversationList.setAttribute('aria-busy', 'false');
  setText(
    elements.conversationListState,
    loadState === 'loading' ? '正在恢复' : clientState.authenticated ? '尚未载入' : '等待登录',
  );
  setText(elements.lastSource, loadState === 'loading' ? '正在恢复' : '尚未测试');
  setText(elements.replyState, loadState === 'loading' ? '正在恢复私有对话' : '回复来源待验证');
  const empty = createElement('div', 'conversation-list-empty');
  empty.append(
    createElement('strong', undefined, loadState === 'loading' ? '正在恢复对话' : '尚未载入对话'),
    createElement(
      'span',
      undefined,
      loadState === 'loading'
        ? '服务端正在读取当前成员最近的私有会话。'
        : '登录后会从本地数据库恢复当前成员的私有对话。',
    ),
  );
  elements.conversationList.replaceChildren(empty);
  showEmptyConversation(
    loadState === 'loading'
      ? '正在恢复最近对话'
      : clientState.quickLoginEnabled
        ? '先选择本地身份登录'
        : '先用成员 proof 登录',
    loadState === 'loading'
      ? '正文只从当前认证的本地服务读取，不会写入浏览器存储。'
      : '登录后会从服务端恢复当前成员的私有对话。',
  );
  elements.messageInput.value = '';
  setText(elements.sendButton.firstElementChild, '发送');
  updateCharacterCount();
  updateConversationBinding();
  updateConversationAvailability();
}

function startNewConversation() {
  if (
    !clientState.authenticated ||
    clientState.busy ||
    clientState.turnBusy ||
    clientState.conversationListBusy ||
    clientState.conversationDeleteBusy
  ) {
    return false;
  }
  enterNewConversationState();
  return true;
}

function enterNewConversationState() {
  clientState.conversationDetailGeneration += 1;
  clientState.conversationDetailBusy = false;
  clientState.activeConversation = null;
  clientState.conversationBindingVerified = false;
  clientState.conversationAsqBindingUnavailable = false;
  clientState.newConversation = true;
  clientState.newConversationAsq3Report = null;
  clientState.retry = undefined;
  elements.messageInput.value = '';
  setText(elements.sendButton.firstElementChild, '发送');
  updateCharacterCount();
  renderConversationList();
  showEmptyConversation(
    '开始一个新对话',
    '这里暂时没有数据库记录；发送第一条消息后，会话和完整首轮才会一起保存。',
  );
  updateSourceStatus('unknown');
  updateConversationBinding();
  updateConversationAvailability();
  if (!elements.messageInput.disabled) elements.messageInput.focus();
}

async function loadConversations(announce = false, preferredConversationId, restoreDetail = true) {
  if (!clientState.authenticated || clientState.conversationListBusy) return;
  const sessionGeneration = clientState.sessionGeneration;
  const requestGeneration = ++clientState.conversationListGeneration;
  clientState.conversationListBusy = true;
  if (clientState.conversations.length === 0 && !clientState.newConversation) {
    clientState.conversationLoadState = 'loading';
  }
  elements.conversationList.setAttribute('aria-busy', 'true');
  setText(elements.conversationListState, '正在读取…');
  updateConversationAvailability();

  try {
    const payload = await requestJson(ALPHA_API_PATHS.conversations, { method: 'GET' });
    const conversations = validConversationListPayload(payload);
    if (conversations === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '对话列表响应缺少必要字段。');
    }
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      requestGeneration !== clientState.conversationListGeneration
    ) {
      return;
    }
    clientState.conversations = conversations;
    clientState.conversationLoadState = 'ready';
    setText(elements.conversationListState, `${conversations.length} 个已保存对话`);

    const activeId = clientState.activeConversation?.conversation.conversationId;
    const preferred =
      preferredConversationId === undefined
        ? undefined
        : conversations.find(({ conversationId }) => conversationId === preferredConversationId);
    const current =
      activeId === undefined
        ? undefined
        : conversations.find(({ conversationId }) => conversationId === activeId);
    if (clientState.activeConversation !== null && (preferred ?? current) !== undefined) {
      clientState.activeConversation = Object.freeze({
        conversation: preferred ?? current,
        turns: clientState.activeConversation.turns,
      });
      clientState.conversationBindingVerified = true;
    }
    renderConversationList();
    updateConversationBinding();
    refreshRenderedBindingBadges();

    if (restoreDetail) {
      const target =
        preferred ?? current ?? (!clientState.newConversation ? conversations[0] : undefined);
      if (target !== undefined) {
        await loadConversation(target, announce);
      } else if (conversations.length === 0 && !clientState.newConversation) {
        enterNewConversationState();
      }
    }
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      requestGeneration !== clientState.conversationListGeneration
    ) {
      return;
    }
    if (announce && conversations.length > 0) showToast('已刷新当前成员的私有对话。');
  } catch (error) {
    if (
      sessionGeneration !== clientState.sessionGeneration ||
      requestGeneration !== clientState.conversationListGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    clientState.conversationLoadState = 'error';
    setText(elements.conversationListState, '读取失败 · 可重试');
    renderConversationListError();
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
    } else if (announce || clientState.conversations.length === 0) {
      showToast(`${normalized.publicMessage} 对话历史尚未被判定为空。`, true);
    }
  } finally {
    if (
      sessionGeneration === clientState.sessionGeneration &&
      requestGeneration === clientState.conversationListGeneration
    ) {
      clientState.conversationListBusy = false;
      elements.conversationList.setAttribute('aria-busy', 'false');
      updateConversationAvailability();
    }
  }
}

async function selectConversation(conversationId) {
  if (
    clientState.busy ||
    clientState.turnBusy ||
    clientState.conversationDeleteBusy ||
    clientState.conversationDetailBusy
  ) {
    return;
  }
  const summary = clientState.conversations.find(
    (entry) => entry.conversationId === conversationId,
  );
  if (summary === undefined) return;
  await loadConversation(summary, true);
}

async function loadConversation(summary, announce = false) {
  if (!clientState.authenticated) return;
  const sessionGeneration = clientState.sessionGeneration;
  const requestGeneration = ++clientState.conversationDetailGeneration;
  const conversationId = summary.conversationId;
  clientState.conversationDetailBusy = true;
  clientState.conversationBindingVerified = true;
  clientState.conversationAsqBindingUnavailable = false;
  clientState.newConversation = false;
  clientState.newConversationAsq3Report = null;
  clientState.retry = undefined;
  clientState.activeConversation = Object.freeze({
    conversation: summary,
    turns: Object.freeze([]),
  });
  renderConversationList();
  updateConversationBinding();
  showEmptyConversation('正在读取对话…', '消息只从当前成员的服务端私有记录恢复。');
  setText(elements.lastSource, '正在读取');
  setText(elements.replyState, '正在恢复对话来源');
  updateConversationAvailability();

  try {
    const payload = await requestJson(
      `/pilot/v1/private-conversations/${encodeURIComponent(conversationId)}`,
      { method: 'GET' },
    );
    const detail = validConversationDetailPayload(payload, conversationId);
    if (detail === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '对话详情响应缺少必要字段。');
    }
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      requestGeneration !== clientState.conversationDetailGeneration ||
      clientState.activeConversation?.conversation.conversationId !== conversationId
    ) {
      return;
    }
    clientState.activeConversation = detail;
    clientState.conversationLoadState = 'ready';
    renderConversationList();
    renderConversationTurns(detail);
    updateConversationBinding();
    updateSourceStatus(detail.turns.at(-1)?.source ?? detail.conversation.lastReplySource);
    if (announce) showToast(`已打开“${detail.conversation.title}”。`);
  } catch (error) {
    if (
      sessionGeneration !== clientState.sessionGeneration ||
      requestGeneration !== clientState.conversationDetailGeneration ||
      clientState.activeConversation?.conversation.conversationId !== conversationId
    ) {
      return;
    }
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
    } else {
      clientState.conversationLoadState = 'error';
      showEmptyConversation(
        '对话读取失败',
        '没有把失败当成空对话；请从左侧重新选择，或刷新当前成员的对话列表。',
      );
      setText(elements.lastSource, '读取失败');
      setText(elements.replyState, '对话来源尚未恢复');
      showToast(normalized.publicMessage, true);
    }
  } finally {
    if (
      sessionGeneration === clientState.sessionGeneration &&
      requestGeneration === clientState.conversationDetailGeneration
    ) {
      clientState.conversationDetailBusy = false;
      updateConversationAvailability();
    }
  }
}

function renderConversationTurns(detail) {
  const fragment = documentRef.createDocumentFragment();
  for (const turn of detail.turns) {
    fragment.append(createMessage('user', turn.request, undefined, turn.createdAt));
    const fallbackPresentation = providerFallbackPresentation(turn);
    const assistant = createMessage(
      'assistant',
      fallbackPresentation?.assistantMessage ?? turn.reply,
      turn.source,
      turn.createdAt,
    );
    decorateAssistantMessage(assistant, turn, detail.conversation);
    fragment.append(assistant);
  }
  elements.chatFeed.replaceChildren(fragment);
  scrollChatToBottom();
}

function createMessage(role, text, source, timestamp, pending = false) {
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
  return article;
}

function appendMessage(role, text, source, timestamp, pending = false) {
  const article = createMessage(role, text, source, timestamp, pending);
  elements.chatFeed.append(article);
  scrollChatToBottom();
  return article;
}

function createSourceBadge(source) {
  const presentation = sourcePresentations[source] ?? sourcePresentations.unknown;
  return createElement('span', `reply-source ${presentation.className}`, presentation.label);
}

function createReplayBadge() {
  return createElement('span', 'reply-source reply-source--replay', '幂等重放');
}

function createBindingBadge(conversation) {
  return createElement('span', 'message-binding', conversationBindingLabel(conversation));
}

function createChildProfileUsageBadge(version, source) {
  const label =
    version !== null
      ? `带入宝宝资料 v${version}`
      : source === 'local_safety' || source === 'local_policy'
        ? '本轮未带入结构化资料'
        : source === 'legacy_unknown'
          ? '资料使用情况未知'
          : '未记录资料版本';
  const badge = createElement(
    'span',
    `profile-usage-badge${version === null ? ' is-unused' : ''}`,
    label,
  );
  badge.title =
    '仅表示是否记录了本轮生成适配器输入中的结构化已确认宝宝资料；已有对话正文是独立上下文。';
  return badge;
}

function createAsq3DisclosureBadge(context) {
  if (context === null) return undefined;
  const disclosed = context.disclosure === 'disclosed';
  const badge = createElement(
    'span',
    `asq-disclosure-badge${disclosed ? '' : ' is-not-disclosed'}`,
    `ASQ-3 v${context.version} ${disclosed ? '已带入生成请求' : '未带入生成请求'}`,
  );
  badge.title = disclosed
    ? '本轮已将绑定报告的月龄、日期和五领域审核数据交给当前生成适配器；该标记不证明远端供应商成功接收。'
    : '本轮由本地逻辑完成，未把绑定的 ASQ-3 报告数据带入生成请求。';
  return badge;
}

function createHealthExamDisclosureBadge(context) {
  if (context === null) return undefined;
  const disclosed = context.disclosure === 'disclosed';
  const badge = createElement(
    'span',
    `health-disclosure-badge${disclosed ? '' : ' is-not-disclosed'}`,
    `体检 v${context.version} ${disclosed ? '已带入生成请求' : '未带入生成请求'}`,
  );
  badge.title = disclosed
    ? '本轮已将该版已确认体检的日期、月龄和有限测量值交给当前生成适配器；不包含原件、OCR 文本或医生结论。'
    : '本轮由本地逻辑完成，未把该版体检数据带入生成请求。';
  return badge;
}

function markMessagePending(article) {
  article.classList.remove('is-error');
  article.classList.add('is-pending');
  const bubble = article.querySelector('.message__bubble');
  if (bubble !== null) setText(bubble, '正在重试原请求…');
  for (const badge of article.querySelectorAll(
    '.reply-source, .message-binding, .profile-usage-badge, .asq-disclosure-badge, .health-disclosure-badge',
  ))
    badge.remove();
  article.querySelector('.message-feedback')?.remove();
}

function markMessageFailed(article, message, retryable = true) {
  article.classList.remove('is-pending');
  article.classList.add('is-error');
  const bubble = article.querySelector('.message__bubble');
  if (bubble !== null)
    setText(
      bubble,
      retryable
        ? `${message}\n输入内容已保留；直接再次发送会复用同一请求标识。`
        : `${message}\n输入内容已保留；该对话不会在绑定失效时静默切换报告。`,
    );
  const meta = article.querySelector('.message__meta');
  if (meta !== null) meta.append(createSourceBadge('unknown'));
}

function completeAssistantMessage(article, turn, reply, conversation) {
  article.classList.remove('is-pending', 'is-error');
  article.dataset.conversationId = turn.conversationId;
  article.dataset.requestId = turn.requestId;
  const bubble = article.querySelector('.message__bubble');
  if (bubble !== null) setText(bubble, reply);
  const time = article.querySelector('time');
  if (time !== null) setText(time, formatTime(turn.createdAt));
  const meta = article.querySelector('.message__meta');
  if (meta !== null) {
    for (const badge of meta.querySelectorAll(
      '.reply-source, .message-binding, .profile-usage-badge, .asq-disclosure-badge, .health-disclosure-badge',
    ))
      badge.remove();
    const badges = [
      createSourceBadge(turn.source),
      createBindingBadge(conversation),
      createChildProfileUsageBadge(turn.childProfileVersionUsed, turn.source),
    ];
    const asq3DisclosureBadge = createAsq3DisclosureBadge(turn.asq3ReportContext);
    if (asq3DisclosureBadge !== undefined) badges.push(asq3DisclosureBadge);
    const healthExamDisclosureBadge = createHealthExamDisclosureBadge(turn.healthExamContext);
    if (healthExamDisclosureBadge !== undefined) badges.push(healthExamDisclosureBadge);
    meta.append(...badges);
    if (turn.replayed) meta.append(createReplayBadge());
  }
  appendFeedbackControls(article, turn, conversation);
}

function decorateAssistantMessage(article, turn, conversation) {
  completeAssistantMessage(
    article,
    turn,
    providerFallbackPresentation(turn)?.assistantMessage ?? turn.reply,
    conversation,
  );
}

function appendFeedbackControls(article, turn, conversation) {
  article.querySelector('.message-feedback')?.remove();
  if (conversation.legacy || turn.source === 'legacy_unknown') return;
  const busy =
    clientState.busy ||
    clientState.conversationDeleteBusy ||
    clientState.feedbackBusyRequestIds.has(turn.requestId);
  const feedback = createElement('div', 'message-feedback');
  feedback.setAttribute('aria-label', '评价这条回答');

  const actions = createElement('div', 'message-feedback__actions');
  const helpful = createElement('button', 'feedback-button', '👍 有帮助');
  helpful.type = 'button';
  helpful.dataset.feedbackControl = 'true';
  helpful.setAttribute('aria-pressed', String(turn.feedback === 'helpful'));
  helpful.disabled = busy;
  helpful.addEventListener('click', () => void handleTurnFeedback(article, turn, 'helpful', null));

  const notHelpful = createElement('button', 'feedback-button', '👎 没帮助');
  notHelpful.type = 'button';
  notHelpful.dataset.feedbackControl = 'true';
  notHelpful.setAttribute('aria-pressed', String(turn.feedback === 'not_helpful'));
  notHelpful.setAttribute('aria-expanded', 'false');
  notHelpful.disabled = busy;

  const reasons = createElement('div', 'feedback-reasons');
  reasons.hidden = true;
  const reasonChoices = [[null, '不填写原因'], ...Object.entries(feedbackReasonPresentations)];
  for (const [reason, label] of reasonChoices) {
    const reasonButton = createElement(
      'button',
      `feedback-reason${turn.feedback === 'not_helpful' && turn.feedbackReason === reason ? ' is-selected' : ''}`,
      label,
    );
    reasonButton.type = 'button';
    reasonButton.dataset.feedbackControl = 'true';
    reasonButton.disabled = busy;
    reasonButton.addEventListener(
      'click',
      () => void handleTurnFeedback(article, turn, 'not_helpful', reason),
    );
    reasons.append(reasonButton);
  }
  notHelpful.addEventListener('click', () => {
    reasons.hidden = !reasons.hidden;
    notHelpful.setAttribute('aria-expanded', String(!reasons.hidden));
  });
  actions.append(helpful, notHelpful);

  if (turn.feedback !== null) {
    const clear = createElement('button', 'feedback-clear', busy ? '正在保存…' : '撤回反馈');
    clear.type = 'button';
    clear.dataset.feedbackControl = 'true';
    clear.disabled = busy;
    clear.addEventListener('click', () => void handleTurnFeedback(article, turn, null, null));
    actions.append(clear);
  }
  feedback.append(actions, reasons);
  article.append(feedback);
}

function feedbackStateFromPayload(payload, conversationId, requestId) {
  if (!isRecord(payload)) return undefined;
  if (payload.conversationId !== undefined && payload.conversationId !== conversationId) {
    return undefined;
  }
  if (payload.requestId !== undefined && payload.requestId !== requestId) return undefined;
  return validFeedbackProjection(payload.feedback, payload.feedbackReason ?? payload.reason);
}

function turnWithFeedback(turn, feedback) {
  return Object.freeze({
    ...turn,
    feedback: feedback.feedback,
    feedbackReason: feedback.feedbackReason,
  });
}

function replaceActiveTurn(updatedTurn) {
  const active = clientState.activeConversation;
  if (active === null || active.conversation.conversationId !== updatedTurn.conversationId) return;
  clientState.activeConversation = Object.freeze({
    conversation: active.conversation,
    turns: Object.freeze(
      active.turns.map((turn) => (turn.requestId === updatedTurn.requestId ? updatedTurn : turn)),
    ),
  });
}

function renderedAssistantMessage(conversationId, requestId) {
  for (const article of elements.chatFeed.querySelectorAll(
    '.message--assistant[data-request-id]',
  )) {
    if (
      article.dataset.conversationId === conversationId &&
      article.dataset.requestId === requestId
    ) {
      return article;
    }
  }
  return undefined;
}

async function handleTurnFeedback(article, turn, feedback, reason) {
  if (
    !clientState.authenticated ||
    clientState.busy ||
    clientState.conversationDeleteBusy ||
    clientState.feedbackBusyRequestIds.has(turn.requestId) ||
    clientState.activeConversation?.conversation.conversationId !== turn.conversationId
  ) {
    return;
  }
  const requested = validFeedbackProjection(feedback, reason);
  if (requested === undefined) return;
  const sessionGeneration = clientState.sessionGeneration;
  const conversationId = turn.conversationId;
  const requestId = turn.requestId;
  clientState.feedbackBusyRequestIds.add(requestId);
  updateConversationAvailability();
  appendFeedbackControls(article, turn, clientState.activeConversation.conversation);

  try {
    const payload = await requestJson(
      `/pilot/v1/private-conversations/${encodeURIComponent(conversationId)}/turns/${encodeURIComponent(requestId)}/feedback`,
      {
        method: 'PUT',
        headers: postHeaders(clientState.csrfToken, undefined),
        body: JSON.stringify({ feedback: requested.feedback, reason: requested.feedbackReason }),
      },
    );
    const stored = feedbackStateFromPayload(payload, conversationId, requestId);
    if (stored === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '反馈响应缺少必要字段。');
    }
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      clientState.activeConversation?.conversation.conversationId !== conversationId
    ) {
      return;
    }
    const updatedTurn = turnWithFeedback(turn, stored);
    replaceActiveTurn(updatedTurn);
    const rendered = renderedAssistantMessage(conversationId, requestId);
    if (rendered !== undefined) {
      appendFeedbackControls(rendered, updatedTurn, clientState.activeConversation.conversation);
    }
    showToast(stored.feedback === null ? '已撤回这条反馈。' : '反馈已保存，仅用于本地测试。');
  } catch (error) {
    if (sessionGeneration !== clientState.sessionGeneration) return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      showToast(`${normalized.publicMessage} 原反馈没有改变。`, true);
      return;
    }
    if (clientState.activeConversation?.conversation.conversationId !== conversationId) return;
    const activeTurn = clientState.activeConversation.turns.find(
      (candidate) => candidate.requestId === requestId,
    );
    const rendered = renderedAssistantMessage(conversationId, requestId);
    if (activeTurn !== undefined && rendered !== undefined) {
      appendFeedbackControls(rendered, activeTurn, clientState.activeConversation.conversation);
    }
    showToast(`${normalized.publicMessage} 原反馈没有改变。`, true);
  } finally {
    if (sessionGeneration === clientState.sessionGeneration) {
      clientState.feedbackBusyRequestIds.delete(requestId);
      updateConversationAvailability();
      const activeTurn = clientState.activeConversation?.turns.find(
        (candidate) => candidate.requestId === requestId,
      );
      const rendered = renderedAssistantMessage(conversationId, requestId);
      if (activeTurn !== undefined && rendered !== undefined) {
        appendFeedbackControls(rendered, activeTurn, clientState.activeConversation.conversation);
      }
    }
  }
}

function titleFromFirstRequest(text) {
  const title = text.trim().replace(/\s+/gu, ' ');
  const characters = Array.from(title);
  return characters.length <= 32 ? title : `${characters.slice(0, 32).join('')}…`;
}

function provisionalConversation(turn, text, provider, asq3Report) {
  return Object.freeze({
    conversationId: turn.conversationId,
    title: titleFromFirstRequest(text),
    providerId: provider.id,
    model: provider.model || provider.defaultModel,
    createdAt: turn.createdAt,
    lastActivityAt: turn.createdAt,
    turnCount: 1,
    legacy: false,
    lastReplySource: turn.source,
    asq3Report,
  });
}

function updatedConversationSummary(conversation, turn) {
  return Object.freeze({
    ...conversation,
    lastActivityAt: turn.createdAt,
    turnCount: Math.max(conversation.turnCount + 1, 1),
    lastReplySource: turn.source,
  });
}

function upsertConversationSummary(summary) {
  clientState.conversations = Object.freeze(
    [
      summary,
      ...clientState.conversations.filter(
        ({ conversationId }) => conversationId !== summary.conversationId,
      ),
    ]
      .sort((left, right) => Date.parse(right.lastActivityAt) - Date.parse(left.lastActivityAt))
      .slice(0, CONVERSATION_LIST_LIMIT),
  );
  renderConversationList();
}

function invalidateConversationListRefreshForTurn() {
  if (!clientState.conversationListBusy) return;
  clientState.conversationListGeneration += 1;
  clientState.conversationListBusy = false;
  elements.conversationList.setAttribute('aria-busy', 'false');
  setText(
    elements.conversationListState,
    `${clientState.conversations.length} 个已保存对话 · 发送后更新`,
  );
  renderConversationList();
}

async function handleTurn(event) {
  event.preventDefault();
  const active = clientState.activeConversation;
  const provider =
    active === null ? selectedProvider() : configuredProviderForConversation(active.conversation);
  if (
    clientState.busy ||
    clientState.turnBusy ||
    (clientState.providerBusy && active === null) ||
    (clientState.conversationListBusy && active === null) ||
    clientState.conversationDetailBusy ||
    clientState.conversationDeleteBusy ||
    !clientState.authenticated ||
    provider === undefined ||
    active?.conversation.legacy === true ||
    (active === null && !clientState.newConversation) ||
    (active !== null && active.turns.length === 0)
  ) {
    return;
  }
  const text = elements.messageInput.value;
  if (!validTurnText(text)) {
    showToast('请输入有效文字；UTF-8 编码后的请求不能超过 17 KiB。', true);
    return;
  }
  if (active !== null) invalidateConversationListRefreshForTurn();
  const targetConversationId = active?.conversation.conversationId ?? null;
  const requestedAsq3Report =
    active === null ? clientState.newConversationAsq3Report : active.conversation.asq3Report;
  const sessionGeneration = clientState.sessionGeneration;
  const isRetry =
    clientState.retry?.text === text &&
    clientState.retry.conversationId === targetConversationId &&
    clientState.retry.sessionGeneration === sessionGeneration &&
    sameAsq3ReportReference(clientState.retry.asq3Report, requestedAsq3Report);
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
  clientState.retry = {
    text,
    idempotencyKey,
    assistantMessage,
    conversationId: targetConversationId,
    sessionGeneration,
    asq3Report: requestedAsq3Report,
  };
  const requestGeneration = ++clientState.turnGeneration;
  setBusy(true, 'turn');

  try {
    const path =
      targetConversationId === null
        ? ALPHA_API_PATHS.conversations
        : `/pilot/v1/private-conversations/${encodeURIComponent(targetConversationId)}/turns`;
    const payload = await requestJson(path, {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken, idempotencyKey),
      body: JSON.stringify({
        text,
        ...(targetConversationId === null && requestedAsq3Report !== null
          ? { asq3Report: requestedAsq3Report }
          : {}),
      }),
    });
    const turn = validTurnPayload(payload, targetConversationId ?? undefined);
    if (turn === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '对话响应缺少必要字段。');
    }
    const turnAsq3Report =
      turn.asq3ReportContext === null
        ? null
        : Object.freeze({
            id: turn.asq3ReportContext.id,
            version: turn.asq3ReportContext.version,
          });
    if (!sameAsq3ReportReference(requestedAsq3Report, turnAsq3Report)) {
      throw new AlphaRequestError(500, 'invalid_response', '对话响应的 ASQ-3 绑定与请求不一致。');
    }
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      requestGeneration !== clientState.turnGeneration ||
      (clientState.activeConversation?.conversation.conversationId !== targetConversationId &&
        !(targetConversationId === null && clientState.activeConversation === null))
    ) {
      return;
    }

    let conversation;
    let turns;
    if (active === null) {
      conversation = provisionalConversation(turn, text, provider, requestedAsq3Report);
      turns = Object.freeze([turn]);
      clientState.conversationBindingVerified = false;
      clientState.conversationAsqBindingUnavailable = false;
      clientState.newConversation = false;
      clientState.newConversationAsq3Report = null;
    } else {
      const currentActive = clientState.activeConversation;
      if (
        currentActive === null ||
        currentActive.conversation.conversationId !== targetConversationId ||
        currentActive.turns.length === 0
      ) {
        return;
      }
      conversation = updatedConversationSummary(currentActive.conversation, turn);
      turns = Object.freeze([...currentActive.turns, turn]);
    }
    clientState.activeConversation = Object.freeze({ conversation, turns });
    upsertConversationSummary(conversation);
    updateConversationBinding();

    const fallbackPresentation = providerFallbackPresentation(turn);
    completeAssistantMessage(
      assistantMessage,
      turn,
      fallbackPresentation?.assistantMessage ?? turn.reply,
      conversation,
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
    void loadConversations(false, turn.conversationId, false);
  } catch (error) {
    if (
      sessionGeneration !== clientState.sessionGeneration ||
      requestGeneration !== clientState.turnGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    const asqBindingUnavailable = normalized.code === 'asq3_report_binding_unavailable';
    markMessageFailed(assistantMessage, normalized.publicMessage, !asqBindingUnavailable);
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
    } else if (asqBindingUnavailable && targetConversationId !== null) {
      clientState.conversationAsqBindingUnavailable = true;
      clientState.retry = undefined;
      updateConversationBinding();
      updateConversationAvailability();
      showToast('绑定的 ASQ-3 报告已不可用；当前对话保留历史但现为只读。', true);
    } else if (asqBindingUnavailable) {
      clientState.newConversationAsq3Report = null;
      clientState.retry = undefined;
      renderConversationAsqBinding();
      void loadAsqReports();
      showToast('所选 ASQ-3 报告已不可用；已取消本次选择，请刷新后重新选择。', true);
    } else {
      showToast(`${normalized.publicMessage} 可用同一内容重试，页面会复用请求标识。`, true);
    }
  } finally {
    if (
      sessionGeneration === clientState.sessionGeneration &&
      requestGeneration === clientState.turnGeneration
    ) {
      setBusy(false, 'turn');
      scrollChatToBottom();
    }
  }
}

async function handleConversationDelete() {
  const active = clientState.activeConversation;
  if (
    active === null ||
    !clientState.authenticated ||
    clientState.busy ||
    clientState.turnBusy ||
    clientState.conversationDetailBusy ||
    clientState.conversationDeleteBusy
  ) {
    return;
  }
  const conversation = active.conversation;
  if (
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm(
      `确定删除“${conversation.title}”吗？\n\n这会删除当前成员在活动数据库中的整段对话和反馈，无法在页面恢复；不会删除宝宝资料、模型设置或配偶对话。`,
    )
  ) {
    return;
  }
  const sessionGeneration = clientState.sessionGeneration;
  const conversationId = conversation.conversationId;
  clientState.conversationDeleteBusy = true;
  setText(elements.deleteConversationButton, '正在删除…');
  updateConversationAvailability();

  try {
    const payload = await requestJson(
      `/pilot/v1/private-conversations/${encodeURIComponent(conversationId)}`,
      {
        method: 'DELETE',
        headers: { 'x-csrf-token': clientState.csrfToken },
      },
    );
    if (payload.deleted !== true) {
      throw new AlphaRequestError(500, 'invalid_response', '删除响应缺少确认状态。');
    }
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      clientState.activeConversation?.conversation.conversationId !== conversationId
    ) {
      return;
    }
    clientState.conversations = Object.freeze(
      clientState.conversations.filter((entry) => entry.conversationId !== conversationId),
    );
    clientState.activeConversation = null;
    clientState.conversationBindingVerified = false;
    clientState.conversationAsqBindingUnavailable = false;
    clientState.newConversation = false;
    clientState.newConversationAsq3Report = null;
    clientState.retry = undefined;
    renderConversationList();
    showToast('当前对话已从活动本地数据库删除。');
    const next = clientState.conversations[0];
    if (next === undefined) {
      clientState.newConversation = true;
      clientState.newConversationAsq3Report = null;
      elements.messageInput.value = '';
      setText(elements.sendButton.firstElementChild, '发送');
      updateCharacterCount();
      showEmptyConversation(
        '当前对话已删除',
        '发送第一条消息时才会创建新的数据库记录；宝宝资料和模型设置没有改变。',
      );
      updateSourceStatus('unknown');
      updateConversationBinding();
    } else {
      await loadConversation(next);
    }
  } catch (error) {
    if (sessionGeneration !== clientState.sessionGeneration) return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) clearSession(true);
    showToast(`${normalized.publicMessage} 页面仍保留当前对话，请刷新确认后再试。`, true);
  } finally {
    if (sessionGeneration === clientState.sessionGeneration) {
      clientState.conversationDeleteBusy = false;
      setText(elements.deleteConversationButton, '删除当前对话');
      updateConversationAvailability();
    }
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

function formatConversationTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const now = new Date();
  const sameLocalDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return new Intl.DateTimeFormat(
    'zh-CN',
    sameLocalDay
      ? { hour: '2-digit', minute: '2-digit', hour12: false }
      : { month: 'numeric', day: 'numeric' },
  ).format(date);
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
elements.childProfileTabBasic.addEventListener('click', () => selectChildProfileTab('basic'));
elements.childProfileTabAsq.addEventListener('click', () => selectChildProfileTab('asq'));
elements.childProfileTabHealth.addEventListener('click', () => selectChildProfileTab('health'));
elements.childProfileTabBasic.addEventListener('keydown', handleChildProfileTabKeydown);
elements.childProfileTabAsq.addEventListener('keydown', handleChildProfileTabKeydown);
elements.childProfileTabHealth.addEventListener('keydown', handleChildProfileTabKeydown);
elements.documentIntakeFile.addEventListener('change', updateDocumentIntakeFile);
elements.documentIntakeTarget.addEventListener('change', () => {
  clientState.documentIntakeResult = undefined;
  elements.documentIntakeResult.hidden = true;
  updateDocumentIntakeAvailability();
});
elements.documentIntakeAnalyze.addEventListener('click', () => void handleDocumentIntakeAnalyze());
elements.documentIntakeOpenTarget.addEventListener('click', openDocumentIntakeTarget);
elements.documentIntakeExportFeedback.addEventListener('click', exportDocumentIntakeFeedback);
elements.childProfileForm.addEventListener('submit', handleChildProfileSave);
elements.childProfileConfirmButton.addEventListener(
  'click',
  () => void handleChildProfileConfirm(),
);
elements.childProfileDiscardButton.addEventListener('click', handleChildProfileDiscard);
elements.childProfileDeactivateButton.addEventListener('click', handleChildProfileDeactivate);
elements.childProfileTestButton.addEventListener('click', testConfirmedChildProfile);
elements.childProfileNewStageButton.addEventListener('click', startNewChildProfileStage);
elements.childProfileEditIdentityButton.addEventListener('click', beginChildProfileIdentityEdit);
elements.childProfileSaveIdentityButton.addEventListener(
  'click',
  () => void handleChildProfileIdentitySave(),
);
elements.childProfileCancelIdentityButton.addEventListener('click', cancelChildProfileIdentityEdit);
elements.childProfileReloadButton.addEventListener('click', () => void loadChildProfile(true));
for (const control of [elements.childProfileNickname, elements.childProfileBirthDate]) {
  control.addEventListener('input', () => {
    if (currentChildProfileSource() === null) {
      markChildProfileObservationDirty();
    } else {
      markChildProfileIdentityDirty();
    }
  });
}
for (const control of [
  elements.childProfileObservedAt,
  elements.childProfileInterests,
  elements.childProfileRoutineNotes,
]) {
  control.addEventListener('input', markChildProfileObservationDirty);
}
elements.childProfileBirthDate.addEventListener('input', () => {
  elements.childProfileObservedAt.min = elements.childProfileBirthDate.value;
});
elements.asqReportForm.addEventListener('submit', handleAsqSave);
elements.asqSourceFile.addEventListener('change', updateAsqSelectedFile);
elements.asqOcrButton.addEventListener('click', () => void handleAsqOcr());
elements.asqPreviewCloseButton.addEventListener('click', revokeAsqPreview);
elements.asqNotes.addEventListener('input', updateAsqNotesCount);
for (const control of [
  elements.asqStage,
  elements.asqAssessmentDate,
  elements.asqNotes,
  ...Object.values(asqDomainControls).flatMap(({ score, result }) => [score, result]),
]) {
  control.addEventListener('input', markAsqReviewedFieldChanged);
}
elements.asqReviewedAgainstSource.addEventListener('input', clearAsqRetry);
elements.asqResetButton.addEventListener('click', handleAsqReset);
elements.asqReloadButton.addEventListener('click', () => void loadAsqReports(true));
elements.healthExamForm.addEventListener('submit', handleHealthExamSave);
elements.healthExamSourceFile.addEventListener('change', updateHealthExamSelectedFile);
elements.healthExamAnalyzeButton.addEventListener('click', () => void handleHealthExamAnalyze());
elements.healthExamPreviewCloseButton.addEventListener('click', revokeHealthExamPreview);
elements.healthExamResetButton.addEventListener('click', handleHealthExamReset);
elements.healthExamReloadButton.addEventListener('click', () => void loadHealthExamReports(true));
elements.healthExamReviewedAgainstSource.addEventListener('input', () => {
  clientState.healthExamRetry = undefined;
});
for (const control of Object.values(healthExamControls)) {
  control.addEventListener('input', () => {
    control.classList.remove('is-ocr-suggested');
    control.removeAttribute('data-ocr-suggestion');
    control.removeAttribute('title');
    elements.healthExamReviewedAgainstSource.checked = false;
    clientState.healthExamRetry = undefined;
  });
}
elements.conversationGateAction.addEventListener('click', handleConversationGateAction);
elements.messageForm.addEventListener('submit', handleTurn);
elements.conversationAsqReport.addEventListener('change', handleConversationAsqReportChange);
elements.messageInput.addEventListener('input', updateCharacterCount);
elements.messageInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    elements.messageForm.requestSubmit();
  }
});
elements.newConversationButton.addEventListener('click', startNewConversation);
elements.refreshConversationsButton.addEventListener('click', () => {
  const activeConversationId = clientState.activeConversation?.conversation.conversationId;
  void loadConversations(true, activeConversationId);
});
elements.deleteConversationButton.addEventListener('click', () => void handleConversationDelete());
elements.logoutButton.addEventListener('click', handleLogout);
elements.documentParserSelect.addEventListener('change', handleDocumentParserChoiceChange);
elements.documentParserSaveButton.addEventListener(
  'click',
  () => void handleDocumentParserSelection(),
);
elements.refreshProvidersButton.addEventListener('click', () => void loadProviderSettings(true));
elements.knowledgeForm.addEventListener('submit', (event) => void handleKnowledgeSave(event));
elements.knowledgeEngine.addEventListener('change', handleKnowledgeEngineChange);
elements.knowledgeTestButton.addEventListener('click', () => void handleKnowledgeTest());
elements.knowledgePreviewButton.addEventListener('click', () => void handleKnowledgePreview());
elements.refreshKnowledgeButton.addEventListener('click', () => void loadKnowledgeSettings(true));
globalThis.addEventListener('pagehide', clearAsqTransientBrowserState);
globalThis.addEventListener('pagehide', clearHealthExamTransientBrowserState);
globalThis.addEventListener('pagehide', clearDocumentIntake);

clientState.storageAvailable = storageIsAvailable();
elements.childProfileBirthDate.max = currentUtcDateString();
elements.asqAssessmentDate.max = currentLocalDateString();
elements.healthExamDate.max = currentLocalDateString();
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
