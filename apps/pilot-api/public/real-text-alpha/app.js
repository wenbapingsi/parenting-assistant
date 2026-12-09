'use strict';

const documentRef = globalThis.document;
const SESSION_STORAGE_KEY = 'pa.local-real-text-alpha.session.v1';
const SESSION_STORAGE_PROBE_KEY = 'pa.local-real-text-alpha.storage-probe';
const PROOF_MIN_BYTES = 32;
const PROOF_MAX_BYTES = 2_048;
const TURN_MAX_LENGTH = 16_000;
const TURN_MAX_BODY_BYTES = 17 * 1_024;
const REQUEST_TIMEOUT_MS = 35_000;
const STRUCTURED_REPORT_SAVE_TIMEOUT_MS = 35_000;
const CATALOG_LOOKUP_REQUEST_TIMEOUT_MS = 45_000;
const ADMIN_DEFAULT_ROUTE = 'overview';
const ADMIN_ROUTE_DEFINITIONS = Object.freeze({
  overview: Object.freeze({ path: 'overview', module: 'overview', title: '工作台' }),
  assistant: Object.freeze({ path: 'assistant', module: 'assistant', title: 'AI 助手' }),
  'child/basic': Object.freeze({
    path: 'child/basic',
    module: 'child-profile',
    tab: 'basic',
    title: '宝宝档案 · 基础资料',
  }),
  'child/journal': Object.freeze({
    path: 'child/journal',
    module: 'child-profile',
    tab: 'journal',
    title: '宝宝档案 · 成长日志',
  }),
  'child/asq': Object.freeze({
    path: 'child/asq',
    module: 'child-profile',
    tab: 'asq',
    title: '宝宝档案 · ASQ-3',
  }),
  'child/health': Object.freeze({
    path: 'child/health',
    module: 'child-profile',
    tab: 'health',
    title: '宝宝档案 · 健康体检',
  }),
  'resources/toys': Object.freeze({
    path: 'resources/toys',
    module: 'resources',
    tab: 'toys',
    title: '成长资源 · 玩具库',
  }),
  'resources/books': Object.freeze({
    path: 'resources/books',
    module: 'resources',
    tab: 'books',
    title: '成长资源 · 图书库',
  }),
  knowledge: Object.freeze({ path: 'knowledge', module: 'knowledge', title: '知识资料' }),
  lab: Object.freeze({ path: 'lab', module: 'lab', title: '测试实验室' }),
  settings: Object.freeze({ path: 'settings', module: 'settings', title: '系统设置' }),
});
const ADMIN_ROUTE_ALIASES = Object.freeze({
  dashboard: 'overview',
  child: 'child/basic',
  'child-profile': 'child/basic',
  resources: 'resources/toys',
});
const ADMIN_LEGACY_HASH_ROUTES = Object.freeze({
  '#child-profile-section': 'child/basic',
  '#child-profile-panel-basic': 'child/basic',
  '#child-profile-panel-journal': 'child/journal',
  '#child-profile-panel-asq': 'child/asq',
  '#child-profile-panel-health': 'child/health',
  '#child-profile-panel-resources': 'resources/toys',
  '#resource-library-panel-toys': 'resources/toys',
  '#resource-library-panel-books': 'resources/books',
  '#provider-section': 'settings',
  '#knowledge-section': 'knowledge',
  '#runtime-dependency-section': 'lab',
});
const RESOURCE_PHOTO_REQUEST_TIMEOUT_MS = 150_000;
const RESOURCE_PHOTO_DEFAULT_MAX_IMAGES = 3;
const RESOURCE_PHOTO_DEFAULT_MAX_IMAGE_BYTES = 8 * 1_024 * 1_024;
const RESOURCE_PHOTO_DEFAULT_MAX_TOTAL_BYTES = 16 * 1_024 * 1_024;
const RESOURCE_PHOTO_MIME_TYPES = new Set(['image/jpeg', 'image/png']);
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
const KNOWLEDGE_SOURCE_KEY_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/u;
const KNOWLEDGE_SOURCE_VERSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const KNOWLEDGE_SOURCE_TYPES = new Set([
  'official_standard',
  'clinical_guideline',
  'parenting_method',
  'research_review',
  'other',
]);
const KNOWLEDGE_SOURCE_STATUSES = new Set(['draft', 'published', 'superseded', 'withdrawn']);
const KNOWLEDGE_SOURCE_PUBLISH_STATES = new Set(['publish_pending']);
const KNOWLEDGE_SOURCE_LIVE_SYNC_STATES = new Set([
  'indexed',
  'remote_missing',
  'ambiguous',
  'unavailable',
]);
const KNOWLEDGE_SOURCE_CLEANUP_STATES = new Set([
  'cleanup_pending',
  'cleanup_failed',
  'cleanup_complete',
]);
const KNOWLEDGE_SOURCE_MIME_TYPES = new Set(['application/pdf', 'text/markdown', 'text/plain']);
const KNOWLEDGE_SOURCE_MAX_BYTES = 8 * 1_024 * 1_024;
const KNOWLEDGE_PUBLISH_TIMEOUT_MS = 130_000;
const KNOWLEDGE_MAINTENANCE_TIMEOUT_MS = 130_000;
const KNOWLEDGE_METADATA_TIMEOUT_MS = 155_000;
const KNOWLEDGE_METADATA_MODEL_STATUSES = new Set([
  'applied',
  'not_requested',
  'not_configured',
  'failed',
]);
const QUALITY_DIAGNOSTIC_RUN_LIMIT = 30;
const QUALITY_DIAGNOSTIC_CONTEXT_COUNT_LIMIT = 5;
const QUALITY_DIAGNOSTIC_VERSION_LIMIT = 2_147_483_647;
const QUALITY_DIAGNOSTIC_SERVICE_IDS = new Set(['alpha_web', 'anythingllm', 'docling']);
const QUALITY_DIAGNOSTIC_SERVICE_STATUSES = new Set(['ready', 'unavailable']);
const QUALITY_DIAGNOSTIC_GENERATION_STATUSES = new Set(['configured', 'not_configured']);
const QUALITY_DIAGNOSTIC_DOCUMENT_AVAILABILITIES = new Set(['available', 'unavailable']);
const QUALITY_DIAGNOSTIC_DOCUMENT_RUNTIME_READINESS = new Set([
  'ready',
  'unavailable',
  'not_observed',
  'not_applicable',
]);
const QUALITY_DIAGNOSTIC_KNOWLEDGE_STATUSES = new Set(['configured', 'not_configured']);
const QUALITY_DIAGNOSTIC_REPLY_SOURCES = new Set([
  'legacy_unknown',
  'local_safety',
  'local_policy',
  'provider',
  'provider_fallback',
]);
const QUALITY_DIAGNOSTIC_PROVIDER_PATHS = new Set(['completed', 'failed', 'skipped', 'unknown']);
const QUALITY_DIAGNOSTIC_CONTEXT_STATUSES = new Set([
  'retrieved',
  'no_match',
  'unavailable',
  'not_recorded',
]);
const QUALITY_DIAGNOSTIC_STAGE_IDS = new Set([
  'context_selection',
  'knowledge_retrieval',
  'generation',
  'persistence',
]);
const QUALITY_DIAGNOSTIC_STAGE_STATUSES = new Set([
  'completed',
  'failed',
  'skipped',
  'not_recorded',
]);
const QUALITY_DIAGNOSTIC_OUTCOMES = new Set([
  'running',
  'succeeded',
  'fallback',
  'rejected',
  'failed',
  'cancelled',
]);
const knowledgeEnginePresentations = Object.freeze({
  anythingllm: Object.freeze({
    label: 'AnythingLLM',
    targetLabel: 'Workspace Slug',
    targetPlaceholder: '例如 parenting-standards',
  }),
  ragflow: Object.freeze({
    label: 'RAGFlow',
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
const RESOURCE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const RESOURCE_LIST_LIMIT = 50;
const CHILD_GROWTH_JOURNAL_LIST_LIMIT = 20;
const REVIEW_INBOX_LIST_LIMIT = 50;
const REVIEW_INBOX_SUBJECT_KINDS = new Set([
  'child_profile',
  'asq3_report',
  'health_exam',
  'knowledge_source',
]);
const REVIEW_INBOX_ACTIONS = new Set([
  'confirm_child_profile',
  'review_asq3_report',
  'review_health_exam',
  'publish_knowledge_source',
  'resume_knowledge_publication',
  'retry_knowledge_cleanup',
  'repair_knowledge_index',
]);
const REVIEW_INBOX_REQUIRED_ROLES = new Set(['family_steward', 'system_admin']);
const REVIEW_INBOX_ITEM_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const REVIEW_INBOX_SUBJECT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const RESOURCE_EVENT_MAX_ITEMS = 5_000;
const RESOURCE_SOURCE_NAVIGATION_MAX_PAGES = Math.ceil(
  RESOURCE_EVENT_MAX_ITEMS / RESOURCE_LIST_LIMIT,
);
const CHILD_RESOURCE_CONTEXT_INTENTS = new Set([
  'toy_progress',
  'book_reading',
  'book_comprehension',
  'mixed_progress',
  'toy_inventory',
  'book_inventory',
  'mixed_inventory',
]);
const CHILD_RESOURCE_INVENTORY_INTENTS = new Set([
  'toy_inventory',
  'book_inventory',
  'mixed_inventory',
]);
const CHILD_RESOURCE_CONTEXT_STATUSES = new Set(['retrieved', 'no_match', 'unavailable']);
const CHILD_RESOURCE_CONTEXT_DISCLOSURES = new Set(['provider_context', 'not_disclosed']);
const CHILD_RESOURCE_CONTEXT_SOURCE_LIMIT = 5;
const CHILD_RESOURCE_CONTEXT_EVENT_LIMIT = 5;
const GROWTH_JOURNAL_CONTEXT_STATUSES = new Set(['retrieved', 'no_match', 'unavailable']);
const GROWTH_JOURNAL_CONTEXT_SOURCE_LIMIT = 5;
const TOY_LOOKUP_PROVIDER = 'qwen_web_toy_lookup';
const BOOK_LOOKUP_PROVIDERS = new Set([
  'open_library_book_lookup',
  'google_books_book_lookup',
  'qwen_web_book_enrichment',
]);
const TOY_ABILITY_DOMAINS = new Set([
  'fine_motor',
  'gross_motor_coordination',
  'visual_spatial',
  'cognitive_problem_solving',
  'language_communication',
  'attention_executive_function',
  'social_emotional_cooperation',
  'imagination_creativity',
  'sensory_exploration',
]);
const TOY_ABILITY_EVIDENCE_LEVELS = new Set([
  'professional',
  'manufacturer',
  'general_web',
  'inference_only',
]);
const TOY_EVENT_STAGES = new Set([
  'introduced',
  'exploring',
  'completed_with_support',
  'completed_independently',
  'repeated_independently',
]);
const TOY_PLAY_MODES = new Set(['guided', 'independent', 'shared', 'other']);
const BOOK_GOAL_TYPES = new Set(['reading', 'comprehension']);
const BOOK_READING_MODES = new Set([
  'co_reading',
  'listening',
  'independent_browsing',
  'independent_reading',
  'discussion',
]);
const BOOK_COMPREHENSION_SIGNALS = new Set([
  'recognition',
  'recall',
  'retell',
  'explanation',
  'connection_application',
]);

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
    reason: '当前模型认证失败。',
    retryHint: '请由管理员更新 API Key 或确认模型权限后重新发送。',
  }),
  provider_rate_limited: Object.freeze({
    reason: '当前模型被限流或账户额度不足。',
    retryHint: '请检查额度或稍后重新发送。',
  }),
  provider_timeout: Object.freeze({
    reason: '当前模型响应超时。',
    retryHint: '请稍后重新发送。',
  }),
  provider_configuration_invalid: Object.freeze({
    reason: '当前模型配置无效。',
    retryHint: '请由管理员检查模型设置后重新发送。',
  }),
  provider_request_rejected: Object.freeze({
    reason: '模型供应商拒绝了本次请求。',
    retryHint: '请调整输入或确认模型可用性后重新发送。',
  }),
  provider_response_invalid: Object.freeze({
    reason: '模型返回的内容不符合当前结构要求，因此未被采用。',
    retryHint: '请重新发送，仍失败时可切换模型。',
  }),
  provider_upstream_error: Object.freeze({
    reason: '模型供应商服务异常。',
    retryHint: '请稍后重新发送或切换模型。',
  }),
  intent_mismatch: Object.freeze({
    reason: '模型回复与当前请求不匹配，因此未被采用。',
    retryHint: '请补充更具体的上下文后重新发送。',
  }),
  post_safety_rejected: Object.freeze({
    reason: '模型回复未通过本地输出安全检查，因此未被采用。',
    retryHint: '请调整问题后重新发送。',
  }),
});

const catalogFailurePresentations = Object.freeze({
  catalog_authentication_failed: '联网资料服务认证失败，请管理员检查对应 API Key 后重试。',
  catalog_rate_limited: '联网资料服务请求过多或额度不足，请稍后重试或切换查询服务。',
  catalog_timeout: '联网资料查询超时，当前表单未改变；可以稍后重试。',
  catalog_cancelled: '联网资料查询已取消，当前表单未改变。',
  catalog_configuration_invalid: '联网资料服务配置无效，请管理员检查配置后重试。',
  catalog_response_invalid: '联网资料服务返回了无法采用的候选，当前表单未改变。',
  catalog_upstream_error: '联网资料服务暂时不可用，请稍后重试或切换查询服务。',
});

const genericProviderFallbackPresentation = Object.freeze({
  reason: '当前模型未能生成可采用的回答。',
  retryHint: '请稍后重新发送或切换模型。',
});

const genericStoredProviderFallbackPrefixes = Object.freeze([
  '当前智能回答暂时不可用，已停止本次生成；请稍后重试。',
  '当前无法可靠完成健康相关回答，',
]);

const groundedChildResourceFallbackPrefixes = Object.freeze([
  '家庭记录显示：',
  '已找到已保存的玩具“',
  '已找到已保存的图书《',
  '已找到家庭玩具或图书资料',
]);

const groundedChildResourcePublicFailureCodes = new Set([
  'provider_timeout',
  'provider_response_invalid',
  'provider_upstream_error',
  'intent_mismatch',
]);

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
const asqCorrectionFieldPresentations = Object.freeze({
  ...asqOcrFieldPresentations,
  notes: '报告备注',
});
const ASQ_CORRECTION_FIELD_NAMES = new Set(Object.keys(asqCorrectionFieldPresentations));
const HEALTH_EXAM_CORRECTION_FIELD_NAMES = new Set(HEALTH_EXAM_FIELD_PATHS);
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
  governancePanel: requiredElement('member-governance-panel'),
  governanceStatus: requiredElement('member-governance-status'),
  governanceBody: requiredElement('member-governance-body'),
  governanceReload: requiredElement('member-governance-reload'),
  reviewPanel: requiredElement('private-review-panel'),
  reviewForm: requiredElement('private-review-form'),
  reviewMember: requiredElement('private-review-member'),
  reviewKeyword: requiredElement('private-review-keyword'),
  reviewStatus: requiredElement('private-review-status'),
  reviewResults: requiredElement('private-review-results'),
  reviewDetail: requiredElement('private-review-detail'),
  adminImportAction: requiredElement('admin-import-action'),
  adminPendingCount: requiredElement('admin-pending-count'),
  adminPendingList: requiredElement('admin-pending-list'),
  adminPendingRefresh: requiredElement('admin-pending-refresh'),
  adminPendingStatus: requiredElement('admin-pending-status'),
  adminReviewInbox: requiredElement('admin-review-inbox'),
  asqAccessState: requiredElement('asq-access-state'),
  asqAssessmentDate: requiredElement('asq-assessment-date'),
  asqCorrectionParentButton: requiredElement('asq-correction-parent-button'),
  asqDomains: requiredElement('asq-domains'),
  asqDetectedDocumentType: requiredElement('asq-detected-document-type'),
  asqDocumentParserOutcome: requiredElement('asq-document-parser-outcome'),
  asqFieldMappings: requiredElement('asq-field-mappings'),
  asqFormHelp: requiredElement('asq-form-help'),
  asqFormMode: requiredElement('asq-form-mode'),
  asqFormStatus: requiredElement('asq-form-status'),
  asqFormTitle: requiredElement('asq-form-title'),
  asqImagePreview: requiredElement('asq-source-image-preview'),
  asqImportNote: requiredElement('asq-import-note'),
  asqImportViewTab: requiredElement('asq-import-view-tab'),
  asqLibraryViewTab: requiredElement('asq-library-view-tab'),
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
  asqReportLibrary: requiredElement('asq-report-library'),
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
  asqTrendView: requiredElement('asq-trend-view'),
  characterCount: requiredElement('character-count'),
  chatFeed: requiredElement('chat-feed'),
  childProfileAccessState: requiredElement('child-profile-access-state'),
  childProfileBirthDate: requiredElement('child-profile-birth-date'),
  childProfileBasicEditTab: requiredElement('child-basic-edit-tab'),
  childProfileBasicEditView: requiredElement('child-basic-edit-view'),
  childProfileBasicQueryTab: requiredElement('child-basic-query-tab'),
  childProfileBasicQueryView: requiredElement('child-basic-query-view'),
  childProfileCancelStageButton: requiredElement('child-profile-cancel-stage-button'),
  childProfileCancelIdentityButton: requiredElement('child-profile-cancel-identity-button'),
  childProfileConfirmedSummary: requiredElement('child-profile-confirmed-summary'),
  childProfileConfirmButton: requiredElement('child-profile-confirm-button'),
  childProfileDeactivateButton: requiredElement('child-profile-deactivate-button'),
  childProfileDraftSummary: requiredElement('child-profile-draft-summary'),
  childProfileDiscardButton: requiredElement('child-profile-discard-button'),
  childProfileDraftVersion: requiredElement('child-profile-draft-version'),
  childProfileEditIdentityButton: requiredElement('child-profile-edit-identity-button'),
  childProfileForm: requiredElement('child-profile-form'),
  childProfileFormStatus: requiredElement('child-profile-form-status'),
  childProfileInterests: requiredElement('child-profile-interests'),
  childProfileHistoryList: requiredElement('child-profile-history-list'),
  childProfileIdentityForm: requiredElement('child-profile-identity-form'),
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
  childProfilePanelJournal: requiredElement('child-profile-panel-journal'),
  childProfileJournalCreateTab: requiredElement('child-journal-create-tab'),
  childProfileJournalCreateView: requiredElement('child-journal-create-view'),
  childProfileJournalQueryTab: requiredElement('child-journal-query-tab'),
  childProfileJournalQueryView: requiredElement('child-journal-query-view'),
  childProfileJournalSummary: requiredElement('child-profile-journal-summary'),
  childGrowthJournalDelete: requiredElement('child-growth-journal-delete'),
  childGrowthJournalDetail: requiredElement('child-growth-journal-detail'),
  childGrowthJournalDetailBody: requiredElement('child-growth-journal-detail-body'),
  childGrowthJournalDetailClose: requiredElement('child-growth-journal-detail-close'),
  childGrowthJournalDetailMeta: requiredElement('child-growth-journal-detail-meta'),
  childGrowthJournalEdit: requiredElement('child-growth-journal-edit'),
  childGrowthJournalFilterForm: requiredElement('child-growth-journal-filter-form'),
  childGrowthJournalFilterReset: requiredElement('child-growth-journal-filter-reset'),
  childGrowthJournalFormDescription: requiredElement('child-growth-journal-form-description'),
  childGrowthJournalFormTitle: requiredElement('child-growth-journal-form-title'),
  childGrowthJournalFormVersion: requiredElement('child-growth-journal-form-version'),
  childGrowthJournalFromFilter: requiredElement('child-growth-journal-from-filter'),
  childGrowthJournalLifecycle: requiredElement('child-growth-journal-lifecycle'),
  childGrowthJournalList: requiredElement('child-growth-journal-list'),
  childGrowthJournalLoadMore: requiredElement('child-growth-journal-load-more'),
  childGrowthJournalReload: requiredElement('child-growth-journal-reload'),
  childGrowthJournalStatusFilter: requiredElement('child-growth-journal-status-filter'),
  childGrowthJournalToFilter: requiredElement('child-growth-journal-to-filter'),
  childProfileTabAsq: requiredElement('child-profile-tab-asq'),
  childProfileTabBasic: requiredElement('child-profile-tab-basic'),
  childProfileTabHealth: requiredElement('child-profile-tab-health'),
  childProfileTabJournal: requiredElement('child-profile-tab-journal'),
  childProfileTestButton: requiredElement('child-profile-test-button'),
  connectionState: requiredElement('connection-state'),
  conversationBinding: requiredElement('conversation-binding'),
  conversationResourceTarget: requiredElement('conversation-resource-target'),
  conversationResourceTargetClear: requiredElement('conversation-resource-target-clear'),
  conversationResourceTargetLabel: requiredElement('conversation-resource-target-label'),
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
  healthExamCorrectionParentButton: requiredElement('health-exam-correction-parent-button'),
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
  healthImportNote: requiredElement('health-import-note'),
  healthImportViewTab: requiredElement('health-import-view-tab'),
  healthLibraryViewTab: requiredElement('health-library-view-tab'),
  healthExamPanel: requiredElement('child-profile-panel-health'),
  healthExamParserOutcome: requiredElement('health-exam-parser-outcome'),
  healthExamParserSelect: requiredElement('health-exam-parser-select'),
  healthExamPdfPreview: requiredElement('health-exam-source-pdf-preview'),
  healthExamPreviewCloseButton: requiredElement('health-exam-preview-close-button'),
  healthExamProcessingStatus: requiredElement('health-exam-processing-status'),
  healthExamReloadButton: requiredElement('health-exam-reload-button'),
  healthExamReportCount: requiredElement('health-exam-report-count'),
  healthReportLibrary: requiredElement('health-report-library'),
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
  healthTrendView: requiredElement('health-trend-view'),
  healthExamWeight: requiredElement('health-exam-weight'),
  healthAnswerState: requiredElement('health-answer-state'),
  catalogLookupProviderStatusList: requiredElement('catalog-lookup-provider-status-list'),
  googleBooksConfigForm: requiredElement('google-books-config-form'),
  googleBooksApiKey: requiredElement('google-books-api-key'),
  googleBooksConfigSaveButton: requiredElement('google-books-config-save-button'),
  resourceLibraryPanel: requiredElement('child-profile-panel-resources'),
  resourceLibraryReloadButton: requiredElement('resource-library-reload-button'),
  resourceLibraryState: requiredElement('resource-library-state'),
  resourceLibraryTabBooks: requiredElement('resource-library-tab-books'),
  resourceLibraryTabToys: requiredElement('resource-library-tab-toys'),
  resourceLibraryPanelBooks: requiredElement('resource-library-panel-books'),
  resourceLibraryPanelToys: requiredElement('resource-library-panel-toys'),
  toyLibraryViewTab: requiredElement('toy-library-view-tab'),
  toyImportViewTab: requiredElement('toy-import-view-tab'),
  toyLibraryView: requiredElement('toy-library-view'),
  toyImportView: requiredElement('toy-import-view'),
  bookLibraryViewTab: requiredElement('book-library-view-tab'),
  bookImportViewTab: requiredElement('book-import-view-tab'),
  bookLibraryView: requiredElement('book-library-view'),
  bookImportView: requiredElement('book-import-view'),
  toyPhotoIntake: requiredElement('toy-photo-intake'),
  toyPhotoProvider: requiredElement('toy-photo-provider'),
  toyPhotoInput: requiredElement('toy-photo-input'),
  toyPhotoPreviews: requiredElement('toy-photo-previews'),
  toyPhotoDisclosure: requiredElement('toy-photo-disclosure'),
  toyPhotoAnalyze: requiredElement('toy-photo-analyze'),
  toyPhotoCancel: requiredElement('toy-photo-cancel'),
  toyPhotoStatus: requiredElement('toy-photo-status'),
  toyPhotoResult: requiredElement('toy-photo-result'),
  toyPhotoFields: requiredElement('toy-photo-fields'),
  toyPhotoApply: requiredElement('toy-photo-apply'),
  toyPhotoLookup: requiredElement('toy-photo-lookup'),
  bookPhotoIntake: requiredElement('book-photo-intake'),
  bookPhotoProvider: requiredElement('book-photo-provider'),
  bookPhotoInput: requiredElement('book-photo-input'),
  bookPhotoPreviews: requiredElement('book-photo-previews'),
  bookPhotoDisclosure: requiredElement('book-photo-disclosure'),
  bookPhotoAnalyze: requiredElement('book-photo-analyze'),
  bookPhotoCancel: requiredElement('book-photo-cancel'),
  bookPhotoStatus: requiredElement('book-photo-status'),
  bookPhotoResult: requiredElement('book-photo-result'),
  bookPhotoFields: requiredElement('book-photo-fields'),
  bookPhotoApply: requiredElement('book-photo-apply'),
  bookPhotoLookup: requiredElement('book-photo-lookup'),
  bookPhotoLookupProviderHint: requiredElement('book-photo-lookup-provider-hint'),
  toyLookupForm: requiredElement('toy-lookup-form'),
  toyLookupName: requiredElement('toy-lookup-name'),
  toyLookupBrand: requiredElement('toy-lookup-brand'),
  toyLookupModel: requiredElement('toy-lookup-model'),
  toyLookupBarcode: requiredElement('toy-lookup-barcode'),
  toyLookupButton: requiredElement('toy-lookup-button'),
  toyLookupCancelButton: requiredElement('toy-lookup-cancel-button'),
  toyLookupProvider: requiredElement('toy-lookup-provider'),
  toyLookupStatus: requiredElement('toy-lookup-status'),
  toyLookupCandidates: requiredElement('toy-lookup-candidates'),
  toyForm: requiredElement('toy-form'),
  toyFormTitle: requiredElement('toy-form-title'),
  toyFormVersion: requiredElement('toy-form-version'),
  toyName: requiredElement('toy-name'),
  toyBrand: requiredElement('toy-brand'),
  toySeries: requiredElement('toy-series'),
  toyModel: requiredElement('toy-model'),
  toyBarcode: requiredElement('toy-barcode'),
  toyManufacturer: requiredElement('toy-manufacturer'),
  toyType: requiredElement('toy-type'),
  toyAgeMin: requiredElement('toy-age-min'),
  toyAgeMax: requiredElement('toy-age-max'),
  toyPlaySummary: requiredElement('toy-play-summary'),
  toyMaterialSummary: requiredElement('toy-material-summary'),
  toySafetyNotes: requiredElement('toy-safety-notes'),
  toyImageUrl: requiredElement('toy-image-url'),
  toyAcquiredOn: requiredElement('toy-acquired-on'),
  toyAcquisitionSource: requiredElement('toy-acquisition-source'),
  toyHoldingStatus: requiredElement('toy-holding-status'),
  toyPurchaseChannel: requiredElement('toy-purchase-channel'),
  toyPurchaseAmount: requiredElement('toy-purchase-amount'),
  toyPurchaseCurrency: requiredElement('toy-purchase-currency'),
  toyTags: requiredElement('toy-tags'),
  toyNotes: requiredElement('toy-notes'),
  toyFieldReview: requiredElement('toy-field-review'),
  toyFieldSources: requiredElement('toy-field-sources'),
  toyCandidateConfirmed: requiredElement('toy-candidate-confirmed'),
  toyFormStatus: requiredElement('toy-form-status'),
  toyDuplicateReview: requiredElement('toy-duplicate-review'),
  toyDuplicateList: requiredElement('toy-duplicate-list'),
  toyCreateAnyway: requiredElement('toy-create-anyway'),
  toySaveButton: requiredElement('toy-save-button'),
  toyFormResetButton: requiredElement('toy-form-reset-button'),
  toyArchiveButton: requiredElement('toy-archive-button'),
  toyDeleteButton: requiredElement('toy-delete-button'),
  toyListSearch: requiredElement('toy-list-search'),
  toyListStatus: requiredElement('toy-list-status'),
  toyListHoldingStatus: requiredElement('toy-list-holding-status'),
  toyListCount: requiredElement('toy-list-count'),
  toyList: requiredElement('toy-list'),
  toyDetail: requiredElement('toy-detail'),
  toyDetailSummary: requiredElement('toy-detail-summary'),
  toyAnalyzeButton: requiredElement('toy-analyze-button'),
  toyAbilityForm: requiredElement('toy-ability-form'),
  toyAbilityDomain: requiredElement('toy-ability-domain'),
  toyAbilityMechanism: requiredElement('toy-ability-mechanism'),
  toyAbilitySourceType: requiredElement('toy-ability-source-type'),
  toyAbilitySourceUrl: requiredElement('toy-ability-source-url'),
  toyAbilitySaveButton: requiredElement('toy-ability-save-button'),
  toyAbilityList: requiredElement('toy-ability-list'),
  toyChallengeForm: requiredElement('toy-challenge-form'),
  toyChallengeName: requiredElement('toy-challenge-name'),
  toyChallengeCriteria: requiredElement('toy-challenge-criteria'),
  toyChallengeSaveButton: requiredElement('toy-challenge-save-button'),
  toyChallengeList: requiredElement('toy-challenge-list'),
  toyEventForm: requiredElement('toy-event-form'),
  toyEventDate: requiredElement('toy-event-date'),
  toyEventChallenge: requiredElement('toy-event-challenge'),
  toyEventStage: requiredElement('toy-event-stage'),
  toyEventMode: requiredElement('toy-event-mode'),
  toyEventNotes: requiredElement('toy-event-notes'),
  toyEventSaveButton: requiredElement('toy-event-save-button'),
  toyEventList: requiredElement('toy-event-list'),
  bookLookupForm: requiredElement('book-lookup-form'),
  bookLookupProviderSelect: requiredElement('book-lookup-provider-select'),
  bookLookupIsbn: requiredElement('book-lookup-isbn'),
  bookLookupTitleInput: requiredElement('book-lookup-title-input'),
  bookLookupAuthor: requiredElement('book-lookup-author'),
  bookLookupPublisher: requiredElement('book-lookup-publisher'),
  bookLookupButton: requiredElement('book-lookup-button'),
  bookLookupCancelButton: requiredElement('book-lookup-cancel-button'),
  bookLookupProvider: requiredElement('book-lookup-provider'),
  bookLookupStatus: requiredElement('book-lookup-status'),
  bookLookupCandidates: requiredElement('book-lookup-candidates'),
  bookForm: requiredElement('book-form'),
  bookFormTitle: requiredElement('book-form-title'),
  bookFormVersion: requiredElement('book-form-version'),
  bookTitle: requiredElement('book-title'),
  bookSubtitle: requiredElement('book-subtitle'),
  bookAuthors: requiredElement('book-authors'),
  bookTranslators: requiredElement('book-translators'),
  bookIllustrators: requiredElement('book-illustrators'),
  bookPublisher: requiredElement('book-publisher'),
  bookPublishedOn: requiredElement('book-published-on'),
  bookEdition: requiredElement('book-edition'),
  bookBinding: requiredElement('book-binding'),
  bookIsbn10: requiredElement('book-isbn10'),
  bookIsbn13: requiredElement('book-isbn13'),
  bookLanguage: requiredElement('book-language'),
  bookPageCount: requiredElement('book-page-count'),
  bookSeries: requiredElement('book-series'),
  bookVolume: requiredElement('book-volume'),
  bookType: requiredElement('book-type'),
  bookSubjects: requiredElement('book-subjects'),
  bookAgeMin: requiredElement('book-age-min'),
  bookAgeMax: requiredElement('book-age-max'),
  bookDescription: requiredElement('book-description'),
  bookCoverUrl: requiredElement('book-cover-url'),
  bookAcquiredOn: requiredElement('book-acquired-on'),
  bookAcquisitionSource: requiredElement('book-acquisition-source'),
  bookHoldingStatus: requiredElement('book-holding-status'),
  bookPurchaseChannel: requiredElement('book-purchase-channel'),
  bookPurchaseAmount: requiredElement('book-purchase-amount'),
  bookPurchaseCurrency: requiredElement('book-purchase-currency'),
  bookTags: requiredElement('book-tags'),
  bookNotes: requiredElement('book-notes'),
  bookFieldReview: requiredElement('book-field-review'),
  bookFieldSources: requiredElement('book-field-sources'),
  bookCandidateConfirmed: requiredElement('book-candidate-confirmed'),
  bookFormStatus: requiredElement('book-form-status'),
  bookDuplicateReview: requiredElement('book-duplicate-review'),
  bookDuplicateList: requiredElement('book-duplicate-list'),
  bookCreateAnyway: requiredElement('book-create-anyway'),
  bookSaveButton: requiredElement('book-save-button'),
  bookFormResetButton: requiredElement('book-form-reset-button'),
  bookArchiveButton: requiredElement('book-archive-button'),
  bookDeleteButton: requiredElement('book-delete-button'),
  bookListSearch: requiredElement('book-list-search'),
  bookListStatus: requiredElement('book-list-status'),
  bookListHoldingStatus: requiredElement('book-list-holding-status'),
  bookListCount: requiredElement('book-list-count'),
  bookList: requiredElement('book-list'),
  bookDetail: requiredElement('book-detail'),
  bookDetailSummary: requiredElement('book-detail-summary'),
  bookAnalyzeButton: requiredElement('book-analyze-button'),
  bookGoalForm: requiredElement('book-goal-form'),
  bookGoalType: requiredElement('book-goal-type'),
  bookGoalName: requiredElement('book-goal-name'),
  bookGoalCriteria: requiredElement('book-goal-criteria'),
  bookGoalSaveButton: requiredElement('book-goal-save-button'),
  bookGoalList: requiredElement('book-goal-list'),
  bookEventForm: requiredElement('book-event-form'),
  bookEventDate: requiredElement('book-event-date'),
  bookEventMode: requiredElement('book-event-mode'),
  bookEventGoal: requiredElement('book-event-goal'),
  bookEventStage: requiredElement('book-event-stage'),
  bookSignalRecognition: requiredElement('book-signal-recognition'),
  bookSignalRecall: requiredElement('book-signal-recall'),
  bookSignalRetell: requiredElement('book-signal-retell'),
  bookSignalExplanation: requiredElement('book-signal-explanation'),
  bookSignalApplication: requiredElement('book-signal-application'),
  bookEventNotes: requiredElement('book-event-notes'),
  bookEventSaveButton: requiredElement('book-event-save-button'),
  bookEventList: requiredElement('book-event-list'),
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
  knowledgeSourceApproval: requiredElement('knowledge-source-approval'),
  knowledgeSourceCreateButton: requiredElement('knowledge-source-create-button'),
  knowledgeSourceDocumentNumber: requiredElement('knowledge-source-document-number'),
  knowledgeSourceEffectiveOn: requiredElement('knowledge-source-effective-on'),
  knowledgeSourceFile: requiredElement('knowledge-source-file'),
  knowledgeSourceForm: requiredElement('knowledge-source-form'),
  knowledgeImportViewTab: requiredElement('knowledge-import-view-tab'),
  knowledgeSourceKey: requiredElement('knowledge-source-key'),
  knowledgeSourceList: requiredElement('knowledge-source-list'),
  knowledgeLibraryViewTab: requiredElement('knowledge-library-view-tab'),
  knowledgeSourceModelConsent: requiredElement('knowledge-source-model-consent'),
  knowledgeSourcePublishedOn: requiredElement('knowledge-source-published-on'),
  knowledgeSourcePublisher: requiredElement('knowledge-source-publisher'),
  knowledgeSourceRecognizeButton: requiredElement('knowledge-source-recognize-button'),
  knowledgeSourceResult: requiredElement('knowledge-source-result'),
  knowledgeSources: requiredElement('knowledge-sources'),
  knowledgeSourcesState: requiredElement('knowledge-sources-state'),
  knowledgeSourceTitle: requiredElement('knowledge-source-title'),
  knowledgeSourceType: requiredElement('knowledge-source-type'),
  knowledgeSourceUrl: requiredElement('knowledge-source-url'),
  knowledgeSourceVersion: requiredElement('knowledge-source-version'),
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
  passkeyClaimCode: requiredElement('passkey-claim-code'),
  passkeyClaimForm: requiredElement('passkey-claim-form'),
  passkeyControls: requiredElement('passkey-controls'),
  passkeyLocalhost: requiredElement('passkey-localhost'),
  passkeyLogin: requiredElement('passkey-login'),
  passkeyRegister: requiredElement('passkey-register'),
  passkeyStatus: requiredElement('passkey-status'),
  passkeyRecoveryDialog: requiredElement('passkey-recovery-dialog'),
  passkeyReissue: requiredElement('passkey-reissue'),
  passkeyRebind: requiredElement('passkey-rebind'),
  passkeyRebindForm: requiredElement('passkey-rebind-form'),
  passkeyRebindCode: requiredElement('passkey-rebind-code'),
  passkeyRebindSubmit: requiredElement('passkey-rebind-submit'),
  passkeyRecoveryTitle: requiredElement('passkey-recovery-title'),
  passkeyRecoveryCode: requiredElement('passkey-recovery-code'),
  passkeyRecoveryCopy: requiredElement('passkey-recovery-copy'),
  passkeyRecoveryDone: requiredElement('passkey-recovery-done'),
  passkeyCopyStatus: requiredElement('passkey-copy-status'),
  proofFile: requiredElement('proof-file'),
  proofForm: requiredElement('proof-form'),
  proofLoginDetails: requiredElement('proof-login-details'),
  providerState: requiredElement('provider-state'),
  qualityDiagnosticsSection: requiredElement('quality-diagnostics-section'),
  qualityDiagnosticsState: requiredElement('quality-diagnostics-state'),
  qualityDiagnosticsCheckedAt: requiredElement('quality-diagnostics-checked-at'),
  qualityReadinessGeneration: requiredElement('quality-readiness-generation'),
  qualityReadinessDocument: requiredElement('quality-readiness-document'),
  qualityReadinessKnowledge: requiredElement('quality-readiness-knowledge'),
  qualityReadinessPrivacy: requiredElement('quality-readiness-privacy'),
  qualityRunCount: requiredElement('quality-run-count'),
  qualityRunFacts: requiredElement('quality-run-facts'),
  qualityRunInspector: requiredElement('quality-run-inspector'),
  qualityRunInspectorStatus: requiredElement('quality-run-inspector-status'),
  qualityRunList: requiredElement('quality-run-list'),
  qualityRunOutcome: requiredElement('quality-run-outcome'),
  qualityRunPrivacyNote: requiredElement('quality-run-privacy-note'),
  quickLoginHusband: requiredElement('quick-login-husband'),
  quickLoginHusbandLabel: requiredElement('quick-login-husband-label'),
  quickLoginPanel: requiredElement('quick-login-panel'),
  quickLoginWife: requiredElement('quick-login-wife'),
  quickLoginWifeLabel: requiredElement('quick-login-wife-label'),
  refreshConversationsButton: requiredElement('refresh-conversations-button'),
  refreshKnowledgeButton: requiredElement('refresh-knowledge-button'),
  refreshProvidersButton: requiredElement('refresh-providers-button'),
  refreshQualityDiagnosticsButton: requiredElement('refresh-quality-diagnostics-button'),
  refreshRuntimeDependenciesButton: requiredElement('refresh-runtime-dependencies-button'),
  replyState: requiredElement('reply-state'),
  runtimeDependencyList: requiredElement('runtime-dependency-list'),
  runtimeDependencySection: requiredElement('runtime-dependency-section'),
  runtimeDependencyState: requiredElement('runtime-dependency-state'),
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
  governanceGeneration: 0,
  governanceAdmin: undefined,
  governanceSaving: false,
  adminRoutePath: null,
  authenticated: false,
  activeConversation: null,
  asqBusy: false,
  asqCanConfirm: false,
  asqCanDeactivate: false,
  asqCanDelete: false,
  asqCanEdit: false,
  asqCanReadSource: false,
  asqCanCorrectWithSavedSource: false,
  asqCanCorrectWithNewSource: false,
  asqCanDiscardDraft: false,
  asqCorrectingReport: null,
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
  asqReviewedCorrection: null,
  asqRequestGeneration: 0,
  asqRetry: undefined,
  asqSaveAbortController: undefined,
  asqRecordView: 'library',
  bookBusy: false,
  bookPermissions: null,
  bookDetail: null,
  bookEditing: null,
  bookEventEditing: null,
  bookGoalEditing: null,
  bookLookupAbortController: undefined,
  bookLookupCandidates: Object.freeze([]),
  bookLookupGeneration: 0,
  bookLookupProviderDescriptor: undefined,
  bookLookupProviderId: undefined,
  bookLookupProviderUserSelected: false,
  bookCandidatePrefill: undefined,
  bookSelectedCandidate: undefined,
  bookRequestGeneration: 0,
  books: Object.freeze([]),
  busy: false,
  childProfileBusy: false,
  childProfileCanConfirm: false,
  childProfileCanDeactivateConfirmed: false,
  childProfileCanDiscardDraft: false,
  childProfileCanEditIdentity: false,
  childProfileBasicView: 'query',
  childProfileConflict: false,
  childProfileConfirmed: null,
  childProfileDraft: null,
  childProfileHistory: Object.freeze([]),
  childProfileDirty: false,
  childProfileIdentityBaseline: '',
  childProfileIdentityDirty: false,
  childProfileIdentityEditing: false,
  childProfileJournalView: 'query',
  childProfileLoadState: 'idle',
  childProfileObservationBaseline: '',
  childProfileObservationDirty: false,
  childProfileRequestGeneration: 0,
  childProfileVersion: 0,
  childGrowthJournalConflict: false,
  childGrowthJournalCreateAttempt: undefined,
  childGrowthJournalPermissions: null,
  childGrowthJournalDetail: null,
  childGrowthJournalDetailAbortController: undefined,
  childGrowthJournalDetailGeneration: 0,
  childGrowthJournalDirty: false,
  childGrowthJournalEditing: null,
  childGrowthJournalFilter: Object.freeze({ status: 'active', from: '', to: '' }),
  childGrowthJournalItems: Object.freeze([]),
  childGrowthJournalListAbortController: undefined,
  childGrowthJournalListGeneration: 0,
  childGrowthJournalLoadState: 'idle',
  childGrowthJournalMutationAbortController: undefined,
  childGrowthJournalMutationGeneration: 0,
  childGrowthJournalNextCursor: null,
  childGrowthJournalObservationBaseline: '',
  csrfToken: '',
  conversationDeleteBusy: false,
  conversationBindingVerified: false,
  conversationAsqBindingUnavailable: false,
  conversationDetailBusy: false,
  conversationDetailGeneration: 0,
  conversationListBusy: false,
  conversationListGeneration: 0,
  conversationLoadState: 'idle',
  childResourceTarget: null,
  conversations: Object.freeze([]),
  expiresAt: '',
  feedbackBusyRequestIds: new Set(),
  healthExamAbortController: undefined,
  healthExamBusy: false,
  healthExamCanConfirm: false,
  healthExamCanDeactivate: false,
  healthExamCanDelete: false,
  healthExamCanEdit: false,
  healthExamCanReadSource: false,
  healthExamCanCorrectWithSavedSource: false,
  healthExamCanCorrectWithNewSource: false,
  healthExamCanDiscardDraft: false,
  healthExamCorrectingReport: null,
  healthExamEditingReport: null,
  healthExamLoadState: 'idle',
  healthExamPreviewObjectUrl: undefined,
  healthExamRequestGeneration: 0,
  healthExamSourceFile: undefined,
  healthExamRetainedSourceFile: undefined,
  healthExamReports: Object.freeze([]),
  healthExamReviewedCorrection: null,
  healthExamRetry: undefined,
  healthExamSaveAbortController: undefined,
  healthExamStatus: undefined,
  healthExamStatusGeneration: 0,
  healthExamStatusState: 'idle',
  healthRecordView: 'library',
  healthAnswersEnabled: false,
  knowledgeBusy: false,
  knowledgeCanManage: false,
  knowledgeConfigured: false,
  knowledgeConfiguredEngineId: null,
  knowledgeEngineId: 'anythingllm',
  knowledgeEndpoints: null,
  knowledgeLoadState: 'idle',
  knowledgeRequestGeneration: 0,
  knowledgeSourceBusy: false,
  knowledgeSourceAbortController: undefined,
  knowledgeSourceCanManage: false,
  knowledgeSourceCanCreate: false,
  knowledgeSourceLimited: false,
  knowledgeSourceReadOnly: false,
  knowledgeSourceLoadState: 'idle',
  knowledgeSourcePublishSupported: false,
  knowledgeSourceRequestGeneration: 0,
  knowledgeSourceView: 'library',
  knowledgeSources: Object.freeze([]),
  knowledgeTargetId: null,
  memberLabel: '已登录成员',
  newConversation: false,
  newConversationAsq3Report: null,
  passkeyEnabled: false,
  passkeySession: false,
  passkeyAttempt: undefined,
  proofLoginEnabled: false,
  quickLoginEnabled: false,
  providerBusy: false,
  providerCanManage: false,
  providerLoadState: 'idle',
  providerRequestGeneration: 0,
  providers: Object.freeze([]),
  qualityDiagnosticRunAbortController: undefined,
  qualityDiagnosticRunBusy: false,
  qualityDiagnosticRunGeneration: 0,
  qualityDiagnosticPendingRunId: null,
  qualityDiagnosticRuns: Object.freeze([]),
  qualityDiagnosticSelectedRunId: null,
  qualityDiagnosticSnapshot: undefined,
  qualityDiagnosticSnapshotAbortController: undefined,
  qualityDiagnosticSnapshotBusy: false,
  qualityDiagnosticSnapshotGeneration: 0,
  qualityDiagnosticSnapshotLoadState: 'idle',
  qualityDiagnosticTransientSequence: 0,
  reviewInboxAbortController: undefined,
  reviewInboxIncompleteSources: Object.freeze([]),
  reviewInboxItems: Object.freeze([]),
  reviewInboxLoadingMore: false,
  reviewInboxLoadState: 'idle',
  reviewInboxNextCursor: null,
  reviewInboxReadAbortControllers: new Map(),
  reviewInboxRequestGeneration: 0,
  runtimeDependencyBusy: false,
  runtimeDependencyLoadState: 'idle',
  runtimeEndpoints: null,
  runtimeDependencyRequestGeneration: 0,
  documentParsers: Object.freeze([]),
  documentIntakeAbortController: undefined,
  documentIntakeBusy: false,
  documentIntakeFile: undefined,
  documentIntakeResult: undefined,
  documentIntakeReviewStartedAt: undefined,
  retry: undefined,
  visibleFailedTurn: false,
  catalogLookupCanManage: false,
  catalogLookupProviders: Object.freeze([]),
  catalogLookupStatusGeneration: 0,
  resourcePhotoStatus: undefined,
  resourcePhotoStatusGeneration: 0,
  toyPhotoAbortController: undefined,
  toyPhotoFiles: Object.freeze([]),
  toyPhotoGeneration: 0,
  toyPhotoObjectUrls: Object.freeze([]),
  toyPhotoResult: undefined,
  bookPhotoAbortController: undefined,
  bookPhotoFiles: Object.freeze([]),
  bookPhotoGeneration: 0,
  bookPhotoObjectUrls: Object.freeze([]),
  bookPhotoResult: undefined,
  resourceLibraryActiveTab: 'toys',
  toyResourceView: 'library',
  bookResourceView: 'library',
  resourceCreateAttempts: new Map(),
  selectedProviderId: null,
  selectedDocumentParserId: 'local_pipeline',
  sessionGeneration: 0,
  storageAvailable: false,
  timer: undefined,
  toastTimer: undefined,
  toyAbilityEditing: null,
  toyBusy: false,
  toyChallengeEditing: null,
  toyPermissions: null,
  toyDetail: null,
  toyEditing: null,
  toyEventEditing: null,
  toyLookupAbortController: undefined,
  toyLookupCandidates: Object.freeze([]),
  toyLookupGeneration: 0,
  toyLookupProviderDescriptor: undefined,
  toyLookupProviderId: undefined,
  toyCandidatePrefill: undefined,
  toySelectedCandidate: undefined,
  toyRequestGeneration: 0,
  toys: Object.freeze([]),
  pendingTurn: undefined,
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
    typeof payload.proofLogin !== 'boolean' ||
    (payload.passkeyLogin !== undefined && typeof payload.passkeyLogin !== 'boolean')
  ) {
    return undefined;
  }
  return Object.freeze({
    passkeyLogin: payload.passkeyLogin === true,
    proofLogin: payload.proofLogin,
    quickLogin: payload.quickLogin,
    healthAnswers: payload.healthAnswers,
  });
}

function browserSupportsPasskeys() {
  const credential = globalThis.PublicKeyCredential;
  return (
    globalThis.isSecureContext === true &&
    typeof globalThis.navigator?.credentials?.create === 'function' &&
    typeof globalThis.navigator?.credentials?.get === 'function' &&
    typeof credential?.parseCreationOptionsFromJSON === 'function' &&
    typeof credential?.parseRequestOptionsFromJSON === 'function' &&
    typeof credential?.prototype.toJSON === 'function'
  );
}

function applyLoginOptions({
  quickLogin: quickLoginEnabled,
  healthAnswers: healthAnswersEnabled,
  proofLogin,
  passkeyLogin,
}) {
  const legacyHost = globalThis.location.hostname === '127.0.0.1';
  clientState.passkeyEnabled = passkeyLogin && browserSupportsPasskeys();
  clientState.proofLoginEnabled = legacyHost && proofLogin;
  clientState.quickLoginEnabled = legacyHost && quickLoginEnabled;
  elements.proofLoginDetails.hidden = !clientState.proofLoginEnabled;
  elements.passkeyControls.hidden = !clientState.passkeyEnabled;
  elements.passkeyLocalhost.hidden = !clientState.proofLoginEnabled;
  if (clientState.proofLoginEnabled) elements.passkeyLocalhost.port = globalThis.location.port;
  setText(
    elements.passkeyStatus,
    clientState.proofLoginEnabled
      ? '请在 localhost 入口使用通行密钥。'
      : !passkeyLogin
        ? '服务暂未提供通行密钥登录。'
        : !clientState.passkeyEnabled
          ? '请在支持通行密钥的新版浏览器中打开此 HTTPS 页面。'
          : '已有此域名的通行密钥可直接登录。首次登录使用领取码；更换域名后，请用原恢复码找回账号。',
  );
  clientState.healthAnswersEnabled = healthAnswersEnabled;
  elements.quickLoginPanel.hidden = !clientState.quickLoginEnabled;
  elements.proofLoginDetails.open = clientState.proofLoginEnabled && !clientState.quickLoginEnabled;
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
    applyLoginOptions(options);
  } catch {
    applyLoginOptions({
      quickLogin: false,
      healthAnswers: false,
      passkeyLogin: false,
      proofLogin: false,
    });
    setText(elements.passkeyStatus, '暂时无法获取登录方式，请稍后刷新页面重试。');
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
  try {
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
        throw new AlphaRequestError(0, 'request_timeout', '本地请求在限定时间内没有完成。', true);
      }
      throw new AlphaRequestError(0, 'network_failure', '无法连接本地 Alpha 服务。', true);
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      if (timedOut) {
        throw new AlphaRequestError(0, 'request_timeout', '本地请求在限定时间内没有完成。', true);
      }
      if (externalSignal?.aborted) {
        throw new AlphaRequestError(0, 'network_failure', '本地请求已取消。', true);
      }
      throw new AlphaRequestError(response.status, 'invalid_response', '本地服务返回了无效响应。');
    }

    if (!response.ok) {
      const code = isRecord(payload)
        ? stringValue(payload.code, 'request_failed')
        : 'request_failed';
      const error = new AlphaRequestError(
        response.status,
        code,
        errorMessage(response.status, code),
      );
      if (response.status === 502 && code === 'catalog_response_invalid' && isRecord(payload)) {
        if (
          payload.reason === 'missing_title_source' ||
          payload.reason === 'unparseable_response'
        ) {
          error.catalogReason = payload.reason;
          error.requestId = validRequestIdentifier(payload.requestId);
        }
      }
      throw error;
    }
    if (!isRecord(payload)) {
      throw new AlphaRequestError(response.status, 'invalid_response', '本地服务返回了无效响应。');
    }
    return payload;
  } finally {
    globalThis.clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', abortFromCaller);
  }
}

function errorMessage(status, code) {
  if (code === 'turn_receipt_missing') return '尚未找到已保存的回复。';
  if (code === 'turn_receipt_unavailable') return '暂时无法核实这条回复是否已保存。';
  if (code === 'turn_in_progress') return '这条提问仍在处理，请稍后重试。';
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
  if (code === 'knowledge_source_invalid')
    return '知识资料或版本元数据无效；请检查文件格式、资料标识和版本是否重复。';
  if (code === 'knowledge_source_version_exists')
    return '相同资料标识和版本已经存在；无需重复保存。上传新版时请保留资料标识并填写新的版本号。';
  if (code === 'knowledge_metadata_unavailable')
    return '资料信息识别暂不可用；仍可手工填写后保存草稿。';
  if (code === 'knowledge_metadata_timeout')
    return '资料信息识别超过 125 秒，当前表单未改变；可重试或手工填写。';
  if (code === 'knowledge_source_publish_unavailable')
    return '知识资料发布尚不可用；请先配置并选择 AnythingLLM。';
  if (code === 'knowledge_source_target_invalid')
    return '发布目标不可用；请核对 AnythingLLM Workspace Slug（不是工作区显示名称），保存后先运行合成连接测试。';
  if (code === 'knowledge_source_target_in_use')
    return '已有知识资料绑定了原来的 AnythingLLM 服务地址和工作区。请恢复原地址及工作区后重试。';
  if (code === 'knowledge_source_version_conflict')
    return '这份知识资料已被其他操作更新；请刷新目录后再操作。';
  if (code === 'knowledge_source_action_invalid')
    return '当前资料状态不允许这项操作；请刷新目录后核对。';
  if (code === 'knowledge_source_cleanup_incomplete')
    return '资料已停止用于回答，但 AnythingLLM 外部清理尚未完成；可刷新后重试。';
  if (code === 'knowledge_source_sync_incomplete')
    return '暂时无法确认知识资料的同步状态；请刷新后重试检查或重建索引。';
  if (code === 'knowledge_source_remote_ambiguous')
    return 'AnythingLLM 中的候选不唯一，系统没有猜测或修改任何外部文档。';
  if (code === 'knowledge_source_source_unavailable') return '这份知识资料的本机原件已不可用。';
  if (code === 'review_inbox_unavailable') return '审核收件箱暂时不可用，请稍后刷新重试。';
  if (code === 'asq3_report_capacity_reached')
    return 'ASQ-3 报告最多保留 256 份，请先整理已有报告；放弃草稿或停用报告仍算保留历史，不会释放名额。';
  if (code === 'asq3_report_version_conflict')
    return '这份 ASQ-3 报告已被其他操作更新；当前输入仍保留，请重新载入后核对。';
  if (code === 'asq3_report_binding_unavailable')
    return '这个对话绑定的 ASQ-3 报告已不可用；历史仍可查看，但不能继续发送。';
  if (code === 'health_exam_capacity_reached') return '体检报告最多保留 256 份，请先整理已有记录。';
  if (code === 'health_exam_version_conflict')
    return '这份体检报告已被其他操作更新；当前输入仍保留，请重新载入后核对。';
  if (code === 'report_lineage_conflict')
    return '这条报告修正链已发生变化，或该历史版本必须保留；请重新载入后再操作。';
  if (code === 'toy_version_conflict')
    return '这条玩具记录已被其他操作更新；当前输入仍保留，请重新载入后核对。';
  if (code === 'book_version_conflict')
    return '这条图书记录已被其他操作更新；当前输入仍保留，请重新载入后核对。';
  if (code === 'child_growth_journal_version_conflict')
    return '这条成长日志已被其他操作更新；当前输入仍保留，请重新载入后核对。';
  if (code === 'child_growth_journal_capacity_reached')
    return '成长日志已达到当前本地保留上限；请先归档整理，确认不再需要时再永久删除旧记录。';
  if (code === 'child_growth_journal_unavailable')
    return '成长日志服务暂时不可用；本次操作未保存，请重新载入后重试。';
  if (code === 'resource_capacity_reached')
    return '玩具、图书或成长事件已达到当前本地上限，请先整理现有记录。';
  if (code === 'resource_referenced')
    return '这项目标或挑战已被成长事件引用，不能改写或删除；可以改为停用。';
  if (code === 'child_profile_required') return '保存成长记录前，请先确认宝宝的昵称和出生日期。';
  if (code === 'child_resource_unavailable')
    return '成长资料服务暂时不可用；本次操作未保存，请重新载入后重试。';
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
    value <= currentLocalDateString()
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

function childResourceEventDateLabel(event) {
  const occurredOn = namedValue(event, ['occurredOn', 'eventDate']);
  if (!validChildProfileBirthDate(occurredOn)) return occurredOn || '日期未知';
  const birthDate = clientState.childProfileConfirmed?.profile?.birthDate;
  const ageMonths = childAgeMonthsAt(birthDate, occurredOn);
  return ageMonths === undefined ? occurredOn : `${occurredOn} · ${ageMonths} 月龄`;
}

function refreshResourceEventDateLabels() {
  for (const [events, container] of [
    [clientState.toyDetail?.playEvents, elements.toyEventList],
    [clientState.bookDetail?.readingEvents, elements.bookEventList],
  ]) {
    if (!Array.isArray(events)) continue;
    const labels = container.querySelectorAll('.resource-event-date');
    if (labels.length !== events.length) continue;
    labels.forEach((label, index) => setText(label, childResourceEventDateLabel(events[index])));
  }
}

function childProfileStageLabel(profile, birthDate = profile.birthDate) {
  if (!hasLegacyChildProfileObservation(profile)) return '没有旧版阶段记录';
  const ageMonths = childAgeMonthsAt(birthDate, profile.observedAt);
  return ageMonths === undefined ? profile.observedAt : `${profile.observedAt} · ${ageMonths} 月龄`;
}

function hasLegacyChildProfileObservation(profile) {
  return (
    isRecord(profile) &&
    typeof profile.observedAt === 'string' &&
    Array.isArray(profile.interests) &&
    typeof profile.routineNotes === 'string'
  );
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
  if (
    nickname.length < 1 ||
    utf8ByteLength(nickname) > CHILD_PROFILE_NICKNAME_MAX_BYTES ||
    hasDisallowedProfileControlCharacter(nickname) ||
    !validChildProfileBirthDate(birthDate)
  ) {
    return undefined;
  }
  const observationFields = ['observedAt', 'interests', 'routineNotes'];
  const observationFieldCount = observationFields.filter((field) =>
    Object.hasOwn(value, field),
  ).length;
  if (observationFieldCount === 0) return Object.freeze({ nickname, birthDate });
  if (observationFieldCount !== observationFields.length) return undefined;

  const observedAt = stringValue(value.observedAt);
  const routineNotes = stringValue(value.routineNotes).replaceAll('\r\n', '\n').trim();
  if (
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
    typeof payload.canEditIdentity !== 'boolean' ||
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
    (payload.canDiscardDraft && draft === null) ||
    (confirmed === null && payload.canDeactivateConfirmed)
  ) {
    return undefined;
  }
  return Object.freeze({
    version: payload.version,
    canEdit: payload.canEdit,
    canConfirm: payload.canConfirm,
    canDiscardDraft: payload.canDiscardDraft,
    canEditIdentity: payload.canEditIdentity,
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
    observedAt: currentLocalDateString(),
    interests: Object.freeze([]),
    routineNotes: '',
  });
}

function currentChildProfileSource() {
  return (
    clientState.childProfileDraft?.profile ?? clientState.childProfileConfirmed?.profile ?? null
  );
}

function childProfileIdentity(profile) {
  return profile === null || profile === undefined
    ? null
    : Object.freeze({ nickname: profile.nickname, birthDate: profile.birthDate });
}

function childProfileIdentitySignature(identity) {
  return JSON.stringify([identity?.nickname?.trim() ?? '', identity?.birthDate ?? '']);
}

function childProfileIdentityFormSignature() {
  return childProfileIdentitySignature({
    nickname: elements.childProfileNickname.value,
    birthDate: elements.childProfileBirthDate.value,
  });
}

function childProfileObservationSignature(profile) {
  if (!hasLegacyChildProfileObservation(profile)) return 'identity-only';
  return JSON.stringify([profile.observedAt, profile.interests, profile.routineNotes]);
}

function childProfileObservationFormSignature() {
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
  return childProfileObservationSignature({
    observedAt: elements.childProfileObservedAt.value,
    interests,
    routineNotes,
  });
}

function childProfileDraftKind() {
  const draft = clientState.childProfileDraft?.profile;
  if (draft === undefined) return 'none';
  const confirmed = clientState.childProfileConfirmed?.profile;
  if (confirmed === undefined) return 'initial';
  const identityChanged =
    draft.nickname !== confirmed.nickname || draft.birthDate !== confirmed.birthDate;
  const observationChanged =
    hasLegacyChildProfileObservation(draft) &&
    childProfileObservationSignature(draft) !== childProfileObservationSignature(confirmed);
  if (identityChanged && observationChanged) return 'mixed';
  if (identityChanged) return 'identity';
  if (observationChanged) return 'journal';
  return 'unchanged';
}

function childProfileDraftKindLabel(kind) {
  return (
    {
      initial: '初始资料',
      identity: '基础资料',
      journal: '成长日志',
      mixed: '基础资料与成长日志',
      unchanged: '资料',
    }[kind] ?? '资料'
  );
}

function childProfileIdentityEditingAllowed() {
  return ['none', 'initial', 'identity', 'unchanged'].includes(childProfileDraftKind());
}

function syncChildProfileDirtyState() {
  clientState.childProfileDirty = clientState.childProfileIdentityDirty;
}

function fillChildProfileForm(profile) {
  elements.childProfileNickname.value = profile.nickname;
  elements.childProfileBirthDate.value = profile.birthDate;
  elements.childProfileObservedAt.value = hasLegacyChildProfileObservation(profile)
    ? profile.observedAt
    : currentLocalDateString();
  elements.childProfileObservedAt.min = profile.birthDate;
  elements.childProfileObservedAt.max = currentLocalDateString();
  elements.childProfileInterests.value = hasLegacyChildProfileObservation(profile)
    ? profile.interests.join('\n')
    : '';
  elements.childProfileRoutineNotes.value = hasLegacyChildProfileObservation(profile)
    ? profile.routineNotes
    : '';
  updateChildProfileRoutineCount();
}

function renderChildProfileConfirmed(snapshot) {
  if (snapshot === null) {
    const empty = createElement('div', 'child-profile-empty');
    empty.append(
      createElement('strong', undefined, '还没有已确认资料'),
      createElement('span', undefined, '请主监护人先填写昵称和出生日期，再由一位监护人确认档案。'),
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
  elements.childProfileConfirmedSummary.replaceChildren(meta, facts);
}

function renderChildProfileDraft(snapshot) {
  if (snapshot === null) {
    const empty = createElement('div', 'child-profile-empty child-profile-empty--compact');
    empty.append(
      createElement('strong', undefined, '没有待确认资料'),
      createElement('span', undefined, '新增或修改后，会先在这里显示完整草稿。'),
    );
    elements.childProfileDraftSummary.replaceChildren(empty);
    return;
  }

  const meta = createElement('div', 'child-profile-confirmed__meta');
  meta.append(
    createElement('span', 'child-profile-version is-draft', `待确认 · v${snapshot.version}`),
    createElement('time', undefined, `更新于 ${formatProfileTimestamp(snapshot.updatedAt)}`),
  );
  const facts = createElement('dl', 'child-profile-facts');
  appendChildProfileFact(facts, '昵称', snapshot.profile.nickname);
  appendChildProfileFact(facts, '出生日期', snapshot.profile.birthDate);
  if (hasLegacyChildProfileObservation(snapshot.profile)) {
    appendChildProfileFact(facts, '旧版阶段日期', childProfileStageLabel(snapshot.profile));
    appendChildProfileFact(
      facts,
      '旧版兴趣与偏好',
      snapshot.profile.interests.length === 0 ? '未填写' : snapshot.profile.interests.join('、'),
    );
    appendChildProfileFact(
      facts,
      '旧版作息备注',
      snapshot.profile.routineNotes.length === 0 ? '未填写' : snapshot.profile.routineNotes,
    );
  }
  elements.childProfileDraftSummary.replaceChildren(meta, facts);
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
  if (adjacent === undefined) return '这是当前兼容时间线中最早的阶段记录';
  const changed = [];
  if (current.observedAt !== adjacent.observedAt) changed.push('阶段日期');
  if (current.interests.join('\u0000') !== adjacent.interests.join('\u0000')) changed.push('兴趣');
  if (current.routineNotes !== adjacent.routineNotes) changed.push('作息备注');
  return changed.length === 0
    ? '与相邻阶段记录内容相同'
    : `相较上一条阶段记录变更：${changed.join('、')}`;
}

function childProfileJournalTimeline(history) {
  const byVersion = history
    .filter(
      (entry) =>
        entry.profile !== null &&
        typeof entry.profile === 'object' &&
        typeof entry.profile.observedAt === 'string' &&
        Array.isArray(entry.profile.interests) &&
        typeof entry.profile.routineNotes === 'string',
    )
    .sort((left, right) => right.version - left.version);
  const consecutiveGroups = [];
  for (const entry of byVersion) {
    const signature = childProfileObservationSignature(entry.profile);
    const previous = consecutiveGroups.at(-1);
    if (previous?.signature === signature) previous.entries.push(entry);
    else consecutiveGroups.push({ signature, entries: [entry] });
  }
  const statusPriority = Object.freeze({ confirmed: 3, draft: 2, superseded: 1 });
  return consecutiveGroups
    .map(
      ({ entries }) =>
        [...entries].sort(
          (left, right) =>
            (statusPriority[right.status] ?? 0) - (statusPriority[left.status] ?? 0) ||
            right.version - left.version,
        )[0],
    )
    .sort(
      (left, right) =>
        right.profile.observedAt.localeCompare(left.profile.observedAt) ||
        right.version - left.version,
    );
}

function renderChildProfileHistory(history) {
  const compatibleHistory = history.filter(
    (entry) =>
      entry.status === 'confirmed' ||
      ['replaced_confirmed', 'deactivated_confirmed'].includes(entry.retirementReason),
  );
  const timeline = childProfileJournalTimeline(compatibleHistory);
  if (timeline.length === 0) {
    const empty = createElement('div', 'child-profile-empty child-profile-empty--compact');
    empty.append(createElement('strong', undefined, '没有需要兼容展示的旧版阶段记录'));
    elements.childProfileHistoryList.replaceChildren(empty);
    return;
  }
  const fragment = documentRef.createDocumentFragment();
  const latestHistoricalBirthDate = [...compatibleHistory].sort(
    (left, right) => right.version - left.version,
  )[0]?.profile.birthDate;
  const authoritativeBirthDate =
    clientState.childProfileConfirmed?.profile.birthDate ??
    clientState.childProfileDraft?.profile.birthDate ??
    latestHistoricalBirthDate;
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
    appendChildProfileFact(
      facts,
      '阶段记录',
      childProfileStageLabel(entry.profile, authoritativeBirthDate),
    );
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

function childGrowthJournalRecordFromPayload(value) {
  if (
    !isRecord(value) ||
    resourceIdentifier(value, 'journalId') === undefined ||
    resourceVersion(value) === undefined ||
    resourceStatus(value) === undefined ||
    !isRecord(value.journal) ||
    !validChildProfileBirthDate(value.journal.observedAt) ||
    !Array.isArray(value.journal.interests) ||
    value.journal.interests.length > CHILD_PROFILE_INTEREST_MAX_COUNT ||
    value.journal.interests.some(
      (interest) =>
        typeof interest !== 'string' ||
        interest.length === 0 ||
        utf8ByteLength(interest) > CHILD_PROFILE_INTEREST_MAX_BYTES ||
        hasDisallowedProfileControlCharacter(interest),
    ) ||
    new Set(value.journal.interests).size !== value.journal.interests.length ||
    typeof value.journal.routineNotes !== 'string' ||
    utf8ByteLength(value.journal.routineNotes) > CHILD_PROFILE_ROUTINE_MAX_BYTES ||
    hasDisallowedProfileControlCharacter(value.journal.routineNotes, true) ||
    typeof value.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(value.createdAt)) ||
    typeof value.updatedAt !== 'string' ||
    !Number.isFinite(Date.parse(value.updatedAt)) ||
    (value.archivedAt !== undefined &&
      (typeof value.archivedAt !== 'string' || !Number.isFinite(Date.parse(value.archivedAt))))
  ) {
    return undefined;
  }
  return Object.freeze({
    journalId: value.journalId,
    version: value.version,
    status: value.status,
    journal: Object.freeze({
      observedAt: value.journal.observedAt,
      interests: Object.freeze([...value.journal.interests]),
      routineNotes: value.journal.routineNotes,
    }),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    ...(value.archivedAt === undefined ? {} : { archivedAt: value.archivedAt }),
  });
}

function childGrowthJournalMutationFromPayload(payload) {
  return isRecord(payload) ? childGrowthJournalRecordFromPayload(payload.journal) : undefined;
}

function childGrowthJournalPageFromPayload(payload) {
  if (
    !isRecord(payload) ||
    !Array.isArray(payload.items) ||
    payload.items.length > 50 ||
    (payload.nextCursor !== null &&
      (typeof payload.nextCursor !== 'string' ||
        payload.nextCursor.length === 0 ||
        payload.nextCursor.length > 512))
  ) {
    return undefined;
  }
  const items = payload.items.map(childGrowthJournalRecordFromPayload);
  if (items.some((item) => item === undefined)) return undefined;
  const identifiers = new Set(items.map((item) => item.journalId));
  if (identifiers.size !== items.length) return undefined;
  return Object.freeze({ items: Object.freeze(items), nextCursor: payload.nextCursor });
}

function childGrowthJournalStageLabel(record) {
  const birthDate = clientState.childProfileConfirmed?.profile.birthDate;
  const ageMonths =
    birthDate === undefined ? undefined : childAgeMonthsAt(birthDate, record.journal.observedAt);
  return ageMonths === undefined
    ? record.journal.observedAt
    : `${record.journal.observedAt} · ${ageMonths} 个月`;
}

function childGrowthJournalStatusLabel(status) {
  return status === 'archived' ? '已归档' : '使用中';
}

function renderChildGrowthJournalSummary() {
  const summary = createElement('div', 'child-growth-journal-summary');
  if (clientState.childGrowthJournalLoadState === 'idle') {
    summary.append(
      createElement('strong', undefined, '尚未读取原生成长日志'),
      createElement('span', undefined, '登录后会读取独立保存的成长日志。'),
    );
  } else if (clientState.childGrowthJournalLoadState === 'loading') {
    summary.append(
      createElement('strong', undefined, '正在读取成长日志…'),
      createElement('span', undefined, '当前筛选条件会保持不变。'),
    );
  } else if (clientState.childGrowthJournalLoadState === 'error') {
    summary.append(
      createElement('strong', undefined, '成长日志读取失败'),
      createElement('span', undefined, '请使用“重新载入”重试；旧版兼容记录仍可查看。'),
    );
  } else {
    const statusLabel =
      { active: '使用中', archived: '已归档', all: '全部状态' }[
        clientState.childGrowthJournalFilter.status
      ] ?? '使用中';
    summary.append(
      createElement(
        'strong',
        undefined,
        `已载入 ${clientState.childGrowthJournalItems.length} 条 · ${statusLabel}`,
      ),
      createElement(
        'span',
        undefined,
        clientState.childGrowthJournalNextCursor === null
          ? '已到当前筛选结果末尾。'
          : '还有更多记录，可继续加载。',
      ),
    );
  }
  elements.childProfileJournalSummary.replaceChildren(summary);
}

function renderChildGrowthJournalList() {
  renderChildGrowthJournalSummary();
  const fragment = documentRef.createDocumentFragment();
  if (
    clientState.childGrowthJournalLoadState === 'ready' &&
    clientState.childGrowthJournalItems.length === 0
  ) {
    const empty = createElement('div', 'child-profile-empty child-profile-empty--compact');
    empty.append(
      createElement('strong', undefined, '当前筛选条件下没有成长日志'),
      createElement('span', undefined, '可以调整状态或日期范围，或者新增一条成长日志。'),
    );
    fragment.append(empty);
  } else {
    for (const record of clientState.childGrowthJournalItems) {
      const card = createElement('article', 'child-growth-journal-card');
      const heading = createElement('div', 'child-growth-journal-card__heading');
      const title = createElement('div');
      title.append(
        createElement('strong', undefined, childGrowthJournalStageLabel(record)),
        createElement(
          'span',
          `child-profile-version ${record.status === 'active' ? 'is-confirmed' : ''}`,
          `${childGrowthJournalStatusLabel(record.status)} · v${record.version}`,
        ),
      );
      const open = createElement('button', 'text-button', '查看详情');
      open.type = 'button';
      open.addEventListener('click', () => void loadChildGrowthJournalDetail(record.journalId));
      heading.append(title, open);
      const facts = createElement('dl', 'child-profile-facts');
      appendChildProfileFact(
        facts,
        '兴趣与偏好',
        record.journal.interests.length === 0 ? '未填写' : record.journal.interests.join('、'),
      );
      appendChildProfileFact(
        facts,
        '作息备注',
        record.journal.routineNotes.length === 0 ? '未填写' : record.journal.routineNotes,
      );
      card.append(heading, facts);
      fragment.append(card);
    }
  }
  elements.childGrowthJournalList.replaceChildren(fragment);
  elements.childGrowthJournalLoadMore.hidden =
    clientState.childGrowthJournalNextCursor === null ||
    clientState.childGrowthJournalLoadState !== 'ready';
  updateChildProfileControlAvailability();
}

function renderChildGrowthJournalDetail() {
  const record = clientState.childGrowthJournalDetail;
  elements.childGrowthJournalDetail.hidden = record === null;
  if (record === null) {
    elements.childGrowthJournalDetailBody.replaceChildren();
    setText(elements.childGrowthJournalDetailMeta, '');
    updateChildProfileControlAvailability();
    return;
  }
  setText(
    elements.childGrowthJournalDetailMeta,
    `${childGrowthJournalStatusLabel(record.status)} · v${record.version} · 更新于 ${formatProfileTimestamp(record.updatedAt)}`,
  );
  const facts = createElement('dl', 'child-profile-facts');
  appendChildProfileFact(facts, '记录日期', childGrowthJournalStageLabel(record));
  appendChildProfileFact(
    facts,
    '兴趣与偏好',
    record.journal.interests.length === 0 ? '未填写' : record.journal.interests.join('、'),
  );
  appendChildProfileFact(
    facts,
    '作息备注',
    record.journal.routineNotes.length === 0 ? '未填写' : record.journal.routineNotes,
  );
  elements.childGrowthJournalDetailBody.replaceChildren(facts);
  setText(elements.childGrowthJournalLifecycle, record.status === 'archived' ? '恢复使用' : '归档');
  updateChildProfileControlAvailability();
}

function abortChildGrowthJournalRequests() {
  clientState.childGrowthJournalListAbortController?.abort();
  clientState.childGrowthJournalDetailAbortController?.abort();
  clientState.childGrowthJournalMutationAbortController?.abort();
  clientState.childGrowthJournalListAbortController = undefined;
  clientState.childGrowthJournalDetailAbortController = undefined;
  clientState.childGrowthJournalMutationAbortController = undefined;
  clientState.childGrowthJournalListGeneration += 1;
  clientState.childGrowthJournalDetailGeneration += 1;
  clientState.childGrowthJournalMutationGeneration += 1;
}

function clearChildGrowthJournals() {
  abortChildGrowthJournalRequests();
  clientState.childGrowthJournalConflict = false;
  clientState.childGrowthJournalPermissions = null;
  clientState.childGrowthJournalDetail = null;
  clientState.childGrowthJournalDirty = false;
  clientState.childGrowthJournalEditing = null;
  clientState.childGrowthJournalFilter = Object.freeze({ status: 'active', from: '', to: '' });
  clientState.childGrowthJournalItems = Object.freeze([]);
  clientState.childGrowthJournalLoadState = 'idle';
  clientState.childGrowthJournalNextCursor = null;
  clientState.childGrowthJournalObservationBaseline = '';
  clientState.childGrowthJournalCreateAttempt = undefined;
  elements.childGrowthJournalStatusFilter.value = 'active';
  elements.childGrowthJournalFromFilter.value = '';
  elements.childGrowthJournalToFilter.value = '';
  elements.childGrowthJournalList.setAttribute('aria-busy', 'false');
  renderChildGrowthJournalList();
  renderChildGrowthJournalDetail();
}

function childGrowthJournalFilterFromForm() {
  const status = elements.childGrowthJournalStatusFilter.value;
  const from = elements.childGrowthJournalFromFilter.value;
  const to = elements.childGrowthJournalToFilter.value;
  if (!['active', 'archived', 'all'].includes(status)) {
    return Object.freeze({ error: '请选择有效的成长日志状态。' });
  }
  if (
    (from !== '' && !validChildProfileBirthDate(from)) ||
    (to !== '' && !validChildProfileBirthDate(to))
  ) {
    return Object.freeze({ error: '请选择有效且不晚于今天的日期范围。' });
  }
  if (from !== '' && to !== '' && from > to) {
    return Object.freeze({ error: '开始日期不能晚于结束日期。' });
  }
  return Object.freeze({ filter: Object.freeze({ status, from, to }) });
}

function childGrowthJournalListPath(filter, cursor = null) {
  const query = new globalThis.URLSearchParams({
    status: filter.status,
    limit: String(CHILD_GROWTH_JOURNAL_LIST_LIMIT),
  });
  if (filter.from !== '') query.set('from', filter.from);
  if (filter.to !== '') query.set('to', filter.to);
  if (cursor !== null) query.set('cursor', cursor);
  return `/pilot/v1/child-growth-journals?${query.toString()}`;
}

async function loadChildGrowthJournals({ append = false, announce = false } = {}) {
  if (!clientState.authenticated) return;
  if (append && clientState.childGrowthJournalNextCursor === null) return;
  clientState.childGrowthJournalListAbortController?.abort();
  const controller = new globalThis.AbortController();
  clientState.childGrowthJournalListAbortController = controller;
  const generation = ++clientState.childGrowthJournalListGeneration;
  const filter = clientState.childGrowthJournalFilter;
  const cursor = append ? clientState.childGrowthJournalNextCursor : null;
  if (!append) clientState.childGrowthJournalLoadState = 'loading';
  elements.childGrowthJournalList.setAttribute('aria-busy', 'true');
  renderChildGrowthJournalList();
  try {
    const payload = await requestJson(childGrowthJournalListPath(filter, cursor), {
      method: 'GET',
      signal: controller.signal,
    });
    if (!clientState.authenticated || generation !== clientState.childGrowthJournalListGeneration)
      return;
    const page = childGrowthJournalPageFromPayload(payload);
    if (page === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '成长日志列表响应缺少必要字段。');
    }
    const previous = append ? clientState.childGrowthJournalItems : [];
    const identifiers = new Set(previous.map((record) => record.journalId));
    if (page.items.some((record) => identifiers.has(record.journalId))) {
      throw new AlphaRequestError(500, 'invalid_response', '成长日志分页响应包含重复记录。');
    }
    clientState.childGrowthJournalPermissions = payload.permissions;
    clientState.childGrowthJournalItems = Object.freeze([...previous, ...page.items]);
    clientState.childGrowthJournalNextCursor = page.nextCursor;
    clientState.childGrowthJournalLoadState = 'ready';
    renderChildGrowthJournalList();
    if (announce) showToast(append ? '已加载更多成长日志。' : '成长日志已重新载入。');
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.childGrowthJournalListGeneration)
      return;
    const normalized = normalizeError(error);
    if (normalized.status === 403) {
      clientState.childGrowthJournalPermissions = null;
      updateChildProfileControlAvailability();
    }
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
      return;
    }
    if (!append) clientState.childGrowthJournalLoadState = 'error';
    renderChildGrowthJournalList();
    showToast(`${normalized.publicMessage} 成长日志未改变。`, true);
  } finally {
    if (generation === clientState.childGrowthJournalListGeneration) {
      clientState.childGrowthJournalListAbortController = undefined;
      elements.childGrowthJournalList.setAttribute('aria-busy', 'false');
      updateChildProfileControlAvailability();
    }
  }
}

async function loadChildGrowthJournalDetail(journalId, { edit = false, source = undefined } = {}) {
  if (!clientState.authenticated || !RESOURCE_ID_PATTERN.test(journalId)) return;
  if (
    clientState.childGrowthJournalDirty &&
    clientState.childGrowthJournalEditing?.journalId !== journalId &&
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm('打开其他日志会清除当前尚未保存的成长日志输入。确定继续吗？')
  ) {
    return;
  }
  clientState.childGrowthJournalDetailAbortController?.abort();
  const controller = new globalThis.AbortController();
  clientState.childGrowthJournalDetailAbortController = controller;
  const generation = ++clientState.childGrowthJournalDetailGeneration;
  const sessionGeneration = clientState.sessionGeneration;
  setText(elements.childProfileFormStatus, '正在读取成长日志详情…');
  updateChildProfileControlAvailability();
  try {
    const payload = await requestJson(
      `/pilot/v1/child-growth-journals/${encodeURIComponent(journalId)}`,
      { method: 'GET', signal: controller.signal },
    );
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.childGrowthJournalDetailGeneration
    )
      return;
    const record = childGrowthJournalMutationFromPayload(payload);
    if (record === undefined || record.journalId !== journalId) {
      throw new AlphaRequestError(500, 'invalid_response', '成长日志详情响应缺少必要字段。');
    }
    clientState.childGrowthJournalPermissions = payload.permissions;
    clientState.childGrowthJournalDetail = record;
    clientState.childGrowthJournalConflict = false;
    if (source !== undefined) {
      navigateAdminRoute('child/journal');
      selectChildProfileWorkspaceView('journal', 'query');
    }
    renderChildGrowthJournalDetail();
    if (edit) beginChildGrowthJournalEdit(record);
    if (source !== undefined) {
      elements.childGrowthJournalDetail.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (record.version !== source.version) {
        showToast(
          `已打开当前记录；回答时采用第 ${source.version} 版，现在是第 ${record.version} 版${record.status === 'archived' ? '且已归档' : ''}。`,
        );
      } else if (record.status === 'archived') {
        showToast('已打开本轮参考的成长日志；这条记录现在已归档。');
      } else {
        showToast('已打开本轮参考的成长日志。');
      }
    }
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.childGrowthJournalDetailGeneration
    )
      return;
    const normalized = normalizeError(error);
    if (normalized.status === 403) {
      clientState.childGrowthJournalPermissions = null;
      updateChildProfileControlAvailability();
    }
    if (normalized.status === 401) clearSession(true);
    else if (normalized.status === 404) {
      clientState.childGrowthJournalDetail = null;
      renderChildGrowthJournalDetail();
    }
    showToast(
      source !== undefined && normalized.status === 404
        ? '这条成长日志现已删除或当前账号无法查看；系统不会用其他记录替代。'
        : normalized.publicMessage,
      true,
    );
  } finally {
    if (
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.childGrowthJournalDetailGeneration
    ) {
      clientState.childGrowthJournalDetailAbortController = undefined;
      updateChildProfileControlAvailability();
    }
  }
}

async function openGrowthJournalSource(source) {
  if (!clientState.authenticated) return;
  await loadChildGrowthJournalDetail(source.journalId, { source });
}

function replaceChildGrowthJournalInList(record) {
  const filter = clientState.childGrowthJournalFilter;
  const matches =
    (filter.status === 'all' || filter.status === record.status) &&
    (filter.from === '' || record.journal.observedAt >= filter.from) &&
    (filter.to === '' || record.journal.observedAt <= filter.to);
  clientState.childGrowthJournalItems = Object.freeze(
    clientState.childGrowthJournalItems.flatMap((item) =>
      item.journalId === record.journalId ? (matches ? [record] : []) : [item],
    ),
  );
  renderChildGrowthJournalList();
}

function beginChildGrowthJournalEdit(record) {
  if (
    record.status !== 'active' ||
    clientState.childProfileConfirmed === null ||
    clientState.childGrowthJournalMutationAbortController !== undefined
  ) {
    return;
  }
  if (
    clientState.childGrowthJournalDirty &&
    clientState.childGrowthJournalEditing?.journalId === record.journalId
  ) {
    selectChildProfileWorkspaceView('journal', 'create');
    elements.childProfileObservedAt.focus();
    return;
  }
  clientState.childGrowthJournalEditing = record;
  clientState.childGrowthJournalConflict = false;
  elements.childProfileObservedAt.min = clientState.childProfileConfirmed.profile.birthDate;
  elements.childProfileObservedAt.max = currentLocalDateString();
  elements.childProfileObservedAt.value = record.journal.observedAt;
  elements.childProfileInterests.value = record.journal.interests.join('\n');
  elements.childProfileRoutineNotes.value = record.journal.routineNotes;
  clientState.childGrowthJournalObservationBaseline = childProfileObservationFormSignature();
  clientState.childGrowthJournalDirty = false;
  clientState.childGrowthJournalCreateAttempt = undefined;
  updateChildProfileRoutineCount();
  setText(elements.childGrowthJournalFormTitle, '编辑成长日志');
  setText(elements.childGrowthJournalFormDescription, '修改只作用于这一条日志；基础资料不变。');
  setText(elements.childGrowthJournalFormVersion, `使用中 · v${record.version}`);
  setText(elements.childProfileFormStatus, '正在编辑成长日志；修改后需要保存才会生效。');
  selectChildProfileWorkspaceView('journal', 'create');
  elements.childProfileObservedAt.focus();
}

function childProfileWorkspaceElements(kind) {
  return kind === 'journal'
    ? Object.freeze({
        stateKey: 'childProfileJournalView',
        queryTab: elements.childProfileJournalQueryTab,
        actionTab: elements.childProfileJournalCreateTab,
        queryView: elements.childProfileJournalQueryView,
        actionView: elements.childProfileJournalCreateView,
        actionName: 'create',
      })
    : Object.freeze({
        stateKey: 'childProfileBasicView',
        queryTab: elements.childProfileBasicQueryTab,
        actionTab: elements.childProfileBasicEditTab,
        queryView: elements.childProfileBasicQueryView,
        actionView: elements.childProfileBasicEditView,
        actionName: 'edit',
      });
}

function selectChildProfileWorkspaceView(kind, viewName, focusTab = false) {
  const workspace = childProfileWorkspaceElements(kind);
  const selected = viewName === workspace.actionName ? workspace.actionName : 'query';
  clientState[workspace.stateKey] = selected;
  for (const [tab, active] of [
    [workspace.queryTab, selected === 'query'],
    [workspace.actionTab, selected === workspace.actionName],
  ]) {
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    tab.classList.toggle('is-active', active);
  }
  workspace.queryView.hidden = selected !== 'query';
  workspace.actionView.hidden = selected !== workspace.actionName;
  if (focusTab) {
    (selected === 'query' ? workspace.queryTab : workspace.actionTab).focus();
  }
  updateChildProfileControlAvailability();
}

function activateChildProfileWorkspaceTab(kind, viewName, focusTab = false) {
  if (viewName === 'query') {
    selectChildProfileWorkspaceView(kind, 'query', focusTab);
    return;
  }
  if (kind === 'journal') startNewChildProfileStage(focusTab);
  else beginChildProfileIdentityEdit(focusTab);
}

function handleChildProfileWorkspaceKeydown(event, kind) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const workspace = childProfileWorkspaceElements(kind);
  const actionName = workspace.actionName;
  const selected = event.currentTarget === workspace.actionTab ? actionName : 'query';
  const next =
    event.key === 'Home'
      ? 'query'
      : event.key === 'End'
        ? actionName
        : selected === 'query'
          ? actionName
          : 'query';
  activateChildProfileWorkspaceTab(kind, next, true);
}

function applyChildProfileState(state) {
  clientState.childProfileVersion = state.version;
  clientState.childProfileCanEditIdentity = state.canEditIdentity;
  clientState.childProfileCanConfirm = state.canConfirm;
  clientState.childProfileCanDiscardDraft = state.canDiscardDraft;
  clientState.childProfileCanDeactivateConfirmed = state.canDeactivateConfirmed;
  clientState.childProfileDraft = state.draft;
  clientState.childProfileConfirmed = state.confirmed;
  clientState.childProfileHistory = state.history;
  clientState.childProfileConflict = false;
  clientState.childProfileDirty = false;
  clientState.childProfileIdentityBaseline = '';
  clientState.childProfileIdentityDirty = false;
  clientState.childProfileIdentityEditing = false;
  clientState.childProfileLoadState = 'ready';

  refreshResourceEventDateLabels();
  const formProfile = state.draft?.profile ?? state.confirmed?.profile ?? emptyChildProfile();
  elements.childProfileNickname.value = formProfile.nickname;
  elements.childProfileBirthDate.value = formProfile.birthDate;
  if (
    clientState.childProfileJournalView !== 'create' &&
    !clientState.childGrowthJournalDirty &&
    clientState.childGrowthJournalEditing === null
  ) {
    fillChildProfileForm(formProfile);
  } else {
    elements.childProfileObservedAt.min = formProfile.birthDate;
  }
  clientState.childProfileIdentityBaseline = childProfileIdentitySignature(formProfile);
  renderChildProfileConfirmed(state.confirmed);
  renderChildProfileDraft(state.draft);
  renderChildProfileHistory(state.history);
  renderChildGrowthJournalList();
  renderChildGrowthJournalDetail();
  selectChildProfileWorkspaceView('basic', 'query');
  setText(
    elements.childProfileDraftVersion,
    state.draft === null ? '没有待确认草稿' : `待确认 · v${state.draft.version}`,
  );
  elements.childProfileDraftVersion.className = `child-profile-version${
    state.draft === null ? '' : ' is-draft'
  }`;
  setText(
    elements.childProfileAccessState,
    state.canConfirm ? '可确认档案' : state.canEdit ? '可维护阶段观察' : '当前为只读',
  );
  elements.childProfileAccessState.className = `connection-state${
    state.canEdit || state.canConfirm ? ' is-ready' : ''
  }`;

  if (state.draft !== null) {
    const draftLabel = childProfileDraftKindLabel(childProfileDraftKind());
    setText(
      elements.childProfileFormStatus,
      state.confirmed === null
        ? state.canConfirm
          ? `${draftLabel}草稿已保存。确认后才会进入问答上下文。`
          : `${draftLabel}草稿已保存；请监护人确认。`
        : state.canConfirm
          ? `${draftLabel}草稿 v${state.draft.version} 尚未确认；问答仍使用已确认的 v${state.confirmed.version}。`
          : `${draftLabel}草稿 v${state.draft.version} 尚未确认；请监护人确认。`,
    );
  } else if (state.confirmed !== null) {
    setText(
      elements.childProfileFormStatus,
      `当前 v${state.confirmed.version} 已启用。修改后保存会形成新的待确认草稿。`,
    );
  } else {
    setText(
      elements.childProfileFormStatus,
      state.canEditIdentity
        ? '请填写昵称与出生日期，然后确认档案。'
        : '请主监护人先填写昵称与出生日期。',
    );
  }
  setText(
    elements.childProfilePanelNote,
    state.canConfirm
      ? '确认后，资料会用于后续问答。'
      : state.canEdit
        ? '可维护阶段观察，提交后请监护人确认。'
        : '当前身份只能查看资料状态。',
  );
  renderAdminPendingSummary();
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
  clientState.childProfileCanEditIdentity = false;
  clientState.childProfileConflict = false;
  clientState.childProfileConfirmed = null;
  clientState.childProfileDraft = null;
  clientState.childProfileHistory = Object.freeze([]);
  clientState.childProfileDirty = false;
  clientState.childProfileIdentityBaseline = '';
  clientState.childProfileIdentityDirty = false;
  clientState.childProfileIdentityEditing = false;
  clientState.childProfileBasicView = 'query';
  clientState.childProfileJournalView = 'query';
  clientState.childProfileLoadState = 'idle';
  clientState.childProfileObservationBaseline = '';
  clientState.childProfileObservationDirty = false;
  clientState.childProfileVersion = 0;
  clearChildGrowthJournals();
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
  setText(elements.childProfileConfirmButton, '确认并启用');
  setText(elements.childProfileDiscardButton, '放弃草稿');
  setText(elements.childProfileDeactivateButton, '停用当前资料');
  renderChildProfileUnavailable('尚未读取资料', '登录后会显示当前已确认版本。');
  renderChildProfileDraft(null);
  renderChildProfileHistory([]);
  selectChildProfileWorkspaceView('basic', 'query');
  selectChildProfileWorkspaceView('journal', 'query');
  renderAdminPendingSummary();
  updateChildProfileControlAvailability();
}

function updateChildProfileControlAvailability() {
  const ready =
    clientState.authenticated &&
    clientState.childProfileLoadState === 'ready' &&
    !clientState.childProfileConflict;
  const editingDisabled =
    !ready ||
    !clientState.childProfileCanEditIdentity ||
    clientState.childProfileBusy ||
    clientState.busy;
  const hasProfile = currentChildProfileSource() !== null;
  const identityAllowed = childProfileIdentityEditingAllowed();
  const identityEditing = clientState.childProfileIdentityEditing;
  const journalEditing = clientState.childProfileJournalView === 'create';
  const identityActionDisabled = editingDisabled || !identityAllowed;
  const journalMutationBusy = clientState.childGrowthJournalMutationAbortController !== undefined;
  const journalRecordActionDisabled =
    !clientState.authenticated ||
    clientState.busy ||
    journalMutationBusy ||
    clientState.childGrowthJournalConflict;
  const journalActionDisabled =
    journalRecordActionDisabled ||
    clientState.childGrowthJournalPermissions?.canEdit !== true ||
    clientState.childProfileLoadState !== 'ready' ||
    clientState.childProfileConfirmed === null;

  elements.childProfileNickname.disabled = editingDisabled || !identityAllowed || !identityEditing;
  elements.childProfileBirthDate.disabled = editingDisabled || !identityAllowed || !identityEditing;
  for (const control of [
    elements.childProfileObservedAt,
    elements.childProfileInterests,
    elements.childProfileRoutineNotes,
  ]) {
    control.disabled = journalActionDisabled || !journalEditing;
  }

  elements.childProfileBasicEditTab.disabled = identityActionDisabled;
  elements.childProfileEditIdentityButton.disabled = identityActionDisabled;
  setText(elements.childProfileEditIdentityButton, hasProfile ? '编辑基础资料' : '新增基础资料');
  elements.childProfileSaveIdentityButton.disabled =
    identityActionDisabled || !identityEditing || !clientState.childProfileIdentityDirty;
  elements.childProfileCancelIdentityButton.disabled =
    clientState.childProfileBusy || !identityEditing;

  elements.childProfileJournalCreateTab.disabled = journalActionDisabled;
  elements.childProfileNewStageButton.disabled = journalActionDisabled;
  elements.childProfileSaveButton.disabled =
    journalActionDisabled ||
    !journalEditing ||
    !clientState.childGrowthJournalDirty ||
    clientState.childGrowthJournalConflict;
  elements.childProfileCancelStageButton.disabled = journalMutationBusy || !journalEditing;
  setText(elements.childProfileNewStageButton, '新增成长日志');
  setText(
    elements.childProfileSaveButton,
    clientState.childGrowthJournalEditing === null ? '保存成长日志' : '保存修改',
  );

  const draftKind = childProfileDraftKind();
  const identityBlockedByJournal = !identityAllowed && draftKind !== 'none';
  elements.childProfileBasicEditTab.title =
    !clientState.childProfileCanEditIdentity && ready
      ? '昵称和出生日期由主监护人维护。'
      : identityBlockedByJournal
        ? '请先确认或放弃当前资料草稿，再编辑基础资料。'
        : '';
  elements.childProfileEditIdentityButton.title = elements.childProfileBasicEditTab.title;
  elements.childProfileJournalCreateTab.title =
    clientState.childProfileConfirmed === null ? '请先完成并确认宝宝的基础资料。' : '';
  elements.childProfileNewStageButton.title = elements.childProfileJournalCreateTab.title;

  const detail = clientState.childGrowthJournalDetail;
  elements.childGrowthJournalEdit.disabled =
    detail === null || detail.status !== 'active' || journalActionDisabled;
  elements.childGrowthJournalLifecycle.hidden =
    clientState.childGrowthJournalPermissions?.canArchiveRestore !== true;
  elements.childGrowthJournalLifecycle.disabled =
    detail === null || journalRecordActionDisabled || elements.childGrowthJournalLifecycle.hidden;
  elements.childGrowthJournalDelete.hidden =
    clientState.childGrowthJournalPermissions?.canDelete !== true;
  elements.childGrowthJournalDelete.disabled =
    detail === null || journalRecordActionDisabled || elements.childGrowthJournalDelete.hidden;
  elements.childGrowthJournalDetailClose.disabled = journalMutationBusy;
  elements.childGrowthJournalLoadMore.disabled =
    clientState.childGrowthJournalListAbortController !== undefined;
  elements.childGrowthJournalReload.disabled =
    !clientState.authenticated || clientState.childGrowthJournalListAbortController !== undefined;
  for (const control of [
    elements.childGrowthJournalStatusFilter,
    elements.childGrowthJournalFromFilter,
    elements.childGrowthJournalToFilter,
    elements.childGrowthJournalFilterReset,
  ]) {
    control.disabled =
      !clientState.authenticated || clientState.childGrowthJournalListAbortController !== undefined;
  }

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
  elements.childProfileReloadButton.title = childProfileHasUnsavedBaseInput()
    ? '重新载入会覆盖当前页面尚未保存的基础资料输入。'
    : '';
}

function childProfileHasUnsavedLocalInput() {
  return clientState.childProfileDirty || clientState.childGrowthJournalDirty;
}

function childProfileHasUnsavedBaseInput() {
  return clientState.childProfileDirty;
}

function handleChildProfileBeforeUnload(event) {
  if (!childProfileHasUnsavedLocalInput()) return;
  event.preventDefault();
  event.returnValue = '';
}

async function loadChildProfile(announce = false) {
  if (
    announce &&
    childProfileHasUnsavedBaseInput() &&
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm('重新载入会用服务器版本覆盖当前页面尚未保存的基础资料。确定继续吗？')
  ) {
    return;
  }
  if (!clientState.authenticated || clientState.childProfileBusy) return;
  const generation = ++clientState.childProfileRequestGeneration;
  clientState.childProfileBusy = true;
  clientState.childProfileLoadState = 'loading';
  clientState.childProfileConflict = false;
  elements.childProfileSection.setAttribute('aria-busy', 'true');
  setText(elements.childProfileAccessState, '正在读取资料');
  elements.childProfileAccessState.className = 'connection-state';
  setText(elements.childProfileFormStatus, '正在读取资料草稿与确认版本…');
  renderAdminPendingSummary();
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
    clientState.childProfileCanEditIdentity = false;
    clientState.childProfileCanConfirm = false;
    clientState.childProfileCanDiscardDraft = false;
    clientState.childProfileCanDeactivateConfirmed = false;
    setText(elements.childProfileAccessState, '资料读取失败');
    elements.childProfileAccessState.className = 'connection-state is-error';
    setText(elements.childProfileFormStatus, `${normalized.publicMessage} 请重新载入。`);
    renderChildProfileUnavailable('无法读取已确认资料', normalized.publicMessage);
    renderChildProfileDraft(null);
    clientState.childProfileHistory = Object.freeze([]);
    renderChildProfileHistory([]);
    renderAdminPendingSummary();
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

function startNewChildProfileStage(focusTab = false) {
  if (
    !clientState.authenticated ||
    clientState.childProfileLoadState !== 'ready' ||
    clientState.busy ||
    clientState.childGrowthJournalMutationAbortController !== undefined ||
    clientState.childProfileConfirmed === null
  ) {
    return;
  }
  navigateAdminRoute('child/journal');
  if (clientState.childGrowthJournalDirty) {
    selectChildProfileWorkspaceView('journal', 'create', focusTab);
    if (!focusTab) elements.childProfileObservedAt.focus();
    return;
  }
  const birthDate = clientState.childProfileConfirmed.profile.birthDate;
  clientState.childGrowthJournalEditing = null;
  clientState.childGrowthJournalConflict = false;
  clientState.childGrowthJournalCreateAttempt = undefined;
  elements.childProfileObservedAt.min = birthDate;
  elements.childProfileObservedAt.max = currentLocalDateString();
  elements.childProfileObservedAt.value = currentLocalDateString();
  elements.childProfileInterests.value = '';
  elements.childProfileRoutineNotes.value = '';
  clientState.childGrowthJournalObservationBaseline = childProfileObservationFormSignature();
  clientState.childGrowthJournalDirty = false;
  updateChildProfileRoutineCount();
  setText(elements.childGrowthJournalFormTitle, '新增成长日志');
  setText(
    elements.childGrowthJournalFormDescription,
    '记录一个阶段的兴趣、偏好和作息；每条日志会独立保存。',
  );
  setText(elements.childGrowthJournalFormVersion, '新记录');
  setText(
    elements.childProfileFormStatus,
    '正在新增原生成长日志；保存后立即进入日志列表，不需要资料草稿确认。',
  );
  selectChildProfileWorkspaceView('journal', 'create', focusTab);
  if (!focusTab) elements.childProfileObservedAt.focus();
  showToast('已新建今天的成长日志。');
}

function cancelChildProfileStage() {
  if (
    clientState.childGrowthJournalMutationAbortController !== undefined ||
    clientState.childProfileJournalView !== 'create'
  )
    return;
  clientState.childGrowthJournalEditing = null;
  clientState.childGrowthJournalConflict = false;
  clientState.childGrowthJournalCreateAttempt = undefined;
  clientState.childGrowthJournalDirty = false;
  clientState.childGrowthJournalObservationBaseline = '';
  elements.childProfileObservedAt.value = currentLocalDateString();
  elements.childProfileInterests.value = '';
  elements.childProfileRoutineNotes.value = '';
  updateChildProfileRoutineCount();
  selectChildProfileWorkspaceView('journal', 'query', true);
  setText(elements.childProfileFormStatus, '已取消成长日志编辑；服务器中的资料没有变化。');
}

function beginChildProfileIdentityEdit(focusTab = false) {
  const source = currentChildProfileSource();
  if (
    clientState.childProfileObservationDirty ||
    clientState.childProfileBusy ||
    clientState.busy ||
    !clientState.authenticated ||
    !clientState.childProfileCanEditIdentity ||
    clientState.childProfileLoadState !== 'ready' ||
    !childProfileIdentityEditingAllowed()
  ) {
    return;
  }
  if (clientState.childProfileIdentityEditing) {
    navigateAdminRoute('child/basic');
    selectChildProfileWorkspaceView('basic', 'edit', focusTab);
    if (!focusTab) elements.childProfileNickname.focus();
    return;
  }
  const identity = childProfileIdentity(source) ?? {
    nickname: '',
    birthDate: '',
  };
  elements.childProfileNickname.value = identity.nickname;
  elements.childProfileBirthDate.value = identity.birthDate;
  clientState.childProfileIdentityBaseline = childProfileIdentitySignature(identity);
  clientState.childProfileIdentityEditing = true;
  clientState.childProfileIdentityDirty = false;
  syncChildProfileDirtyState();
  navigateAdminRoute('child/basic');
  selectChildProfileWorkspaceView('basic', 'edit', focusTab);
  setText(
    elements.childProfileFormStatus,
    source === null
      ? '请填写固定的昵称和出生日期；保存后会立即形成待确认草稿，不需要先写成长日志。'
      : '正在单独修改昵称或出生日期；成长日志不会随本次提交改变。',
  );
  updateChildProfileControlAvailability();
  if (!focusTab) elements.childProfileNickname.focus();
}

function cancelChildProfileIdentityEdit() {
  const source = currentChildProfileSource();
  if (clientState.childProfileBusy || !clientState.childProfileIdentityEditing) return;
  const identity = childProfileIdentity(source);
  elements.childProfileNickname.value = identity?.nickname ?? '';
  elements.childProfileBirthDate.value = identity?.birthDate ?? '';
  elements.childProfileObservedAt.min = identity?.birthDate ?? '';
  clientState.childProfileIdentityBaseline = childProfileIdentityFormSignature();
  clientState.childProfileIdentityDirty = false;
  clientState.childProfileIdentityEditing = false;
  syncChildProfileDirtyState();
  selectChildProfileWorkspaceView('basic', 'query', true);
  setText(elements.childProfileFormStatus, '已取消基础资料编辑；成长日志未发生变化。');
  updateChildProfileControlAvailability();
}

async function handleChildProfileIdentitySave(event) {
  event?.preventDefault();
  if (
    !clientState.childProfileIdentityEditing ||
    !clientState.childProfileIdentityDirty ||
    clientState.childProfileBusy ||
    !clientState.authenticated ||
    !clientState.childProfileCanEditIdentity ||
    clientState.childProfileLoadState !== 'ready' ||
    !childProfileIdentityEditingAllowed()
  ) {
    return;
  }
  const formValue = childProfileIdentityFromForm();
  if (formValue.identity === undefined) {
    setText(elements.childProfileFormStatus, formValue.error);
    showToast(formValue.error, true);
    return;
  }

  const currentIdentity = childProfileIdentity(currentChildProfileSource());
  if (
    currentIdentity !== null &&
    currentIdentity !== undefined &&
    childProfileIdentitySignature(formValue.identity) ===
      childProfileIdentitySignature(currentIdentity)
  ) {
    clientState.childProfileIdentityDirty = false;
    clientState.childProfileIdentityBaseline = childProfileIdentitySignature(currentIdentity);
    syncChildProfileDirtyState();
    setText(elements.childProfileFormStatus, '基础资料没有实际变化，无需生成新的草稿版本。');
    updateChildProfileControlAvailability();
    return;
  }

  const generation = ++clientState.childProfileRequestGeneration;
  clientState.childProfileBusy = true;
  elements.childProfileSection.setAttribute('aria-busy', 'true');
  setText(elements.childProfileSaveIdentityButton, '正在保存…');
  setText(
    elements.childProfileFormStatus,
    currentChildProfileSource() === null
      ? '正在加密保存初始基础资料草稿…'
      : '正在单独保存基础资料草稿…',
  );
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
    !clientState.authenticated ||
    clientState.childProfileLoadState !== 'ready' ||
    clientState.childProfileJournalView !== 'create' ||
    !clientState.childGrowthJournalDirty ||
    clientState.childGrowthJournalConflict ||
    clientState.childGrowthJournalMutationAbortController !== undefined
  ) {
    return;
  }
  const confirmedIdentity = childProfileIdentity(
    clientState.childProfileConfirmed?.profile ?? null,
  );
  if (confirmedIdentity === null) {
    const message = '请先完成并确认宝宝的昵称和出生日期。';
    setText(elements.childProfileFormStatus, message);
    showToast(message, true);
    return;
  }
  const formValue = childProfileObservationFromForm(confirmedIdentity.birthDate);
  if (formValue.observation === undefined) {
    setText(elements.childProfileFormStatus, formValue.error);
    showToast(formValue.error, true);
    return;
  }
  const editing = clientState.childGrowthJournalEditing;
  const createSignature = childProfileObservationSignature(formValue.observation);
  const idempotencyKey =
    editing === null
      ? clientState.childGrowthJournalCreateAttempt?.signature === createSignature
        ? clientState.childGrowthJournalCreateAttempt.idempotencyKey
        : randomIdempotencyKey()
      : undefined;
  if (idempotencyKey !== undefined) {
    clientState.childGrowthJournalCreateAttempt = Object.freeze({
      signature: createSignature,
      idempotencyKey,
    });
  }
  const controller = new globalThis.AbortController();
  clientState.childGrowthJournalMutationAbortController = controller;
  const generation = ++clientState.childGrowthJournalMutationGeneration;
  setText(elements.childProfileSaveButton, '正在保存…');
  setText(elements.childProfileFormStatus, '正在加密保存成长日志…');
  updateChildProfileControlAvailability();
  try {
    const path =
      editing === null
        ? '/pilot/v1/child-growth-journals'
        : `/pilot/v1/child-growth-journals/${encodeURIComponent(editing.journalId)}`;
    const payload = await requestJson(path, {
      method: editing === null ? 'POST' : 'PATCH',
      headers: postHeaders(clientState.csrfToken, idempotencyKey),
      body: JSON.stringify(
        editing === null
          ? { idempotencyKey, journal: formValue.observation }
          : { expectedVersion: editing.version, journal: formValue.observation },
      ),
      signal: controller.signal,
    });
    if (
      !clientState.authenticated ||
      generation !== clientState.childGrowthJournalMutationGeneration
    )
      return;
    const record = childGrowthJournalMutationFromPayload(payload);
    if (record === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '保存响应缺少有效成长日志。');
    }
    clientState.childGrowthJournalCreateAttempt = undefined;
    clientState.childGrowthJournalDirty = false;
    clientState.childGrowthJournalEditing = null;
    clientState.childGrowthJournalConflict = false;
    clientState.childGrowthJournalDetail = record;
    selectChildProfileWorkspaceView('journal', 'query');
    renderChildGrowthJournalDetail();
    void loadChildGrowthJournals();
    showToast(editing === null ? '成长日志已保存。' : `成长日志 v${record.version} 已保存。`);
  } catch (error) {
    if (
      !clientState.authenticated ||
      generation !== clientState.childGrowthJournalMutationGeneration
    )
      return;
    const normalized = normalizeError(error);
    const message =
      normalized.status === 403
        ? '当前操作被拒绝，正在重新读取可用权限。'
        : normalized.publicMessage;
    if (normalized.status === 403) refreshDeniedJournalPermissions();
    if (normalized.status === 401) {
      clearSession(true);
      showToast(message, true);
    } else if (normalized.code === 'child_growth_journal_version_conflict') {
      clientState.childGrowthJournalConflict = true;
      setText(
        elements.childProfileFormStatus,
        '这条成长日志已被其他操作更新。当前输入已保留；关闭编辑并重新打开详情后再核对。',
      );
      showToast('成长日志版本有冲突；当前输入已保留。', true);
    } else {
      setText(elements.childProfileFormStatus, `${message} 当前输入仍保留。`);
      showToast(message, true);
    }
  } finally {
    if (generation === clientState.childGrowthJournalMutationGeneration) {
      clientState.childGrowthJournalMutationAbortController = undefined;
      updateChildProfileControlAvailability();
    }
  }
}

function handleChildGrowthJournalFilterSubmit(event) {
  event.preventDefault();
  const result = childGrowthJournalFilterFromForm();
  if (result.filter === undefined) {
    showToast(result.error, true);
    return;
  }
  clientState.childGrowthJournalFilter = result.filter;
  clientState.childGrowthJournalNextCursor = null;
  void loadChildGrowthJournals();
}

function resetChildGrowthJournalFilter() {
  elements.childGrowthJournalStatusFilter.value = 'active';
  elements.childGrowthJournalFromFilter.value = '';
  elements.childGrowthJournalToFilter.value = '';
  clientState.childGrowthJournalFilter = Object.freeze({ status: 'active', from: '', to: '' });
  clientState.childGrowthJournalNextCursor = null;
  void loadChildGrowthJournals();
}

function closeChildGrowthJournalDetail() {
  clientState.childGrowthJournalDetailAbortController?.abort();
  clientState.childGrowthJournalDetailGeneration += 1;
  clientState.childGrowthJournalDetailAbortController = undefined;
  clientState.childGrowthJournalDetail = null;
  if (!clientState.childGrowthJournalDirty) clientState.childGrowthJournalConflict = false;
  renderChildGrowthJournalDetail();
}

function refreshDeniedJournalPermissions() {
  clientState.childGrowthJournalPermissions = null;
  clientState.childGrowthJournalDetailAbortController?.abort();
  clientState.childGrowthJournalDetailGeneration += 1;
  clientState.childGrowthJournalDetailAbortController = undefined;
  void loadChildGrowthJournals();
}

async function mutateChildGrowthJournalLifecycle(action) {
  const record = clientState.childGrowthJournalDetail;
  if (
    record === null ||
    !clientState.authenticated ||
    clientState.childGrowthJournalMutationAbortController !== undefined
  ) {
    return;
  }
  const deleting = action === 'delete';
  if (
    clientState.childGrowthJournalPermissions?.[deleting ? 'canDelete' : 'canArchiveRestore'] !==
    true
  )
    return;
  if (
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm(
      deleting
        ? `确定永久删除 ${record.journal.observedAt} 的成长日志吗？\n\n这会删除该条结构化记录且无法恢复。已经保存到旧会话中的回答和来源说明不会随这条记录自动删除；如需清除，请另行删除对应会话。归档可以保留历史；只有确认不再需要时才永久删除。`
        : action === 'restore'
          ? `确定恢复 ${record.journal.observedAt} 的成长日志吗？`
          : `确定归档 ${record.journal.observedAt} 的成长日志吗？\n\n归档后仍可查询和恢复。`,
    )
  ) {
    return;
  }
  const controller = new globalThis.AbortController();
  clientState.childGrowthJournalMutationAbortController = controller;
  const generation = ++clientState.childGrowthJournalMutationGeneration;
  const base = `/pilot/v1/child-growth-journals/${encodeURIComponent(record.journalId)}`;
  setText(
    elements.childProfileFormStatus,
    deleting
      ? '正在永久删除成长日志…'
      : action === 'restore'
        ? '正在恢复成长日志…'
        : '正在归档成长日志…',
  );
  updateChildProfileControlAvailability();
  try {
    const payload = await requestJson(deleting ? base : `${base}/${action}`, {
      method: deleting ? 'DELETE' : 'POST',
      headers: postHeaders(clientState.csrfToken, undefined),
      body: JSON.stringify(
        deleting
          ? { expectedVersion: record.version, confirmPermanentDeletion: true }
          : { expectedVersion: record.version },
      ),
      signal: controller.signal,
    });
    if (
      !clientState.authenticated ||
      generation !== clientState.childGrowthJournalMutationGeneration
    )
      return;
    if (deleting) {
      if (!isRecord(payload) || payload.deleted !== true) {
        throw new AlphaRequestError(500, 'invalid_response', '删除响应缺少必要字段。');
      }
      clientState.childGrowthJournalDetail = null;
      clientState.childGrowthJournalItems = Object.freeze(
        clientState.childGrowthJournalItems.filter((item) => item.journalId !== record.journalId),
      );
      renderChildGrowthJournalDetail();
      renderChildGrowthJournalList();
      showToast('成长日志已永久删除，无法恢复；旧会话中的回答和来源说明不会自动删除。');
    } else {
      const updated = childGrowthJournalMutationFromPayload(payload);
      if (updated === undefined) {
        throw new AlphaRequestError(500, 'invalid_response', '成长日志操作响应缺少必要字段。');
      }
      clientState.childGrowthJournalDetail = updated;
      replaceChildGrowthJournalInList(updated);
      renderChildGrowthJournalDetail();
      showToast(action === 'restore' ? '成长日志已恢复使用。' : '成长日志已归档。');
    }
    void loadChildGrowthJournals();
  } catch (error) {
    if (
      !clientState.authenticated ||
      generation !== clientState.childGrowthJournalMutationGeneration
    )
      return;
    const normalized = normalizeError(error);
    const message =
      normalized.status === 403
        ? '当前操作被拒绝，正在重新读取可用权限。'
        : normalized.publicMessage;
    if (normalized.status === 403) refreshDeniedJournalPermissions();
    if (normalized.status === 401) {
      clearSession(true);
      showToast(message, true);
    } else if (normalized.code === 'child_growth_journal_version_conflict') {
      clientState.childGrowthJournalConflict = true;
      setText(
        elements.childProfileFormStatus,
        '这条成长日志已被其他操作更新。请重新打开详情后再归档、恢复或删除。',
      );
      showToast('成长日志版本有冲突，请重新载入。', true);
    } else {
      setText(elements.childProfileFormStatus, message);
      showToast(message, true);
    }
  } finally {
    if (generation === clientState.childGrowthJournalMutationGeneration) {
      clientState.childGrowthJournalMutationAbortController = undefined;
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
      setText(elements.childProfileConfirmButton, '确认并启用');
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
      `确定放弃当前待确认草稿吗？\n\n已确认资料不会改变，后续问答仍会使用当前已启用版本。${
        clientState.childProfileDirty ? '\n\n当前页面尚未保存的输入也会被清除。' : ''
      }`,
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
      `确定停用当前已确认资料吗？\n\n停用成功后，新请求不再注入这份结构化资料；版本历史和已有对话都会保留。要干净验证停用效果，请开始新对话。${
        childProfileHasUnsavedLocalInput()
          ? '\n\n当前页面尚未保存或仅暂存于内存的输入也会被清除。'
          : ''
      }`,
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
  navigateAdminRoute('assistant');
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
  clientState.childProfileIdentityDirty =
    childProfileIdentityFormSignature() !== clientState.childProfileIdentityBaseline;
  syncChildProfileDirtyState();
  setText(
    elements.childProfileFormStatus,
    clientState.childProfileIdentityDirty
      ? '基础资料有尚未保存的修改；阶段记录不会随本次提交改变。'
      : '基础资料与开始编辑时一致，没有需要保存的修改。',
  );
  updateChildProfileControlAvailability();
}

function markChildProfileObservationDirty() {
  updateChildProfileRoutineCount();
  if (
    !clientState.authenticated ||
    clientState.childProfileLoadState !== 'ready' ||
    clientState.childGrowthJournalMutationAbortController !== undefined ||
    clientState.childProfileJournalView !== 'create'
  ) {
    return;
  }
  clientState.childGrowthJournalDirty =
    childProfileObservationFormSignature() !== clientState.childGrowthJournalObservationBaseline;
  if (
    clientState.childGrowthJournalCreateAttempt !== undefined &&
    clientState.childGrowthJournalCreateAttempt.signature !== childProfileObservationFormSignature()
  ) {
    clientState.childGrowthJournalCreateAttempt = undefined;
  }
  setText(
    elements.childProfileFormStatus,
    !clientState.childGrowthJournalDirty
      ? '成长日志与开始编辑时一致，没有需要保存的修改。'
      : clientState.childGrowthJournalEditing === null
        ? '新成长日志尚未保存；昵称和出生日期不会随本次提交改变。'
        : '这条成长日志有尚未保存的修改；昵称和出生日期不会随本次提交改变。',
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

function adminRouteTokens(value) {
  return String(value ?? '')
    .trim()
    .split(/[\s|,]+/u)
    .filter(Boolean);
}

function canonicalAdminRoutePath(value) {
  if (typeof value !== 'string') return undefined;
  const raw = value.trim();
  if (raw.length === 0 || raw === '#') return undefined;
  const legacyPath = ADMIN_LEGACY_HASH_ROUTES[raw];
  if (legacyPath !== undefined) return legacyPath;
  let path = raw;
  const hashIndex = path.indexOf('#');
  if (hashIndex >= 0) path = path.slice(hashIndex + 1);
  if (path.startsWith('/')) path = path.slice(1);
  path = path.split(/[?&]/u, 1)[0]?.replace(/\/+$/u, '') ?? '';
  try {
    path = decodeURIComponent(path);
  } catch {
    return undefined;
  }
  path = ADMIN_ROUTE_ALIASES[path] ?? path;
  return ADMIN_ROUTE_DEFINITIONS[path] === undefined ? undefined : path;
}

function parseAdminRoute(value = globalThis.location?.hash ?? '') {
  const raw = typeof value === 'string' ? value.trim() : '';
  const legacyTargetId = ADMIN_LEGACY_HASH_ROUTES[raw] === undefined ? null : raw.slice(1);
  const recognizedPath = canonicalAdminRoutePath(raw);
  const path = recognizedPath ?? ADMIN_DEFAULT_ROUTE;
  const definition = ADMIN_ROUTE_DEFINITIONS[path];
  return Object.freeze({
    ...definition,
    hash: `#/${definition.path}`,
    recognized: recognizedPath !== undefined,
    legacyTargetId,
  });
}

function setAdminNavigationOpen(open) {
  const sidebar = globalThis.document.getElementById('admin-sidebar');
  const toggle = globalThis.document.getElementById('admin-nav-toggle');
  const compact = globalThis.matchMedia?.('(max-width: 1180px)').matches === true;
  const expanded = compact && open;
  sidebar?.classList.toggle('is-open', expanded);
  sidebar?.toggleAttribute('inert', compact && !expanded);
  if (sidebar !== null) {
    if (compact) sidebar.setAttribute('aria-hidden', String(!expanded));
    else sidebar.removeAttribute('aria-hidden');
  }
  toggle?.setAttribute('aria-expanded', String(expanded));
  toggle?.setAttribute('aria-label', expanded ? '关闭主导航' : '打开主导航');
  globalThis.document.body.classList.toggle('admin-navigation-open', expanded);
  if (
    compact &&
    !expanded &&
    sidebar?.contains(globalThis.document.activeElement) === true &&
    typeof toggle?.focus === 'function'
  ) {
    toggle.focus();
  }
}

function updateAdminMemberSummary(memberLabel) {
  const avatar = globalThis.document.getElementById('admin-member-avatar');
  const label = globalThis.document.getElementById('admin-member-label');
  const authenticated = typeof memberLabel === 'string' && memberLabel.length > 0;
  if (avatar !== null) setText(avatar, authenticated ? memberLabel.slice(0, 1) : '员');
  if (label !== null) setText(label, authenticated ? memberLabel : '登录账号');
}

function reviewInboxItemFromPayload(value) {
  if (!isRecord(value)) return undefined;
  const itemId = stringValue(value.itemId);
  const subjectKind = stringValue(value.subjectKind);
  const subjectId = stringValue(value.subjectId);
  const action = stringValue(value.action);
  const requiredRole = stringValue(value.requiredRole);
  const status = stringValue(value.status);
  const createdAt = stringValue(value.createdAt);
  const updatedAt = stringValue(value.updatedAt);
  const actionMatchesSubject =
    (subjectKind === 'child_profile' && action === 'confirm_child_profile') ||
    (subjectKind === 'asq3_report' && action === 'review_asq3_report') ||
    (subjectKind === 'health_exam' && action === 'review_health_exam') ||
    (subjectKind === 'knowledge_source' &&
      [
        'publish_knowledge_source',
        'resume_knowledge_publication',
        'retry_knowledge_cleanup',
        'repair_knowledge_index',
      ].includes(action));
  const roleMatchesAction =
    (requiredRole === 'family_steward' && subjectKind !== 'knowledge_source') ||
    (requiredRole === 'system_admin' && subjectKind === 'knowledge_source');
  if (
    !REVIEW_INBOX_ITEM_ID_PATTERN.test(itemId) ||
    !REVIEW_INBOX_SUBJECT_ID_PATTERN.test(subjectId) ||
    !Number.isSafeInteger(value.subjectVersion) ||
    value.subjectVersion < 1 ||
    value.subjectVersion > 2_147_483_647 ||
    !REVIEW_INBOX_SUBJECT_KINDS.has(subjectKind) ||
    !REVIEW_INBOX_ACTIONS.has(action) ||
    !actionMatchesSubject ||
    !REVIEW_INBOX_REQUIRED_ROLES.has(requiredRole) ||
    !roleMatchesAction ||
    status !== 'open' ||
    typeof value.read !== 'boolean' ||
    typeof value.canAct !== 'boolean' ||
    createdAt.length > 64 ||
    updatedAt.length > 64 ||
    !Number.isFinite(Date.parse(createdAt)) ||
    !Number.isFinite(Date.parse(updatedAt)) ||
    Date.parse(updatedAt) < Date.parse(createdAt)
  ) {
    return undefined;
  }
  return Object.freeze({
    itemId,
    subjectKind,
    subjectId,
    subjectVersion: value.subjectVersion,
    action,
    requiredRole,
    status,
    read: value.read,
    canAct: value.canAct,
    createdAt,
    updatedAt,
  });
}

function reviewInboxCollectionFromPayload(payload) {
  if (
    !isRecord(payload) ||
    !Array.isArray(payload.items) ||
    payload.items.length > REVIEW_INBOX_LIST_LIMIT ||
    !Array.isArray(payload.incompleteSources) ||
    payload.incompleteSources.length > REVIEW_INBOX_SUBJECT_KINDS.size
  ) {
    return undefined;
  }
  const items = payload.items.map(reviewInboxItemFromPayload);
  if (items.some((item) => item === undefined)) return undefined;
  const itemIds = new Set(items.map(({ itemId }) => itemId));
  if (itemIds.size !== items.length) return undefined;
  const incompleteSources = payload.incompleteSources.map((source) => stringValue(source));
  if (
    incompleteSources.some((source) => !REVIEW_INBOX_SUBJECT_KINDS.has(source)) ||
    new Set(incompleteSources).size !== incompleteSources.length
  ) {
    return undefined;
  }
  const nextCursor = payload.nextCursor;
  if (
    nextCursor !== undefined &&
    (typeof nextCursor !== 'string' || nextCursor.length < 1 || nextCursor.length > 512)
  ) {
    return undefined;
  }
  return Object.freeze({
    items: Object.freeze(items),
    incompleteSources: Object.freeze(incompleteSources),
    nextCursor: typeof nextCursor === 'string' ? nextCursor : null,
  });
}

function reviewInboxIncompleteSourcesAfterPage(current, incoming, append) {
  if (!append) return incoming;
  return Object.freeze(
    [...REVIEW_INBOX_SUBJECT_KINDS].filter(
      (source) => current.includes(source) || incoming.includes(source),
    ),
  );
}

function reviewInboxSubjectLabel(subjectKind) {
  if (subjectKind === 'child_profile') return '宝宝基础资料';
  if (subjectKind === 'asq3_report') return 'ASQ-3 报告';
  if (subjectKind === 'health_exam') return '健康体检';
  return '知识资料';
}

function reviewInboxActionLabel(action) {
  if (action === 'confirm_child_profile') return '确认基础资料';
  if (action === 'review_asq3_report') return '审核 ASQ-3';
  if (action === 'review_health_exam') return '审核体检';
  if (action === 'publish_knowledge_source') return '审核发布';
  if (action === 'resume_knowledge_publication') return '恢复发布';
  if (action === 'retry_knowledge_cleanup') return '重试外部清理';
  return '修复知识索引';
}

function reviewInboxActionDetail(action, requiredRole, canAct) {
  let detail = '检查并处理这项审核事项';
  if (action === 'confirm_child_profile') detail = '核对并确认宝宝基础资料草稿';
  else if (action === 'review_asq3_report') detail = '核对结构化结果并确认 ASQ-3 报告';
  else if (action === 'review_health_exam') detail = '核对结构化结果并确认体检报告';
  else if (action === 'publish_knowledge_source') detail = '审核知识资料并决定是否发布';
  else if (action === 'resume_knowledge_publication') detail = '检查中断状态并恢复同一次发布';
  else if (action === 'retry_knowledge_cleanup') detail = '检查外部状态并重试清理';
  else if (action === 'repair_knowledge_index') detail = '检查远端状态并修复知识索引';
  if (canAct) return `${detail}；当前账号可以处理`;
  if (requiredRole === 'family_steward') return `${detail}；需要监护人处理`;
  return `${detail}；当前仅可查看。系统管理员可在可写目录中处理。`;
}

function reviewInboxRoute(item) {
  if (item.action === 'confirm_child_profile' || item.subjectKind === 'child_profile') {
    return 'child/basic';
  }
  if (item.action === 'review_asq3_report' || item.subjectKind === 'asq3_report') {
    return 'child/asq';
  }
  if (item.action === 'review_health_exam' || item.subjectKind === 'health_exam') {
    return 'child/health';
  }
  return 'knowledge';
}

function reviewInboxTimestamp(value) {
  return new Date(value).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function reviewInboxItemElement(item) {
  const article = createElement(
    'article',
    `admin-pending__item admin-review-inbox__item${item.read ? ' is-read' : ' is-unread'}`,
  );
  article.dataset.reviewInboxItemId = item.itemId;
  const copy = createElement('div', 'admin-review-inbox__copy');
  const heading = createElement('div', 'admin-review-inbox__item-heading');
  heading.append(
    createElement('strong', undefined, reviewInboxActionLabel(item.action)),
    createElement(
      'span',
      `admin-review-inbox__read-state${item.read ? '' : ' is-unread'}`,
      item.read ? '已读' : '未读',
    ),
  );
  copy.append(heading);
  copy.append(
    createElement(
      'small',
      undefined,
      reviewInboxActionDetail(item.action, item.requiredRole, item.canAct),
    ),
  );
  const meta = createElement('span', 'admin-review-inbox__meta');
  const updatedTime = createElement('time', undefined, reviewInboxTimestamp(item.updatedAt));
  updatedTime.dateTime = item.updatedAt;
  meta.append(
    createElement('span', undefined, reviewInboxSubjectLabel(item.subjectKind)),
    createElement('span', undefined, reviewInboxActionLabel(item.action)),
    updatedTime,
  );
  copy.append(meta);

  const actions = createElement('div', 'admin-review-inbox__actions');
  if (!item.read) {
    const readButton = createElement('button', 'text-button', '标记已读');
    readButton.type = 'button';
    readButton.disabled =
      clientState.reviewInboxAbortController !== undefined ||
      clientState.reviewInboxReadAbortControllers.has(item.itemId);
    readButton.setAttribute('aria-label', `将“${reviewInboxActionLabel(item.action)}”标记为已读`);
    readButton.addEventListener('click', () => void markReviewInboxItemRead(item.itemId));
    actions.append(readButton);
  }
  const route = reviewInboxRoute(item);
  const link = createElement('a', 'secondary-button', item.canAct ? '去处理' : '查看');
  link.href = `#/${route}`;
  link.dataset.adminRoute = route;
  link.dataset.reviewInboxRefresh = 'true';
  actions.append(link);
  article.append(copy, actions);
  return article;
}

function renderAdminPendingSummary() {
  const state = clientState.reviewInboxLoadState;
  const loading = state === 'loading';
  const loadingMore = clientState.reviewInboxLoadingMore;
  const markingRead = clientState.reviewInboxReadAbortControllers.size > 0;
  elements.adminReviewInbox.setAttribute(
    'aria-busy',
    String(loading || loadingMore || markingRead),
  );
  elements.adminPendingRefresh.disabled =
    !clientState.authenticated || loading || loadingMore || markingRead;
  setText(elements.adminPendingRefresh, loading ? '正在刷新…' : '刷新');

  if (!clientState.authenticated) {
    setText(elements.adminPendingCount, '尚未读取');
    setText(elements.adminPendingStatus, '登录后读取需要关注的审核事项。');
    elements.adminPendingList.replaceChildren(
      createElement('p', undefined, '这里会显示服务端生成的资料审核、发布恢复和外部清理事项。'),
    );
    return;
  }
  if (state === 'idle' || loading) {
    setText(elements.adminPendingCount, loading ? '读取中' : '尚未读取');
    setText(
      elements.adminPendingStatus,
      loading ? '正在读取服务端审核收件箱，请稍候。' : '尚未读取审核收件箱。',
    );
    elements.adminPendingList.replaceChildren(
      createElement('p', 'admin-pending__empty is-loading', '正在读取审核事项…'),
    );
    return;
  }
  if (state === 'error') {
    setText(elements.adminPendingCount, '读取失败');
    setText(
      elements.adminPendingStatus,
      '审核收件箱读取失败；当前数量未知，不能把失败结果视为 0。',
    );
    elements.adminPendingList.replaceChildren(
      createElement('p', 'admin-pending__empty is-error', '暂时无法读取审核事项，请刷新重试。'),
    );
    return;
  }

  const items = clientState.reviewInboxItems;
  const incompleteSources = clientState.reviewInboxIncompleteSources;
  const incomplete = incompleteSources.length > 0;
  const hasMore = clientState.reviewInboxNextCursor !== null;
  const unreadCount = items.filter(({ read }) => !read).length;
  setText(
    elements.adminPendingCount,
    incomplete
      ? items.length > 0
        ? `已列 ${items.length} 项`
        : '状态未完整'
      : hasMore
        ? `已加载 ${items.length} 项`
        : `${items.length} 项`,
  );
  setText(
    elements.adminPendingStatus,
    incomplete
      ? `部分来源未完整：${incompleteSources.map(reviewInboxSubjectLabel).join('、')}。当前列表不是完整最新状态，缺失来源不按 0 计算；标记已读不代表事项已处理。`
      : items.length === 0
        ? '服务端审核收件箱已读取，当前没有待处理事项。'
        : hasMore
          ? `服务端审核收件箱已读取，当前已加载 ${items.length} 项，其中 ${unreadCount} 项未读，后面还有更多事项；标记已读不代表事项已处理。`
          : `服务端审核收件箱已读取，共 ${items.length} 项，其中 ${unreadCount} 项未读；标记已读不代表事项已处理。`,
  );

  const content = [];
  if (incomplete) {
    content.push(
      createElement(
        'p',
        'admin-pending__empty is-warning',
        '部分资料来源本次未完成核对；请保留现有事项并稍后刷新。',
      ),
    );
  }
  content.push(...items.map(reviewInboxItemElement));
  if (hasMore) {
    const loadMore = createElement(
      'button',
      'secondary-button admin-review-inbox__load-more',
      loadingMore ? '正在加载…' : '加载更多',
    );
    loadMore.type = 'button';
    loadMore.disabled = loadingMore || markingRead;
    loadMore.addEventListener('click', () => void loadReviewInbox(false, true));
    content.push(loadMore);
  }
  if (content.length === 0) {
    content.push(createElement('p', 'admin-pending__empty', '当前没有待处理审核事项。'));
  }
  elements.adminPendingList.replaceChildren(...content);
}

function cancelReviewInboxRouteOperation(render = true) {
  const controller = clientState.reviewInboxAbortController;
  const readControllers = [...clientState.reviewInboxReadAbortControllers.values()];
  clientState.reviewInboxAbortController = undefined;
  clientState.reviewInboxLoadingMore = false;
  clientState.reviewInboxReadAbortControllers.clear();
  clientState.reviewInboxRequestGeneration += 1;
  if (clientState.reviewInboxLoadState === 'loading') clientState.reviewInboxLoadState = 'idle';
  controller?.abort();
  for (const readController of readControllers) readController.abort();
  if (render) renderAdminPendingSummary();
}

function clearReviewInbox() {
  cancelReviewInboxRouteOperation(false);
  clientState.reviewInboxIncompleteSources = Object.freeze([]);
  clientState.reviewInboxItems = Object.freeze([]);
  clientState.reviewInboxLoadState = 'idle';
  clientState.reviewInboxNextCursor = null;
  renderAdminPendingSummary();
}

async function loadReviewInbox(force = false, append = false) {
  const cursor = append ? clientState.reviewInboxNextCursor : null;
  if (
    !clientState.authenticated ||
    clientState.adminRoutePath !== 'overview' ||
    clientState.reviewInboxAbortController !== undefined ||
    clientState.reviewInboxReadAbortControllers.size > 0 ||
    (append && (clientState.reviewInboxLoadState !== 'ready' || cursor === null)) ||
    (!append && !force && ['loading', 'ready'].includes(clientState.reviewInboxLoadState))
  ) {
    return;
  }
  cancelReviewInboxRouteOperation();
  const controller = new globalThis.AbortController();
  const generation = ++clientState.reviewInboxRequestGeneration;
  const sessionGeneration = clientState.sessionGeneration;
  clientState.reviewInboxAbortController = controller;
  if (append) clientState.reviewInboxLoadingMore = true;
  else clientState.reviewInboxLoadState = 'loading';
  renderAdminPendingSummary();
  try {
    const query = `limit=${REVIEW_INBOX_LIST_LIMIT}${
      cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`
    }`;
    const payload = await requestJson(`/pilot/v1/review-inbox?${query}`, {
      method: 'GET',
      signal: controller.signal,
    });
    const collection = reviewInboxCollectionFromPayload(payload);
    if (collection === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '审核收件箱响应缺少必要字段。');
    }
    if (
      !clientState.authenticated ||
      clientState.adminRoutePath !== 'overview' ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.reviewInboxRequestGeneration ||
      clientState.reviewInboxAbortController !== controller
    ) {
      return;
    }
    if (append) {
      const existingIds = new Set(clientState.reviewInboxItems.map(({ itemId }) => itemId));
      if (collection.items.some(({ itemId }) => existingIds.has(itemId))) {
        throw new AlphaRequestError(500, 'invalid_response', '审核收件箱分页响应重复。');
      }
      clientState.reviewInboxItems = Object.freeze([
        ...clientState.reviewInboxItems,
        ...collection.items,
      ]);
    } else {
      clientState.reviewInboxItems = collection.items;
    }
    clientState.reviewInboxIncompleteSources = reviewInboxIncompleteSourcesAfterPage(
      clientState.reviewInboxIncompleteSources,
      collection.incompleteSources,
      append,
    );
    clientState.reviewInboxNextCursor = collection.nextCursor;
    clientState.reviewInboxLoadState = 'ready';
  } catch (error) {
    if (
      !clientState.authenticated ||
      clientState.adminRoutePath !== 'overview' ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.reviewInboxRequestGeneration ||
      clientState.reviewInboxAbortController !== controller
    ) {
      return;
    }
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      return;
    }
    if (append) {
      showToast(`${normalized.publicMessage} 已加载的审核事项仍保留，可重试加载更多。`, true);
    } else {
      clientState.reviewInboxLoadState = 'error';
      showToast(`${normalized.publicMessage} 审核事项数量仍未知。`, true);
    }
  } finally {
    if (
      generation === clientState.reviewInboxRequestGeneration &&
      clientState.reviewInboxAbortController === controller
    ) {
      clientState.reviewInboxAbortController = undefined;
      clientState.reviewInboxLoadingMore = false;
      renderAdminPendingSummary();
    }
  }
}

async function markReviewInboxItemRead(itemId) {
  const item = clientState.reviewInboxItems.find((candidate) => candidate.itemId === itemId);
  if (
    !clientState.authenticated ||
    clientState.adminRoutePath !== 'overview' ||
    clientState.reviewInboxAbortController !== undefined ||
    item === undefined ||
    item.read ||
    clientState.reviewInboxReadAbortControllers.has(itemId)
  ) {
    return;
  }
  const controller = new globalThis.AbortController();
  const generation = clientState.reviewInboxRequestGeneration;
  const sessionGeneration = clientState.sessionGeneration;
  const csrfToken = clientState.csrfToken;
  clientState.reviewInboxReadAbortControllers.set(itemId, controller);
  renderAdminPendingSummary();
  try {
    const payload = await requestJson(`/pilot/v1/review-inbox/${encodeURIComponent(itemId)}/read`, {
      method: 'POST',
      headers: postHeaders(csrfToken),
      body: JSON.stringify({}),
      signal: controller.signal,
    });
    if (!isRecord(payload) || stringValue(payload.status) !== 'ok') {
      throw new AlphaRequestError(500, 'invalid_response', '标记已读响应无效。');
    }
    if (
      !clientState.authenticated ||
      clientState.adminRoutePath !== 'overview' ||
      sessionGeneration !== clientState.sessionGeneration ||
      clientState.csrfToken !== csrfToken ||
      generation !== clientState.reviewInboxRequestGeneration ||
      clientState.reviewInboxReadAbortControllers.get(itemId) !== controller
    ) {
      return;
    }
    clientState.reviewInboxItems = Object.freeze(
      clientState.reviewInboxItems.map((candidate) =>
        candidate.itemId === itemId ? Object.freeze({ ...candidate, read: true }) : candidate,
      ),
    );
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.reviewInboxRequestGeneration ||
      clientState.reviewInboxReadAbortControllers.get(itemId) !== controller
    ) {
      return;
    }
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      return;
    }
    showToast(
      normalized.status === 404
        ? '这项审核事项已更新或不存在，请刷新收件箱。'
        : `${normalized.publicMessage} 该事项仍保持未读。`,
      true,
    );
  } finally {
    if (clientState.reviewInboxReadAbortControllers.get(itemId) === controller) {
      clientState.reviewInboxReadAbortControllers.delete(itemId);
      renderAdminPendingSummary();
    }
  }
}

function revealAdminRouteTarget(targetId, focusTarget = false) {
  if (typeof targetId !== 'string' || targetId.length === 0) return;
  globalThis.requestAnimationFrame(() => {
    const target = globalThis.document.getElementById(targetId);
    if (target === null || target.hidden) return;
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (focusTarget && typeof target.focus === 'function') target.focus({ preventScroll: true });
  });
}

function loadAdminRouteData(route, options = {}) {
  if (!clientState.authenticated) return;
  const refreshInboxSource = options.reviewInboxRefresh === true;
  if (route.module === 'overview') {
    // This function is called on route entry (or an explicit force-load), so
    // returning to the workbench must reconcile sources again even when the
    // prior page was already rendered successfully.
    void loadReviewInbox(true);
    return;
  }
  if (route.module === 'assistant') {
    if (clientState.providerLoadState !== 'ready') void loadProviderSettings();
    if (clientState.conversationLoadState !== 'ready') void loadConversations();
    return;
  }
  if (route.module === 'child-profile') {
    if (refreshInboxSource && route.tab === 'basic') {
      void loadChildProfile(true);
    } else if (
      clientState.childProfileLoadState !== 'ready' &&
      !clientState.childProfileConflict &&
      !childProfileHasUnsavedBaseInput()
    ) {
      void loadChildProfile();
    }
    if (route.tab === 'journal' && clientState.childGrowthJournalLoadState === 'idle') {
      void loadChildGrowthJournals();
    }
    if (route.tab === 'asq') {
      if (refreshInboxSource) void loadAsqReports(true);
      else if (clientState.asqLoadState !== 'ready') void loadAsqReports();
      if (clientState.asqOcrStatusState !== 'ready') void loadAsqOcrStatus();
    }
    if (route.tab === 'health') {
      if (refreshInboxSource) void loadHealthExamReports(true);
      else if (clientState.healthExamLoadState !== 'ready') void loadHealthExamReports();
      if (clientState.healthExamStatusState !== 'ready') void loadHealthExamStatus();
    }
    return;
  }
  if (route.module === 'resources') {
    void loadResourceLibrary();
    return;
  }
  if (route.module === 'knowledge') {
    if (clientState.knowledgeLoadState !== 'ready') void loadKnowledgeSettings();
    if (refreshInboxSource) void loadKnowledgeSources(true);
    else if (clientState.knowledgeSourceLoadState !== 'ready') void loadKnowledgeSources();
    return;
  }
  if (route.module === 'lab') {
    void loadQualityDiagnosticSnapshot();
    return;
  }
  if (route.module === 'settings') {
    void loadMemberGovernance();
    if (clientState.providerLoadState !== 'ready') void loadProviderSettings();
    if (clientState.knowledgeLoadState !== 'ready') void loadKnowledgeSettings();
  }
}

function cancelKnowledgeSourceRouteOperation() {
  const controller = clientState.knowledgeSourceAbortController;
  if (controller === undefined && !clientState.knowledgeSourceBusy) return;
  clientState.knowledgeSourceAbortController = undefined;
  clientState.knowledgeSourceRequestGeneration += 1;
  clientState.knowledgeSourceBusy = false;
  clientState.knowledgeSourceLoadState = 'idle';
  elements.knowledgeSources.setAttribute('aria-busy', 'false');
  setText(elements.knowledgeSourceRecognizeButton, '识别并预填资料信息');
  setText(elements.knowledgeSourceCreateButton, '保存为待审核草稿');
  controller?.abort();
  updateKnowledgeSourceAvailability();
  renderAdminPendingSummary();
}

function applyAdminRoute(route, options = {}) {
  const resolved =
    typeof route === 'string'
      ? parseAdminRoute(route.startsWith('#') ? route : `#/${route}`)
      : route;
  if (resolved === undefined || ADMIN_ROUTE_DEFINITIONS[resolved.path] === undefined) return false;
  const previousRoutePath = clientState.adminRoutePath;
  const routeChanged = previousRoutePath !== resolved.path;
  if (routeChanged && previousRoutePath === 'overview' && resolved.module !== 'overview') {
    cancelReviewInboxRouteOperation();
  }
  if (routeChanged && previousRoutePath === 'child/asq') clearReportCorrectionReview('asq');
  if (routeChanged && previousRoutePath === 'child/health') clearReportCorrectionReview('health');
  if (
    routeChanged &&
    ADMIN_ROUTE_DEFINITIONS[previousRoutePath]?.module === 'knowledge' &&
    resolved.module !== 'knowledge'
  ) {
    cancelKnowledgeSourceRouteOperation();
  }
  if (previousRoutePath === 'assistant' && resolved.module !== 'assistant')
    cancelPendingConversationTurn();
  if (routeChanged && previousRoutePath === 'settings') clearMemberGovernance();
  clientState.adminRoutePath = resolved.path;

  if (resolved.module === 'child-profile') {
    selectChildProfileTab(resolved.tab, options.focusTab === true, false, false);
  } else if (resolved.module === 'resources') {
    selectChildProfileTab('resources', false, false, false);
    selectResourceLibraryTab(resolved.tab, options.focusTab === true, false, false);
  } else if (resolved.module === 'knowledge') {
    selectRecordWorkspaceView('knowledge', 'library');
  }

  for (const moduleElement of globalThis.document.querySelectorAll('[data-admin-module]')) {
    const visible = adminRouteTokens(moduleElement.dataset.adminModule).includes(resolved.module);
    moduleElement.hidden = !visible;
    moduleElement.setAttribute('aria-hidden', String(!visible));
  }
  for (const scopedElement of globalThis.document.querySelectorAll('[data-admin-scope]')) {
    scopedElement.hidden = !adminRouteTokens(scopedElement.dataset.adminScope).includes(
      resolved.module,
    );
  }
  for (const navigationElement of globalThis.document.querySelectorAll(
    '.admin-navigation a[href^="#/"]',
  )) {
    const rawRoute =
      navigationElement.dataset.adminRoute ?? navigationElement.getAttribute('href') ?? '';
    const navigationPath = canonicalAdminRoutePath(rawRoute);
    const navigationDefinition =
      navigationPath === undefined ? undefined : ADMIN_ROUTE_DEFINITIONS[navigationPath];
    const normalizedRawRoute = rawRoute.replace(/^#?\//u, '').replace(/\/+$/u, '');
    const topLevelNavigation =
      navigationElement.classList.contains('admin-navigation__item') ||
      !normalizedRawRoute.includes('/');
    const active =
      navigationDefinition !== undefined &&
      (topLevelNavigation
        ? navigationDefinition.module === resolved.module
        : navigationDefinition.path === resolved.path);
    navigationElement.classList.toggle('is-active', active);
    if (active) navigationElement.setAttribute('aria-current', 'page');
    else navigationElement.removeAttribute('aria-current');
  }

  globalThis.document.documentElement.dataset.adminActiveRoute = resolved.path;
  globalThis.document.documentElement.dataset.adminActiveModule = resolved.module;
  const pageTitle = globalThis.document.getElementById('admin-page-title');
  if (pageTitle !== null) setText(pageTitle, resolved.title);
  const breadcrumb = globalThis.document.getElementById('admin-breadcrumb');
  if (breadcrumb !== null) setText(breadcrumb, `育儿助手 / ${resolved.title}`);
  globalThis.document.title = `${resolved.title} · 育儿助手管理后台`;
  setAdminNavigationOpen(false);
  if (routeChanged && options.targetId === undefined && typeof globalThis.scrollTo === 'function') {
    globalThis.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }
  if (routeChanged || options.forceLoad === true) loadAdminRouteData(resolved, options);
  if (options.targetId !== undefined) {
    revealAdminRouteTarget(options.targetId, options.focusTarget === true);
  }
  return true;
}

function writeAdminRouteHistory(route, replace) {
  const currentState = globalThis.history.state;
  const nextState =
    currentState !== null && typeof currentState === 'object'
      ? { ...currentState, adminRoute: route.path }
      : { adminRoute: route.path };
  const nextUrl = `${globalThis.location.pathname}${globalThis.location.search}${route.hash}`;
  if (replace) globalThis.history.replaceState(nextState, '', nextUrl);
  else globalThis.history.pushState(nextState, '', nextUrl);
}

function navigateAdminRoute(value, options = {}) {
  const route = parseAdminRoute(
    typeof value === 'string' && value.startsWith('#') ? value : `#/${String(value ?? '')}`,
  );
  if (!route.recognized) return false;
  if (globalThis.location.hash !== route.hash) {
    writeAdminRouteHistory(route, options.replace === true);
  }
  return applyAdminRoute(route, options);
}

function restoreAdminRouteFromLocation() {
  const route = parseAdminRoute();
  const shouldReplace = globalThis.location.hash !== route.hash;
  if (shouldReplace) writeAdminRouteHistory(route, true);
  return applyAdminRoute(route, {
    targetId: route.legacyTargetId ?? undefined,
    focusTarget: route.legacyTargetId !== null,
  });
}

function handleAdminNavigationClick(event) {
  if (
    event.defaultPrevented ||
    event.button > 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey
  ) {
    return;
  }
  const origin = event.target?.closest?.('[data-admin-route], a[href^="#"]');
  if (origin === undefined || origin === null) return;
  const declaredRoute = origin.dataset.adminRoute;
  const href = origin.getAttribute('href');
  const routeValue = declaredRoute ?? href;
  const canonicalPath = canonicalAdminRoutePath(routeValue ?? '');
  if (canonicalPath === undefined) return;
  event.preventDefault();
  const legacyTargetId =
    href !== null && ADMIN_LEGACY_HASH_ROUTES[href] !== undefined ? href.slice(1) : undefined;
  navigateAdminRoute(canonicalPath, {
    targetId: legacyTargetId,
    focusTarget: legacyTargetId !== undefined,
    reviewInboxRefresh: origin.dataset.reviewInboxRefresh === 'true',
  });
}

function initializeAdminRouter() {
  if ('scrollRestoration' in globalThis.history) {
    globalThis.history.scrollRestoration = 'manual';
  }
  globalThis.document.addEventListener('click', handleAdminNavigationClick);
  globalThis.document.getElementById('admin-nav-toggle')?.addEventListener('click', () => {
    const expanded = globalThis.document
      .getElementById('admin-nav-toggle')
      ?.getAttribute('aria-expanded');
    setAdminNavigationOpen(expanded !== 'true');
  });
  globalThis.addEventListener('popstate', restoreAdminRouteFromLocation);
  globalThis.addEventListener('hashchange', restoreAdminRouteFromLocation);
  globalThis.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setAdminNavigationOpen(false);
  });
  globalThis
    .matchMedia?.('(max-width: 1180px)')
    .addEventListener?.('change', () => setAdminNavigationOpen(false));
  restoreAdminRouteFromLocation();
}

function selectChildProfileTab(
  tabName,
  focusTab = false,
  loadSelected = true,
  synchronizeRoute = true,
) {
  const selectedTab = ['basic', 'journal', 'asq', 'health', 'resources'].includes(tabName)
    ? tabName
    : 'basic';
  if (synchronizeRoute) {
    const path =
      selectedTab === 'resources'
        ? `resources/${clientState.resourceLibraryActiveTab}`
        : `child/${selectedTab}`;
    navigateAdminRoute(path, { focusTab, forceLoad: loadSelected });
    return;
  }
  for (const [tab, selected] of [
    [elements.childProfileTabBasic, selectedTab === 'basic'],
    [elements.childProfileTabJournal, selectedTab === 'journal'],
    [elements.childProfileTabAsq, selectedTab === 'asq'],
    [elements.childProfileTabHealth, selectedTab === 'health'],
  ]) {
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    tab.classList.toggle('is-active', selected);
  }
  elements.childProfilePanelBasic.hidden = selectedTab !== 'basic';
  elements.childProfilePanelJournal.hidden = selectedTab !== 'journal';
  elements.asqPanel.hidden = selectedTab !== 'asq';
  elements.healthExamPanel.hidden = selectedTab !== 'health';
  elements.resourceLibraryPanel.hidden = selectedTab !== 'resources';
  if (selectedTab === 'resources' && clientState.authenticated && loadSelected) {
    void loadResourceLibrary();
  }
  if (selectedTab === 'basic') selectChildProfileWorkspaceView('basic', 'query');
  if (selectedTab === 'journal') selectChildProfileWorkspaceView('journal', 'query');
  if (selectedTab === 'asq') selectRecordWorkspaceView('asq', 'library');
  if (selectedTab === 'health') selectRecordWorkspaceView('health', 'library');
  updateDocumentIntakeVisibility();
  if (focusTab && selectedTab !== 'resources') {
    const target =
      selectedTab === 'asq'
        ? elements.childProfileTabAsq
        : selectedTab === 'health'
          ? elements.childProfileTabHealth
          : selectedTab === 'journal'
            ? elements.childProfileTabJournal
            : elements.childProfileTabBasic;
    target.focus();
  }
}

function selectResourceLibraryTab(
  tabName,
  focusTab = false,
  loadSelected = true,
  synchronizeRoute = true,
) {
  const selected = tabName === 'books' ? 'books' : 'toys';
  if (synchronizeRoute) {
    navigateAdminRoute(`resources/${selected}`, { focusTab, forceLoad: loadSelected });
    return;
  }
  clientState.resourceLibraryActiveTab = selected;
  for (const [tab, active] of [
    [elements.resourceLibraryTabToys, selected === 'toys'],
    [elements.resourceLibraryTabBooks, selected === 'books'],
  ]) {
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    tab.classList.toggle('is-active', active);
  }
  elements.resourceLibraryPanelToys.hidden = selected !== 'toys';
  elements.resourceLibraryPanelBooks.hidden = selected !== 'books';
  selectResourceLibraryView(selected === 'books' ? 'book' : 'toy', 'library');
  if (clientState.authenticated && !elements.resourceLibraryPanel.hidden && loadSelected) {
    void loadResourceLibrary();
  }
  if (focusTab) {
    (selected === 'books'
      ? elements.resourceLibraryTabBooks
      : elements.resourceLibraryTabToys
    ).focus();
  }
}

function resourceLibraryViewElements(kind) {
  return kind === 'book'
    ? Object.freeze({
        stateKey: 'bookResourceView',
        libraryTab: elements.bookLibraryViewTab,
        importTab: elements.bookImportViewTab,
        libraryView: elements.bookLibraryView,
        importView: elements.bookImportView,
        parent: elements.resourceLibraryPanelBooks,
      })
    : Object.freeze({
        stateKey: 'toyResourceView',
        libraryTab: elements.toyLibraryViewTab,
        importTab: elements.toyImportViewTab,
        libraryView: elements.toyLibraryView,
        importView: elements.toyImportView,
        parent: elements.resourceLibraryPanelToys,
      });
}

function recordWorkspaceElements(kind) {
  if (kind === 'health') {
    return Object.freeze({
      stateKey: 'healthRecordView',
      libraryTab: elements.healthLibraryViewTab,
      importTab: elements.healthImportViewTab,
      libraryViews: Object.freeze([elements.healthReportLibrary, elements.healthTrendView]),
      importViews: Object.freeze([elements.healthImportNote, elements.healthExamForm]),
    });
  }
  if (kind === 'knowledge') {
    return Object.freeze({
      stateKey: 'knowledgeSourceView',
      libraryTab: elements.knowledgeLibraryViewTab,
      importTab: elements.knowledgeImportViewTab,
      libraryViews: Object.freeze([elements.knowledgeSourceList]),
      importViews: Object.freeze([elements.knowledgeSourceForm]),
    });
  }
  return Object.freeze({
    stateKey: 'asqRecordView',
    libraryTab: elements.asqLibraryViewTab,
    importTab: elements.asqImportViewTab,
    libraryViews: Object.freeze([elements.asqReportLibrary, elements.asqTrendView]),
    importViews: Object.freeze([elements.asqImportNote, elements.asqReportForm]),
  });
}

function updateDocumentIntakeVisibility() {
  const route = clientState.adminRoutePath;
  const visible =
    (route === 'child/asq' && clientState.asqRecordView === 'import') ||
    (route === 'child/health' && clientState.healthRecordView === 'import');
  elements.documentIntake.hidden = !visible;
}

function selectRecordWorkspaceView(kind, viewName, focusTab = false) {
  const selected = viewName === 'import' ? 'import' : 'library';
  const workspace = recordWorkspaceElements(kind);
  clientState[workspace.stateKey] = selected;
  for (const [tab, active] of [
    [workspace.libraryTab, selected === 'library'],
    [workspace.importTab, selected === 'import'],
  ]) {
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    tab.classList.toggle('is-active', active);
  }
  for (const view of workspace.libraryViews) view.hidden = selected !== 'library';
  for (const view of workspace.importViews) view.hidden = selected !== 'import';
  updateDocumentIntakeVisibility();
  clientState.backgroundReports?.view(kind, selected);
  if (focusTab) (selected === 'import' ? workspace.importTab : workspace.libraryTab).focus();
}

function handleRecordWorkspaceKeydown(event, kind) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const workspace = recordWorkspaceElements(kind);
  const selected =
    event.key === 'ArrowRight' || event.key === 'End'
      ? 'import'
      : event.key === 'ArrowLeft' || event.key === 'Home'
        ? 'library'
        : event.currentTarget === workspace.libraryTab
          ? 'import'
          : 'library';
  selectRecordWorkspaceView(kind, selected, true);
}

function selectResourceLibraryView(kind, viewName, focusTab = false) {
  const normalizedKind = kind === 'book' ? 'book' : 'toy';
  const selected = viewName === 'import' ? 'import' : 'library';
  const controls = resourceLibraryViewElements(normalizedKind);
  clientState[controls.stateKey] = selected;
  controls.parent.dataset.resourceActiveView = selected;
  for (const [tab, view, active] of [
    [controls.libraryTab, controls.libraryView, selected === 'library'],
    [controls.importTab, controls.importView, selected === 'import'],
  ]) {
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    tab.classList.toggle('is-active', active);
    view.hidden = !active;
  }
  if (focusTab) {
    (selected === 'import' ? controls.importTab : controls.libraryTab).focus();
  }
}

function handleResourceLibraryViewKeydown(event, kind) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const selected = event.key === 'ArrowRight' || event.key === 'End' ? 'import' : 'library';
  selectResourceLibraryView(kind, selected, true);
}

function handleResourceLibraryTabKeydown(event) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const books =
    event.key === 'End' ||
    (event.key === 'ArrowRight' && event.currentTarget === elements.resourceLibraryTabToys) ||
    (event.key === 'ArrowLeft' && event.currentTarget === elements.resourceLibraryTabToys);
  selectResourceLibraryTab(books ? 'books' : 'toys', true);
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

function supportsDocumentFileIntake(parser) {
  return (
    parser?.available === true && (parser.id !== 'local_pipeline' || parser.execution === 'local')
  );
}

function updateDocumentIntakeAvailability() {
  const parser = selectedDocumentParser();
  const parserLabel = parser?.label ?? documentParserPresentations.local_pipeline.label;
  setText(
    elements.documentIntakeParser,
    clientState.authenticated
      ? supportsDocumentFileIntake(parser)
        ? `当前：${parserLabel}`
        : '统一导入需要可用的本机解析器或 Qwen'
      : '等待登录',
  );
  elements.documentIntakeParser.className = `connection-state${
    clientState.authenticated && supportsDocumentFileIntake(parser) ? ' is-ready' : ''
  }`;
  const available =
    clientState.authenticated && !clientState.documentIntakeBusy && !clientState.busy;
  elements.documentIntakeFile.disabled = !available;
  elements.documentIntakeTarget.disabled = !available;
  elements.documentIntakeAnalyze.disabled =
    !available ||
    !supportsDocumentFileIntake(parser) ||
    clientState.documentIntakeFile === undefined ||
    !validAsqSourceFile(clientState.documentIntakeFile);
  const routed = clientState.documentIntakeResult?.routing.targetAvailable === true;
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
    !supportsDocumentFileIntake(parser)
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
  if (clientState.backgroundReports?.has(documentType === 'asq3_report' ? 'asq' : 'health')) {
    showToast('请先结束当前收件核对，再导入另一份原件。');
    return;
  }
  if (documentType === 'asq3_report' ? clientState.asqBusy : clientState.healthExamBusy) {
    showToast('请等待当前报告操作完成，再将原件带入表单。');
    return;
  }
  let applied = 0;
  if (documentType === 'asq3_report') {
    elements.asqSourceFile.value = '';
    updateAsqSelectedFile(file);
    setText(elements.asqSelectedFile, `统一导入原件：${file.name}`);
  } else {
    elements.healthExamSourceFile.value = '';
    updateHealthExamSelectedFile(file);
    setText(elements.healthExamSelectedFile, `统一导入原件：${file.name}`);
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
  selectRecordWorkspaceView(documentType === 'asq3_report' ? 'asq' : 'health', 'import');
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
  const tabs = ['basic', 'journal', 'asq', 'health'];
  const current =
    event.currentTarget === elements.childProfileTabJournal
      ? 1
      : event.currentTarget === elements.childProfileTabAsq
        ? 2
        : event.currentTarget === elements.childProfileTabHealth
          ? 3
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
  const ready =
    clientState.authenticated &&
    clientState.healthExamLoadState === 'ready' &&
    !clientState.healthExamBusy &&
    !clientState.backgroundReports?.busy('health') &&
    !clientState.busy;
  const editable = ready && clientState.healthExamCanEdit;
  elements.healthExamSourceFile.disabled = !editable;
  elements.healthExamParserSelect.disabled =
    !editable || clientState.healthExamStatusState !== 'ready';
  for (const control of Object.values(healthExamControls)) control.disabled = !editable;
  elements.healthExamReviewedAgainstSource.disabled = !editable;
  elements.healthExamSaveButton.disabled = !editable;
  elements.healthExamResetButton.disabled = !editable;
  elements.healthExamCorrectionParentButton.disabled = !ready;
  elements.healthExamReloadButton.disabled =
    !clientState.authenticated ||
    clientState.healthExamBusy ||
    clientState.healthExamEditingReport !== null ||
    clientState.healthExamCorrectingReport !== null;
  const file = clientState.healthExamSourceFile ?? elements.healthExamSourceFile.files?.[0];
  elements.healthExamAnalyzeButton.disabled =
    !editable ||
    clientState.healthExamStatusState !== 'ready' ||
    !clientState.healthExamStatus?.parsers.some(
      (parser) => parser.available && parser.id === elements.healthExamParserSelect.value,
    ) ||
    file === undefined ||
    !validAsqSourceFile(file);
  for (const button of elements.healthExamReportList.querySelectorAll(
    '[data-health-exam-action]',
  )) {
    const action = button.dataset.healthExamAction;
    const formActive =
      clientState.healthExamEditingReport !== null ||
      clientState.healthExamCorrectingReport !== null ||
      clientState.backgroundReports?.has('health');
    button.disabled =
      !ready ||
      (formActive &&
        ['edit', 'correct', 'confirm', 'discard', 'deactivate', 'delete'].includes(action)) ||
      (action === 'edit' && !clientState.healthExamCanEdit) ||
      (action === 'correct' &&
        !clientState.healthExamCanCorrectWithNewSource &&
        !clientState.healthExamCanCorrectWithSavedSource) ||
      ((action === 'preview' || action === 'download') && !clientState.healthExamCanReadSource) ||
      (action === 'discard' && !clientState.healthExamCanDiscardDraft) ||
      (action === 'confirm' && !clientState.healthExamCanConfirm) ||
      (action === 'confirm' &&
        button.dataset.correctionReviewRequired === 'true' &&
        button.dataset.correctionReviewCurrent !== 'true') ||
      (action === 'deactivate' && !clientState.healthExamCanDeactivate) ||
      (action === 'delete' &&
        (!clientState.healthExamCanDelete || button.dataset.canPermanentlyDelete !== 'true'));
  }
  clientState.backgroundReports?.update('health');
}

function clearHealthExamSuggestions(preserveManualValues = false) {
  for (const control of Object.values(healthExamControls)) {
    if (!preserveManualValues || control.hasAttribute('data-ocr-suggestion')) control.value = '';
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
  clientState.healthExamSaveAbortController?.abort();
  revokeHealthExamPreview();
  clientState.healthExamSourceFile = undefined;
  clientState.healthExamRetainedSourceFile = undefined;
}

function clearHealthExam() {
  abortHealthExamRequest();
  const saveController = clientState.healthExamSaveAbortController;
  clientState.healthExamSaveAbortController = undefined;
  saveController?.abort();
  clearReportCorrectionReview('health');
  revokeHealthExamPreview();
  clientState.healthExamBusy = false;
  clientState.healthExamCanConfirm = false;
  clientState.healthExamCanDeactivate = false;
  clientState.healthExamCanDelete = false;
  clientState.healthExamCanEdit = false;
  clientState.healthExamCanReadSource = false;
  clientState.healthExamCanCorrectWithSavedSource = false;
  clientState.healthExamCanCorrectWithNewSource = false;
  clientState.healthExamCanDiscardDraft = false;
  clientState.healthExamCorrectingReport = null;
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
  elements.healthExamCorrectionParentButton.hidden = true;
  elements.healthExamReviewedAgainstSource.checked = false;
  clearHealthExamSuggestions();
  selectRecordWorkspaceView('health', 'library');
  renderAdminPendingSummary();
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
    const available = status.parsers.filter((parser) => parser.available);
    for (const option of elements.healthExamParserSelect.options) {
      option.disabled = !available.some((parser) => parser.id === option.value);
    }
    if (!available.some((parser) => parser.id === elements.healthExamParserSelect.value))
      elements.healthExamParserSelect.value = available[0]?.id ?? '';
    setText(
      elements.healthExamAccessState,
      available.length ? '解析与保存可用' : '可手工录入并保存',
    );
    elements.healthExamAccessState.className = 'connection-state is-ready';
    setText(
      elements.healthExamProcessingStatus,
      available.length
        ? `可用解析方式：${available.map((parser) => parser.label).join('、')}。`
        : '本次服务未配置文件解析，可对照原件手工填写。',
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

function updateHealthExamSelectedFile(file) {
  abortHealthExamRequest();
  clearHealthExamSuggestions(true);
  clientState.healthExamSourceFile = file;
  clientState.healthExamRetainedSourceFile = undefined;
  clientState.healthExamRetry = undefined;
  elements.healthExamReviewedAgainstSource.checked = false;
  if (file === undefined) {
    revokeHealthExamPreview();
    if (clientState.healthExamCorrectingReport !== null) {
      setText(
        elements.healthExamSelectedFile,
        reportCorrectionSourceLabel(
          clientState.healthExamCorrectingReport,
          clientState.healthExamCanCorrectWithSavedSource,
        ),
      );
      setText(elements.healthExamFormStatus, '请核对修正字段并保存草稿。');
    } else {
      setText(elements.healthExamSelectedFile, '尚未选择体检报告');
      setText(elements.healthExamFormStatus, '请选择不超过 8 MiB 的 PDF、JPG 或 PNG。');
    }
  } else if (!validAsqSourceFile(file)) {
    revokeHealthExamPreview();
    setText(elements.healthExamSelectedFile, `无法使用：${file.name}`);
    setText(elements.healthExamFormStatus, '文件类型、名称或大小不符合要求。');
  } else {
    setText(
      elements.healthExamSelectedFile,
      `已选择：${file.name} · ${(file.size / 1_024).toFixed(file.size < 1_024 * 1_024 ? 0 : 1)} KiB`,
    );
    setText(elements.healthExamFormStatus, '请对照原件填写或核对字段，然后保存草稿。');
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
  if (!clientState.healthExamStatus.parsers.some((entry) => entry.available && entry.id === parser))
    return;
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
      ? '正在等待本地 Docling 提取版面、表格和文字…'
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
  clientState.backgroundReports?.leave('health');
  clearReportCorrectionReview('health');
  revokeHealthExamPreview();
  clientState.healthExamSourceFile = undefined;
  clientState.healthExamRetainedSourceFile = undefined;
  clientState.healthExamCorrectingReport = null;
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
  selectRecordWorkspaceView('health', 'library', true);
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

function reportLineageFromPayload(value, allowedChangedFields) {
  const lineageRootId = stringValue(value.lineageRootId);
  const correctedFromId = value.correctedFromId ?? null;
  if (
    !ASQ_REPORT_ID_PATTERN.test(lineageRootId) ||
    (correctedFromId !== null &&
      (typeof correctedFromId !== 'string' || !ASQ_REPORT_ID_PATTERN.test(correctedFromId))) ||
    !Number.isSafeInteger(value.revisionNumber) ||
    value.revisionNumber < 1 ||
    value.revisionNumber > 2_147_483_647 ||
    typeof value.isCurrent !== 'boolean' ||
    typeof value.canPermanentlyDelete !== 'boolean'
  ) {
    return undefined;
  }
  const correctionDiff = value.correctionDiff ?? null;
  if (correctedFromId === null) {
    if (value.revisionNumber !== 1 || correctionDiff !== null) return undefined;
  } else {
    if (
      value.revisionNumber < 2 ||
      correctedFromId === stringValue(value.id ?? value.reportId) ||
      !isRecord(correctionDiff) ||
      !Array.isArray(correctionDiff.changedFields) ||
      correctionDiff.changedFields.length > allowedChangedFields.size ||
      typeof correctionDiff.sourceChanged !== 'boolean'
    ) {
      return undefined;
    }
    const changedFields = correctionDiff.changedFields;
    if (
      changedFields.some(
        (field) => typeof field !== 'string' || !allowedChangedFields.has(field),
      ) ||
      new Set(changedFields).size !== changedFields.length ||
      (changedFields.length === 0 && !correctionDiff.sourceChanged)
    ) {
      return undefined;
    }
  }
  return Object.freeze({
    lineageRootId,
    correctedFromId,
    revisionNumber: value.revisionNumber,
    isCurrent: value.isCurrent,
    canPermanentlyDelete: value.canPermanentlyDelete,
    correctionDiff:
      correctionDiff === null
        ? null
        : Object.freeze({
            changedFields: Object.freeze([...correctionDiff.changedFields]),
            sourceChanged: correctionDiff.sourceChanged,
          }),
  });
}

function validReportLineageCollection(reports) {
  const byId = new Map(reports.map((report) => [report.id, report]));
  const currentRoots = new Set();
  const activeChildCounts = new Map();
  const lineageRevisions = new Set();
  for (const report of reports) {
    const revisionKey = `${report.lineageRootId}:${report.revisionNumber}`;
    if (lineageRevisions.has(revisionKey)) return false;
    lineageRevisions.add(revisionKey);
    if (report.isCurrent) {
      if (currentRoots.has(report.lineageRootId)) return false;
      currentRoots.add(report.lineageRootId);
    }
    if (report.correctedFromId === null) continue;
    const parent = byId.get(report.correctedFromId);
    if (
      parent === undefined ||
      parent.lineageRootId !== report.lineageRootId ||
      parent.revisionNumber >= report.revisionNumber
    ) {
      return false;
    }
    const isDiscardedAttempt = report.status === 'superseded' && report.confirmedAt === null;
    if (!isDiscardedAttempt) {
      const activeChildCount = (activeChildCounts.get(parent.id) ?? 0) + 1;
      if (activeChildCount > 1) return false;
      activeChildCounts.set(parent.id, activeChildCount);
    }
  }
  return true;
}

function reportCorrectionSourceLabel(report, canUseSavedSource) {
  return canUseSavedSource
    ? `默认沿用第 ${report.revisionNumber} 版原件：${report.source.fileName}；可选择新文件替换。`
    : '请为修正版选择新的 PDF、JPG 或 PNG 原件。';
}

function reportCorrectionParent(kind, report) {
  if (report.correctedFromId === null) return undefined;
  const reports = kind === 'asq' ? clientState.asqReports : clientState.healthExamReports;
  return reports.find(({ id }) => id === report.correctedFromId);
}

function isDiscardedReportCorrection(report) {
  return (
    report.correctedFromId !== null && report.status === 'superseded' && report.confirmedAt === null
  );
}

function reportPermanentDeletionUnavailableReason(kind, report) {
  const canDelete = kind === 'asq' ? clientState.asqCanDelete : clientState.healthExamCanDelete;
  if (!canDelete) return '当前账号没有永久删除权限。';
  if (report.canPermanentlyDelete) return undefined;
  const reports = kind === 'asq' ? clientState.asqReports : clientState.healthExamReports;
  const children = reports.filter(({ correctedFromId }) => correctedFromId === report.id);
  if (report.status === 'draft' && report.correctedFromId !== null) {
    return '这是待确认的修正版草稿；请先放弃草稿，再决定是否永久删除这次修正尝试。';
  }
  if (children.some(({ status }) => status === 'draft')) {
    return '该记录存在待确认的修正版草稿；请先确认或放弃草稿。';
  }
  if (
    (report.correctedFromId !== null && report.confirmedAt !== null) ||
    children.some(({ confirmedAt }) => confirmedAt !== null)
  ) {
    return '该记录属于已确认修正链；本阶段不支持单独永久删除其中一个版本。';
  }
  if (children.some(isDiscardedReportCorrection)) {
    return '该记录仍关联已放弃的修正版；请先永久删除可删除的修正尝试。';
  }
  return '该记录仍有修正关系，本阶段不能单独永久删除。';
}

function correctionEditorParent(kind) {
  if (kind === 'asq') {
    return (
      clientState.asqCorrectingReport ??
      (clientState.asqEditingReport === null
        ? undefined
        : reportCorrectionParent('asq', clientState.asqEditingReport))
    );
  }
  return (
    clientState.healthExamCorrectingReport ??
    (clientState.healthExamEditingReport === null
      ? undefined
      : reportCorrectionParent('health', clientState.healthExamEditingReport))
  );
}

function focusCorrectionEditorParent(kind) {
  const parent = correctionEditorParent(kind);
  if (parent === undefined) return;
  const reports = kind === 'asq' ? clientState.asqReports : clientState.healthExamReports;
  const index = reports.findIndex(({ id }) => id === parent.id);
  if (index < 0) return;
  selectRecordWorkspaceView(kind, 'library', true);
  const container = kind === 'asq' ? elements.asqReportList : elements.healthExamReportList;
  const entry = container.querySelectorAll('.asq-report-entry')[index];
  if (entry === undefined) return;
  entry.open = true;
  const summary = entry.querySelector('summary');
  if (summary !== null) summary.focus();
  entry.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function healthExamFromPayload(value) {
  if (!isRecord(value)) return undefined;
  const id = stringValue(value.id);
  const source = asqSourceFromPayload(value.source);
  const exam = healthExamDataFromPayload(value.exam);
  const lineage = reportLineageFromPayload(value, HEALTH_EXAM_CORRECTION_FIELD_NAMES);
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
    lineage === undefined ||
    (lineage.revisionNumber === 1 && lineage.lineageRootId !== id) ||
    (lineage.isCurrent && value.status !== 'confirmed') ||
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
    ...lineage,
  });
}

function healthExamCollectionFromPayload(value) {
  if (
    !isRecord(value) ||
    typeof value.canEdit !== 'boolean' ||
    typeof value.canConfirm !== 'boolean' ||
    typeof value.canDeactivate !== 'boolean' ||
    typeof value.canDelete !== 'boolean' ||
    typeof value.canReadSource !== 'boolean' ||
    typeof value.canCorrectWithSavedSource !== 'boolean' ||
    typeof value.canCorrectWithNewSource !== 'boolean' ||
    typeof value.canDiscardDraft !== 'boolean' ||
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
  if (!validReportLineageCollection(reports)) return undefined;
  reports.sort((left, right) => {
    const date = right.exam.examDate.localeCompare(left.exam.examDate);
    return date === 0 ? right.updatedAt.localeCompare(left.updatedAt) : date;
  });
  return Object.freeze({
    canEdit: value.canEdit,
    canConfirm: value.canConfirm,
    canDeactivate: value.canDeactivate,
    canDelete: value.canDelete,
    canReadSource: value.canReadSource,
    canCorrectWithSavedSource: value.canCorrectWithSavedSource,
    canCorrectWithNewSource: value.canCorrectWithNewSource,
    canDiscardDraft: value.canDiscardDraft,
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

function nestedReportValue(value, path) {
  return path.split('.').reduce((current, key) => current?.[key], value);
}

function correctionValueText(kind, path, value) {
  if (value === null || value === '') return '未记录';
  if (kind === 'asq' && path.endsWith('.result')) {
    return asqResultPresentations[value]?.label ?? String(value);
  }
  if (kind === 'health' && path.startsWith('measurements.')) {
    if (path === 'measurements.weightKg') return `${value} kg`;
    if (path === 'measurements.teethCount') return `${value} 颗`;
    return `${value} cm`;
  }
  return String(value);
}

function createReportCorrectionDiff(report, reports, kind) {
  if (report.correctedFromId === null || report.correctionDiff === null) return undefined;
  const parent = reports.find(({ id }) => id === report.correctedFromId);
  if (parent === undefined) return undefined;
  const labels = kind === 'asq' ? asqCorrectionFieldPresentations : healthExamFieldPresentations;
  const currentData = kind === 'asq' ? report.report : report.exam;
  const parentData = kind === 'asq' ? parent.report : parent.exam;
  const container = createElement('section', 'report-correction-diff');
  container.append(
    createElement(
      'strong',
      'report-correction-diff__title',
      `第 ${report.revisionNumber} 版相对第 ${parent.revisionNumber} 版的差异`,
    ),
  );
  const list = createElement('ul', 'report-correction-diff__list');
  for (const path of report.correctionDiff.changedFields) {
    const before = correctionValueText(kind, path, nestedReportValue(parentData, path));
    const after = correctionValueText(kind, path, nestedReportValue(currentData, path));
    list.append(createElement('li', undefined, `${labels[path]}：${before} → ${after}`));
  }
  if (report.correctionDiff.sourceChanged) {
    list.append(
      createElement(
        'li',
        undefined,
        `报告原件：${parent.source.fileName} → ${report.source.fileName}`,
      ),
    );
  }
  container.append(list);
  return container;
}

function reportCorrectionReviewKey(report) {
  if (report.correctedFromId === null || report.correctionDiff === null) return null;
  return JSON.stringify([
    report.id,
    report.version,
    report.correctedFromId,
    report.revisionNumber,
    report.correctionDiff.changedFields,
    report.correctionDiff.sourceChanged,
  ]);
}

function reportCorrectionReviewMatches(kind, report) {
  const key = reportCorrectionReviewKey(report);
  return (
    key !== null &&
    (kind === 'asq'
      ? clientState.asqReviewedCorrection === key
      : clientState.healthExamReviewedCorrection === key)
  );
}

function clearReportCorrectionReview(kind) {
  if (kind === 'asq') clientState.asqReviewedCorrection = null;
  else clientState.healthExamReviewedCorrection = null;
  const container = kind === 'asq' ? elements.asqReportList : elements.healthExamReportList;
  for (const checkbox of container.querySelectorAll('.report-correction-review input')) {
    checkbox.checked = false;
  }
  for (const button of container.querySelectorAll('[data-correction-review-required="true"]')) {
    button.dataset.correctionReviewCurrent = 'false';
    button.disabled = true;
  }
}

function createReportCorrectionReviewControl(kind, report, confirmButton) {
  const key = reportCorrectionReviewKey(report);
  if (key === null || report.status !== 'draft') return undefined;
  const parent = reportCorrectionParent(kind, report);
  if (parent === undefined) return undefined;
  const canConfirm = kind === 'asq' ? clientState.asqCanConfirm : clientState.healthExamCanConfirm;
  const reviewed = reportCorrectionReviewMatches(kind, report);
  const checkbox = createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = reviewed;
  checkbox.disabled = !canConfirm;
  confirmButton.dataset.correctionReviewRequired = 'true';
  confirmButton.dataset.correctionReviewCurrent = String(reviewed);
  confirmButton.disabled = !canConfirm || !reviewed;
  checkbox.addEventListener('change', () => {
    if (kind === 'asq') clientState.asqReviewedCorrection = checkbox.checked ? key : null;
    else clientState.healthExamReviewedCorrection = checkbox.checked ? key : null;
    confirmButton.dataset.correctionReviewCurrent = String(checkbox.checked);
    if (kind === 'asq') updateAsqControlAvailability();
    else updateHealthExamControlAvailability();
  });
  const label = createElement('label', 'report-correction-review');
  label.append(
    checkbox,
    createElement(
      'span',
      undefined,
      `我已逐项核对第 ${report.revisionNumber} 版相对第 ${parent.revisionNumber} 版的上述差异`,
    ),
  );
  return label;
}

function healthExamStatusBadge(report) {
  const statusClass =
    report.status === 'draft'
      ? 'is-monitoring'
      : report.status === 'confirmed' && report.isCurrent
        ? 'is-on-schedule'
        : 'is-retired';
  return createElement(
    'span',
    `asq-result-badge ${statusClass}`,
    report.status === 'draft'
      ? report.correctedFromId === null
        ? '待监护人确认'
        : '修正版草稿'
      : report.status === 'confirmed'
        ? report.isCurrent
          ? `当前有效 · 第 ${report.revisionNumber} 版`
          : `修正前版本 · 第 ${report.revisionNumber} 版`
        : report.confirmedAt === null
          ? report.correctedFromId === null
            ? '已放弃草稿'
            : `已放弃修正版 · 第 ${report.revisionNumber} 版`
          : `已停用历史 · 第 ${report.revisionNumber} 版`,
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
    details.dataset.reportId = report.id;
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
    const correctionDiff = createReportCorrectionDiff(
      report,
      clientState.healthExamReports,
      'health',
    );
    if (correctionDiff !== undefined) detail.append(correctionDiff);
    if (report.exam.assessment.length > 0) {
      detail.append(
        createElement('p', 'asq-report-entry__notes', `检查结论：${report.exam.assessment}`),
      );
    }
    const actions = createElement('div', 'asq-report-entry__actions');
    let correctionReviewControl;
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
        [
          'confirm',
          '监护人确认',
          'secondary-button',
          () => void mutateHealthExam(report, 'confirm'),
        ],
        ['discard', '放弃草稿', 'danger-button', () => void discardHealthExam(report)],
      ]) {
        const button = createElement('button', className, label);
        button.type = 'button';
        button.dataset.healthExamAction = action;
        button.addEventListener('click', handler);
        if (action === 'confirm') {
          correctionReviewControl = createReportCorrectionReviewControl('health', report, button);
        }
        actions.append(button);
      }
    } else if (report.status === 'confirmed' && report.isCurrent) {
      const hasActiveCorrection = clientState.healthExamReports.some(
        (candidate) =>
          candidate.correctedFromId === report.id && !isDiscardedReportCorrection(candidate),
      );
      if (!hasActiveCorrection) {
        const correctionButton = createElement('button', 'secondary-button', '创建修正版');
        correctionButton.type = 'button';
        correctionButton.dataset.healthExamAction = 'correct';
        correctionButton.addEventListener('click', () => beginHealthExamCorrection(report));
        actions.append(correctionButton);
      }
      const deactivateButton = createElement('button', 'danger-button', '停用记录');
      deactivateButton.type = 'button';
      deactivateButton.dataset.healthExamAction = 'deactivate';
      deactivateButton.addEventListener('click', () => void deactivateHealthExam(report));
      actions.append(deactivateButton);
    }
    const deleteButton = createElement('button', 'danger-button', '永久删除');
    deleteButton.type = 'button';
    deleteButton.dataset.healthExamAction = 'delete';
    deleteButton.dataset.canPermanentlyDelete = String(report.canPermanentlyDelete);
    const deleteUnavailableReason = reportPermanentDeletionUnavailableReason('health', report);
    deleteButton.setAttribute(
      'aria-label',
      `永久删除 ${report.exam.ageMonths} 月龄体检报告${
        deleteUnavailableReason === undefined ? '' : `；当前不可用：${deleteUnavailableReason}`
      }`,
    );
    deleteButton.disabled = !clientState.healthExamCanDelete || !report.canPermanentlyDelete;
    if (deleteUnavailableReason !== undefined) deleteButton.title = deleteUnavailableReason;
    deleteButton.addEventListener('click', () => void deleteHealthExam(report));
    actions.append(deleteButton);
    if (correctionReviewControl !== undefined) detail.append(correctionReviewControl);
    detail.append(actions);
    if (deleteUnavailableReason !== undefined) {
      detail.append(createElement('p', 'report-deletion-note', deleteUnavailableReason));
    }
    details.append(summary, detail);
    fragment.append(details);
  }
  elements.healthExamReportList.replaceChildren(fragment);
  renderHealthExamTrend();
  updateHealthExamControlAvailability();
}

function renderHealthExamTrend() {
  const reports = clientState.healthExamReports
    .filter(({ status, isCurrent }) => status === 'confirmed' && isCurrent)
    .toSorted((left, right) => left.exam.examDate.localeCompare(right.exam.examDate));
  if (reports.length === 0) {
    const empty = createElement('div', 'child-profile-empty child-profile-empty--compact');
    empty.append(
      createElement('strong', undefined, '还没有已确认记录'),
      createElement('span', undefined, '监护人确认后，这里会展示生长测量轨迹。'),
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
  clearReportCorrectionReview('health');
  clientState.healthExamCanEdit = collection.canEdit;
  clientState.healthExamCanReadSource = collection.canReadSource;
  clientState.healthExamCanCorrectWithSavedSource = collection.canCorrectWithSavedSource;
  clientState.healthExamCanCorrectWithNewSource = collection.canCorrectWithNewSource;
  clientState.healthExamCanDiscardDraft = collection.canDiscardDraft;
  clientState.healthExamCanConfirm = collection.canConfirm;
  clientState.healthExamCanDeactivate = collection.canDeactivate;
  clientState.healthExamCanDelete = collection.canDelete;
  clientState.healthExamReports = collection.reports;
  clientState.healthExamLoadState = 'ready';
  setText(elements.healthExamAccessState, collection.canConfirm ? '可确认报告' : '可保存草稿');
  elements.healthExamAccessState.className = 'connection-state is-ready';
  renderHealthExamReports();
  renderAdminPendingSummary();
}

async function loadHealthExamReports(announce = false) {
  if (!clientState.authenticated || clientState.healthExamBusy) return;
  const generation = ++clientState.healthExamRequestGeneration;
  clientState.healthExamBusy = true;
  clientState.healthExamLoadState = 'loading';
  renderAdminPendingSummary();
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
      clientState.healthExamCanEdit = false;
      clientState.healthExamCanReadSource = false;
      clientState.healthExamCanCorrectWithSavedSource = false;
      clientState.healthExamCanCorrectWithNewSource = false;
      clientState.healthExamCanDiscardDraft = false;
      clientState.healthExamCanConfirm = false;
      clientState.healthExamCanDeactivate = false;
      clientState.healthExamCanDelete = false;
      setText(elements.healthExamFormStatus, `${normalized.publicMessage} 请重新载入体检报告。`);
      renderHealthExamUnavailable('无法读取体检报告', normalized.publicMessage);
      renderAdminPendingSummary();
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
    (file === undefined &&
      !clientState.backgroundReports?.has('health') &&
      clientState.healthExamEditingReport === null &&
      (clientState.healthExamCorrectingReport === null ||
        !clientState.healthExamCanCorrectWithSavedSource)) ||
    (file !== undefined && !validAsqSourceFile(file))
  ) {
    return Object.freeze({
      error: '请选择不超过 8 MiB 的 PDF、JPG 或 PNG 原件。',
      control: elements.healthExamSourceFile,
    });
  }
  if (
    clientState.healthExamCorrectingReport !== null &&
    file !== undefined &&
    !clientState.healthExamCanCorrectWithNewSource
  )
    return Object.freeze({
      error: '当前账号不能上传替换原件。',
      control: elements.healthExamSourceFile,
    });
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
  if (clientState.backgroundReports?.has('health'))
    return clientState.backgroundReports.save('health', form.exam);
  const editing = clientState.healthExamEditingReport;
  const correcting = clientState.healthExamCorrectingReport;
  const uploadedFile =
    form.file === clientState.healthExamRetainedSourceFile ? undefined : form.file;
  const target =
    editing !== null
      ? `edit:${editing.id}:${editing.version}`
      : correcting !== null
        ? `correct:${correcting.id}:${correcting.version}`
        : 'create';
  const generation = ++clientState.healthExamRequestGeneration;
  const sessionGeneration = clientState.sessionGeneration;
  const csrfToken = clientState.csrfToken;
  const controller = new globalThis.AbortController();
  let saveTimedOut = false;
  const timeout = globalThis.setTimeout(() => {
    if (clientState.healthExamSaveAbortController !== controller) return;
    saveTimedOut = true;
    controller.abort();
  }, STRUCTURED_REPORT_SAVE_TIMEOUT_MS);
  clientState.healthExamSaveAbortController?.abort();
  clientState.healthExamSaveAbortController = controller;
  clientState.healthExamBusy = true;
  let dataBase64 = '';
  let savedCorrectionDraft;
  try {
    elements.healthExamPanel.setAttribute('aria-busy', 'true');
    updateHealthExamControlAvailability();
    const signature = JSON.stringify(form.exam);
    const retry = clientState.healthExamRetry;
    const idempotencyKey =
      retry !== undefined &&
      retry.target === target &&
      retry.signature === signature &&
      retry.file === uploadedFile
        ? retry.idempotencyKey
        : randomIdempotencyKey();
    clientState.healthExamRetry = Object.freeze({
      target,
      signature,
      file: uploadedFile,
      idempotencyKey,
    });
    if (uploadedFile !== undefined) {
      dataBase64 = await asqFileToBase64(uploadedFile, controller.signal);
    }
    if (
      !clientState.authenticated ||
      generation !== clientState.healthExamRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration ||
      csrfToken !== clientState.csrfToken ||
      clientState.healthExamSaveAbortController !== controller
    ) {
      return;
    }
    const payload = await requestJson(
      editing !== null
        ? `/pilot/v1/health-exams/${encodeURIComponent(editing.id)}/draft`
        : correcting !== null
          ? `/pilot/v1/health-exams/${encodeURIComponent(correcting.id)}/corrections`
          : '/pilot/v1/health-exams',
      {
        method: editing === null ? 'POST' : 'PATCH',
        headers: postHeaders(csrfToken, idempotencyKey),
        body: JSON.stringify({
          ...(editing !== null
            ? { expectedVersion: editing.version }
            : correcting !== null
              ? { expectedVersion: correcting.version }
              : {}),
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
        timeoutMs: STRUCTURED_REPORT_SAVE_TIMEOUT_MS,
        signal: controller.signal,
      },
    );
    if (
      !clientState.authenticated ||
      generation !== clientState.healthExamRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration ||
      csrfToken !== clientState.csrfToken ||
      clientState.healthExamSaveAbortController !== controller
    ) {
      return;
    }
    const collection = healthExamCollectionFromPayload(payload);
    if (collection === undefined)
      throw new AlphaRequestError(500, 'invalid_response', '保存响应中的体检报告无效。');
    savedCorrectionDraft =
      correcting === null
        ? undefined
        : collection.reports.find(
            (report) => report.correctedFromId === correcting.id && report.status === 'draft',
          );
    applyHealthExamCollection(collection);
    resetHealthExamForm(
      correcting === null
        ? '体检报告草稿已加密保存；需要监护人确认后才会用于后续问答。'
        : '修正版草稿已保存；请在资料库核对差异，再由监护人确认切换。',
    );
    selectRecordWorkspaceView('health', 'library');
    showToast(correcting === null ? '体检报告草稿已保存。' : '体检报告修正版草稿已保存。');
  } catch (error) {
    if (
      generation !== clientState.healthExamRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration ||
      csrfToken !== clientState.csrfToken ||
      clientState.healthExamSaveAbortController !== controller
    ) {
      return;
    }
    if (saveTimedOut) {
      const message = '保存超时，输入和原件仍保留，可重试。';
      setText(elements.healthExamFormStatus, message);
      showToast(message, true);
      return;
    }
    const normalized = normalizeError(error);
    if (normalized.status === 401) clearSession(true);
    else
      setText(elements.healthExamFormStatus, `${normalized.publicMessage} 当前输入和原件仍保留。`);
    showToast(normalized.publicMessage, true);
  } finally {
    globalThis.clearTimeout(timeout);
    dataBase64 = '';
    if (clientState.healthExamSaveAbortController === controller) {
      clientState.healthExamSaveAbortController = undefined;
      clientState.healthExamBusy = false;
      elements.healthExamPanel.setAttribute('aria-busy', 'false');
      updateHealthExamControlAvailability();
    }
  }
  if (
    savedCorrectionDraft !== undefined &&
    clientState.authenticated &&
    generation === clientState.healthExamRequestGeneration &&
    sessionGeneration === clientState.sessionGeneration &&
    csrfToken === clientState.csrfToken
  ) {
    void editHealthExam(savedCorrectionDraft, true);
  }
}

async function mutateHealthExam(report, action) {
  if (action === 'confirm' && !clientState.healthExamCanConfirm) return;
  if (!clientState.authenticated || clientState.healthExamBusy) return;
  const correctionParent =
    action === 'confirm' && report.correctedFromId !== null
      ? reportCorrectionParent('health', report)
      : undefined;
  if (action === 'confirm' && report.correctedFromId !== null && correctionParent === undefined) {
    showToast('修正版对应的历史版本不完整，请刷新后重试。', true);
    return;
  }
  if (
    action === 'confirm' &&
    report.correctedFromId !== null &&
    !reportCorrectionReviewMatches('health', report)
  ) {
    showToast('请先逐项核对并勾选当前修正版差异。', true);
    return;
  }
  if (
    action === 'confirm' &&
    report.correctedFromId !== null &&
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm(
      `确认已核对第 ${report.revisionNumber} 版与第 ${correctionParent.revisionNumber} 版的差异，并将修正版设为当前有效记录吗？\n\n原版本会作为可追溯历史保留。`,
    )
  ) {
    return;
  }
  const path =
    action === 'discard'
      ? `/pilot/v1/health-exams/${encodeURIComponent(report.id)}/draft`
      : action === 'delete'
        ? `/pilot/v1/health-exams/${encodeURIComponent(report.id)}`
        : `/pilot/v1/health-exams/${encodeURIComponent(report.id)}/${action}`;
  const generation = ++clientState.healthExamRequestGeneration;
  const sessionGeneration = clientState.sessionGeneration;
  const csrfToken = clientState.csrfToken;
  clientState.healthExamBusy = true;
  updateHealthExamControlAvailability();
  let reloadAfterConflict = false;
  try {
    const payload = await requestJson(path, {
      method: action === 'discard' || action === 'delete' ? 'DELETE' : 'POST',
      headers: postHeaders(csrfToken, randomIdempotencyKey()),
      body: JSON.stringify({
        expectedVersion: report.version,
        ...(action === 'confirm' && report.correctedFromId !== null
          ? { reviewedCorrectionDiff: true }
          : {}),
        ...(action === 'delete' ? { confirmPermanentDeletion: true } : {}),
      }),
    });
    if (
      !clientState.authenticated ||
      generation !== clientState.healthExamRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration ||
      csrfToken !== clientState.csrfToken
    )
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
          : action === 'deactivate'
            ? '体检报告已停用。'
            : '体检报告和原件已永久删除。',
    );
    if (action === 'delete') {
      const deletedEditedReport = clientState.healthExamEditingReport?.id === report.id;
      if (deletedEditedReport) {
        resetHealthExamForm('体检报告和原件已永久删除；编辑状态已清空。');
      } else {
        revokeHealthExamPreview();
      }
    }
  } catch (error) {
    if (
      generation !== clientState.healthExamRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration ||
      csrfToken !== clientState.csrfToken
    ) {
      return;
    }
    const normalized = normalizeError(error);
    if (normalized.status === 401) clearSession(true);
    else if (normalized.status === 409) {
      reloadAfterConflict = true;
      clearReportCorrectionReview('health');
    }
    showToast(normalized.publicMessage, true);
  } finally {
    if (generation === clientState.healthExamRequestGeneration) {
      clientState.healthExamBusy = false;
      updateHealthExamControlAvailability();
    }
  }
  if (
    reloadAfterConflict &&
    clientState.authenticated &&
    sessionGeneration === clientState.sessionGeneration
  ) {
    void loadHealthExamReports();
  }
}

async function fetchHealthExamSourceFile(report, signal) {
  const response = await globalThis.fetch(
    `/pilot/v1/health-exams/${encodeURIComponent(report.id)}/source`,
    { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal },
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
  if (
    blob.size !== report.source.sizeBytes ||
    blob.size < 1 ||
    blob.size > ASQ_SOURCE_MAX_BYTES ||
    responseMimeType !== report.source.mimeType
  )
    throw new AlphaRequestError(500, 'invalid_response', '读取的体检报告原件无效。');
  return new globalThis.File([blob], report.source.fileName, { type: report.source.mimeType });
}

async function previewHealthExamSource(report) {
  if (!clientState.healthExamCanReadSource) return;
  if (!clientState.authenticated || clientState.healthExamBusy) return;
  abortHealthExamRequest();
  const generation = ++clientState.healthExamRequestGeneration;
  const sessionGeneration = clientState.sessionGeneration;
  const controller = new globalThis.AbortController();
  clientState.healthExamAbortController = controller;
  const timeout = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  clientState.healthExamBusy = true;
  elements.healthExamPanel.setAttribute('aria-busy', 'true');
  updateHealthExamControlAvailability();
  try {
    const file = await fetchHealthExamSourceFile(report, controller.signal);
    if (
      !clientState.authenticated ||
      generation !== clientState.healthExamRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration
    ) {
      return;
    }
    showHealthExamPreview(file);
    selectRecordWorkspaceView('health', 'import');
    elements.healthExamSourcePreview.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (error) {
    if (
      generation !== clientState.healthExamRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    if (normalized.status === 401) clearSession(true);
    else showToast(normalized.publicMessage, true);
  } finally {
    globalThis.clearTimeout(timeout);
    if (generation === clientState.healthExamRequestGeneration) {
      clientState.healthExamAbortController = undefined;
      clientState.healthExamBusy = false;
      elements.healthExamPanel.setAttribute('aria-busy', 'false');
      updateHealthExamControlAvailability();
    }
  }
}

async function downloadHealthExamSource(report) {
  if (!clientState.healthExamCanReadSource) return;
  if (!clientState.authenticated || clientState.healthExamBusy) return;
  abortHealthExamRequest();
  const generation = ++clientState.healthExamRequestGeneration;
  const sessionGeneration = clientState.sessionGeneration;
  const controller = new globalThis.AbortController();
  clientState.healthExamAbortController = controller;
  const timeout = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  clientState.healthExamBusy = true;
  elements.healthExamPanel.setAttribute('aria-busy', 'true');
  updateHealthExamControlAvailability();
  let objectUrl;
  try {
    const file = await fetchHealthExamSourceFile(report, controller.signal);
    if (
      !clientState.authenticated ||
      generation !== clientState.healthExamRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration
    ) {
      return;
    }
    objectUrl = globalThis.URL.createObjectURL(file);
    const anchor = createElement('a');
    anchor.href = objectUrl;
    anchor.download = file.name;
    anchor.hidden = true;
    documentRef.body.append(anchor);
    anchor.click();
    anchor.remove();
  } catch (error) {
    if (
      generation !== clientState.healthExamRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    if (normalized.status === 401) clearSession(true);
    else showToast(normalized.publicMessage, true);
  } finally {
    globalThis.clearTimeout(timeout);
    if (objectUrl !== undefined) globalThis.URL.revokeObjectURL(objectUrl);
    if (generation === clientState.healthExamRequestGeneration) {
      clientState.healthExamAbortController = undefined;
      clientState.healthExamBusy = false;
      elements.healthExamPanel.setAttribute('aria-busy', 'false');
      updateHealthExamControlAvailability();
    }
  }
}

async function editHealthExam(report, afterCorrectionSave = false) {
  if (
    !clientState.authenticated ||
    clientState.healthExamBusy ||
    report.status !== 'draft' ||
    !clientState.healthExamCanEdit
  ) {
    return;
  }
  abortHealthExamRequest();
  const generation = ++clientState.healthExamRequestGeneration;
  const sessionGeneration = clientState.sessionGeneration;
  const controller = new globalThis.AbortController();
  clientState.healthExamAbortController = controller;
  const timeout = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  clientState.healthExamBusy = true;
  elements.healthExamPanel.setAttribute('aria-busy', 'true');
  setText(
    elements.healthExamFormStatus,
    afterCorrectionSave ? '修正版草稿已保存，正在打开编辑表单…' : '正在载入草稿…',
  );
  updateHealthExamControlAvailability();
  try {
    const file = clientState.healthExamCanReadSource
      ? await fetchHealthExamSourceFile(report, controller.signal)
      : undefined;
    if (
      !clientState.authenticated ||
      generation !== clientState.healthExamRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration
    ) {
      return;
    }
    resetHealthExamForm('正在载入已保存的体检草稿。');
    clientState.healthExamEditingReport = report;
    clientState.healthExamSourceFile = file;
    clientState.healthExamRetainedSourceFile = file;
    const editingCorrection = report.correctedFromId !== null;
    const correctionParent = reportCorrectionParent('health', report);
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
      file === undefined
        ? '可核对并编辑草稿字段，也可选择替换文件。'
        : editingCorrection
          ? `沿用第 ${report.revisionNumber} 版修正版原件：${file.name}；主动选择新文件才会替换。`
          : `沿用已保存原件：${file.name}；主动选择新文件才会替换。`,
    );
    setText(
      elements.healthExamFormTitle,
      editingCorrection ? '编辑待确认体检修正版' : '编辑体检报告草稿',
    );
    setText(
      elements.healthExamFormVersion,
      editingCorrection && correctionParent !== undefined
        ? `第 ${report.revisionNumber} 版 · 修正第 ${correctionParent.revisionNumber} 版`
        : `v${report.version} · child-health-exam/v1`,
    );
    elements.healthExamCorrectionParentButton.hidden = correctionParent === undefined;
    if (correctionParent !== undefined) {
      setText(
        elements.healthExamCorrectionParentButton,
        `查看被修正的第 ${correctionParent.revisionNumber} 版`,
      );
    }
    setText(
      elements.healthExamFormStatus,
      afterCorrectionSave
        ? '修正版草稿已保存，继续修改后请再次逐项核对。'
        : editingCorrection
          ? '正在编辑待确认修正版；其前一版保持只读，保存后需重新核对差异。'
          : '体检报告草稿已载入；修改后请再次核对。',
    );
    if (file !== undefined) showHealthExamPreview(file);
    selectRecordWorkspaceView('health', 'import');
    elements.healthExamForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
    updateHealthExamControlAvailability();
  } catch (error) {
    if (
      generation !== clientState.healthExamRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    if (normalized.status === 401) clearSession(true);
    else {
      setText(
        elements.healthExamFormStatus,
        afterCorrectionSave
          ? '修正版草稿已保存，但编辑表单未能载入；可从资料库重新打开。'
          : `${normalized.publicMessage} 无法开始编辑体检草稿。`,
      );
      showToast(normalized.publicMessage, true);
    }
  } finally {
    globalThis.clearTimeout(timeout);
    if (generation === clientState.healthExamRequestGeneration) {
      clientState.healthExamAbortController = undefined;
      clientState.healthExamBusy = false;
      elements.healthExamPanel.setAttribute('aria-busy', 'false');
      updateHealthExamControlAvailability();
    }
  }
}

function beginHealthExamCorrection(report) {
  if (
    report.status !== 'confirmed' ||
    !report.isCurrent ||
    (!clientState.healthExamCanCorrectWithNewSource &&
      !clientState.healthExamCanCorrectWithSavedSource) ||
    clientState.healthExamBusy
  ) {
    return;
  }
  resetHealthExamForm('正在创建修正版；请修改需要纠正的字段并重新核对。');
  clientState.healthExamCorrectingReport = report;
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
    reportCorrectionSourceLabel(report, clientState.healthExamCanCorrectWithSavedSource),
  );
  setText(elements.healthExamFormTitle, '创建体检报告修正版');
  setText(elements.healthExamFormVersion, `新修正版 · 修正第 ${report.revisionNumber} 版`);
  elements.healthExamCorrectionParentButton.hidden = false;
  setText(elements.healthExamCorrectionParentButton, `查看被修正的第 ${report.revisionNumber} 版`);
  selectRecordWorkspaceView('health', 'import');
  elements.healthExamForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
  elements.healthExamDate.focus();
  updateHealthExamControlAvailability();
}

async function discardHealthExam(report) {
  if (!clientState.healthExamCanDiscardDraft) return;
  if (globalThis.confirm(`确定放弃 ${report.exam.ageMonths} 月龄的体检报告草稿吗？`))
    await mutateHealthExam(report, 'discard');
}

async function deactivateHealthExam(report) {
  if (!clientState.healthExamCanDeactivate) return;
  if (report.isCurrent && globalThis.confirm('确定停用这份当前有效体检报告吗？历史记录仍会保留。'))
    await mutateHealthExam(report, 'deactivate');
}

async function deleteHealthExam(report) {
  if (!clientState.healthExamCanDelete || !report.canPermanentlyDelete) return;
  if (
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm(
      `确定永久删除 ${report.exam.ageMonths} 月龄的这份体检报告吗？\n\n结构化数据和报告原件都会从本地数据库中删除，且无法恢复。`,
    )
  ) {
    return;
  }
  await mutateHealthExam(report, 'delete');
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
  if (value === undefined)
    return provider.mode === null ? undefined : legacyAsqDocumentParsingStatus(provider);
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
    (value.available && supportedMimeTypes.length < 1) ||
    supportedMimeTypes.some(
      (mimeType) => typeof mimeType !== 'string' || !ASQ_SOURCE_MIME_TYPES.has(mimeType),
    ) ||
    !Number.isSafeInteger(value.maxInputBytes) ||
    value.maxInputBytes < (value.available ? 1 : 0) ||
    (value.fallbackParser !== null && value.fallbackParser !== 'local_pipeline') ||
    (provider.mode === null &&
      (value.fallbackParser !== null || (selectedParser === 'local_pipeline' && value.available)))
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
    fallbackParser: value.fallbackParser,
    legacy: false,
  });
}

function asqBaseOcrFromPayload(value) {
  if (value.provider === null && value.capabilities === null) {
    return {
      mode: null,
      providerId: null,
      providerLabel: '基础 OCR 未启用',
      sourceLeavesDevice: false,
      supportedMimeTypes: [],
      maxInputBytes: 0,
    };
  }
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
  return Object.freeze({
    mode,
    providerId,
    providerLabel,
    sourceLeavesDevice,
    supportedMimeTypes: Object.freeze([...new Set(supportedMimeTypes)]),
    maxInputBytes,
  });
}

function asqOcrStatusFromPayload(value) {
  if (!isRecord(value)) return undefined;
  const provider = asqBaseOcrFromPayload(value);
  if (provider === undefined) return undefined;
  const documentParsing = asqDocumentParsingStatusFromPayload(value.documentParsing, provider);
  if (documentParsing === undefined) return undefined;
  return Object.freeze({
    ...provider,
    documentParsing,
    semanticAnalysis: asqSemanticStatusFromPayload(value.semanticAnalysis),
  });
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
    if (
      parser.fallbackParser === 'local_pipeline' &&
      provider.mode === 'local' &&
      asqCapabilitiesSupport(provider, mimeType, file.size)
    ) {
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
  if (!parser.available && parser.fallbackParser === null) {
    setText(
      elements.asqOcrStatus,
      `${parser.label}当前不可用。可以手工填写，或在资料解析设置中选择可用的解析器。`,
    );
    return;
  }
  if (file === undefined || !validAsqSourceFile(file)) {
    if (parser.selectedParser === 'qwen_ocr') {
      setText(
        elements.asqOcrStatus,
        parser.available
          ? `已选 ${parser.label} · ${parser.model}。PDF、JPG、PNG 原件只在逐次确认后发送；识别文字可继续由当前所选模型按含义匹配 ASQ-3 字段。`
          : `${parser.label} 当前不可用；请由管理员配置并批准 Qwen，也可手工填写。`,
      );
      return;
    }
    if (parser.selectedParser === 'docling_local') {
      setText(
        elements.asqOcrStatus,
        parser.available
          ? `已选 ${parser.label}。原件会交给本机 Docling 提取版面、表格与文字；开始解析时检查本地服务。先选择 PDF、JPG 或 PNG 原件。`
          : `${parser.label} 当前不可用，可手工填写。`,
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
      '当前可用的解析方式不支持这份原件；原件不会发送，可继续预览并手工录入。',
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
        ? `点击后会逐次确认，再把 PDF 原件直接发送给 ${parser.label} · ${parser.model} 进行原生解析${semanticLabel}。`
        : `点击后会逐次确认，再把图片原件发送给 ${parser.label} · ${parser.model} 进行 OCR${semanticLabel}。`,
    );
    return;
  }
  if (parser.selectedParser === 'docling_local') {
    setText(
      elements.asqOcrStatus,
      semantic.available
        ? `点击后由本机 Docling 提取版面、表格与文字；原件不离开本机。随后可逐次确认，把识别文字交给 ${asqSemanticProviderLabel(
            semantic,
          )} 做资料类型和近义字段匹配。`
        : '点击后由本机 Docling 提取版面、表格与文字；原件不离开本机。当前模型分析未启用，将使用本地字段匹配。',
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
        }${parser.fallbackParser ? ' · 本地回退' : ''}`
      : parser.selectedParser === 'docling_local'
        ? `本地实验 · ${parser.label} · 运行时探活 · ${
            semantic.available ? `${asqSemanticProviderLabel(semantic)} 理解` : '本地字段匹配'
          }${parser.fallbackParser ? ' · 基础 OCR 回退' : ''}`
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
      `当前会把${sourceDescription}给 ${plan.label} · qwen3.5-ocr，完成文字识别和直接字段提取。${semanticStep}结果用于表单预填，核对后可保存。\n\n本次确认只对这一次分析有效。是否继续？`,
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
      '当前可用的解析方式不支持这份原件；原件未发送，可继续手工录入。',
    );
    showToast('当前可用的解析方式不支持这份原件。', true);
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
            : '正在等待 Qwen3.5-OCR 原生解析 PDF 并返回结构化结果…'
          : consent.semanticAnalysisConsent
            ? '正在等待 Qwen3.5-OCR 识别图片，随后由当前所选模型做近义字段匹配…'
            : '正在等待 Qwen3.5-OCR 完成文字识别与结构化…'
      : plan.selectedParser === 'docling_local'
        ? plan.plannedFallback
          ? consent.semanticAnalysisConsent
            ? '正在使用基础本地 OCR 回退，随后由当前所选模型做近义字段匹配；原件不会离开本机…'
            : '正在使用基础本地 OCR 规则回退；原件不会离开本机，PDF 可能需要几十秒…'
          : consent.semanticAnalysisConsent
            ? '正在等待本地 Docling 提取版面、表格与文字，随后由当前所选模型做资料类型与近义字段匹配…'
            : '正在等待本地 Docling 提取版面、表格与文字并完成本地字段匹配…'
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
  clientState.asqSaveAbortController?.abort();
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
  const correcting = clientState.asqCorrectingReport;
  const editingCorrection = editing !== null && editing.correctedFromId !== null;
  const correctionParent = editingCorrection ? reportCorrectionParent('asq', editing) : undefined;
  setText(
    elements.asqFormTitle,
    correcting !== null
      ? '创建报告修正版'
      : editingCorrection
        ? '编辑待确认修正版'
        : editing === null
          ? '新增报告草稿'
          : '编辑报告草稿',
  );
  setText(
    elements.asqFormHelp,
    correcting !== null
      ? '基于当前有效报告创建新版本；保存后先核对差异，再由监护人确认切换。'
      : editingCorrection
        ? `正在编辑第 ${editing.revisionNumber} 版待确认修正版；其前一版保持只读，保存后需重新核对差异。`
        : editing === null
          ? '保存前请逐项对照原件；监护人确认后才会进入成长轨迹。'
          : '正在编辑既有草稿；默认沿用已保存原件，仅主动选择新文件时替换。',
  );
  setText(
    elements.asqFormMode,
    correcting !== null
      ? `新修正版 · 修正第 ${correcting.revisionNumber} 版`
      : editingCorrection && correctionParent !== undefined
        ? `第 ${editing.revisionNumber} 版 · 修正第 ${correctionParent.revisionNumber} 版`
        : editing === null
          ? 'ASQ-3 · 人工核对'
          : `草稿 v${editing.version} · 人工校正`,
  );
  const navigationParent = correcting ?? correctionParent;
  elements.asqCorrectionParentButton.hidden = navigationParent === undefined;
  if (navigationParent !== undefined) {
    setText(
      elements.asqCorrectionParentButton,
      `查看被修正的第 ${navigationParent.revisionNumber} 版`,
    );
  }
  setText(
    elements.asqSaveButton,
    clientState.asqBusy
      ? '正在保存…'
      : clientState.asqRetry
        ? '重试保存'
        : correcting !== null
          ? '保存修正版草稿'
          : editingCorrection
            ? '保存修正版修改'
            : editing === null
              ? '保存报告草稿'
              : '保存草稿修改',
  );
  setText(
    elements.asqResetButton,
    editing === null && correcting === null ? '清空未保存内容' : '取消编辑',
  );
}

function updateAsqSelectedFile(file) {
  clientState.asqRetry = undefined;
  for (const control of elements.asqReportForm.querySelectorAll('[data-ocr-suggestion]')) {
    control.value = '';
  }
  clearAsqOcrResult();
  clientState.asqFormSourceFile = file;
  if (file === undefined || !validAsqSourceFile(file)) {
    revokeAsqPreview();
    setText(
      elements.asqSelectedFile,
      clientState.asqEditingReport !== null && clientState.asqRetainedSourceFile !== undefined
        ? `沿用已保存原件：${clientState.asqRetainedSourceFile.name}；可重新选择 PDF、JPG 或 PNG 替换。`
        : clientState.asqCorrectingReport !== null
          ? reportCorrectionSourceLabel(
              clientState.asqCorrectingReport,
              clientState.asqCanCorrectWithSavedSource,
            )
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
  clientState.backgroundReports?.leave('asq');
  clearReportCorrectionReview('asq');
  clientState.asqRetry = undefined;
  clientState.asqCorrectingReport = null;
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
  const cancelledEdit =
    clientState.asqEditingReport !== null || clientState.asqCorrectingReport !== null;
  resetAsqEntryForm();
  setText(
    elements.asqFormStatus,
    cancelledEdit ? '已取消草稿编辑。' : '未保存的 ASQ-3 表单内容已清空。',
  );
  selectRecordWorkspaceView('asq', 'library', true);
}

function clearAsqRetry() {
  clientState.asqRetry = undefined;
  updateAsqFormMode();
}

function matchingAsqSaveIdempotencyKey(retry, file, reportSignature, targetSignature) {
  return retry !== undefined &&
    retry.file === file &&
    retry.reportSignature === reportSignature &&
    retry.targetSignature === targetSignature
    ? retry.idempotencyKey
    : undefined;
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
  const lineage = reportLineageFromPayload(value, ASQ_CORRECTION_FIELD_NAMES);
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
    lineage === undefined ||
    (lineage.revisionNumber === 1 && lineage.lineageRootId !== id) ||
    (lineage.isCurrent && value.status !== 'confirmed') ||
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
    ...lineage,
  });
}

function asqReportCollectionFromPayload(payload) {
  if (
    !isRecord(payload) ||
    typeof payload.canEdit !== 'boolean' ||
    typeof payload.canConfirm !== 'boolean' ||
    typeof payload.canDeactivate !== 'boolean' ||
    typeof payload.canDelete !== 'boolean' ||
    typeof payload.canReadSource !== 'boolean' ||
    typeof payload.canCorrectWithSavedSource !== 'boolean' ||
    typeof payload.canCorrectWithNewSource !== 'boolean' ||
    typeof payload.canDiscardDraft !== 'boolean' ||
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
  if (!validReportLineageCollection(reports)) return undefined;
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
    canDelete: payload.canDelete,
    canReadSource: payload.canReadSource,
    canCorrectWithSavedSource: payload.canCorrectWithSavedSource,
    canCorrectWithNewSource: payload.canCorrectWithNewSource,
    canDiscardDraft: payload.canDiscardDraft,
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
    return createElement(
      'span',
      'asq-result-badge is-monitoring',
      report.correctedFromId === null ? '待监护人确认' : '修正版草稿',
    );
  }
  if (report.status === 'confirmed') {
    return createElement(
      'span',
      `asq-result-badge ${report.isCurrent ? 'is-on-schedule' : 'is-retired'}`,
      report.isCurrent
        ? `当前有效 · 第 ${report.revisionNumber} 版`
        : `修正前版本 · 第 ${report.revisionNumber} 版`,
    );
  }
  return createElement(
    'span',
    'asq-result-badge is-retired',
    report.confirmedAt === null
      ? report.correctedFromId === null
        ? '已放弃草稿'
        : `已放弃修正版 · 第 ${report.revisionNumber} 版`
      : `已停用历史 · 第 ${report.revisionNumber} 版`,
  );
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
    details.dataset.reportId = report.id;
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
    const correctionDiff = createReportCorrectionDiff(report, clientState.asqReports, 'asq');
    if (correctionDiff !== undefined) detail.append(correctionDiff);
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
    let correctionReviewControl;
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
      const confirmButton = createElement('button', 'secondary-button', '监护人确认报告');
      confirmButton.type = 'button';
      confirmButton.dataset.asqAction = 'confirm';
      confirmButton.setAttribute(
        'aria-label',
        `确认 ${report.report.questionnaireIntervalMonths} 月龄 ASQ-3 报告`,
      );
      confirmButton.disabled = !clientState.asqCanConfirm;
      confirmButton.addEventListener('click', () => void handleAsqConfirm(report));
      correctionReviewControl = createReportCorrectionReviewControl('asq', report, confirmButton);
      const discardButton = createElement('button', 'danger-button', '放弃草稿');
      discardButton.type = 'button';
      discardButton.dataset.asqAction = 'discard';
      discardButton.setAttribute(
        'aria-label',
        `放弃 ${report.report.questionnaireIntervalMonths} 月龄 ASQ-3 报告草稿`,
      );
      discardButton.disabled = !clientState.asqCanDiscardDraft;
      discardButton.addEventListener('click', () => void handleAsqDiscard(report));
      actions.append(editButton, confirmButton, discardButton);
    } else if (report.status === 'confirmed' && report.isCurrent) {
      const hasActiveCorrection = clientState.asqReports.some(
        (candidate) =>
          candidate.correctedFromId === report.id && !isDiscardedReportCorrection(candidate),
      );
      if (!hasActiveCorrection) {
        const correctionButton = createElement('button', 'secondary-button', '创建修正版');
        correctionButton.type = 'button';
        correctionButton.dataset.asqAction = 'correct';
        correctionButton.setAttribute(
          'aria-label',
          `为 ${report.report.questionnaireIntervalMonths} 月龄 ASQ-3 报告创建修正版`,
        );
        correctionButton.disabled =
          !clientState.asqCanCorrectWithNewSource && !clientState.asqCanCorrectWithSavedSource;
        correctionButton.addEventListener('click', () => beginAsqCorrection(report));
        actions.append(correctionButton);
      }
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
    const deleteButton = createElement('button', 'danger-button', '永久删除');
    deleteButton.type = 'button';
    deleteButton.dataset.asqAction = 'delete';
    deleteButton.dataset.canPermanentlyDelete = String(report.canPermanentlyDelete);
    const deleteUnavailableReason = reportPermanentDeletionUnavailableReason('asq', report);
    deleteButton.setAttribute(
      'aria-label',
      `永久删除 ${report.report.questionnaireIntervalMonths} 月龄 ASQ-3 报告${
        deleteUnavailableReason === undefined ? '' : `；当前不可用：${deleteUnavailableReason}`
      }`,
    );
    deleteButton.disabled = !clientState.asqCanDelete || !report.canPermanentlyDelete;
    if (deleteUnavailableReason !== undefined) deleteButton.title = deleteUnavailableReason;
    deleteButton.addEventListener('click', () => void handleAsqDelete(report));
    actions.append(deleteButton);
    if (correctionReviewControl !== undefined) detail.append(correctionReviewControl);
    detail.append(actions);
    if (deleteUnavailableReason !== undefined) {
      detail.append(createElement('p', 'report-deletion-note', deleteUnavailableReason));
    }
    details.append(summary, detail);
    fragment.append(details);
  }
  elements.asqReportList.replaceChildren(fragment);
  updateAsqControlAvailability();
}

function renderAsqTrend() {
  const reports = clientState.asqReports
    .filter(({ status, isCurrent }) => status === 'confirmed' && isCurrent)
    .toSorted((left, right) => {
      const dateOrder = left.report.assessmentDate.localeCompare(right.report.assessmentDate);
      return dateOrder === 0 ? left.id.localeCompare(right.id) : dateOrder;
    });
  if (reports.length === 0) {
    const empty = createElement('div', 'child-profile-empty child-profile-empty--compact');
    empty.append(
      createElement('strong', undefined, '还没有已确认报告'),
      createElement('span', undefined, '监护人确认报告后，这里会按评测日期显示五领域轨迹。'),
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
  clearReportCorrectionReview('asq');
  clientState.asqCanEdit = collection.canEdit;
  clientState.asqCanReadSource = collection.canReadSource;
  clientState.asqCanCorrectWithSavedSource = collection.canCorrectWithSavedSource;
  clientState.asqCanCorrectWithNewSource = collection.canCorrectWithNewSource;
  clientState.asqCanDiscardDraft = collection.canDiscardDraft;
  clientState.asqCanConfirm = collection.canConfirm;
  clientState.asqCanDeactivate = collection.canDeactivate;
  clientState.asqCanDelete = collection.canDelete;
  clientState.asqReports = collection.reports;
  clientState.asqLoadState = 'ready';
  setText(
    elements.asqAccessState,
    collection.canConfirm ? '可确认报告' : collection.canEdit ? '可保存草稿' : '当前为只读',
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
  renderAdminPendingSummary();
}

function clearAsqReports() {
  clientState.asqRequestGeneration += 1;
  const saveController = clientState.asqSaveAbortController;
  clientState.asqSaveAbortController = undefined;
  saveController?.abort();
  clearReportCorrectionReview('asq');
  clientState.asqBusy = false;
  clientState.asqCanConfirm = false;
  clientState.asqCanDeactivate = false;
  clientState.asqCanDelete = false;
  clientState.asqCanEdit = false;
  clientState.asqCanReadSource = false;
  clientState.asqCanCorrectWithSavedSource = false;
  clientState.asqCanCorrectWithNewSource = false;
  clientState.asqCanDiscardDraft = false;
  clientState.asqCorrectingReport = null;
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
  selectRecordWorkspaceView('asq', 'library');
  renderAdminPendingSummary();
}

function updateAsqControlAvailability() {
  const ready = clientState.authenticated && clientState.asqLoadState === 'ready';
  const editingDisabled =
    !ready ||
    !clientState.asqCanEdit ||
    clientState.backgroundReports?.busy('asq') ||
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
  elements.asqCorrectionParentButton.disabled = !ready || clientState.asqBusy || clientState.busy;
  const ocrFile = currentAsqOcrSourceFile();
  elements.asqOcrButton.disabled =
    editingDisabled ||
    clientState.asqOcrStatusState !== 'ready' ||
    clientState.asqOcrProvider === undefined ||
    ocrFile === undefined ||
    !validAsqSourceFile(ocrFile) ||
    asqDocumentParsingPlan(clientState.asqOcrProvider, ocrFile) === undefined;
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
    clientState.asqEditingReport !== null ||
    clientState.asqCorrectingReport !== null;
  for (const button of elements.asqReportList.querySelectorAll('[data-asq-action]')) {
    const action = button.dataset.asqAction;
    const formActive =
      clientState.asqEditingReport !== null ||
      clientState.asqCorrectingReport !== null ||
      clientState.backgroundReports?.has('asq');
    const activeFormReport = clientState.asqEditingReport ?? clientState.asqCorrectingReport;
    button.disabled =
      !ready ||
      clientState.asqBusy ||
      clientState.busy ||
      (formActive &&
        (action === 'edit' ||
          action === 'correct' ||
          action === 'confirm' ||
          action === 'discard' ||
          action === 'delete')) ||
      (action === 'preview' && formActive && button.dataset.asqReportId !== activeFormReport?.id) ||
      (action === 'confirm' && !clientState.asqCanConfirm) ||
      (action === 'confirm' &&
        button.dataset.correctionReviewRequired === 'true' &&
        button.dataset.correctionReviewCurrent !== 'true') ||
      (action === 'correct' &&
        !clientState.asqCanCorrectWithNewSource &&
        !clientState.asqCanCorrectWithSavedSource) ||
      (action === 'edit' && !clientState.asqCanEdit) ||
      ((action === 'preview' || action === 'download') && !clientState.asqCanReadSource) ||
      (action === 'discard' && !clientState.asqCanDiscardDraft) ||
      (action === 'deactivate' && !clientState.asqCanDeactivate) ||
      (action === 'delete' &&
        (!clientState.asqCanDelete || button.dataset.canPermanentlyDelete !== 'true'));
  }
  clientState.backgroundReports?.update('asq');
}

async function loadAsqReports(announce = false) {
  if (!clientState.authenticated || clientState.asqBusy) return;
  const generation = ++clientState.asqRequestGeneration;
  clientState.asqBusy = true;
  clientState.asqLoadState = 'loading';
  renderAdminPendingSummary();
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
    clientState.asqCanReadSource = false;
    clientState.asqCanCorrectWithSavedSource = false;
    clientState.asqCanCorrectWithNewSource = false;
    clientState.asqCanDiscardDraft = false;
    clientState.asqCanConfirm = false;
    clientState.asqCanDeactivate = false;
    clientState.asqCanDelete = false;
    setText(elements.asqAccessState, '报告读取失败');
    elements.asqAccessState.className = 'connection-state is-error';
    setText(elements.asqFormStatus, `${normalized.publicMessage} 请重新载入报告。`);
    renderAsqUnavailable('无法读取 ASQ-3 报告', normalized.publicMessage);
    renderAdminPendingSummary();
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
    (file === undefined &&
      !clientState.backgroundReports?.has('asq') &&
      clientState.asqEditingReport === null &&
      (clientState.asqCorrectingReport === null || !clientState.asqCanCorrectWithSavedSource)) ||
    (file !== undefined && !validAsqSourceFile(file))
  ) {
    return invalidAsqForm('请选择不超过 8 MiB 的 PDF、JPG 或 PNG 原件。', elements.asqSourceFile);
  }
  if (
    clientState.asqCorrectingReport !== null &&
    file !== undefined &&
    !clientState.asqCanCorrectWithNewSource
  )
    return invalidAsqForm('当前账号不能上传替换原件。', elements.asqSourceFile);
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

function cancelledFileReadError() {
  return new AlphaRequestError(0, 'request_cancelled', '本地文件读取已取消。', true);
}

function fileArrayBufferWithSignal(file, signal) {
  if (signal === undefined) return file.arrayBuffer();
  if (signal.aborted) return Promise.reject(cancelledFileReadError());
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', handleAbort);
      callback(value);
    };
    const handleAbort = () => finish(reject, cancelledFileReadError());
    signal.addEventListener('abort', handleAbort, { once: true });
    let read;
    try {
      read = file.arrayBuffer();
    } catch (error) {
      finish(reject, error);
      return;
    }
    Promise.resolve(read).then(
      (buffer) => finish(resolve, buffer),
      (error) => finish(reject, error),
    );
  });
}

async function asqFileToBase64(file, signal) {
  const buffer = await fileArrayBufferWithSignal(file, signal);
  if (signal?.aborted) throw cancelledFileReadError();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  try {
    const chunkSize = 32_768;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      if (signal?.aborted) throw cancelledFileReadError();
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    if (signal?.aborted) throw cancelledFileReadError();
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

  if (clientState.backgroundReports?.has('asq'))
    return clientState.backgroundReports.save('asq', formValue.report);
  const editingReport = clientState.asqEditingReport;
  const correctingReport = clientState.asqCorrectingReport;
  const generation = ++clientState.asqRequestGeneration;
  const sessionGeneration = clientState.sessionGeneration;
  const csrfToken = clientState.csrfToken;
  const controller = new globalThis.AbortController();
  let saveTimedOut = false;
  const timeout = globalThis.setTimeout(() => {
    if (clientState.asqSaveAbortController !== controller) return;
    saveTimedOut = true;
    controller.abort();
  }, STRUCTURED_REPORT_SAVE_TIMEOUT_MS);
  clientState.asqSaveAbortController?.abort();
  clientState.asqSaveAbortController = controller;
  clientState.asqBusy = true;
  let dataBase64 = '';
  let savedCorrectionDraft;
  try {
    elements.asqPanel.setAttribute('aria-busy', 'true');
    updateAsqFormMode();
    setText(
      elements.asqFormStatus,
      formValue.file === undefined
        ? '正在保留已有原件并保存修改…'
        : '正在读取原件并加密保存报告草稿…',
    );
    updateAsqControlAvailability();
    const reportSignature = JSON.stringify(formValue.report);
    const targetSignature =
      editingReport !== null
        ? `edit:${editingReport.id}:${editingReport.version}`
        : correctingReport !== null
          ? `correct:${correctingReport.id}:${correctingReport.version}`
          : 'create';
    const retryIdempotencyKey = matchingAsqSaveIdempotencyKey(
      clientState.asqRetry,
      formValue.file,
      reportSignature,
      targetSignature,
    );
    const idempotencyKey = retryIdempotencyKey ?? randomIdempotencyKey();
    clientState.asqRetry = Object.freeze({
      file: formValue.file,
      reportSignature,
      targetSignature,
      idempotencyKey,
    });
    if (formValue.file !== undefined) {
      dataBase64 = await asqFileToBase64(formValue.file, controller.signal);
    }
    if (
      !clientState.authenticated ||
      generation !== clientState.asqRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration ||
      csrfToken !== clientState.csrfToken ||
      clientState.asqSaveAbortController !== controller
    ) {
      return;
    }
    const payload = await requestJson(
      editingReport !== null
        ? `/pilot/v1/asq3-reports/${encodeURIComponent(editingReport.id)}/draft`
        : correctingReport !== null
          ? `/pilot/v1/asq3-reports/${encodeURIComponent(correctingReport.id)}/corrections`
          : '/pilot/v1/asq3-reports',
      {
        method: editingReport === null ? 'POST' : 'PATCH',
        headers: postHeaders(csrfToken, idempotencyKey),
        body: JSON.stringify({
          ...(editingReport !== null
            ? { expectedVersion: editingReport.version }
            : correctingReport !== null
              ? { expectedVersion: correctingReport.version }
              : {}),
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
        timeoutMs: STRUCTURED_REPORT_SAVE_TIMEOUT_MS,
        signal: controller.signal,
      },
    );
    if (
      !clientState.authenticated ||
      generation !== clientState.asqRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration ||
      csrfToken !== clientState.csrfToken ||
      clientState.asqSaveAbortController !== controller
    ) {
      return;
    }
    const collection = asqReportCollectionFromPayload(payload);
    if (collection === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '保存响应缺少有效 ASQ-3 报告集合。');
    }
    savedCorrectionDraft =
      correctingReport === null
        ? undefined
        : collection.reports.find(
            (report) => report.correctedFromId === correctingReport.id && report.status === 'draft',
          );
    applyAsqReportCollection(collection);
    resetAsqEntryForm();
    selectRecordWorkspaceView('asq', 'library');
    setText(
      elements.asqFormStatus,
      correctingReport !== null
        ? '修正版草稿已保存；请在资料库核对差异，再由监护人确认切换。'
        : editingReport === null
          ? '报告草稿已保存；需要监护人确认后才会进入成长轨迹。'
          : '报告草稿修改已保存；需要监护人确认后才会进入成长轨迹。',
    );
    showToast(
      correctingReport !== null
        ? 'ASQ-3 修正版草稿已保存。'
        : editingReport === null
          ? 'ASQ-3 报告草稿已保存。'
          : 'ASQ-3 草稿修改已保存。',
    );
  } catch (error) {
    if (
      generation !== clientState.asqRequestGeneration ||
      sessionGeneration !== clientState.sessionGeneration ||
      csrfToken !== clientState.csrfToken ||
      clientState.asqSaveAbortController !== controller
    ) {
      return;
    }
    if (saveTimedOut) {
      const message = '保存超时，输入和原件仍保留，可重试。';
      setText(elements.asqFormStatus, message);
      showToast(message, true);
      return;
    }
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
    } else {
      setText(elements.asqFormStatus, `${normalized.publicMessage} 当前输入和所选原件仍保留。`);
      showToast(normalized.publicMessage, true);
    }
  } finally {
    globalThis.clearTimeout(timeout);
    dataBase64 = '';
    if (clientState.asqSaveAbortController === controller) {
      clientState.asqSaveAbortController = undefined;
      clientState.asqBusy = false;
      elements.asqPanel.setAttribute('aria-busy', 'false');
      updateAsqFormMode();
      updateAsqControlAvailability();
    }
  }
  if (
    savedCorrectionDraft !== undefined &&
    clientState.authenticated &&
    generation === clientState.asqRequestGeneration &&
    sessionGeneration === clientState.sessionGeneration &&
    csrfToken === clientState.csrfToken
  ) {
    void handleAsqEdit(savedCorrectionDraft, true);
  }
}

async function mutateAsqReport(report, action) {
  if (clientState.asqBusy || !clientState.authenticated) return;
  const correctionParent =
    action === 'confirm' && report.correctedFromId !== null
      ? reportCorrectionParent('asq', report)
      : undefined;
  if (action === 'confirm' && report.correctedFromId !== null && correctionParent === undefined) {
    showToast('修正版对应的历史版本不完整，请刷新后重试。', true);
    return;
  }
  if (
    action === 'confirm' &&
    report.correctedFromId !== null &&
    !reportCorrectionReviewMatches('asq', report)
  ) {
    showToast('请先逐项核对并勾选当前修正版差异。', true);
    return;
  }
  if (
    action === 'confirm' &&
    report.correctedFromId !== null &&
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm(
      `确认已核对第 ${report.revisionNumber} 版与第 ${correctionParent.revisionNumber} 版的差异，并将修正版设为当前有效报告吗？\n\n原版本会作为可追溯历史保留。`,
    )
  ) {
    return;
  }
  const paths = {
    confirm: `/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}/confirm`,
    discard: `/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}/draft`,
    deactivate: `/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}/deactivate`,
    delete: `/pilot/v1/asq3-reports/${encodeURIComponent(report.id)}`,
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
        : action === 'deactivate'
          ? '正在停用报告…'
          : '正在永久删除报告和原件…',
  );
  updateAsqControlAvailability();
  let reloadAfterConflict = false;
  try {
    const payload = await requestJson(paths[action], {
      method: action === 'discard' || action === 'delete' ? 'DELETE' : 'POST',
      headers: postHeaders(clientState.csrfToken, randomIdempotencyKey()),
      body: JSON.stringify({
        expectedVersion: report.version,
        ...(action === 'confirm' && report.correctedFromId !== null
          ? { reviewedCorrectionDiff: true }
          : {}),
        ...(action === 'delete' ? { confirmPermanentDeletion: true } : {}),
      }),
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
          : action === 'deactivate'
            ? 'ASQ-3 报告已停用，历史记录仍保留。'
            : 'ASQ-3 报告和原件已永久删除。',
    );
    if (action === 'delete') revokeAsqPreview();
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
  if (!clientState.asqCanReadSource) return;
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
    selectRecordWorkspaceView('asq', 'import');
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

async function handleAsqEdit(report, afterCorrectionSave = false) {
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
  setText(
    elements.asqFormStatus,
    afterCorrectionSave ? '修正版草稿已保存，正在打开编辑表单…' : '正在载入草稿…',
  );
  updateAsqControlAvailability();
  const controller = new globalThis.AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const blob = clientState.asqCanReadSource
      ? await fetchAsqSourceBlob(report, controller.signal)
      : undefined;
    if (!clientState.authenticated || generation !== clientState.asqRequestGeneration) return;
    const sourceFile =
      blob === undefined
        ? undefined
        : new globalThis.File([blob], report.source.fileName, {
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
      sourceFile === undefined
        ? '可核对并编辑草稿字段，也可选择替换文件。'
        : `沿用已保存原件：${sourceFile.name}；只有主动选择新文件才会在保存时替换。`,
    );
    updateAsqNotesCount();
    if (sourceFile !== undefined) showAsqSourcePreview(sourceFile, sourceFile.name);
    updateAsqFormMode();
    updateAsqOcrGuidance();
    setText(
      elements.asqFormStatus,
      afterCorrectionSave
        ? '修正版草稿已保存，继续修改后请再次逐项核对。'
        : '草稿字段已载入。修改后请再次逐项核对，并保存草稿修改。',
    );
    selectRecordWorkspaceView('asq', 'import');
    elements.asqReportForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
    elements.asqStage.focus();
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.asqRequestGeneration) return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) clearSession(true);
    else {
      setText(
        elements.asqFormStatus,
        afterCorrectionSave
          ? '修正版草稿已保存，但编辑表单未能载入；可从资料库重新打开。'
          : `${normalized.publicMessage} 无法开始编辑草稿。`,
      );
    }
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

function beginAsqCorrection(report) {
  if (
    clientState.asqBusy ||
    !clientState.authenticated ||
    (!clientState.asqCanCorrectWithNewSource && !clientState.asqCanCorrectWithSavedSource) ||
    report.status !== 'confirmed' ||
    !report.isCurrent
  ) {
    return;
  }
  resetAsqEntryForm();
  clientState.asqCorrectingReport = report;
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
    reportCorrectionSourceLabel(report, clientState.asqCanCorrectWithSavedSource),
  );
  updateAsqNotesCount();
  updateAsqFormMode();
  updateAsqOcrGuidance();
  setText(elements.asqFormStatus, '请只修改需要纠正的字段，逐项核对后保存修正版草稿。');
  selectRecordWorkspaceView('asq', 'import');
  elements.asqReportForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
  elements.asqStage.focus();
  updateAsqControlAvailability();
}

async function handleAsqConfirm(report) {
  if (!clientState.asqCanConfirm || report.status !== 'draft') return;
  await mutateAsqReport(report, 'confirm');
}

async function handleAsqDiscard(report) {
  if (!clientState.asqCanDiscardDraft || report.status !== 'draft') return;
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
  if (!clientState.asqCanDeactivate || report.status !== 'confirmed' || !report.isCurrent) return;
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

async function handleAsqDelete(report) {
  if (!clientState.asqCanDelete || !report.canPermanentlyDelete) return;
  if (
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm(
      `确定永久删除 ${report.report.questionnaireIntervalMonths} 月龄的这份 ASQ-3 报告吗？\n\n结构化数据和报告原件都会从本地数据库中删除，且无法恢复。`,
    )
  ) {
    return;
  }
  await mutateAsqReport(report, 'delete');
}

async function downloadAsqSource(report) {
  if (!clientState.asqCanReadSource) return;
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
      (value.execution !== expected.execution &&
        !(value.id === 'local_pipeline' && value.execution === 'cloud')) ||
      value.sourceLeavesDevice !== (value.execution === 'cloud') ||
      value.selected !== (value.id === payload.selectedDocumentParser) ||
      (value.selected && !value.available && value.id !== 'local_pipeline')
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
  if (parser?.id === 'local_pipeline') return '基础 OCR 未启用';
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
  if (parser.sourceLeavesDevice) return `${prefix}；识别时会再次确认原件外发`;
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
    return `${prefix}${parser.label} · ${parser.model}。每次仅在你确认后发送 PDF、JPG 或 PNG 原件；识别文字可继续交给当前所选模型匹配近义评估项。`;
  }
  if (parser.id === 'docling_local') {
    return `${prefix}${parser.label}。PDF、JPG、PNG 原件留在本机，由 Docling 提取版面、表格与文字；开始识别时检查服务。识别文字是否交给当前对话模型分析会另行逐次确认。`;
  }
  if (parser.sourceLeavesDevice)
    return `${prefix}${parser.label}。逐次确认后将报告图片发送给云端 OCR。`;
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
  if (
    provider.id === 'qwen' &&
    clientState.providerCanManage &&
    provider.configured &&
    conversationStreamEnabled()
  ) {
    const previewButton = createElement('button', 'secondary-button', '验证回答预览');
    previewButton.type = 'button';
    previewButton.dataset.providerAction = 'preview-test';
    previewButton.addEventListener('click', () =>
      handleProviderTest(provider.id, previewButton, true),
    );
    buttons.append(previewButton);
    form.append(
      createElement(
        'p',
        'provider-readonly-note',
        '验证回答预览会向千问发送一次合成测试，可能产生费用。',
      ),
    );
  }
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
      ({ id, version, status, isCurrent }) =>
        id === activeConversation.asq3Report.id &&
        version === activeConversation.asq3Report.version &&
        status === 'confirmed' &&
        isCurrent,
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
  renderChildResourceTarget();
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
      `${clientState.memberLabel} · ASQ-3 绑定报告已成为历史版本（只读）`,
    );
    elements.messageInput.placeholder = '绑定报告已成为历史版本，请用当前报告新建对话';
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
          : '先登录成员账号'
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
        ? '当前没有可用模型；请由系统管理员完成配置并选择后再开始对话。'
        : '模型已配置，但当前身份没有选择权限；请由系统管理员设为当前模型。',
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
    navigateAdminRoute('settings', {
      targetId: 'provider-section',
      focusTarget: true,
    });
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

const governanceRoleLabels = {
  primary_guardian: '主监护人',
  co_guardian: '辅助监护人',
  caregiver: '照护者',
};
const governanceActions = {
  set_co_guardian: '设为辅助监护人',
  set_caregiver: '设为照护者',
  grant_admin: '授予管理员职责',
  remove_admin: '收回管理员职责',
  revoke: '撤销成员资格',
  propose_primary: '发起主监护人交接',
  confirm_primary: '确认主监护人交接',
};

function governanceMemberLabel(memberId, relationship) {
  const relation = { wife: '妻子', husband: '丈夫' }[relationship];
  return relation ?? '家庭成员 · ' + memberId.slice(-8);
}

function availableGovernanceActions(state, member) {
  if (!state.canManage || member.status !== 'active') return [];
  const actions = [];
  if (member.memberId !== state.actorMemberId) {
    if (member.role === 'caregiver') actions.push('set_co_guardian');
    if (member.role === 'co_guardian' && !member.systemAdmin) actions.push('set_caregiver');
    if (member.role !== 'caregiver')
      actions.push(member.systemAdmin ? 'remove_admin' : 'grant_admin');
    if (member.role !== 'primary_guardian' && !member.systemAdmin) actions.push('revoke');
  }
  if (member.role !== 'primary_guardian' && state.pending?.targetMemberId !== member.memberId)
    actions.push('propose_primary');
  return actions;
}

function clearMemberGovernance() {
  clearPrivateReview();
  clientState.governanceGeneration += 1;
  elements.governanceBody.replaceChildren();
  elements.governancePanel.hidden = true;
  setText(elements.governanceStatus, '');
}

function syncMemberAdminAccess(canManage) {
  if (clientState.governanceAdmin === canManage) return;
  const previous = clientState.governanceAdmin;
  clientState.governanceAdmin = canManage;
  // An initial grant confirms the settings endpoints' own authorization checks.
  // Resetting here would discard an already authorized, in-flight provider test.
  if (previous === undefined && canManage) return;
  clearProviderSettings();
  clearKnowledgeSettings();
  clientState.catalogLookupStatusGeneration += 1;
  clientState.catalogLookupCanManage = false;
  elements.googleBooksApiKey.value = '';
  updateResourceLibraryAvailability();
  void loadProviderSettings();
  void loadKnowledgeSettings();
  void loadKnowledgeSources();
  void loadCatalogLookupStatus();
}

function renderMemberGovernance(state, previousAudit = []) {
  applyPrivateReviewAccess(state);
  syncMemberAdminAccess(state.canManage);
  const body = elements.governanceBody;
  body.replaceChildren();
  elements.governancePanel.hidden = false;
  const members = new Map(state.members.map((member) => [member.memberId, member]));
  const name = (id) => governanceMemberLabel(id, members.get(id)?.relationship);
  const pending = state.pending;
  if (pending) {
    const label = governanceMemberLabel(pending.targetMemberId, pending.relationship);
    const row = createElement('div', 'resource-subrecord-card');
    row.append(
      createElement(
        'strong',
        undefined,
        '待交接给' + label + '（' + governanceRoleLabels[pending.role] + '）',
      ),
    );
    if (state.canConfirmHandoff)
      row.append(
        actionButton(
          '确认交接',
          'primary-button',
          () =>
            void submitMemberGovernance(
              'confirm_primary',
              pending.targetMemberId,
              pending.revision,
              label,
            ),
        ),
      );
    else row.append(createElement('small', undefined, '等待现任主监护人确认。'));
    body.append(row);
  }
  if (!state.canManage) {
    setText(elements.governanceStatus, pending ? '' : '当前没有需要你确认的交接。');
    return;
  }
  setText(elements.governanceStatus, '');
  for (const member of state.members) {
    const row = createElement('div', 'resource-subrecord-card');
    const label = name(member.memberId);
    row.append(
      createElement(
        'strong',
        undefined,
        label + (state.actorMemberId === member.memberId ? '（本人）' : ''),
      ),
      createElement(
        'span',
        undefined,
        [
          governanceRoleLabels[member.role],
          member.systemAdmin && '系统管理员',
          member.status !== 'active' && '已撤销',
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    );
    const actions = availableGovernanceActions(state, member);
    if (actions.length) {
      const group = createElement('div', 'resource-subrecord-card__actions');
      const select = createElement('select');
      select.setAttribute('aria-label', label + '的成员操作');
      const prompt = createElement('option', undefined, '选择操作');
      prompt.value = '';
      select.append(prompt);
      for (const action of actions) {
        const option = createElement('option', undefined, governanceActions[action]);
        option.value = action;
        select.append(option);
      }
      const apply = actionButton('执行', 'secondary-button', () => {
        if (actions.includes(select.value))
          void submitMemberGovernance(select.value, member.memberId, state.revision, label);
      });
      apply.disabled = true;
      select.addEventListener('change', () => {
        apply.disabled = !actions.includes(select.value);
      });
      group.append(select, apply);
      row.append(group);
    }
    body.append(row);
  }
  body.append(createElement('h3', undefined, '授权记录'));
  const audit = [...previousAudit, ...state.audit];
  if (!audit.length) body.append(createElement('p', undefined, '暂无授权变更。'));
  for (const item of audit) {
    body.append(
      createElement(
        'p',
        undefined,
        formatProfileTimestamp(item.occurredAt) +
          ' · ' +
          name(item.actorMemberId) +
          ' → ' +
          name(item.targetMemberId) +
          ' · ' +
          governanceActions[item.action],
      ),
    );
  }
  if (state.nextBeforeRevision !== null)
    body.append(
      actionButton(
        '查看更早记录',
        'secondary-button',
        () =>
          void loadMemberGovernance({
            before: state.nextBeforeRevision,
            revision: state.revision,
            previousAudit: audit,
          }),
      ),
    );
}

async function loadMemberGovernance({ before, revision, previousAudit } = {}) {
  if (
    !clientState.authenticated ||
    globalThis.document.hidden ||
    clientState.adminRoutePath !== 'settings' ||
    clientState.governanceSaving
  )
    return;
  const generation = ++clientState.governanceGeneration;
  const panel = elements.governancePanel;
  const body = elements.governanceBody;
  body.replaceChildren();
  panel.hidden = false;
  setText(elements.governanceStatus, '正在读取成员权限…');
  try {
    const path =
      '/pilot/v1/member-governance' +
      (before === undefined ? '' : '?beforeRevision=' + encodeURIComponent(before));
    const state = await requestJson(path, { method: 'GET' });
    if (generation !== clientState.governanceGeneration) return;
    if (before !== undefined && state.revision !== revision) {
      await loadMemberGovernance();
      return;
    }
    renderMemberGovernance(state, previousAudit);
  } catch (error) {
    if (generation !== clientState.governanceGeneration) return;
    const failure = normalizeError(error);
    if (failure.status === 401) {
      clearSession(true);
      return;
    }
    if (failure.status === 403) {
      syncMemberAdminAccess(false);
      clearMemberGovernance();
      return;
    }
    setText(elements.governanceStatus, '成员权限读取失败，请重新载入。');
  }
}

async function submitMemberGovernance(action, targetMemberId, expectedRevision, label) {
  if (
    !clientState.authenticated ||
    clientState.adminRoutePath !== 'settings' ||
    clientState.governanceSaving
  )
    return;
  const question =
    action === 'revoke'
      ? '确定撤销' + label + '的成员资格吗？该成员将失去家庭访问权限，当前页面无法恢复其资格。'
      : '确定对' + label + '执行“' + governanceActions[action] + '”吗？';
  if (!globalThis.confirm(question)) return;
  const generation = ++clientState.governanceGeneration;
  const sessionGeneration = clientState.sessionGeneration;
  clientState.governanceSaving = true;
  elements.governanceBody.replaceChildren();
  setText(elements.governanceStatus, '正在提交…');
  try {
    await requestJson('/pilot/v1/member-governance/actions', {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken),
      body: JSON.stringify({ action, targetMemberId, expectedRevision }),
    });
    if (generation === clientState.governanceGeneration) showToast('成员权限已更新。');
  } catch (error) {
    if (generation !== clientState.governanceGeneration) return;
    const failure = normalizeError(error);
    if (failure.status === 401) {
      clearSession(true);
      return;
    }
    showToast(
      failure.status === 409
        ? '成员权限已变化，请核对最新记录。'
        : failure.status === 403
          ? '当前账号无法执行此操作。'
          : '请重新核对授权记录，确认操作结果。',
      true,
    );
  } finally {
    if (sessionGeneration === clientState.sessionGeneration) {
      clientState.governanceSaving = false;
      if (clientState.adminRoutePath === 'settings') await loadMemberGovernance();
    }
  }
}

// Private review lives only on the visible settings page. Keep its requests and rendered
// records separate from the assistant's conversation state and browser storage.
const privateReview = {
  actor: undefined,
  request: undefined,
  probe: undefined,
  timer: undefined,
};

function resetPrivateReviewResults() {
  privateReview.request?.abort();
  privateReview.request = undefined;
  elements.reviewResults.replaceChildren();
  elements.reviewDetail.replaceChildren();
  setText(elements.reviewStatus, '');
}

function clearPrivateReview() {
  privateReview.actor = undefined;
  globalThis.clearTimeout(privateReview.timer);
  privateReview.timer = undefined;
  privateReview.probe?.abort();
  privateReview.probe = undefined;
  resetPrivateReviewResults();
  elements.reviewKeyword.value = '';
  elements.reviewMember.replaceChildren();
  elements.reviewPanel.hidden = true;
}

function privateReviewVisible() {
  return (
    clientState.authenticated &&
    clientState.adminRoutePath === 'settings' &&
    !globalThis.document.hidden
  );
}

function applyPrivateReviewAccess(state) {
  if (!privateReviewVisible() || state.canManage !== true) {
    clearPrivateReview();
    return;
  }
  if (privateReview.actor !== state.actorMemberId) clearPrivateReview();
  privateReview.actor = state.actorMemberId;
  const selected = elements.reviewMember.value;
  const options = [createElement('option', undefined, '全部其他成员')];
  options[0].value = '';
  for (const member of state.members) {
    if (member.memberId === privateReview.actor) continue;
    const option = createElement(
      'option',
      undefined,
      governanceMemberLabel(member.memberId, member.relationship),
    );
    option.value = member.memberId;
    options.push(option);
  }
  elements.reviewMember.replaceChildren(...options);
  if (options.some((option) => option.value === selected)) elements.reviewMember.value = selected;
  else resetPrivateReviewResults();
  elements.reviewPanel.hidden = false;
  schedulePrivateReviewCheck();
}

function schedulePrivateReviewCheck() {
  if (privateReview.probe === undefined && privateReview.timer === undefined)
    privateReview.timer = globalThis.setTimeout(verifyPrivateReviewAccess, 10_000);
}

async function verifyPrivateReviewAccess() {
  privateReview.timer = undefined;
  if (!privateReview.actor || !privateReviewVisible()) {
    clearPrivateReview();
    return;
  }
  const probe = new globalThis.AbortController();
  privateReview.probe = probe;
  try {
    const state = await requestJson('/pilot/v1/member-governance', {
      method: 'GET',
      signal: probe.signal,
      timeoutMs: 3_000,
    });
    if (privateReview.probe !== probe) return;
    privateReview.probe = undefined;
    if (state.actorMemberId !== privateReview.actor || state.canManage !== true) {
      clearMemberGovernance();
      syncMemberAdminAccess(false);
      return;
    }
    schedulePrivateReviewCheck();
  } catch (error) {
    if (privateReview.probe !== probe) return;
    privateReviewFailure(error);
  }
}

function privateReviewFailure(error) {
  const { status } = normalizeError(error);
  clearPrivateReview();
  if (status === 401) clearSession(true);
  else if (status === 403) {
    clearMemberGovernance();
    syncMemberAdminAccess(false);
  } else setText(elements.governanceStatus, '人工查阅已关闭。请重新载入成员权限后再试。');
}

async function readPrivateReview(operation, body, heading, earlier = []) {
  if (!privateReview.actor || !privateReviewVisible()) return;
  const list = operation === 'conversations';
  privateReview.request?.abort();
  if (list) elements.reviewResults.replaceChildren();
  elements.reviewDetail.replaceChildren();
  const request = new globalThis.AbortController();
  privateReview.request = request;
  setText(elements.reviewStatus, list ? '正在查找对话…' : '正在读取对话…');
  try {
    const page = await requestJson('/pilot/v1/admin/private-review/' + operation, {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken),
      body: JSON.stringify(body),
      signal: request.signal,
    });
    if (privateReview.request !== request || !privateReviewVisible()) return;
    const container = list ? elements.reviewResults : elements.reviewDetail;
    if (list) {
      for (const item of page.items) {
        const member = [...elements.reviewMember.options].find(
          (option) => option.value === item.memberId,
        );
        const label = (member?.textContent ?? '家庭成员') + ' · ' + item.title;
        container.append(
          actionButton(
            label,
            'secondary-button',
            () =>
              void readPrivateReview(
                'detail',
                { targetMemberId: item.memberId, conversationId: item.conversationId },
                label,
              ),
          ),
        );
      }
    } else {
      const title = createElement('h3', undefined, heading);
      title.tabIndex = -1;
      container.append(title);
      for (const turn of page.turns) container.append(privateReviewTurn(turn));
      title.focus();
    }
    const batchedSearch = list && body.keyword && (page.nextCursor || body.cursor);
    setText(
      elements.reviewStatus,
      list
        ? page.items.length
          ? batchedSearch
            ? '按消息分批查找，同一对话可能在多批命中。请选择对话查看原消息。'
            : '请选择对话查看原消息。'
          : page.nextCursor
            ? '本批未命中，可继续查找。'
            : '本页没有符合条件的对话。'
        : page.turns.length
          ? '已载入本页消息。'
          : '本页没有消息。',
    );
    if (earlier.length)
      container.append(
        actionButton(
          '返回上一页',
          'secondary-button',
          () =>
            void readPrivateReview(
              operation,
              { ...body, cursor: earlier.at(-1) },
              heading,
              earlier.slice(0, -1),
            ),
        ),
      );
    const next = page.nextCursor;
    if (next)
      container.append(
        actionButton(
          list ? (body.keyword ? '继续查找下一批' : '下一页对话') : '查看下一页消息',
          'secondary-button',
          () =>
            void readPrivateReview(operation, { ...body, cursor: next }, heading, [
              ...earlier,
              body.cursor,
            ]),
        ),
      );
  } catch (error) {
    if (privateReview.request !== request) return;
    const { status } = normalizeError(error);
    if (status === 401 || status === 403) privateReviewFailure(error);
    else {
      resetPrivateReviewResults();
      setText(
        elements.reviewStatus,
        status === 404
          ? '该对话已不可查阅，请重新查找。'
          : status === 429
            ? '查阅请求过于频繁，请稍后再试。'
            : '查阅未完成，请重新查找。',
      );
    }
  } finally {
    if (privateReview.request === request) privateReview.request = undefined;
  }
}

function privateReviewTurn(turn) {
  const card = createElement('article', 'resource-subrecord-card');
  const feedback = { helpful: '有帮助', not_helpful: '没有帮助' }[turn.feedback] ?? '未反馈';
  const reason = feedbackReasonPresentations[turn.feedbackReason];
  card.append(
    createElement('small', undefined, formatProfileTimestamp(turn.createdAt)),
    createElement('strong', undefined, '提问'),
    createElement('p', 'review-message', turn.request),
    createElement('strong', undefined, '回答'),
    createElement('p', 'review-message', turn.reply),
    createElement('p', undefined, '成员反馈：' + feedback + (reason ? '（' + reason + '）' : '')),
  );
  const diagnostic = qualityDiagnosticConversationRunFromPayload(turn.diagnostic, turn.requestId);
  if (diagnostic) {
    const run = qualityDiagnosticConversationDisplayRun(diagnostic);
    const details = createElement('details');
    details.append(
      createElement('summary', undefined, '查看回答诊断'),
      qualityDiagnosticFact('回答来源', run.resultSummary),
      qualityDiagnosticFact('供应商 / 模型', run.provider + ' / ' + run.model),
      qualityDiagnosticFact('生成耗时', qualityDiagnosticDurationLabel(run.durationMs)),
      qualityDiagnosticFact('外发情况', run.externalDisclosure),
      qualityDiagnosticFact('使用的数据范围', run.dataScopes.join('、')),
      qualityDiagnosticFact('处理阶段', run.errorStage),
    );
    card.append(details);
  } else card.append(createElement('small', undefined, '暂无回答诊断。'));
  return card;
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
    await loadResourceLibraryCapabilities();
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
    await loadResourceLibraryCapabilities();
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

async function handleProviderTest(providerId, button, preview = false) {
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
  if (preview && (provider.id !== 'qwen' || !conversationStreamEnabled())) return;
  const label = preview ? '回答预览验证' : '合成连接测试';
  const sessionGeneration = clientState.sessionGeneration;
  const generation = ++clientState.providerRequestGeneration;
  setProviderControlsBusy(true, button, '正在测试…');
  setProviderResult(provider.id, '正在发送固定合成文本，不会读取聊天或家庭资料。');
  const runId = beginQualityDiagnosticRun({
    operationKind: 'generation_provider_test',
    label: `${providerPresentation(provider).label} ${label}`,
    provider: providerPresentation(provider).label,
    model: provider.model || provider.defaultModel || '未提供',
    externalDisclosure: '进入外部供应商测试路径；页面不能单独证明上游是否实际接收',
    dataScopes: Object.freeze(['固定合成文本（不含聊天或家庭资料）']),
    select: true,
  });
  try {
    await requestJson(
      `/pilot/v1/admin/generation-providers/${encodeURIComponent(provider.id)}/test`,
      {
        method: 'POST',
        headers: postHeaders(clientState.csrfToken, undefined),
        body: JSON.stringify(preview ? { mode: 'conclusion_preview' } : {}),
      },
    );
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.providerRequestGeneration
    ) {
      return;
    }
    setProviderResult(
      provider.id,
      preview
        ? '验证成功，当前千问配置可为普通问题提前显示结论。'
        : '连接测试成功；未发送聊天或家庭资料。',
      'success',
    );
    finishQualityDiagnosticRun(runId, {
      outcome: 'succeeded',
      resultSummary: label + '完成',
      httpClass: '2xx',
      errorStage: '未发生错误',
    });
    showToast(`${providerPresentation(provider).label} ${label}成功。`);
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.providerRequestGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    setProviderResult(
      provider.id,
      preview
        ? '预览验证未完成。' + normalized.publicMessage + ' 聊天仍可使用完整回答。'
        : normalized.publicMessage,
      'error',
    );
    finishQualityDiagnosticRun(runId, {
      outcome: 'failed',
      resultSummary: label + '未完成',
      httpClass: qualityDiagnosticHttpClass(normalized),
      errorStage: qualityDiagnosticErrorStage(normalized),
    });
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

const runtimeDependencyPresentations = Object.freeze({
  alpha_web: Object.freeze({
    label: 'Alpha Web',
    optional: false,
  }),
  anythingllm: Object.freeze({
    label: 'AnythingLLM',
    optional: true,
  }),
  docling: Object.freeze({
    label: 'Docling',
    optional: true,
  }),
});

const qualityDiagnosticOutcomePresentations = Object.freeze({
  running: Object.freeze({ label: '进行中', className: 'is-running' }),
  succeeded: Object.freeze({ label: '已完成', className: 'is-success' }),
  fallback: Object.freeze({ label: '已回退', className: 'is-failure' }),
  rejected: Object.freeze({ label: '未采用', className: 'is-failure' }),
  failed: Object.freeze({ label: '失败', className: 'is-failure' }),
  cancelled: Object.freeze({ label: '已取消', className: 'is-failure' }),
});

function recordHasExactKeys(value, expectedKeys) {
  if (!isRecord(value)) return false;
  const actualKeys = Object.keys(value).sort();
  const sortedExpectedKeys = [...expectedKeys].sort();
  return (
    actualKeys.length === sortedExpectedKeys.length &&
    actualKeys.every((key, index) => key === sortedExpectedKeys[index])
  );
}

function qualityDiagnosticSnapshotFromPayload(payload) {
  if (
    !recordHasExactKeys(payload, [
      'schemaVersion',
      'checkedAt',
      'services',
      'generation',
      'documentParsing',
      'knowledge',
      'dataScope',
      'privacy',
    ]) ||
    payload.schemaVersion !== '1' ||
    typeof payload.checkedAt !== 'string' ||
    payload.checkedAt.length < 20 ||
    payload.checkedAt.length > 64 ||
    !Number.isFinite(Date.parse(payload.checkedAt)) ||
    !Array.isArray(payload.services) ||
    payload.services.length !== QUALITY_DIAGNOSTIC_SERVICE_IDS.size
  ) {
    return undefined;
  }
  const serviceIds = new Set();
  const services = [];
  for (const value of payload.services) {
    if (
      !recordHasExactKeys(value, ['id', 'status', 'optional']) ||
      !QUALITY_DIAGNOSTIC_SERVICE_IDS.has(value.id) ||
      serviceIds.has(value.id) ||
      !QUALITY_DIAGNOSTIC_SERVICE_STATUSES.has(value.status) ||
      value.optional !== (value.id !== 'alpha_web') ||
      (value.id === 'alpha_web' && value.status !== 'ready')
    ) {
      return undefined;
    }
    serviceIds.add(value.id);
    services.push(Object.freeze({ id: value.id, status: value.status, optional: value.optional }));
  }
  const generation = payload.generation;
  if (
    !recordHasExactKeys(generation, ['status', 'providerId', 'model', 'requestDataLeavesDevice']) ||
    !QUALITY_DIAGNOSTIC_GENERATION_STATUSES.has(generation.status) ||
    typeof generation.requestDataLeavesDevice !== 'boolean' ||
    (generation.providerId !== null &&
      !Object.hasOwn(providerPresentations, generation.providerId)) ||
    !qualityDiagnosticNullableText(generation.model)
  ) {
    return undefined;
  }
  if (
    (generation.status === 'not_configured' &&
      (generation.providerId !== null ||
        generation.model !== null ||
        generation.requestDataLeavesDevice !== false)) ||
    (generation.status === 'configured' &&
      (generation.providerId === null ||
        generation.model === null ||
        generation.requestDataLeavesDevice !== true))
  ) {
    return undefined;
  }
  const documentParsing = payload.documentParsing;
  if (
    !recordHasExactKeys(documentParsing, [
      'parserId',
      'availability',
      'runtimeReadiness',
      'providerId',
      'model',
      'execution',
      'rawSourceLeavesDevice',
      'semanticAnalysisRequiresSeparateConsent',
    ]) ||
    !DOCUMENT_PARSER_IDS.has(documentParsing.parserId) ||
    !QUALITY_DIAGNOSTIC_DOCUMENT_AVAILABILITIES.has(documentParsing.availability) ||
    !QUALITY_DIAGNOSTIC_DOCUMENT_RUNTIME_READINESS.has(documentParsing.runtimeReadiness) ||
    (documentParsing.providerId !== null &&
      !['docling', 'qwen'].includes(documentParsing.providerId)) ||
    !qualityDiagnosticNullableText(documentParsing.model) ||
    !['local', 'cloud'].includes(documentParsing.execution) ||
    typeof documentParsing.rawSourceLeavesDevice !== 'boolean' ||
    documentParsing.semanticAnalysisRequiresSeparateConsent !== true
  ) {
    return undefined;
  }
  const validDocumentParserTuple =
    (documentParsing.parserId === 'local_pipeline' &&
      documentParsing.providerId === null &&
      documentParsing.model === null &&
      ((documentParsing.execution === 'local' &&
        documentParsing.runtimeReadiness === 'not_applicable' &&
        !documentParsing.rawSourceLeavesDevice) ||
        (documentParsing.execution === 'cloud' &&
          documentParsing.availability === 'available' &&
          documentParsing.runtimeReadiness === 'not_observed' &&
          documentParsing.rawSourceLeavesDevice))) ||
    (documentParsing.parserId === 'docling_local' &&
      documentParsing.availability === 'available' &&
      ['ready', 'unavailable'].includes(documentParsing.runtimeReadiness) &&
      documentParsing.providerId === 'docling' &&
      documentParsing.model !== null &&
      documentParsing.execution === 'local' &&
      documentParsing.rawSourceLeavesDevice === false) ||
    (documentParsing.parserId === 'qwen_ocr' &&
      ['available', 'unavailable'].includes(documentParsing.availability) &&
      documentParsing.runtimeReadiness === 'not_observed' &&
      documentParsing.providerId === 'qwen' &&
      documentParsing.model !== null &&
      documentParsing.execution === 'cloud' &&
      documentParsing.rawSourceLeavesDevice === true);
  if (!validDocumentParserTuple) return undefined;
  if (
    !recordHasExactKeys(payload.knowledge, [
      'status',
      'engineId',
      'connectionScope',
      'downstreamDisclosure',
    ]) ||
    !QUALITY_DIAGNOSTIC_KNOWLEDGE_STATUSES.has(payload.knowledge.status) ||
    !KNOWLEDGE_ENGINE_IDS.has(payload.knowledge.engineId) ||
    payload.knowledge.connectionScope !== 'fixed_loopback' ||
    payload.knowledge.downstreamDisclosure !== 'not_observed' ||
    !recordHasExactKeys(payload.dataScope, ['mode', 'runLookup']) ||
    payload.dataScope.mode !== 'metadata_only' ||
    payload.dataScope.runLookup !== 'member_private_exact_request' ||
    !recordHasExactKeys(payload.privacy, [
      'diagnosticProjectionStored',
      'sourceRecord',
      'sensitiveContentIncluded',
      'credentialsIncluded',
      'providerRawResponseIncluded',
      'remoteReceiptProven',
    ]) ||
    payload.privacy.diagnosticProjectionStored !== false ||
    payload.privacy.sourceRecord !== 'none' ||
    payload.privacy.sensitiveContentIncluded !== false ||
    payload.privacy.credentialsIncluded !== false ||
    payload.privacy.providerRawResponseIncluded !== false ||
    payload.privacy.remoteReceiptProven !== false
  ) {
    return undefined;
  }
  return Object.freeze({
    schemaVersion: '1',
    checkedAt: payload.checkedAt,
    services: Object.freeze(services),
    generation: Object.freeze({
      status: generation.status,
      providerId: generation.providerId,
      model: generation.model,
      requestDataLeavesDevice: generation.requestDataLeavesDevice,
    }),
    documentParsing: Object.freeze({
      availability: documentParsing.availability,
      runtimeReadiness: documentParsing.runtimeReadiness,
      parserId: documentParsing.parserId,
      providerId: documentParsing.providerId,
      model: documentParsing.model,
      execution: documentParsing.execution,
      rawSourceLeavesDevice: documentParsing.rawSourceLeavesDevice,
      semanticAnalysisRequiresSeparateConsent: true,
    }),
    knowledge: Object.freeze({
      status: payload.knowledge.status,
      engineId: payload.knowledge.engineId,
      connectionScope: 'fixed_loopback',
      downstreamDisclosure: 'not_observed',
    }),
    dataScope: Object.freeze({
      mode: 'metadata_only',
      runLookup: 'member_private_exact_request',
    }),
    privacy: Object.freeze({
      diagnosticProjectionStored: false,
      sourceRecord: 'none',
      sensitiveContentIncluded: false,
      credentialsIncluded: false,
      providerRawResponseIncluded: false,
      remoteReceiptProven: false,
    }),
  });
}

function qualityDiagnosticNullableText(value) {
  return value === null || (typeof value === 'string' && value.length >= 1 && value.length <= 256);
}

function qualityDiagnosticNullableNonNegativeInteger(value) {
  return (
    value === null ||
    (Number.isSafeInteger(value) && value >= 0 && value <= QUALITY_DIAGNOSTIC_VERSION_LIMIT)
  );
}

function qualityDiagnosticNullableBoundedCount(value) {
  return (
    value === null ||
    (Number.isSafeInteger(value) && value >= 0 && value <= QUALITY_DIAGNOSTIC_CONTEXT_COUNT_LIMIT)
  );
}

function qualityDiagnosticVersionedContextFromPayload(value) {
  if (
    !recordHasExactKeys(value, ['status', 'version', 'usedForGeneration']) ||
    !['retrieved', 'not_recorded'].includes(value.status) ||
    (value.version !== null &&
      (!Number.isSafeInteger(value.version) ||
        value.version < 1 ||
        value.version > QUALITY_DIAGNOSTIC_VERSION_LIMIT)) ||
    (value.usedForGeneration !== null && typeof value.usedForGeneration !== 'boolean')
  ) {
    return undefined;
  }
  if (
    (value.status === 'retrieved' &&
      (value.version === null || typeof value.usedForGeneration !== 'boolean')) ||
    (value.status === 'not_recorded' &&
      (value.version !== null || value.usedForGeneration !== null))
  ) {
    return undefined;
  }
  return Object.freeze({
    status: value.status,
    version: value.version,
    usedForGeneration: value.usedForGeneration,
  });
}

function qualityDiagnosticCountedContextFromPayload(value) {
  if (
    !recordHasExactKeys(value, ['status', 'sourceCount', 'usedForGeneration']) ||
    !QUALITY_DIAGNOSTIC_CONTEXT_STATUSES.has(value.status) ||
    !qualityDiagnosticNullableBoundedCount(value.sourceCount) ||
    (value.usedForGeneration !== null && typeof value.usedForGeneration !== 'boolean')
  ) {
    return undefined;
  }
  if (
    (value.status === 'not_recorded' &&
      (value.sourceCount !== null || value.usedForGeneration !== null)) ||
    (value.status === 'retrieved' &&
      (value.sourceCount === null ||
        value.sourceCount < 1 ||
        typeof value.usedForGeneration !== 'boolean')) ||
    (['no_match', 'unavailable'].includes(value.status) &&
      (value.sourceCount !== 0 || value.usedForGeneration !== false))
  ) {
    return undefined;
  }
  return Object.freeze({
    status: value.status,
    sourceCount: value.sourceCount,
    usedForGeneration: value.usedForGeneration,
  });
}

function qualityDiagnosticPrivacyFromPayload(value, sourceRecord) {
  if (
    !recordHasExactKeys(value, [
      'diagnosticProjectionStored',
      'sourceRecord',
      'sensitiveContentIncluded',
      'credentialsIncluded',
      'providerRawResponseIncluded',
      'remoteReceiptProven',
    ]) ||
    value.diagnosticProjectionStored !== false ||
    value.sourceRecord !== sourceRecord ||
    value.sensitiveContentIncluded !== false ||
    value.credentialsIncluded !== false ||
    value.providerRawResponseIncluded !== false ||
    value.remoteReceiptProven !== false
  ) {
    return undefined;
  }
  return Object.freeze({
    diagnosticProjectionStored: false,
    sourceRecord,
    sensitiveContentIncluded: false,
    credentialsIncluded: false,
    providerRawResponseIncluded: false,
    remoteReceiptProven: false,
  });
}

function qualityDiagnosticConversationRunFromPayload(payload, expectedRequestId) {
  if (
    !recordHasExactKeys(payload, [
      'schemaVersion',
      'kind',
      'requestId',
      'createdAt',
      'outcome',
      'generation',
      'dataScope',
      'stages',
      'privacy',
    ]) ||
    payload.schemaVersion !== '1' ||
    payload.kind !== 'conversation' ||
    typeof payload.requestId !== 'string' ||
    !RESOURCE_ID_PATTERN.test(payload.requestId) ||
    payload.requestId !== expectedRequestId ||
    typeof payload.createdAt !== 'string' ||
    payload.createdAt.length < 20 ||
    payload.createdAt.length > 64 ||
    !Number.isFinite(Date.parse(payload.createdAt))
  ) {
    return undefined;
  }
  const outcome = payload.outcome;
  const failureCode = isRecord(outcome) ? outcome.providerFailureCode : undefined;
  if (
    !recordHasExactKeys(outcome, ['replySource', 'providerFailureCode']) ||
    !QUALITY_DIAGNOSTIC_REPLY_SOURCES.has(outcome.replySource) ||
    (failureCode !== null &&
      (typeof failureCode !== 'string' ||
        !Object.hasOwn(providerFailurePresentations, failureCode)))
  ) {
    return undefined;
  }
  const generation = payload.generation;
  if (
    !recordHasExactKeys(generation, [
      'providerPath',
      'providerId',
      'modelVersion',
      'model',
      'latencyMs',
      'inputUnits',
      'outputUnits',
      'externalProviderSelected',
    ]) ||
    !QUALITY_DIAGNOSTIC_PROVIDER_PATHS.has(generation.providerPath) ||
    !qualityDiagnosticNullableText(generation.providerId) ||
    (generation.providerId !== null &&
      !Object.hasOwn(providerPresentations, generation.providerId)) ||
    !qualityDiagnosticNullableText(generation.modelVersion) ||
    !qualityDiagnosticNullableText(generation.model) ||
    !qualityDiagnosticNullableNonNegativeInteger(generation.latencyMs) ||
    !qualityDiagnosticNullableNonNegativeInteger(generation.inputUnits) ||
    !qualityDiagnosticNullableNonNegativeInteger(generation.outputUnits) ||
    (generation.externalProviderSelected !== null &&
      typeof generation.externalProviderSelected !== 'boolean')
  ) {
    return undefined;
  }
  if ((generation.providerId === null) !== (generation.model === null)) return undefined;
  const validGenerationTuple =
    (generation.providerPath === 'completed' &&
      generation.providerId !== null &&
      generation.modelVersion !== null &&
      generation.model !== null &&
      generation.latencyMs !== null &&
      generation.externalProviderSelected === true) ||
    (generation.providerPath === 'failed' &&
      generation.providerId !== null &&
      generation.modelVersion === null &&
      generation.model !== null &&
      generation.latencyMs === null &&
      generation.inputUnits === null &&
      generation.outputUnits === null &&
      generation.externalProviderSelected === true) ||
    (generation.providerPath === 'skipped' &&
      generation.providerId !== null &&
      generation.modelVersion === null &&
      generation.model !== null &&
      generation.latencyMs === null &&
      generation.inputUnits === null &&
      generation.outputUnits === null &&
      generation.externalProviderSelected === false) ||
    (generation.providerPath === 'unknown' &&
      generation.providerId === null &&
      generation.modelVersion === null &&
      generation.model === null &&
      generation.latencyMs === null &&
      generation.inputUnits === null &&
      generation.outputUnits === null &&
      generation.externalProviderSelected === null);
  if (!validGenerationTuple) return undefined;
  const dataScope = payload.dataScope;
  if (
    !recordHasExactKeys(dataScope, [
      'childProfile',
      'asq3',
      'healthExam',
      'growthJournal',
      'childResources',
      'knowledge',
    ])
  ) {
    return undefined;
  }
  const childProfile = qualityDiagnosticVersionedContextFromPayload(dataScope.childProfile);
  const asq3 = qualityDiagnosticVersionedContextFromPayload(dataScope.asq3);
  const healthExam = qualityDiagnosticVersionedContextFromPayload(dataScope.healthExam);
  const growthJournal = qualityDiagnosticCountedContextFromPayload(dataScope.growthJournal);
  const childResources = dataScope.childResources;
  if (
    childProfile === undefined ||
    asq3 === undefined ||
    healthExam === undefined ||
    growthJournal === undefined ||
    !recordHasExactKeys(childResources, [
      'intent',
      'status',
      'sourceCount',
      'eventCount',
      'usedForGeneration',
    ]) ||
    (childResources.intent !== null &&
      !CHILD_RESOURCE_CONTEXT_INTENTS.has(childResources.intent)) ||
    !QUALITY_DIAGNOSTIC_CONTEXT_STATUSES.has(childResources.status) ||
    !qualityDiagnosticNullableBoundedCount(childResources.sourceCount) ||
    !qualityDiagnosticNullableBoundedCount(childResources.eventCount) ||
    (childResources.usedForGeneration !== null &&
      typeof childResources.usedForGeneration !== 'boolean') ||
    !recordHasExactKeys(dataScope.knowledge, ['status', 'sourceCount', 'usedForGeneration']) ||
    dataScope.knowledge.status !== 'not_recorded' ||
    dataScope.knowledge.sourceCount !== null ||
    dataScope.knowledge.usedForGeneration !== null
  ) {
    return undefined;
  }
  if (
    (childResources.status === 'not_recorded' &&
      (childResources.intent !== null ||
        childResources.sourceCount !== null ||
        childResources.eventCount !== null ||
        childResources.usedForGeneration !== null)) ||
    (childResources.status === 'retrieved' &&
      (childResources.intent === null ||
        childResources.sourceCount === null ||
        childResources.sourceCount < 1 ||
        childResources.eventCount === null ||
        typeof childResources.usedForGeneration !== 'boolean')) ||
    (['no_match', 'unavailable'].includes(childResources.status) &&
      (childResources.intent === null ||
        childResources.sourceCount !== 0 ||
        childResources.eventCount !== 0 ||
        childResources.usedForGeneration !== false))
  ) {
    return undefined;
  }
  if (
    !Array.isArray(payload.stages) ||
    payload.stages.length !== QUALITY_DIAGNOSTIC_STAGE_IDS.size
  ) {
    return undefined;
  }
  const stageIds = new Set();
  const stages = [];
  for (const stage of payload.stages) {
    if (
      !recordHasExactKeys(stage, ['id', 'status']) ||
      !QUALITY_DIAGNOSTIC_STAGE_IDS.has(stage.id) ||
      stageIds.has(stage.id) ||
      !QUALITY_DIAGNOSTIC_STAGE_STATUSES.has(stage.status)
    ) {
      return undefined;
    }
    stageIds.add(stage.id);
    stages.push(Object.freeze({ id: stage.id, status: stage.status }));
  }
  const generationStage = stages.find((stage) => stage.id === 'generation');
  const contextSelectionStage = stages.find((stage) => stage.id === 'context_selection');
  const knowledgeRetrievalStage = stages.find((stage) => stage.id === 'knowledge_retrieval');
  const persistenceStage = stages.find((stage) => stage.id === 'persistence');
  const contextRecorded =
    childProfile.status !== 'not_recorded' ||
    asq3.status !== 'not_recorded' ||
    healthExam.status !== 'not_recorded' ||
    growthJournal.status !== 'not_recorded' ||
    childResources.status !== 'not_recorded';
  const expectedGenerationBySource = Object.freeze({
    provider: Object.freeze({ providerPath: 'completed', external: true, stage: 'completed' }),
    provider_fallback: Object.freeze({ providerPath: 'failed', external: true, stage: 'failed' }),
    local_policy: Object.freeze({ providerPath: 'skipped', external: false, stage: 'skipped' }),
    local_safety: Object.freeze({ providerPath: 'skipped', external: false, stage: 'skipped' }),
    legacy_unknown: Object.freeze({
      providerPath: 'unknown',
      external: null,
      stage: 'not_recorded',
    }),
  });
  const expectedGeneration = expectedGenerationBySource[outcome.replySource];
  const providerWasAttempted =
    outcome.replySource === 'provider' || outcome.replySource === 'provider_fallback';
  const expectedContextUse = providerWasAttempted;
  const childProfileUseConsistent =
    childProfile.status === 'not_recorded' ||
    (providerWasAttempted && childProfile.usedForGeneration === true);
  const versionedContextUseConsistent = [asq3, healthExam].every(
    (context) =>
      context.status === 'not_recorded' || context.usedForGeneration === expectedContextUse,
  );
  const growthJournalUseConsistent =
    growthJournal.status === 'not_recorded' ||
    growthJournal.usedForGeneration === expectedContextUse;
  const inventoryResourceIntent =
    childResources.intent !== null &&
    ['toy_inventory', 'book_inventory', 'mixed_inventory'].includes(childResources.intent);
  const childResourcesUseConsistent =
    childResources.status === 'not_recorded' ||
    (inventoryResourceIntent
      ? outcome.replySource === 'local_policy' && childResources.usedForGeneration === false
      : childResources.usedForGeneration === expectedContextUse);
  if (
    generationStage?.status !== expectedGeneration.stage ||
    generation.providerPath !== expectedGeneration.providerPath ||
    generation.externalProviderSelected !== expectedGeneration.external ||
    (outcome.replySource === 'provider_fallback' ? failureCode === null : failureCode !== null) ||
    contextSelectionStage?.status !== (contextRecorded ? 'completed' : 'not_recorded') ||
    knowledgeRetrievalStage?.status !== 'not_recorded' ||
    persistenceStage?.status !== 'completed' ||
    !childProfileUseConsistent ||
    !versionedContextUseConsistent ||
    !growthJournalUseConsistent ||
    !childResourcesUseConsistent
  ) {
    return undefined;
  }
  const privacy = qualityDiagnosticPrivacyFromPayload(payload.privacy, 'existing_encrypted_turn');
  if (privacy === undefined) return undefined;
  return Object.freeze({
    schemaVersion: '1',
    kind: 'conversation',
    requestId: payload.requestId,
    createdAt: payload.createdAt,
    outcome: Object.freeze({
      replySource: outcome.replySource,
      providerFailureCode: failureCode,
    }),
    generation: Object.freeze({
      providerPath: generation.providerPath,
      providerId: generation.providerId,
      modelVersion: generation.modelVersion,
      model: generation.model,
      latencyMs: generation.latencyMs,
      inputUnits: generation.inputUnits,
      outputUnits: generation.outputUnits,
      externalProviderSelected: generation.externalProviderSelected,
    }),
    dataScope: Object.freeze({
      childProfile,
      asq3,
      healthExam,
      growthJournal,
      childResources: Object.freeze({
        intent: childResources.intent,
        status: childResources.status,
        sourceCount: childResources.sourceCount,
        eventCount: childResources.eventCount,
        usedForGeneration: childResources.usedForGeneration,
      }),
      knowledge: Object.freeze({
        status: 'not_recorded',
        sourceCount: null,
        usedForGeneration: null,
      }),
    }),
    stages: Object.freeze(stages),
    privacy,
  });
}

function qualityDiagnosticErrorStage(error) {
  const code = error instanceof AlphaRequestError ? error.code : '';
  if (code === 'request_timeout' || code === 'network_failure') return 'HTTP / 本地连接';
  if (code === 'invalid_response') return '响应契约校验';
  if (code.startsWith('provider_')) return '模型供应商';
  if (code.startsWith('knowledge_')) return '知识检索';
  return '未知阶段';
}

function qualityDiagnosticHttpClass(error) {
  const status = error instanceof AlphaRequestError ? error.status : 0;
  if (!Number.isSafeInteger(status) || status < 100) return '未取得 HTTP 响应';
  return `${Math.floor(status / 100)}xx`;
}

function beginQualityDiagnosticRun({
  operationKind,
  label,
  provider = '不涉及供应商',
  model = '不涉及模型',
  externalDisclosure = '不会；只读取本机脱敏元数据',
  dataScopes = Object.freeze([]),
  resultSummary = '等待操作完成',
  durationKind = 'page_operation',
  select = false,
}) {
  const sequence = ++clientState.qualityDiagnosticTransientSequence;
  const run = Object.freeze({
    id: `page-${sequence}`,
    schemaVersion: 'web-1',
    operationKind,
    label,
    recordedAt: new Date().toISOString(),
    startedAtMs: Date.now(),
    durationMs: null,
    durationKind,
    provider,
    model,
    externalDisclosure,
    dataScopes: Object.freeze([...dataScopes]),
    outcome: 'running',
    resultSummary,
    httpClass: '等待响应',
    errorStage: '未发生错误',
    privacyNote: '仅保存在当前页面内存；不含家庭正文、内部请求标识或供应商原始响应。',
  });
  clientState.qualityDiagnosticRuns = Object.freeze(
    [run, ...clientState.qualityDiagnosticRuns].slice(0, QUALITY_DIAGNOSTIC_RUN_LIMIT),
  );
  if (select || clientState.qualityDiagnosticSelectedRunId === null) {
    clientState.qualityDiagnosticSelectedRunId = run.id;
  }
  renderQualityDiagnosticRuns();
  return run.id;
}

function finishQualityDiagnosticRun(id, update) {
  const existing = clientState.qualityDiagnosticRuns.find((run) => run.id === id);
  if (existing === undefined) return;
  const outcome = QUALITY_DIAGNOSTIC_OUTCOMES.has(update.outcome) ? update.outcome : 'failed';
  const finished = Object.freeze({
    ...existing,
    durationMs: Math.max(0, Date.now() - existing.startedAtMs),
    outcome,
    resultSummary: update.resultSummary,
    httpClass: update.httpClass,
    errorStage: update.errorStage,
  });
  clientState.qualityDiagnosticRuns = Object.freeze(
    clientState.qualityDiagnosticRuns.map((run) => (run.id === id ? finished : run)),
  );
  renderQualityDiagnosticRuns();
}

function qualityDiagnosticDurationLabel(durationMs) {
  if (!Number.isSafeInteger(durationMs) || durationMs < 0) return '耗时未提供';
  if (durationMs < 1_000) return `${durationMs} 毫秒`;
  return `${(durationMs / 1_000).toFixed(durationMs < 10_000 ? 1 : 0)} 秒`;
}

function qualityDiagnosticDurationFactLabel(durationKind) {
  if (durationKind === 'model_call') return '结果 / 模型调用耗时';
  if (durationKind === 'page_operation') return '结果 / 页面操作耗时';
  return '结果 / 耗时';
}

function qualityDiagnosticDurationSummary(run) {
  if (run.durationKind === 'not_recorded') return '耗时未记录';
  const label = run.durationKind === 'model_call' ? '模型调用耗时' : '页面操作耗时';
  return `${label} ${qualityDiagnosticDurationLabel(run.durationMs)}`;
}

function qualityDiagnosticFact(label, value) {
  const row = createElement('div');
  row.append(createElement('dt', undefined, label), createElement('dd', undefined, value));
  return row;
}

function renderQualityDiagnosticInspector(run) {
  if (run === undefined) {
    setText(elements.qualityRunInspectorStatus, '选择一条运行后查看脱敏详情。');
    setText(elements.qualityRunOutcome, '尚未选择');
    elements.qualityRunOutcome.className = 'quality-run-outcome';
    elements.qualityRunFacts.replaceChildren(
      qualityDiagnosticFact('运行类型', '尚未选择'),
      qualityDiagnosticFact('供应商 / 模型', '未提供'),
      qualityDiagnosticFact('生成 / 业务合同版本', '未记录'),
      qualityDiagnosticFact('数据是否外发', '未提供'),
      qualityDiagnosticFact('使用的数据范围', '未提供'),
      qualityDiagnosticFact('结果 / 耗时', '未提供'),
      qualityDiagnosticFact('链路 / 失败阶段', '未提供'),
    );
    setText(elements.qualityRunPrivacyNote, '诊断详情不会显示内部请求标识或家庭内容。');
    return;
  }
  const presentation = qualityDiagnosticOutcomePresentations[run.outcome];
  setText(
    elements.qualityRunInspectorStatus,
    `${formatProfileTimestamp(run.recordedAt)} · 诊断结构 ${run.schemaVersion}`,
  );
  setText(elements.qualityRunOutcome, presentation.label);
  elements.qualityRunOutcome.className = `quality-run-outcome ${presentation.className}`;
  elements.qualityRunFacts.replaceChildren(
    qualityDiagnosticFact('运行类型', run.label),
    qualityDiagnosticFact('供应商 / 模型', `${run.provider} / ${run.model}`),
    qualityDiagnosticFact('生成 / 业务合同版本', '未记录（诊断结构版本不等同于业务合同版本）'),
    qualityDiagnosticFact('数据是否外发', run.externalDisclosure),
    qualityDiagnosticFact(
      '使用的数据范围',
      run.dataScopes.length === 0 ? '没有业务数据' : run.dataScopes.join('、'),
    ),
    qualityDiagnosticFact(
      qualityDiagnosticDurationFactLabel(run.durationKind),
      `${run.resultSummary} · ${run.durationKind === 'not_recorded' ? '耗时未记录' : qualityDiagnosticDurationLabel(run.durationMs)} · ${run.httpClass}`,
    ),
    qualityDiagnosticFact('链路 / 失败阶段', run.errorStage),
  );
  setText(elements.qualityRunPrivacyNote, run.privacyNote);
}

function renderQualityDiagnosticRuns() {
  const selected = clientState.qualityDiagnosticRuns.find(
    (run) => run.id === clientState.qualityDiagnosticSelectedRunId,
  );
  setText(elements.qualityRunCount, `${clientState.qualityDiagnosticRuns.length} 条`);
  if (clientState.qualityDiagnosticRuns.length === 0) {
    elements.qualityRunList.replaceChildren(
      createElement(
        'p',
        'quality-run-empty',
        '还没有可检查的运行。可先刷新链路状态，或在回答下方选择“查看运行诊断”。',
      ),
    );
    renderQualityDiagnosticInspector(undefined);
    return;
  }
  const items = clientState.qualityDiagnosticRuns.map((run) => {
    const button = createElement('button', 'quality-run-list-item');
    button.type = 'button';
    button.setAttribute('role', 'listitem');
    button.setAttribute(
      'aria-current',
      String(run.id === clientState.qualityDiagnosticSelectedRunId),
    );
    button.append(
      createElement('strong', undefined, run.label),
      createElement('time', undefined, formatTime(run.recordedAt)),
      createElement(
        'small',
        undefined,
        `${qualityDiagnosticOutcomePresentations[run.outcome].label} · ${qualityDiagnosticDurationSummary(run)}`,
      ),
    );
    button.addEventListener('click', () => {
      clientState.qualityDiagnosticSelectedRunId = run.id;
      renderQualityDiagnosticRuns();
    });
    return button;
  });
  elements.qualityRunList.replaceChildren(...items);
  renderQualityDiagnosticInspector(selected);
}

function updateQualityDiagnosticAvailability() {
  elements.refreshQualityDiagnosticsButton.disabled =
    !clientState.authenticated ||
    clientState.busy ||
    clientState.qualityDiagnosticSnapshotBusy ||
    clientState.qualityDiagnosticRunBusy;
}

function syncQualityDiagnosticBusyState() {
  const busy = clientState.qualityDiagnosticSnapshotBusy || clientState.qualityDiagnosticRunBusy;
  elements.qualityDiagnosticsSection.setAttribute('aria-busy', String(busy));
  updateQualityDiagnosticAvailability();
}

function renderQualityDiagnosticSnapshot(snapshot) {
  const generation = snapshot.generation;
  setText(
    elements.qualityReadinessGeneration,
    generation.status === 'not_configured'
      ? '未配置当前模型'
      : `${generation.providerId === null ? '供应商未提供' : providerLabel(generation.providerId)} · ${generation.model ?? '模型未提供'} · 已配置 · ${generation.requestDataLeavesDevice ? '使用时需外发' : '使用时不需外发'}`,
  );
  const parserLabel =
    snapshot.documentParsing.parserId === 'local_pipeline' &&
    snapshot.documentParsing.execution === 'cloud'
      ? '阿里云 OCR'
      : documentParserPresentations[snapshot.documentParsing.parserId].label;
  const parserAvailability =
    snapshot.documentParsing.availability === 'available' ? '配置可用' : '配置不可用';
  const parserRuntimeReadiness =
    {
      ready: '运行服务已就绪',
      unavailable: '运行服务不可用',
      not_observed: '运行服务未观测',
      not_applicable: '不依赖独立运行服务',
    }[snapshot.documentParsing.runtimeReadiness] ?? '运行状态未知';
  setText(
    elements.qualityReadinessDocument,
    `${parserLabel} · ${parserAvailability} · ${parserRuntimeReadiness} · ${
      snapshot.documentParsing.rawSourceLeavesDevice
        ? '原件解析需单独外发同意'
        : '原件解析留在本机；语义分析另行同意'
    }`,
  );
  const knowledge = knowledgeEnginePresentations[snapshot.knowledge.engineId];
  setText(
    elements.qualityReadinessKnowledge,
    `${knowledge.label} · ${snapshot.knowledge.status === 'configured' ? '已配置' : '未配置'} · 连接本机引擎；下游外发未观测`,
  );
  setText(elements.qualityReadinessPrivacy, '不保存敏感正文 · 不暴露原始响应');
  setText(
    elements.qualityDiagnosticsCheckedAt,
    `快照检查时间：${formatProfileTimestamp(snapshot.checkedAt)}`,
  );
  const readyCount = snapshot.services.filter(({ status }) => status === 'ready').length;
  setText(elements.qualityDiagnosticsState, `${readyCount}/${snapshot.services.length} 项服务就绪`);
  elements.qualityDiagnosticsState.className = `connection-state ${
    readyCount === snapshot.services.length ? 'is-ready' : 'is-error'
  }`;
  clientState.runtimeDependencyLoadState = 'ready';
  renderRuntimeDependencyStatus(runtimeDependencyStatusFromQualitySnapshot(snapshot));
}

function qualityDiagnosticUseLabel(value) {
  if (value === true) return '已用于生成';
  if (value === false) return '未用于生成';
  return '用途未记录';
}

function qualityDiagnosticVersionedScopeLabel(label, context) {
  return context.status === 'retrieved'
    ? `${label}${context.version === null ? '（版本未记录）' : ` v${context.version}`}（${qualityDiagnosticUseLabel(context.usedForGeneration)}）`
    : `${label}：未记录`;
}

function qualityDiagnosticCountedScopeLabel(label, context) {
  if (context.status === 'not_recorded') return `${label}：未记录`;
  if (context.status === 'unavailable') return `${label}：读取不可用`;
  if (context.status === 'no_match') return `${label}：未匹配到记录`;
  return `${label}：${context.sourceCount === null ? '数量未记录' : `${context.sourceCount} 项`}（${qualityDiagnosticUseLabel(context.usedForGeneration)}）`;
}

function qualityDiagnosticConversationDataScopes(dataScope) {
  const resource = dataScope.childResources;
  const resourceLabel =
    resource.status === 'not_recorded'
      ? '玩具 / 图书：未记录'
      : resource.status === 'unavailable'
        ? `玩具 / 图书（${resource.intent === null ? '意图未记录' : childResourceIntentLabel(resource.intent)}）：读取不可用`
        : resource.status === 'no_match'
          ? `玩具 / 图书（${resource.intent === null ? '意图未记录' : childResourceIntentLabel(resource.intent)}）：未匹配到记录`
          : `玩具 / 图书（${resource.intent === null ? '意图未记录' : childResourceIntentLabel(resource.intent)}）：${resource.sourceCount === null ? '资源数量未记录' : `${resource.sourceCount} 项资源`}、${resource.eventCount === null ? '事件数量未记录' : `${resource.eventCount} 项事件`}（${qualityDiagnosticUseLabel(resource.usedForGeneration)}）`;
  return Object.freeze([
    qualityDiagnosticVersionedScopeLabel('宝宝基础资料', dataScope.childProfile),
    qualityDiagnosticVersionedScopeLabel('ASQ-3 报告', dataScope.asq3),
    qualityDiagnosticVersionedScopeLabel('健康体检', dataScope.healthExam),
    qualityDiagnosticCountedScopeLabel('成长日志', dataScope.growthJournal),
    resourceLabel,
    '知识检索：本轮未持久化该诊断字段，无法判断',
  ]);
}

function qualityDiagnosticStageSummary(stages) {
  const labels = Object.freeze({
    context_selection: '上下文选择',
    knowledge_retrieval: '知识检索',
    generation: '模型生成',
    persistence: '本地保存',
  });
  const statuses = Object.freeze({
    completed: '完成',
    failed: '失败',
    skipped: '跳过',
    not_recorded: '未记录',
  });
  return stages.map((stage) => `${labels[stage.id]}：${statuses[stage.status]}`).join('；');
}

function qualityDiagnosticProviderFailureLabel(code) {
  return (
    {
      provider_authentication_failed: '供应商认证失败',
      provider_rate_limited: '供应商限流或额度不足',
      provider_timeout: '供应商响应超时',
      provider_configuration_invalid: '供应商配置无效',
      provider_request_rejected: '供应商拒绝请求',
      provider_response_invalid: '供应商返回内容未通过结构校验',
      provider_upstream_error: '供应商服务异常',
      intent_mismatch: '回答与请求意图不匹配',
      post_safety_rejected: '回答未通过本地输出安全检查',
    }[code] ?? '未提供失败原因'
  );
}

function qualityDiagnosticConversationDisplayRun(diagnostic) {
  const generation = diagnostic.generation;
  const provider = generation.providerId === null ? '未提供' : providerLabel(generation.providerId);
  const providerWithVersion =
    generation.modelVersion === null
      ? provider
      : `${provider}（模型版本 ${generation.modelVersion}）`;
  const externalDisclosure =
    generation.externalProviderSelected === true
      ? '本轮已进入外部供应商路径；诊断不能证明上游已实际接收'
      : generation.externalProviderSelected === false
        ? '本轮未进入外部供应商路径'
        : '历史字段未记录，无法判断';
  const sourceLabel = sourcePresentations[diagnostic.outcome.replySource].label;
  const failureLabel =
    diagnostic.outcome.providerFailureCode === null
      ? ''
      : ` · ${qualityDiagnosticProviderFailureLabel(diagnostic.outcome.providerFailureCode)}`;
  const unitLabels = [];
  if (generation.inputUnits !== null) unitLabels.push(`输入 ${generation.inputUnits} 单位`);
  if (generation.outputUnits !== null) unitLabels.push(`输出 ${generation.outputUnits} 单位`);
  const providerPathLabel = generation.providerPath === 'skipped' ? ' · 跳过模型调用' : '';
  const resultSummary = `${sourceLabel}${failureLabel}${providerPathLabel}${
    unitLabels.length === 0 ? '' : ` · ${unitLabels.join('、')}`
  }`;
  const outcome =
    diagnostic.outcome.replySource === 'provider_fallback'
      ? 'fallback'
      : diagnostic.outcome.providerFailureCode === null
        ? 'succeeded'
        : 'rejected';
  return Object.freeze({
    id: `conversation:${diagnostic.requestId}`,
    schemaVersion: diagnostic.schemaVersion,
    operationKind: 'conversation',
    label: '会话回答运行诊断',
    recordedAt: diagnostic.createdAt,
    startedAtMs: Date.parse(diagnostic.createdAt),
    durationMs: generation.latencyMs,
    durationKind:
      generation.providerPath === 'completed' && generation.latencyMs !== null
        ? 'model_call'
        : 'not_recorded',
    provider: providerWithVersion,
    model: generation.model ?? '未提供',
    externalDisclosure,
    dataScopes: qualityDiagnosticConversationDataScopes(diagnostic.dataScope),
    outcome,
    resultSummary,
    httpClass: '诊断读取 2xx',
    errorStage: qualityDiagnosticStageSummary(diagnostic.stages),
    privacyNote:
      '只读投影来自当前成员已有的加密会话轮次；不含提问、回复、宝宝或资源名称、资料正文、凭据、检索片段和供应商原始响应。',
  });
}

function beginConversationQualityDiagnosticRun(requestId) {
  const id = `conversation:${requestId}`;
  const run = Object.freeze({
    id,
    schemaVersion: '读取中',
    operationKind: 'conversation',
    label: '会话回答运行诊断',
    recordedAt: new Date().toISOString(),
    startedAtMs: Date.now(),
    durationMs: null,
    durationKind: 'page_operation',
    provider: '正在读取',
    model: '正在读取',
    externalDisclosure: '正在读取已有脱敏元数据',
    dataScopes: Object.freeze(['当前成员的指定会话轮次元数据']),
    outcome: 'running',
    resultSummary: '正在读取只读诊断',
    httpClass: '等待响应',
    errorStage: '未发生错误',
    privacyNote: '内部请求标识只保存在当前页面内存，不显示在页面、地址或浏览器持久化存储中。',
  });
  clientState.qualityDiagnosticRuns = Object.freeze(
    [run, ...clientState.qualityDiagnosticRuns.filter((item) => item.id !== id)].slice(
      0,
      QUALITY_DIAGNOSTIC_RUN_LIMIT,
    ),
  );
  clientState.qualityDiagnosticSelectedRunId = id;
  clientState.qualityDiagnosticPendingRunId = id;
  renderQualityDiagnosticRuns();
  return id;
}

async function loadConversationQualityDiagnostic(requestId) {
  if (
    !clientState.authenticated ||
    typeof requestId !== 'string' ||
    !RESOURCE_ID_PATTERN.test(requestId)
  ) {
    showToast('这条回答没有可用的运行诊断坐标。', true);
    return;
  }
  navigateAdminRoute('lab');
  if (clientState.qualityDiagnosticRunAbortController !== undefined) {
    clientState.qualityDiagnosticRunAbortController.abort();
    if (clientState.qualityDiagnosticPendingRunId !== null) {
      finishQualityDiagnosticRun(clientState.qualityDiagnosticPendingRunId, {
        outcome: 'cancelled',
        resultSummary: '已取消上一次诊断读取',
        httpClass: '未取得 HTTP 响应',
        errorStage: '诊断读取已取消',
      });
    }
  }
  const sessionGeneration = clientState.sessionGeneration;
  const generation = ++clientState.qualityDiagnosticRunGeneration;
  const controller = new globalThis.AbortController();
  const runId = beginConversationQualityDiagnosticRun(requestId);
  clientState.qualityDiagnosticRunAbortController = controller;
  clientState.qualityDiagnosticRunBusy = true;
  syncQualityDiagnosticBusyState();
  revealAdminRouteTarget('quality-run-inspector', false);
  try {
    const payload = await requestJson(
      `/pilot/v1/admin/quality-diagnostics/runs/${encodeURIComponent(requestId)}`,
      { method: 'GET', signal: controller.signal },
    );
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.qualityDiagnosticRunGeneration ||
      clientState.qualityDiagnosticRunAbortController !== controller
    ) {
      return;
    }
    const diagnostic = qualityDiagnosticConversationRunFromPayload(payload, requestId);
    if (diagnostic === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '运行诊断响应缺少必要字段。');
    }
    const displayRun = qualityDiagnosticConversationDisplayRun(diagnostic);
    clientState.qualityDiagnosticRuns = Object.freeze(
      clientState.qualityDiagnosticRuns.map((run) => (run.id === runId ? displayRun : run)),
    );
    clientState.qualityDiagnosticSelectedRunId = displayRun.id;
    renderQualityDiagnosticRuns();
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.qualityDiagnosticRunGeneration ||
      clientState.qualityDiagnosticRunAbortController !== controller
    ) {
      return;
    }
    const normalized = normalizeError(error);
    finishQualityDiagnosticRun(runId, {
      outcome: 'failed',
      resultSummary:
        normalized.status === 404 ? '该诊断不存在或不属于当前成员' : '运行诊断读取未完成',
      httpClass: qualityDiagnosticHttpClass(normalized),
      errorStage: normalized.status === 404 ? '诊断读取' : qualityDiagnosticErrorStage(normalized),
    });
    if (normalized.status === 401) clearSession(true);
    else showToast(normalized.publicMessage, true);
  } finally {
    if (
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.qualityDiagnosticRunGeneration &&
      clientState.qualityDiagnosticRunAbortController === controller
    ) {
      clientState.qualityDiagnosticRunAbortController = undefined;
      clientState.qualityDiagnosticPendingRunId = null;
      clientState.qualityDiagnosticRunBusy = false;
      syncQualityDiagnosticBusyState();
    }
  }
}

function clearQualityDiagnostics() {
  clientState.qualityDiagnosticSnapshotGeneration += 1;
  clientState.qualityDiagnosticRunGeneration += 1;
  clientState.qualityDiagnosticSnapshotAbortController?.abort();
  clientState.qualityDiagnosticRunAbortController?.abort();
  clientState.qualityDiagnosticSnapshotAbortController = undefined;
  clientState.qualityDiagnosticRunAbortController = undefined;
  clientState.qualityDiagnosticPendingRunId = null;
  clientState.qualityDiagnosticSnapshot = undefined;
  clientState.qualityDiagnosticSnapshotBusy = false;
  clientState.qualityDiagnosticSnapshotLoadState = 'idle';
  clientState.qualityDiagnosticRunBusy = false;
  clientState.qualityDiagnosticRuns = Object.freeze([]);
  clientState.qualityDiagnosticSelectedRunId = null;
  clientState.qualityDiagnosticTransientSequence = 0;
  syncQualityDiagnosticBusyState();
  setText(elements.qualityDiagnosticsState, '等待登录');
  elements.qualityDiagnosticsState.className = 'connection-state';
  setText(elements.qualityDiagnosticsCheckedAt, '尚未检查');
  setText(elements.qualityReadinessGeneration, '尚未读取');
  setText(elements.qualityReadinessDocument, '尚未读取');
  setText(elements.qualityReadinessKnowledge, '尚未读取');
  setText(elements.qualityReadinessPrivacy, '不保存敏感正文');
  renderQualityDiagnosticRuns();
}

async function loadQualityDiagnosticSnapshot(announce = false) {
  if (!clientState.authenticated || clientState.qualityDiagnosticSnapshotBusy) return;
  const sessionGeneration = clientState.sessionGeneration;
  const generation = ++clientState.qualityDiagnosticSnapshotGeneration;
  const controller = new globalThis.AbortController();
  clientState.qualityDiagnosticSnapshotAbortController = controller;
  clientState.qualityDiagnosticSnapshotBusy = true;
  clientState.qualityDiagnosticSnapshotLoadState = 'loading';
  syncQualityDiagnosticBusyState();
  setText(elements.qualityDiagnosticsState, '正在读取');
  elements.qualityDiagnosticsState.className = 'connection-state';
  const runId = beginQualityDiagnosticRun({
    operationKind: 'readiness_snapshot',
    label: '刷新链路就绪快照',
    externalDisclosure: '不会；仅调用固定 loopback 就绪 GET',
    dataScopes: Object.freeze(['固定服务状态', '当前模型标识', '当前解析方式', '知识引擎配置状态']),
  });
  try {
    const payload = await requestJson('/pilot/v1/admin/quality-diagnostics/snapshot', {
      method: 'GET',
      signal: controller.signal,
    });
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.qualityDiagnosticSnapshotGeneration ||
      clientState.qualityDiagnosticSnapshotAbortController !== controller
    ) {
      return;
    }
    const snapshot = qualityDiagnosticSnapshotFromPayload(payload);
    if (snapshot === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '质量诊断快照响应缺少必要字段。');
    }
    clientState.qualityDiagnosticSnapshot = snapshot;
    clientState.qualityDiagnosticSnapshotLoadState = 'ready';
    renderQualityDiagnosticSnapshot(snapshot);
    const readyCount = snapshot.services.filter(({ status }) => status === 'ready').length;
    finishQualityDiagnosticRun(runId, {
      outcome: 'succeeded',
      resultSummary: `已读取，${readyCount}/${snapshot.services.length} 项服务就绪`,
      httpClass: '2xx',
      errorStage: '未发生错误',
    });
    if (announce) showToast('质量诊断就绪快照已刷新。');
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.qualityDiagnosticSnapshotGeneration ||
      clientState.qualityDiagnosticSnapshotAbortController !== controller
    ) {
      return;
    }
    const normalized = normalizeError(error);
    clientState.qualityDiagnosticSnapshotLoadState = 'error';
    setText(elements.qualityDiagnosticsState, '诊断快照不可用');
    elements.qualityDiagnosticsState.className = 'connection-state is-error';
    finishQualityDiagnosticRun(runId, {
      outcome: 'failed',
      resultSummary: '就绪快照未完成',
      httpClass: qualityDiagnosticHttpClass(normalized),
      errorStage: qualityDiagnosticErrorStage(normalized),
    });
    if (normalized.status === 401) clearSession(true);
    else if (announce) showToast(normalized.publicMessage, true);
  } finally {
    if (
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.qualityDiagnosticSnapshotGeneration &&
      clientState.qualityDiagnosticSnapshotAbortController === controller
    ) {
      clientState.qualityDiagnosticSnapshotAbortController = undefined;
      clientState.qualityDiagnosticSnapshotBusy = false;
      syncQualityDiagnosticBusyState();
    }
  }
}

function isLoopbackServiceOrigin(value) {
  if (typeof value !== 'string' || value.length > 64) return false;
  try {
    const url = new globalThis.URL(value);
    return (
      url.origin === value &&
      url.protocol === 'http:' &&
      (url.hostname === '127.0.0.1' || url.hostname === '[::1]') &&
      url.port !== '' &&
      url.port !== '0'
    );
  } catch {
    return false;
  }
}

function runtimeDependencyStatusFromPayload(payload) {
  if (
    !isRecord(payload) ||
    payload.schemaVersion !== '1' ||
    typeof payload.checkedAt !== 'string' ||
    !Number.isFinite(Date.parse(payload.checkedAt)) ||
    !Array.isArray(payload.services) ||
    payload.services.length !== 3
  ) {
    return undefined;
  }
  const seen = new Set();
  const services = [];
  for (const value of payload.services) {
    const presentation = isRecord(value)
      ? runtimeDependencyPresentations[stringValue(value.id)]
      : undefined;
    if (
      !isRecord(value) ||
      presentation === undefined ||
      seen.has(value.id) ||
      value.label !== presentation.label ||
      (value.id === 'alpha_web'
        ? value.endpoint !== globalThis.location.origin
        : !isLoopbackServiceOrigin(value.endpoint)) ||
      value.optional !== presentation.optional ||
      !['ready', 'unavailable'].includes(value.status)
    ) {
      return undefined;
    }
    seen.add(value.id);
    services.push(
      Object.freeze({
        id: value.id,
        label: value.label,
        status: value.status,
        endpoint: value.endpoint,
        optional: value.optional,
      }),
    );
  }
  return Object.freeze({ checkedAt: payload.checkedAt, services: Object.freeze(services) });
}

function runtimeDependencyStatusFromQualitySnapshot(snapshot) {
  return Object.freeze({
    checkedAt: snapshot.checkedAt,
    services: Object.freeze(
      snapshot.services.map((service) => {
        const presentation = runtimeDependencyPresentations[service.id];
        return Object.freeze({
          id: service.id,
          label: presentation.label,
          status: service.status,
          endpoint:
            service.id === 'alpha_web'
              ? globalThis.location.origin
              : clientState.runtimeEndpoints?.[service.id],
          optional: service.optional,
        });
      }),
    ),
  });
}

function updateRuntimeDependencyAvailability() {
  elements.refreshRuntimeDependenciesButton.disabled =
    !clientState.authenticated || clientState.busy || clientState.runtimeDependencyBusy;
}

function renderRuntimeDependencyStatus(status) {
  const cards = status.services.map((service) => {
    const card = createElement(
      'article',
      `runtime-service-card ${service.status === 'ready' ? 'is-ready' : 'is-unavailable'}`,
    );
    card.append(createElement('span', 'runtime-service-card__indicator'));
    card.firstElementChild?.setAttribute('aria-hidden', 'true');
    const copy = createElement('div');
    copy.append(createElement('strong', undefined, service.label));
    copy.append(
      createElement(
        'small',
        undefined,
        `${service.status === 'ready' ? '已就绪' : '不可用'} · ${
          service.optional ? '可选能力' : '核心服务'
        }${service.endpoint ? ' · ' + service.endpoint : ''}`,
      ),
    );
    card.append(copy);
    return card;
  });
  elements.runtimeDependencyList.replaceChildren(...cards);
  const unavailableCount = status.services.filter(({ status: value }) => value !== 'ready').length;
  setText(
    elements.runtimeDependencyState,
    unavailableCount === 0 ? '全部就绪' : `${unavailableCount} 项未就绪`,
  );
  elements.runtimeDependencyState.className = `connection-state ${
    unavailableCount === 0 ? 'is-ready' : 'is-error'
  }`;
}

function clearRuntimeDependencyStatus() {
  clientState.runtimeDependencyRequestGeneration += 1;
  clientState.runtimeDependencyBusy = false;
  clientState.runtimeDependencyLoadState = 'idle';
  clientState.runtimeEndpoints = null;
  elements.runtimeDependencySection.setAttribute('aria-busy', 'false');
  setText(elements.runtimeDependencyState, '等待登录');
  elements.runtimeDependencyState.className = 'connection-state';
  const card = createElement('article', 'runtime-service-card');
  card.append(createElement('span', 'runtime-service-card__indicator'));
  card.firstElementChild?.setAttribute('aria-hidden', 'true');
  const copy = createElement('div');
  copy.append(createElement('strong', undefined, '运行状态尚未载入'));
  copy.append(createElement('small', undefined, '登录后会检查此部署使用的本机服务。'));
  card.append(copy);
  elements.runtimeDependencyList.replaceChildren(card);
  updateRuntimeDependencyAvailability();
}

async function loadRuntimeDependencyStatus(announce = false) {
  if (!clientState.authenticated || clientState.runtimeDependencyBusy) return;
  const sessionGeneration = clientState.sessionGeneration;
  const generation = ++clientState.runtimeDependencyRequestGeneration;
  clientState.runtimeDependencyBusy = true;
  clientState.runtimeDependencyLoadState = 'loading';
  elements.runtimeDependencySection.setAttribute('aria-busy', 'true');
  setText(elements.runtimeDependencyState, '正在检查');
  elements.runtimeDependencyState.className = 'connection-state';
  const runId = beginQualityDiagnosticRun({
    operationKind: 'local_runtime_status',
    label: '检查本地链路组件',
    externalDisclosure: '不会；仅调用固定 loopback 状态 GET',
    dataScopes: Object.freeze(['固定本机服务可达状态']),
  });
  updateRuntimeDependencyAvailability();
  try {
    const payload = await requestJson('/pilot/v1/admin/local-runtime-status', { method: 'GET' });
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.runtimeDependencyRequestGeneration
    ) {
      return;
    }
    const status = runtimeDependencyStatusFromPayload(payload);
    if (status === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '本地组件状态响应缺少必要字段。');
    }
    clientState.runtimeDependencyLoadState = 'ready';
    clientState.runtimeEndpoints = Object.fromEntries(
      status.services.map((service) => [service.id, service.endpoint]),
    );
    renderRuntimeDependencyStatus(status);
    const readyCount = status.services.filter(({ status: value }) => value === 'ready').length;
    finishQualityDiagnosticRun(runId, {
      outcome: 'succeeded',
      resultSummary: `已检查，${readyCount}/${status.services.length} 项服务就绪`,
      httpClass: '2xx',
      errorStage: '未发生错误',
    });
    if (announce) showToast('本地组件状态已刷新。');
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.runtimeDependencyRequestGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    clientState.runtimeDependencyLoadState = 'error';
    setText(elements.runtimeDependencyState, '状态检查失败');
    elements.runtimeDependencyState.className = 'connection-state is-error';
    finishQualityDiagnosticRun(runId, {
      outcome: 'failed',
      resultSummary: '本地链路组件检查未完成',
      httpClass: qualityDiagnosticHttpClass(normalized),
      errorStage: qualityDiagnosticErrorStage(normalized),
    });
    if (announce) showToast(normalized.publicMessage, true);
  } finally {
    if (
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.runtimeDependencyRequestGeneration
    ) {
      clientState.runtimeDependencyBusy = false;
      elements.runtimeDependencySection.setAttribute('aria-busy', 'false');
      updateRuntimeDependencyAvailability();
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
    !isLoopbackServiceOrigin(payload.endpoint) ||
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
  const endpoints = new Map();
  for (const value of payload.engines) {
    const catalogPresentation = isRecord(value)
      ? knowledgeEnginePresentations[stringValue(value.id)]
      : undefined;
    if (
      !isRecord(value) ||
      catalogPresentation === undefined ||
      value.label !== catalogPresentation.label ||
      !isLoopbackServiceOrigin(value.endpoint) ||
      value.targetLabel !== catalogPresentation.targetLabel ||
      endpoints.has(value.id)
    ) {
      return undefined;
    }
    endpoints.set(value.id, value.endpoint);
  }
  if (endpoints.get(payload.engineId) !== payload.endpoint) return undefined;
  return Object.freeze({
    endpoints: Object.freeze(Object.fromEntries(endpoints)),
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
  setText(elements.knowledgeEndpoint, clientState.knowledgeEndpoints?.[engineId] ?? '—');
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
  updateKnowledgeSourceAvailability();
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
  clientState.knowledgeConfiguredEngineId = null;
  clientState.knowledgeTargetId = null;
  clientState.knowledgeLoadState = 'idle';
  clientState.knowledgeEndpoints = null;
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
  clearKnowledgeSources();
  updateKnowledgeAvailability();
}

function updateKnowledgeSourceAvailability() {
  const unavailable =
    !clientState.authenticated ||
    clientState.busy ||
    clientState.turnBusy ||
    clientState.knowledgeBusy ||
    clientState.knowledgeSourceBusy ||
    clientState.knowledgeSourceLoadState !== 'ready' ||
    !clientState.knowledgeSourceCanCreate;
  for (const control of [
    elements.knowledgeSourceFile,
    elements.knowledgeSourceModelConsent,
    elements.knowledgeSourceRecognizeButton,
    elements.knowledgeSourceKey,
    elements.knowledgeSourceType,
    elements.knowledgeSourceTitle,
    elements.knowledgeSourceVersion,
    elements.knowledgeSourcePublisher,
    elements.knowledgeSourceDocumentNumber,
    elements.knowledgeSourcePublishedOn,
    elements.knowledgeSourceEffectiveOn,
    elements.knowledgeSourceUrl,
    elements.knowledgeSourceApproval,
    elements.knowledgeSourceCreateButton,
  ]) {
    control.disabled = unavailable;
  }
  for (const button of elements.knowledgeSourceList.querySelectorAll('[data-knowledge-action]')) {
    const action = button.dataset.knowledgeAction;
    const requiresManagement = action !== 'download' && action !== 'publish';
    const requiresAnythingLlm = ['publish', 'check', 'rebuild', 'withdraw', 'cleanup'].includes(
      action,
    );
    button.disabled =
      !clientState.authenticated ||
      clientState.busy ||
      clientState.turnBusy ||
      clientState.knowledgeBusy ||
      clientState.knowledgeSourceBusy ||
      clientState.knowledgeSourceLoadState !== 'ready' ||
      (requiresManagement && !clientState.knowledgeSourceCanManage) ||
      (action === 'publish' && !clientState.knowledgeSourceCanCreate) ||
      (requiresAnythingLlm && !clientState.knowledgeSourcePublishSupported);
  }
}

function clearKnowledgeSources() {
  const controller = clientState.knowledgeSourceAbortController;
  clientState.knowledgeSourceAbortController = undefined;
  controller?.abort();
  clientState.knowledgeSourceRequestGeneration += 1;
  clientState.knowledgeSourceBusy = false;
  clientState.knowledgeSourceCanManage = false;
  clientState.knowledgeSourceCanCreate = false;
  clientState.knowledgeSourceLimited = false;
  clientState.knowledgeSourceReadOnly = false;
  clientState.knowledgeSourceLoadState = 'idle';
  clientState.knowledgeSourcePublishSupported = false;
  clientState.knowledgeSources = Object.freeze([]);
  elements.knowledgeSources.setAttribute('aria-busy', 'false');
  setText(elements.knowledgeSourcesState, '等待登录');
  elements.knowledgeSourcesState.className = 'connection-state';
  setText(elements.knowledgeSourceResult, '登录后读取产品管理的知识资料目录。');
  elements.knowledgeSourceResult.className = 'provider-test-result';
  elements.knowledgeSourceForm.reset();
  setText(elements.knowledgeSourceRecognizeButton, '识别并预填资料信息');
  setText(elements.knowledgeSourceCreateButton, '保存为待审核草稿');
  elements.knowledgeSourceList.replaceChildren(
    createElement('p', undefined, '尚未读取知识资料目录。'),
  );
  selectRecordWorkspaceView('knowledge', 'library');
  renderAdminPendingSummary();
}

function knowledgeSourceFromPayload(value) {
  if (
    !isRecord(value) ||
    !KNOWLEDGE_SOURCE_VERSION_ID_PATTERN.test(stringValue(value.versionId)) ||
    !KNOWLEDGE_SOURCE_KEY_PATTERN.test(stringValue(value.sourceKey)) ||
    !KNOWLEDGE_SOURCE_TYPES.has(value.sourceType) ||
    typeof value.title !== 'string' ||
    value.title.length < 1 ||
    value.title.length > 512 ||
    typeof value.versionLabel !== 'string' ||
    value.versionLabel.length < 1 ||
    value.versionLabel.length > 128 ||
    typeof value.publisher !== 'string' ||
    value.publisher.length < 1 ||
    value.publisher.length > 256 ||
    ![value.documentNumber, value.publishedOn, value.effectiveOn, value.sourceUrl].every(
      (entry) => entry === null || typeof entry === 'string',
    ) ||
    !KNOWLEDGE_SOURCE_STATUSES.has(value.status) ||
    !/^[0-9a-f]{64}$/u.test(stringValue(value.contentSha256)) ||
    typeof value.fileName !== 'string' ||
    value.fileName.length < 1 ||
    value.fileName.length > 255 ||
    !KNOWLEDGE_SOURCE_MIME_TYPES.has(value.mimeType) ||
    !Number.isSafeInteger(value.sizeBytes) ||
    value.sizeBytes < 1 ||
    value.sizeBytes > KNOWLEDGE_SOURCE_MAX_BYTES ||
    typeof value.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(value.createdAt)) ||
    !Number.isSafeInteger(value.recordRevision) ||
    value.recordRevision < 1 ||
    typeof value.sourceAvailable !== 'boolean' ||
    (value.lastSyncAt !== null &&
      (typeof value.lastSyncAt !== 'string' || !Number.isFinite(Date.parse(value.lastSyncAt))))
  ) {
    return undefined;
  }
  let engine = null;
  if (value.engine !== null) {
    if (
      !isRecord(value.engine) ||
      value.engine.provider !== 'anythingllm' ||
      !ANYTHINGLLM_WORKSPACE_PATTERN.test(stringValue(value.engine.workspaceSlug)) ||
      typeof value.engine.publishedAt !== 'string' ||
      !Number.isFinite(Date.parse(value.engine.publishedAt))
    ) {
      return undefined;
    }
    engine = Object.freeze({
      provider: 'anythingllm',
      workspaceSlug: value.engine.workspaceSlug,
      publishedAt: value.engine.publishedAt,
    });
  }
  const validSyncState =
    value.status === 'draft'
      ? value.syncState === null || KNOWLEDGE_SOURCE_PUBLISH_STATES.has(value.syncState)
      : value.status === 'withdrawn'
        ? KNOWLEDGE_SOURCE_CLEANUP_STATES.has(value.syncState)
        : KNOWLEDGE_SOURCE_LIVE_SYNC_STATES.has(value.syncState);
  if ((value.status === 'draft') !== (engine === null) || !validSyncState) return undefined;
  if (value.status === 'draft' && value.sourceAvailable !== true) return undefined;
  if (value.syncState === 'cleanup_complete' && value.sourceAvailable !== false) return undefined;
  return Object.freeze({
    versionId: value.versionId,
    sourceKey: value.sourceKey,
    sourceType: value.sourceType,
    title: value.title,
    versionLabel: value.versionLabel,
    publisher: value.publisher,
    documentNumber: value.documentNumber,
    publishedOn: value.publishedOn,
    effectiveOn: value.effectiveOn,
    sourceUrl: value.sourceUrl,
    status: value.status,
    recordRevision: value.recordRevision,
    sourceAvailable: value.sourceAvailable,
    syncState: value.syncState,
    lastSyncAt: value.lastSyncAt,
    contentSha256: value.contentSha256,
    fileName: value.fileName,
    mimeType: value.mimeType,
    sizeBytes: value.sizeBytes,
    createdAt: value.createdAt,
    engine,
  });
}

function knowledgeSourceCollectionFromPayload(payload) {
  if (!isRecord(payload)) return undefined;
  const modes = [payload.readOnly, payload.draftOnly, payload.firstPublishOnly].filter(
    (mode) => mode !== undefined,
  );
  if (
    typeof payload.canManage !== 'boolean' ||
    typeof payload.engineConfigured !== 'boolean' ||
    typeof payload.publishSupported !== 'boolean' ||
    modes.some((mode) => mode !== true) ||
    modes.length > 1 ||
    (payload.draftOnly || payload.firstPublishOnly
      ? typeof payload.canCreateDraft !== 'boolean' || payload.canManage
      : payload.canCreateDraft !== undefined) ||
    (payload.readOnly && (payload.canManage || payload.publishSupported)) ||
    (payload.draftOnly && payload.publishSupported) ||
    (payload.firstPublishOnly &&
      payload.publishSupported &&
      (!payload.canCreateDraft || !payload.engineConfigured)) ||
    typeof payload.managedRetrievalEnforced !== 'boolean' ||
    !Array.isArray(payload.sources) ||
    payload.sources.length > 256
  ) {
    return undefined;
  }
  const sources = payload.sources.map(knowledgeSourceFromPayload);
  if (sources.some((source) => source === undefined)) return undefined;
  const published = sources.some((source) => source.status === 'published');
  const publishPending = sources.some((source) => source.syncState === 'publish_pending');
  if ((published || publishPending) && !payload.managedRetrievalEnforced) return undefined;
  return Object.freeze({
    canManage: payload.canManage,
    engineConfigured: payload.engineConfigured,
    publishSupported: payload.publishSupported,
    readOnly: payload.readOnly === true,
    draftOnly: payload.draftOnly === true,
    firstPublishOnly: payload.firstPublishOnly === true,
    canCreateDraft: payload.canManage || payload.canCreateDraft === true,
    managedRetrievalEnforced: payload.managedRetrievalEnforced,
    sources: Object.freeze(sources),
  });
}

const KNOWLEDGE_SOURCE_STATUS_LABELS = Object.freeze({
  draft: '待审核',
  published: '已发布',
  superseded: '已被新版本替代',
  withdrawn: '已撤回',
});

const KNOWLEDGE_SOURCE_SYNC_LABELS = Object.freeze({
  publish_pending: 'AnythingLLM 发布结果待确认，可按原身份安全重试',
  indexed: 'AnythingLLM 同步正常',
  remote_missing: '外部文档缺失，可重建索引',
  ambiguous: '外部候选不唯一，需要人工核对',
  unavailable: '暂时无法确认外部同步状态',
  cleanup_pending: '已停止用于回答，外部清理待执行',
  cleanup_failed: '已停止用于回答，外部清理失败，可重试',
  cleanup_complete: '已撤回，外部副本已确认清理',
});

const KNOWLEDGE_SOURCE_TYPE_LABELS = Object.freeze({
  official_standard: '官方标准',
  clinical_guideline: '临床/保健指南',
  parenting_method: '育儿方法或理论',
  research_review: '研究综述',
  other: '其他参考资料',
});

function renderKnowledgeSources() {
  if (clientState.knowledgeSources.length === 0) {
    elements.knowledgeSourceList.replaceChildren(
      createElement(
        'p',
        undefined,
        clientState.knowledgeSourceCanCreate
          ? '目录中还没有资料。可上传原件并保存为待审核草稿。'
          : '当前知识目录中还没有资料。',
      ),
    );
    return;
  }
  const cards = clientState.knowledgeSources.map((source) => {
    const card = createElement('article', 'knowledge-source-card');
    const heading = createElement('div', 'knowledge-source-card__heading');
    const title = createElement('div');
    title.append(
      createElement('strong', undefined, `${source.title}（${source.versionLabel}）`),
      createElement(
        'small',
        undefined,
        `${KNOWLEDGE_SOURCE_TYPE_LABELS[source.sourceType]} · ${source.publisher}`,
      ),
    );
    heading.append(
      title,
      createElement(
        'span',
        `knowledge-source-status knowledge-source-status--${source.status}`,
        KNOWLEDGE_SOURCE_STATUS_LABELS[source.status],
      ),
    );
    const facts = createElement('p', 'knowledge-source-card__facts');
    const factParts = [
      source.documentNumber,
      source.effectiveOn === null ? null : `实施 ${source.effectiveOn}`,
      `${(source.sizeBytes / 1_024).toFixed(1)} KiB`,
      `SHA-256 ${source.contentSha256.slice(0, 12)}…`,
      source.sourceAvailable ? null : '本机原件已清理',
    ].filter((value) => value !== null);
    setText(facts, factParts.join(' · '));
    card.append(heading, facts);
    if (clientState.knowledgeSourceLimited) {
      const details = createElement('details');
      details.append(createElement('summary', undefined, '查看资料信息'));
      for (const [label, value] of [
        ['资料标识', source.sourceKey],
        ['发布日期', source.publishedOn],
        ['来源网址', source.sourceUrl],
        ['原件名称', source.fileName],
      ]) {
        if (value) details.append(createElement('p', undefined, label + '：' + value));
      }
      card.append(details);
    }
    if (source.syncState !== null) {
      const sync = createElement('small', 'knowledge-source-card__sync');
      setText(
        sync,
        `${KNOWLEDGE_SOURCE_SYNC_LABELS[source.syncState]}${
          source.lastSyncAt === null
            ? ''
            : ` · ${new Date(source.lastSyncAt).toLocaleString('zh-CN')}`
        }`,
      );
      card.append(sync);
    }
    const actions = createElement('div', 'knowledge-source-card__actions');
    let actionCount = 0;
    const addAction = (action, label, className, handler) => {
      const button = createElement('button', className, label);
      button.type = 'button';
      button.dataset.knowledgeAction = action;
      button.addEventListener('click', handler);
      actions.append(button);
      actionCount += 1;
    };
    if (source.sourceAvailable) {
      addAction('download', '下载原件', 'text-button', () => void downloadKnowledgeSource(source));
    }
    const limited = clientState.knowledgeSourceLimited;
    if (
      source.status === 'draft' &&
      (!limited ||
        (clientState.knowledgeSourcePublishSupported &&
          !clientState.knowledgeSources.some(
            (row) =>
              row !== source &&
              row.sourceKey === source.sourceKey &&
              (row.status === 'published' || row.syncState === 'publish_pending'),
          )))
    ) {
      addAction(
        'publish',
        source.syncState === 'publish_pending'
          ? limited
            ? '核对发布结果'
            : '重试并确认发布结果'
          : '审核并发布到 AnythingLLM',
        'secondary-button',
        () => void publishKnowledgeSource(source),
      );
    }
    if (limited) {
      if (actionCount) card.append(actions);
      return card;
    }
    if (source.status === 'draft') {
      if (source.syncState !== 'publish_pending') {
        addAction(
          'delete',
          '永久删除草稿',
          'danger-button',
          () => void deleteKnowledgeSourceDraft(source),
        );
      }
    } else if (source.status === 'published') {
      addAction(
        'check',
        '检查同步',
        'text-button',
        () => void maintainKnowledgeSource(source, 'check'),
      );
      if (source.syncState !== 'ambiguous') {
        addAction(
          'rebuild',
          '重建索引',
          'secondary-button',
          () => void maintainKnowledgeSource(source, 'rebuild'),
        );
      }
      addAction(
        'withdraw',
        '撤回并清理',
        'danger-button',
        () => void maintainKnowledgeSource(source, 'withdraw'),
      );
    } else if (source.status === 'superseded') {
      addAction(
        'check',
        '检查同步',
        'text-button',
        () => void maintainKnowledgeSource(source, 'check'),
      );
      addAction(
        'withdraw',
        '撤回并清理',
        'danger-button',
        () => void maintainKnowledgeSource(source, 'withdraw'),
      );
    } else if (['cleanup_pending', 'cleanup_failed'].includes(source.syncState)) {
      addAction(
        'cleanup',
        '重试外部清理',
        'secondary-button',
        () => void maintainKnowledgeSource(source, 'cleanup'),
      );
    }
    if (actionCount > 0) card.append(actions);
    return card;
  });
  elements.knowledgeSourceList.replaceChildren(...cards);
}

function applyKnowledgeSourceCollection(collection) {
  clientState.knowledgeSourceCanManage = collection.canManage;
  clientState.knowledgeSourceCanCreate = collection.canCreateDraft;
  clientState.knowledgeSourceLimited = collection.draftOnly || collection.firstPublishOnly;
  clientState.knowledgeSourceReadOnly = collection.readOnly;
  clientState.knowledgeSourcePublishSupported = collection.publishSupported;
  clientState.knowledgeSourceLoadState = 'ready';
  clientState.knowledgeSources = collection.sources;
  elements.knowledgeSources.querySelector('.knowledge-sources__heading small').hidden =
    clientState.knowledgeSourceLimited || collection.readOnly;
  setText(
    elements.knowledgeSourcesState,
    clientState.knowledgeSourceLimited
      ? collection.canCreateDraft
        ? collection.firstPublishOnly
          ? 'PostgreSQL 测试目录 · 首次发布'
          : 'PostgreSQL 测试目录 · 可保存草稿'
        : 'PostgreSQL 测试目录 · 可查看'
      : collection.readOnly
        ? 'PostgreSQL 测试目录 · 只读'
        : collection.managedRetrievalEnforced
          ? collection.sources.some((source) => source.status === 'published')
            ? '受管发布目录已启用'
            : '受管目录已启用 · 当前无可用资料'
          : collection.sources.length > 0
            ? '仅有待审核资料'
            : '目录为空',
  );
  elements.knowledgeSourcesState.className = `connection-state${
    collection.managedRetrievalEnforced ? ' is-ready' : ''
  }`;
  let note = '可查询资料版本、下载保留的原件。';
  if (collection.canCreateDraft) {
    if (collection.firstPublishOnly) note = '可保存草稿，配置 AnythingLLM 后可审核并首次发布。';
    else if (collection.draftOnly) note = '可保存草稿、查询资料并下载原件。';
    else if (collection.publishSupported) note = '可维护版本与索引，撤回后会话停止引用。';
    else note = '可保存草稿。发布前请选择并配置 AnythingLLM。';
  }
  setText(elements.knowledgeSourceResult, note);
  elements.knowledgeSourceResult.className = 'provider-test-result';
  renderKnowledgeSources();
  updateKnowledgeSourceAvailability();
  renderAdminPendingSummary();
}

function beginKnowledgeSourceOperation() {
  const sessionGeneration = clientState.sessionGeneration;
  const generation = ++clientState.knowledgeSourceRequestGeneration;
  const controller = new globalThis.AbortController();
  clientState.knowledgeSourceAbortController = controller;
  clientState.knowledgeSourceBusy = true;
  elements.knowledgeSources.setAttribute('aria-busy', 'true');
  return { sessionGeneration, generation, controller };
}

function finishKnowledgeSourceOperation(sessionGeneration, generation, controller) {
  if (
    sessionGeneration !== clientState.sessionGeneration ||
    generation !== clientState.knowledgeSourceRequestGeneration ||
    clientState.knowledgeSourceAbortController !== controller
  )
    return;
  clientState.knowledgeSourceAbortController = undefined;
  clientState.knowledgeSourceBusy = false;
  elements.knowledgeSources.setAttribute('aria-busy', 'false');
  setText(elements.knowledgeSourceRecognizeButton, '识别并预填资料信息');
  setText(elements.knowledgeSourceCreateButton, '保存为待审核草稿');
  updateKnowledgeSourceAvailability();
}

async function loadKnowledgeSources(announce = false) {
  if (!clientState.authenticated || clientState.knowledgeSourceBusy) return;
  const { sessionGeneration, generation, controller } = beginKnowledgeSourceOperation();
  clientState.knowledgeSourceLoadState = 'loading';
  renderAdminPendingSummary();
  setText(elements.knowledgeSourcesState, '正在读取目录');
  updateKnowledgeSourceAvailability();
  try {
    const payload = await requestJson('/pilot/v1/admin/knowledge-sources', {
      method: 'GET',
      signal: controller.signal,
    });
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.knowledgeSourceRequestGeneration
    ) {
      return;
    }
    const collection = knowledgeSourceCollectionFromPayload(payload);
    if (collection === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '知识资料目录响应无效。');
    }
    applyKnowledgeSourceCollection(collection);
    if (announce) showToast('知识资料目录已刷新。');
  } catch (error) {
    if (
      clientState.authenticated &&
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.knowledgeSourceRequestGeneration
    ) {
      const normalized = normalizeError(error);
      clientState.knowledgeSourceLoadState = 'error';
      if (clientState.knowledgeSourceReadOnly || clientState.knowledgeSourceLimited) {
        clientState.knowledgeSources = [];
        elements.knowledgeSourceList.replaceChildren();
      }
      setText(elements.knowledgeSourcesState, '目录读取失败');
      elements.knowledgeSourcesState.className = 'connection-state is-error';
      setText(elements.knowledgeSourceResult, normalized.publicMessage);
      elements.knowledgeSourceResult.className = 'provider-test-result is-error';
      renderAdminPendingSummary();
      if (announce) showToast(normalized.publicMessage, true);
    }
  } finally {
    finishKnowledgeSourceOperation(sessionGeneration, generation, controller);
  }
}

function knowledgeSourceMimeType(file) {
  if (KNOWLEDGE_SOURCE_MIME_TYPES.has(file.type)) return file.type;
  const extension = file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase();
  if (extension === 'pdf') return 'application/pdf';
  if (extension === 'md') return 'text/markdown';
  if (extension === 'txt') return 'text/plain';
  return undefined;
}

function knowledgeSourceMetadataPreviewFromPayload(payload) {
  if (
    !isRecord(payload) ||
    !['docling_local', 'local_text'].includes(payload.extractionProvider) ||
    payload.analysisVersion !== 'local-alpha-knowledge-metadata-v1' ||
    !Number.isSafeInteger(payload.recognizedLineCount) ||
    payload.recognizedLineCount < 0 ||
    payload.recognizedLineCount > 160 ||
    !isRecord(payload.suggestions) ||
    !KNOWLEDGE_SOURCE_TYPES.has(payload.suggestions.sourceType) ||
    !isRecord(payload.model) ||
    !KNOWLEDGE_METADATA_MODEL_STATUSES.has(payload.model.status) ||
    (payload.model.failureCode !== null && typeof payload.model.failureCode !== 'string')
  ) {
    return undefined;
  }
  const suggestions = payload.suggestions;
  for (const [key, maximum] of [
    ['sourceKey', 64],
    ['title', 512],
    ['versionLabel', 128],
    ['publisher', 256],
    ['documentNumber', 128],
    ['publishedOn', 10],
    ['effectiveOn', 10],
  ]) {
    const value = suggestions[key];
    if (
      value !== null &&
      (typeof value !== 'string' || value.length < 1 || value.length > maximum)
    ) {
      return undefined;
    }
  }
  if (
    (suggestions.sourceKey !== null && !KNOWLEDGE_SOURCE_KEY_PATTERN.test(suggestions.sourceKey)) ||
    ![suggestions.publishedOn, suggestions.effectiveOn].every(
      (value) => value === null || /^\d{4}-\d{2}-\d{2}$/u.test(value),
    )
  ) {
    return undefined;
  }
  return Object.freeze({
    extractionProvider: payload.extractionProvider,
    recognizedLineCount: payload.recognizedLineCount,
    suggestions: Object.freeze({
      sourceKey: suggestions.sourceKey,
      sourceType: suggestions.sourceType,
      title: suggestions.title,
      versionLabel: suggestions.versionLabel,
      publisher: suggestions.publisher,
      documentNumber: suggestions.documentNumber,
      publishedOn: suggestions.publishedOn,
      effectiveOn: suggestions.effectiveOn,
    }),
    model: Object.freeze({
      status: payload.model.status,
      failureCode: payload.model.failureCode,
    }),
  });
}

function prefillEmptyKnowledgeSourceFields(suggestions) {
  let count = 0;
  for (const [element, value] of [
    [elements.knowledgeSourceKey, suggestions.sourceKey],
    [elements.knowledgeSourceType, suggestions.sourceType],
    [elements.knowledgeSourceTitle, suggestions.title],
    [elements.knowledgeSourceVersion, suggestions.versionLabel],
    [elements.knowledgeSourcePublisher, suggestions.publisher],
    [elements.knowledgeSourceDocumentNumber, suggestions.documentNumber],
    [elements.knowledgeSourcePublishedOn, suggestions.publishedOn],
    [elements.knowledgeSourceEffectiveOn, suggestions.effectiveOn],
  ]) {
    if (value !== null && element.value.trim().length === 0) {
      element.value = value;
      count += 1;
    }
  }
  return count;
}

async function handleKnowledgeSourceMetadataPreview() {
  if (
    !clientState.authenticated ||
    !clientState.knowledgeSourceCanCreate ||
    clientState.knowledgeSourceBusy ||
    clientState.knowledgeSourceLoadState !== 'ready'
  ) {
    return;
  }
  const file = elements.knowledgeSourceFile.files?.[0];
  const mimeType = file === undefined ? undefined : knowledgeSourceMimeType(file);
  if (
    file === undefined ||
    mimeType === undefined ||
    file.size < 1 ||
    file.size > KNOWLEDGE_SOURCE_MAX_BYTES
  ) {
    showToast('请选择不超过 8 MiB 的 PDF、Markdown 或纯文本原件。', true);
    return;
  }
  if (!elements.knowledgeSourceApproval.checked) {
    showToast('自动识别前请先确认资料公开或已获授权，且不包含家庭私有数据。', true);
    return;
  }
  const { sessionGeneration, generation, controller } = beginKnowledgeSourceOperation();
  setText(elements.knowledgeSourceRecognizeButton, '正在识别…');
  setText(
    elements.knowledgeSourceResult,
    mimeType === 'application/pdf' ? '正在使用本机 Docling 提取资料信息…' : '正在读取资料信息…',
  );
  updateKnowledgeSourceAvailability();
  let dataBase64 = '';
  try {
    dataBase64 = await asqFileToBase64(file);
    const payload = await requestJson('/pilot/v1/admin/knowledge-source-metadata-preview', {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken, undefined),
      body: JSON.stringify({
        source: { fileName: file.name, mimeType, dataBase64 },
        approvedForKnowledge: true,
        semanticAnalysisConsent: elements.knowledgeSourceModelConsent.checked,
      }),
      timeoutMs: KNOWLEDGE_METADATA_TIMEOUT_MS,
      signal: controller.signal,
    });
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.knowledgeSourceRequestGeneration
    ) {
      return;
    }
    const preview = knowledgeSourceMetadataPreviewFromPayload(payload);
    if (preview === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '资料信息识别响应无效。');
    }
    const filled = prefillEmptyKnowledgeSourceFields(preview.suggestions);
    const extraction =
      preview.extractionProvider === 'docling_local'
        ? '本机 Docling（前 4 页快速识别）'
        : '本机文本';
    const modelNote =
      preview.model.status === 'applied'
        ? '，已使用当前模型辅助理解'
        : preview.model.status === 'failed'
          ? '，模型辅助失败但已保留本机识别结果'
          : preview.model.status === 'not_configured'
            ? '，当前模型未配置'
            : '';
    setText(
      elements.knowledgeSourceResult,
      `${extraction}识别到 ${preview.recognizedLineCount} 条有界文本${modelNote}；已预填 ${filled} 个空字段，现有输入未被覆盖。请对照原件确认。`,
    );
    elements.knowledgeSourceResult.className = 'provider-test-result is-success';
    showToast(`资料信息识别完成，已预填 ${filled} 个空字段。`);
  } catch (error) {
    if (
      clientState.authenticated &&
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.knowledgeSourceRequestGeneration
    ) {
      const normalized = normalizeError(error);
      setText(elements.knowledgeSourceResult, `${normalized.publicMessage} 仍可手工填写。`);
      elements.knowledgeSourceResult.className = 'provider-test-result is-error';
      showToast(normalized.publicMessage, true);
    }
  } finally {
    dataBase64 = '';
    finishKnowledgeSourceOperation(sessionGeneration, generation, controller);
  }
}

async function handleKnowledgeSourceCreate(event) {
  event.preventDefault();
  if (
    !clientState.authenticated ||
    !clientState.knowledgeSourceCanCreate ||
    clientState.knowledgeSourceBusy ||
    clientState.knowledgeSourceLoadState !== 'ready'
  ) {
    return;
  }
  const file = elements.knowledgeSourceFile.files?.[0];
  const mimeType = file === undefined ? undefined : knowledgeSourceMimeType(file);
  const sourceKey = elements.knowledgeSourceKey.value.trim();
  const sourceType = elements.knowledgeSourceType.value;
  const title = elements.knowledgeSourceTitle.value.trim();
  const versionLabel = elements.knowledgeSourceVersion.value.trim();
  const publisher = elements.knowledgeSourcePublisher.value.trim();
  const documentNumber = elements.knowledgeSourceDocumentNumber.value.trim();
  const publishedOn = elements.knowledgeSourcePublishedOn.value;
  const effectiveOn = elements.knowledgeSourceEffectiveOn.value;
  const sourceUrl = elements.knowledgeSourceUrl.value.trim();
  if (
    file === undefined ||
    mimeType === undefined ||
    file.size < 1 ||
    file.size > KNOWLEDGE_SOURCE_MAX_BYTES
  ) {
    showToast('请选择不超过 8 MiB 的 PDF、Markdown 或纯文本原件。', true);
    return;
  }
  if (!KNOWLEDGE_SOURCE_KEY_PATTERN.test(sourceKey)) {
    showToast('资料标识只能使用小写字母、数字和中划线。', true);
    elements.knowledgeSourceKey.focus();
    return;
  }
  if (
    !KNOWLEDGE_SOURCE_TYPES.has(sourceType) ||
    title.length < 1 ||
    versionLabel.length < 1 ||
    publisher.length < 1
  ) {
    showToast('请填写资料类型、标题、版本和发布机构。', true);
    return;
  }
  if (sourceUrl.length > 0) {
    try {
      const url = new globalThis.URL(sourceUrl);
      if (
        !['https:', 'http:'].includes(url.protocol) ||
        url.username !== '' ||
        url.password !== ''
      ) {
        throw new Error('invalid');
      }
    } catch {
      showToast('请输入有效的 HTTP 或 HTTPS 来源地址。', true);
      elements.knowledgeSourceUrl.focus();
      return;
    }
  }
  if (!elements.knowledgeSourceApproval.checked) {
    showToast('请先确认资料公开或已获授权，且不包含家庭私有数据。', true);
    return;
  }
  const existingVersion = clientState.knowledgeSources.find(
    (source) => source.sourceKey === sourceKey && source.versionLabel === versionLabel,
  );
  if (existingVersion !== undefined) {
    const statusLabel =
      existingVersion.status === 'published'
        ? '已发布'
        : existingVersion.status === 'superseded'
          ? '已替代'
          : existingVersion.status === 'withdrawn'
            ? '已撤回（保留审计记录）'
            : '待审核';
    const message = `“${existingVersion.title}（${existingVersion.versionLabel}）”已经存在，当前状态为${statusLabel}；无需重复保存。上传新版时请保留资料标识并填写新的版本号。`;
    setText(elements.knowledgeSourceResult, message);
    elements.knowledgeSourceResult.className = 'provider-test-result is-error';
    showToast(message, true);
    elements.knowledgeSourceVersion.focus();
    return;
  }
  const { sessionGeneration, generation, controller } = beginKnowledgeSourceOperation();
  setText(elements.knowledgeSourceCreateButton, '正在保存草稿…');
  updateKnowledgeSourceAvailability();
  let dataBase64 = '';
  try {
    dataBase64 = await asqFileToBase64(file);
    const payload = await requestJson('/pilot/v1/admin/knowledge-sources', {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken, undefined),
      body: JSON.stringify({
        sourceKey,
        sourceType,
        title,
        versionLabel,
        publisher,
        ...(documentNumber.length === 0 ? {} : { documentNumber }),
        ...(publishedOn.length === 0 ? {} : { publishedOn }),
        ...(effectiveOn.length === 0 ? {} : { effectiveOn }),
        ...(sourceUrl.length === 0 ? {} : { sourceUrl }),
        source: { fileName: file.name, mimeType, dataBase64 },
        approvedForKnowledge: true,
      }),
      signal: controller.signal,
    });
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.knowledgeSourceRequestGeneration
    ) {
      return;
    }
    const collection = knowledgeSourceCollectionFromPayload(payload);
    if (collection === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '知识资料草稿响应无效。');
    }
    elements.knowledgeSourceForm.reset();
    applyKnowledgeSourceCollection(collection);
    selectRecordWorkspaceView('knowledge', 'library');
    showToast('知识资料已保存为待审核草稿；原件尚未发送到 AnythingLLM。');
  } catch (error) {
    if (clientState.authenticated && generation === clientState.knowledgeSourceRequestGeneration) {
      const normalized = normalizeError(error);
      const message =
        clientState.knowledgeSourceLimited &&
        (normalized.status === 0 ||
          normalized.status >= 500 ||
          normalized.code === 'invalid_response')
          ? '保存结果尚待确认。表单已保留，请重新打开目录核对资料标识和版本后再决定是否重试。'
          : normalized.publicMessage;
      setText(elements.knowledgeSourceResult, message);
      elements.knowledgeSourceResult.className = 'provider-test-result is-error';
      showToast(message, true);
    }
  } finally {
    dataBase64 = '';
    finishKnowledgeSourceOperation(sessionGeneration, generation, controller);
  }
}

async function publishKnowledgeSource(source) {
  if (
    !clientState.authenticated ||
    !clientState.knowledgeSourceCanCreate ||
    !clientState.knowledgeSourcePublishSupported ||
    clientState.knowledgeSourceBusy ||
    source.status !== 'draft'
  ) {
    return;
  }
  const retrying = source.syncState === 'publish_pending';
  if (
    !globalThis.confirm(
      retrying
        ? clientState.knowledgeSourceLimited
          ? '仅核对已发送资料的发布结果，是否继续？'
          : `确认重试“${source.title}（${source.versionLabel}）”的发布吗？系统会沿用原文档身份检查并完成发布。`
        : `确认发布“${source.title}（${source.versionLabel}）”吗？原件将发送到本机 AnythingLLM 并加入当前 Workspace。`,
    )
  ) {
    return;
  }
  const { sessionGeneration, generation, controller } = beginKnowledgeSourceOperation();
  setText(
    elements.knowledgeSourceResult,
    retrying
      ? '正在核对 AnythingLLM 发布结果…'
      : '正在解析、切分并写入 AnythingLLM；请不要重复提交。',
  );
  updateKnowledgeSourceAvailability();
  let refreshAfterFailure = false;
  try {
    const payload = await requestJson(
      `/pilot/v1/admin/knowledge-sources/${encodeURIComponent(source.versionId)}/publish`,
      {
        method: 'POST',
        headers: postHeaders(clientState.csrfToken, undefined),
        body: JSON.stringify({
          expectedRevision: source.recordRevision,
          approvedForPublication: true,
        }),
        timeoutMs: KNOWLEDGE_PUBLISH_TIMEOUT_MS,
        signal: controller.signal,
      },
    );
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.knowledgeSourceRequestGeneration
    ) {
      return;
    }
    const collection = knowledgeSourceCollectionFromPayload(payload);
    if (collection === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '知识资料发布响应无效。');
    }
    applyKnowledgeSourceCollection(collection);
    showToast('知识资料已发布；后续检索只采用产品目录中的当前已发布版本。');
  } catch (error) {
    if (
      clientState.authenticated &&
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.knowledgeSourceRequestGeneration &&
      clientState.knowledgeSourceAbortController === controller
    ) {
      const normalized = normalizeError(error);
      if (normalized.status === 401) {
        clearSession(true);
        showToast(normalized.publicMessage, true);
        return;
      }
      refreshAfterFailure = true;
      setText(
        elements.knowledgeSourceResult,
        clientState.knowledgeSourceLimited
          ? '发布结果待核对，请刷新目录。待确认时可核对原工作区的索引，系统不会再次上传。'
          : `${normalized.publicMessage} 发布结果尚未确认，正在重新读取目录；请勿重复提交。`,
      );
      elements.knowledgeSourceResult.className = 'provider-test-result is-error';
      showToast(normalized.publicMessage, true);
    }
  } finally {
    finishKnowledgeSourceOperation(sessionGeneration, generation, controller);
  }
  if (
    refreshAfterFailure &&
    clientState.authenticated &&
    sessionGeneration === clientState.sessionGeneration
  ) {
    void loadKnowledgeSources();
  }
}

function knowledgeSourceMaintenanceRequest(source, action) {
  const base = `/pilot/v1/admin/knowledge-sources/${encodeURIComponent(source.versionId)}`;
  if (action === 'delete') {
    return Object.freeze({
      path: base,
      method: 'DELETE',
      timeoutMs: REQUEST_TIMEOUT_MS,
      progress: '正在永久删除本机草稿和无引用原件…',
      success: '知识资料草稿已永久删除；同一资料版本可以重新录入。',
      body: Object.freeze({
        expectedRevision: source.recordRevision,
        confirmation: '永久删除知识资料草稿',
      }),
    });
  }
  if (action === 'withdraw') {
    return Object.freeze({
      path: `${base}/withdraw`,
      method: 'POST',
      timeoutMs: KNOWLEDGE_MAINTENANCE_TIMEOUT_MS,
      progress: '正在先停止回答引用，再清理 AnythingLLM 外部副本…',
      success: '知识资料已撤回，且已确认完成 AnythingLLM 外部清理。',
      body: Object.freeze({
        expectedRevision: source.recordRevision,
        confirmation: '撤回并清理知识资料',
      }),
    });
  }
  if (action === 'cleanup') {
    return Object.freeze({
      path: `${base}/cleanup-retry`,
      method: 'POST',
      timeoutMs: KNOWLEDGE_MAINTENANCE_TIMEOUT_MS,
      progress: '资料仍保持停止使用；正在重试 AnythingLLM 外部清理…',
      success: '已确认完成 AnythingLLM 外部清理。',
      body: Object.freeze({
        expectedRevision: source.recordRevision,
        confirmation: '重试并清理知识资料',
      }),
    });
  }
  if (action === 'check') {
    return Object.freeze({
      path: `${base}/sync-check`,
      method: 'POST',
      timeoutMs: REQUEST_TIMEOUT_MS,
      progress: '正在按精确映射检查 AnythingLLM 同步状态…',
      success: '知识资料同步状态已更新。',
      body: Object.freeze({ expectedRevision: source.recordRevision }),
    });
  }
  if (action === 'rebuild') {
    return Object.freeze({
      path: `${base}/rebuild`,
      method: 'POST',
      timeoutMs: KNOWLEDGE_MAINTENANCE_TIMEOUT_MS,
      progress: '正在复核本机原件并修复 AnythingLLM 索引…',
      success: '知识资料索引已重建并重新核对映射。',
      body: Object.freeze({
        expectedRevision: source.recordRevision,
        approvedForRebuild: true,
      }),
    });
  }
  return undefined;
}

async function deleteKnowledgeSourceDraft(source) {
  if (source.status !== 'draft') return;
  if (
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm(
      `确定永久删除“${source.title}（${source.versionLabel}）”草稿吗？\n\n本机目录记录和没有其他版本引用的原件会被删除，且无法恢复；AnythingLLM 不会收到请求。`,
    )
  ) {
    return;
  }
  await maintainKnowledgeSource(source, 'delete');
}

async function maintainKnowledgeSource(source, action) {
  if (
    !clientState.authenticated ||
    !clientState.knowledgeSourceCanManage ||
    clientState.knowledgeSourceBusy ||
    clientState.knowledgeSourceLoadState !== 'ready'
  ) {
    return;
  }
  if (action === 'withdraw') {
    if (!['published', 'superseded'].includes(source.status)) return;
    if (
      typeof globalThis.confirm === 'function' &&
      !globalThis.confirm(
        `确定撤回“${source.title}（${source.versionLabel}）”吗？\n\n系统会先立即停止在新回答中引用，再精确清理 AnythingLLM 外部副本；外部失败时会保留可重试状态。`,
      )
    ) {
      return;
    }
  } else if (action === 'rebuild') {
    if (
      source.status !== 'published' ||
      source.syncState === 'ambiguous' ||
      !source.sourceAvailable
    ) {
      return;
    }
    if (
      typeof globalThis.confirm === 'function' &&
      !globalThis.confirm(
        `确认从已校验的本机原件重建“${source.title}（${source.versionLabel}）”索引吗？不会创建新的产品版本。`,
      )
    ) {
      return;
    }
  } else if (action === 'cleanup') {
    if (
      source.status !== 'withdrawn' ||
      !['cleanup_pending', 'cleanup_failed'].includes(source.syncState)
    ) {
      return;
    }
    if (
      typeof globalThis.confirm === 'function' &&
      !globalThis.confirm(
        `确认重试清理“${source.title}（${source.versionLabel}）”吗？\n\n资料已停止用于回答；系统只会按已保存的精确映射再次脱离并永久删除 AnythingLLM 外部副本。`,
      )
    ) {
      return;
    }
  } else if (
    (action === 'check' && !['published', 'superseded'].includes(source.status)) ||
    (action === 'delete' && source.status !== 'draft')
  ) {
    return;
  }
  const request = knowledgeSourceMaintenanceRequest(source, action);
  if (request === undefined) return;
  const { sessionGeneration, generation, controller } = beginKnowledgeSourceOperation();
  setText(elements.knowledgeSourceResult, request.progress);
  elements.knowledgeSourceResult.className = 'provider-test-result';
  updateKnowledgeSourceAvailability();
  let refreshAfterFailure = false;
  try {
    const payload = await requestJson(request.path, {
      method: request.method,
      headers: postHeaders(clientState.csrfToken, undefined),
      body: JSON.stringify(request.body),
      timeoutMs: request.timeoutMs,
      signal: controller.signal,
    });
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.knowledgeSourceRequestGeneration ||
      clientState.knowledgeSourceAbortController !== controller
    ) {
      return;
    }
    const collection = knowledgeSourceCollectionFromPayload(payload);
    if (collection === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '知识资料维护响应无效。');
    }
    applyKnowledgeSourceCollection(collection);
    showToast(request.success);
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.knowledgeSourceRequestGeneration ||
      clientState.knowledgeSourceAbortController !== controller
    ) {
      return;
    }
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
      return;
    }
    refreshAfterFailure = true;
    setText(elements.knowledgeSourceResult, normalized.publicMessage);
    elements.knowledgeSourceResult.className = 'provider-test-result is-error';
    showToast(normalized.publicMessage, true);
  } finally {
    finishKnowledgeSourceOperation(sessionGeneration, generation, controller);
  }
  if (
    refreshAfterFailure &&
    clientState.authenticated &&
    sessionGeneration === clientState.sessionGeneration
  ) {
    void loadKnowledgeSources();
  }
}

async function downloadKnowledgeSource(source) {
  if (
    !clientState.authenticated ||
    clientState.knowledgeSourceBusy ||
    clientState.knowledgeSourceLoadState !== 'ready' ||
    !source.sourceAvailable
  ) {
    return;
  }
  const { sessionGeneration, generation, controller } = beginKnowledgeSourceOperation();
  setText(elements.knowledgeSourceResult, '正在校验并读取知识资料原件…');
  updateKnowledgeSourceAvailability();
  let objectUrl;
  let timedOut = false;
  const timeout = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  try {
    const response = await globalThis.fetch(
      `/pilot/v1/admin/knowledge-sources/${encodeURIComponent(source.versionId)}/source`,
      {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      },
    );
    if (!response.ok) {
      let code = 'request_failed';
      try {
        const payload = await response.json();
        if (isRecord(payload)) code = stringValue(payload.code, code);
      } catch {
        // The fixed status mapping below is sufficient for a non-JSON failure.
      }
      throw new AlphaRequestError(response.status, code, errorMessage(response.status, code));
    }
    const blob = await response.blob();
    const responseMimeType = stringValue(response.headers.get('content-type'))
      .split(';', 1)[0]
      .trim()
      .toLowerCase();
    if (
      blob.size !== source.sizeBytes ||
      blob.size < 1 ||
      blob.size > KNOWLEDGE_SOURCE_MAX_BYTES ||
      responseMimeType !== source.mimeType
    ) {
      throw new AlphaRequestError(500, 'invalid_response', '读取的知识资料原件无效。');
    }
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.knowledgeSourceRequestGeneration ||
      clientState.knowledgeSourceAbortController !== controller
    ) {
      return;
    }
    objectUrl = globalThis.URL.createObjectURL(blob);
    const anchor = createElement('a');
    anchor.href = objectUrl;
    anchor.download = source.fileName;
    anchor.hidden = true;
    documentRef.body.append(anchor);
    anchor.click();
    anchor.remove();
    showToast('知识资料原件已开始下载。');
  } catch (error) {
    if (
      clientState.authenticated &&
      sessionGeneration === clientState.sessionGeneration &&
      generation === clientState.knowledgeSourceRequestGeneration &&
      clientState.knowledgeSourceAbortController === controller
    ) {
      const normalized = timedOut
        ? Object.freeze({
            status: 504,
            code: 'knowledge_source_download_timeout',
            publicMessage: '读取知识资料原件超时，请稍后重试。',
          })
        : normalizeError(error);
      if (normalized.status === 401) clearSession(true);
      else showToast(normalized.publicMessage, true);
    }
  } finally {
    globalThis.clearTimeout(timeout);
    if (objectUrl !== undefined) globalThis.URL.revokeObjectURL(objectUrl);
    finishKnowledgeSourceOperation(sessionGeneration, generation, controller);
  }
}

function applyKnowledgeSettings(settings) {
  clientState.knowledgeEndpoints = settings.endpoints;
  clientState.knowledgeCanManage = settings.canManage;
  clientState.knowledgeConfigured = settings.configured;
  clientState.knowledgeConfiguredEngineId = settings.configured ? settings.engineId : null;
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
  const preserveExistingKey =
    apiKey.length === 0 &&
    clientState.knowledgeConfigured &&
    engineId === clientState.knowledgeConfiguredEngineId;
  if (!preserveExistingKey && !validProviderCredential(apiKey)) {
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
  const body = JSON.stringify(
    preserveExistingKey
      ? { engineId, targetId, approvedForLocalKnowledge: true }
      : { engineId, apiKey, targetId, approvedForLocalKnowledge: true },
  );
  elements.knowledgeApiKey.value = '';
  apiKey = '';
  try {
    await requestJson(
      preserveExistingKey
        ? '/pilot/v1/admin/knowledge-engine/target'
        : '/pilot/v1/admin/knowledge-engine',
      {
        method: preserveExistingKey ? 'PATCH' : 'PUT',
        headers: postHeaders(clientState.csrfToken, undefined),
        body,
      },
    );
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState.knowledgeRequestGeneration
    ) {
      return;
    }
    showToast(
      preserveExistingKey
        ? `${presentation.label} 目标已更新，现有 API Key 已保留。`
        : `${presentation.label} 配置已保存，API Key 已从页面清空。`,
    );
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
      await loadKnowledgeSources();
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
  const runId = beginQualityDiagnosticRun({
    operationKind: 'knowledge_retrieval_preview',
    label: '预览知识检索结果',
    provider: knowledgeEnginePresentations[clientState.knowledgeEngineId].label,
    model: '知识引擎未向页面提供',
    externalDisclosure:
      '已选择本机知识检索路径；页面不能证明知识引擎或其下游实际接收，该引擎也可能另行使用云端组件',
    dataScopes: Object.freeze(['当前测试问题', '已发布公共知识范围']),
    select: true,
  });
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
    finishQualityDiagnosticRun(runId, {
      outcome: 'succeeded',
      resultSummary: `检索完成，返回 ${result.chunks.length} 个脱敏计数项`,
      httpClass: '2xx',
      errorStage: '未发生错误',
    });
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
      finishQualityDiagnosticRun(runId, {
        outcome: 'failed',
        resultSummary: '知识检索预览未完成',
        httpClass: qualityDiagnosticHttpClass(normalized),
        errorStage: qualityDiagnosticErrorStage(normalized),
      });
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

function clearPasskeySecrets() {
  clientState.passkeyAttempt?.abort();
  clientState.passkeyAttempt = undefined;
  elements.passkeyClaimCode.value = '';
  elements.passkeyRebindCode.value = '';
  elements.passkeyRebind.open = false;
  elements.passkeyRecoveryCode.value = '';
  setText(elements.passkeyCopyStatus, '');
  if (elements.passkeyRecoveryDialog.open) elements.passkeyRecoveryDialog.close();
}

async function copyPasskeyRecoveryCode() {
  if (!elements.passkeyRecoveryDialog.open || !elements.passkeyRecoveryCode.value) return;
  try {
    await globalThis.navigator.clipboard.writeText(elements.passkeyRecoveryCode.value);
    if (elements.passkeyRecoveryDialog.open)
      setText(elements.passkeyCopyStatus, '已复制，请保存到私密位置。');
  } catch {
    if (!elements.passkeyRecoveryDialog.open) return;
    elements.passkeyRecoveryCode.focus();
    elements.passkeyRecoveryCode.select();
    setText(elements.passkeyCopyStatus, '已选中恢复码，请使用系统复制命令。');
  }
}

function passkeyErrorMessage(error, action, verifying) {
  const recovering = action === 'recovery';
  const registering = action === 'registration';
  if (error?.name === 'NotAllowedError' || error?.name === 'AbortError') {
    if (recovering) return '未完成设备验证。可使用原恢复码重试。';
    if (action === 'reissue') return '未完成身份验证。可用现有通行密钥重新补领。';
    return registering
      ? '未完成设备验证。领取码已保留，可重新创建通行密钥。'
      : '未完成设备验证，请重新登录或选择其他已登记的通行密钥。';
  }
  if (recovering && error?.name === 'InvalidStateError')
    return '当前设备无法创建这把通行密钥，可更换验证方式或设备后重试。';
  if (error?.name === 'InvalidStateError') return '设备已有此通行密钥，请尝试直接登录。';
  if (error?.name === 'NotSupportedError' || error?.name === 'SecurityError')
    return '浏览器或设备无法使用此通行密钥。请确认使用的是为此账号配置的 HTTPS 登录地址，或使用另一设备。';
  if (error instanceof AlphaRequestError) {
    if (recovering && (error.status === 400 || error.status === 401 || error.status === 403))
      return '恢复码或本次验证无效。请检查保存的恢复码，重新开始找回。';
    if (error.status === 401 || error.status === 403)
      return registering
        ? '领取码或本次验证无效，请检查领取码并重试。已领取的账号可直接使用通行密钥登录。'
        : '通行密钥验证失败，请选择已登记的通行密钥并重试。';
    const uncertain =
      verifying &&
      (error.networkFailure || error.status >= 500 || error.code === 'invalid_response');
    if (uncertain && recovering)
      return '服务未能确认找回结果。请先用刚创建的通行密钥尝试登录。登录后可在账号处补领恢复码。';
    if (uncertain && action === 'reissue')
      return '服务未能确认补领结果。请用现有通行密钥重新补领，并仅保存最后一次取得的恢复码。';
    if (uncertain && registering)
      return '服务未能确认领取结果。请先尝试使用刚创建的通行密钥登录，再决定是否重新领取。';
    if (error.status >= 500) return '通行密钥服务暂时不可用，请稍后重试。';
    return error.publicMessage;
  }
  return '未能使用通行密钥，请重试。';
}

async function handlePasskey(action) {
  const reissuing = action === 'reissue';
  if (clientState.busy || !clientState.passkeyEnabled) return;
  if (
    reissuing
      ? !clientState.authenticated || !clientState.passkeySession
      : clientState.authenticated
  )
    return;
  const status = reissuing ? elements.sessionNote : elements.passkeyStatus;
  const csrf = reissuing ? clientState.csrfToken : '';
  const recovering = action === 'recovery';
  const creating = recovering || action === 'registration';
  const issuingCode = creating || reissuing;
  const codeInput = recovering ? elements.passkeyRebindCode : elements.passkeyClaimCode;
  const code = creating ? codeInput.value.trim() : '';
  if (creating && !/^[A-Za-z0-9_-]{43}$/u.test(code)) {
    setText(
      elements.passkeyStatus,
      recovering ? '请输入完整的恢复码。' : '请输入管理员提供的完整领取码。',
    );
    codeInput.focus();
    return;
  }
  const attempt = new globalThis.AbortController();
  const signal = attempt.signal;
  clientState.passkeyAttempt = attempt;
  let verifying = false;
  setBusy(true, reissuing ? 'reissue' : 'login');
  setText(
    status,
    reissuing
      ? '请使用已登记的通行密钥验证本人。补领成功后，原恢复码失效。'
      : '请按照浏览器或设备的提示完成验证。',
  );
  try {
    const ceremony = await requestJson(`/pilot/v1/auth/passkeys/${action}/options`, {
      method: 'POST',
      headers: postHeaders(csrf, undefined),
      body: JSON.stringify(creating ? { [recovering ? 'recoveryCode' : 'claimCode']: code } : {}),
      signal,
    });
    if (signal.aborted) return;
    if (typeof ceremony.challengeId !== 'string' || !isRecord(ceremony.options))
      throw new AlphaRequestError(
        500,
        'invalid_response',
        '服务未能准备本次通行密钥验证，请重试。',
      );
    const credential = creating
      ? await globalThis.navigator.credentials.create({
          publicKey: globalThis.PublicKeyCredential.parseCreationOptionsFromJSON(ceremony.options),
          signal,
        })
      : await globalThis.navigator.credentials.get({
          publicKey: globalThis.PublicKeyCredential.parseRequestOptionsFromJSON(ceremony.options),
          signal,
        });
    if (signal.aborted) return;
    if (!credential) throw new globalThis.DOMException('No credential', 'NotAllowedError');
    verifying = true;
    const payload = await requestJson(`/pilot/v1/auth/passkeys/${action}/verify`, {
      method: 'POST',
      headers: postHeaders(csrf, undefined),
      body: JSON.stringify({ challengeId: ceremony.challengeId, credential: credential.toJSON() }),
      signal,
    });
    if (signal.aborted) return;
    if (!reissuing) {
      const session = sessionFromPayload(payload, '已登录成员');
      if (session === undefined)
        throw new AlphaRequestError(
          500,
          'invalid_response',
          '会话响应无效，请刷新页面或使用通行密钥登录。',
        );
      activateSession(session, 'passkey');
    }
    if (
      issuingCode &&
      !(
        typeof payload?.recoveryCode === 'string' &&
        /^[A-Za-z0-9_-]{43}$/u.test(payload.recoveryCode)
      )
    ) {
      setText(elements.sessionNote, '本次未取得有效恢复码。可在本页重新验证通行密钥，补领恢复码。');
      showToast('未取得有效恢复码。请用通行密钥补领。', true);
      return;
    }
    if (issuingCode) {
      setText(
        elements.passkeyRecoveryTitle,
        action === 'registration' ? '保存一次性恢复码' : '请保存新的恢复码',
      );
      elements.passkeyRecoveryCode.value = payload.recoveryCode;
      elements.passkeyRecoveryDialog.showModal();
    }
    if (reissuing) {
      setText(status, '新的恢复码已签发，原恢复码已失效。现有通行密钥和登录会话可继续使用。');
      return;
    }
    setText(elements.passkeyStatus, '请使用已登记的通行密钥登录。首次登录的成员可使用领取码。');
    if (recovering) showToast('已找回原账号，原有通行密钥会话下次访问时失效。');
    else showToast(creating ? '账号已领取，通行密钥已创建。' : '通行密钥登录成功。');
  } catch (error) {
    if (!signal.aborted) setText(status, passkeyErrorMessage(error, action, verifying));
  } finally {
    if (clientState.passkeyAttempt === attempt) clientState.passkeyAttempt = undefined;
    setBusy(false, reissuing ? 'reissue' : 'login');
  }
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
  if (clientState.busy || clientState.authenticated || !clientState.proofLoginEnabled) return;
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
    activateSession(session, payload.passkeySession === true ? 'restored-passkey' : 'restored');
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
  clearPasskeySecrets();
  clearMemberGovernance();
  clientState.governanceAdmin = undefined;
  clientState.governanceSaving = false;
  clientState.backgroundReports?.reset();
  clientState.sessionGeneration += 1;
  clientState.authenticated = true;
  clientState.passkeySession = source === 'passkey' || source === 'restored-passkey';
  clientState.csrfToken = session.csrfToken;
  clientState.expiresAt = session.expiresAt;
  clientState.memberLabel = session.memberLabel;
  clientState.retry = undefined;
  const persisted = persistSession(session);
  clearConversationWorkspace('loading');
  clearProviderSettings();
  clearQualityDiagnostics();
  clearRuntimeDependencyStatus();
  clearKnowledgeSettings();
  clearReviewInbox();
  clearChildProfile();
  clearAsqReports();
  clearHealthExam();
  clearDocumentIntake();
  clearResourceLibrary();

  elements.loginMethods.hidden = true;
  elements.identitySummary.hidden = false;
  elements.logoutButton.hidden = false;
  elements.logoutNote.hidden = false;
  setText(elements.memberLabel, session.memberLabel);
  setText(elements.memberAvatar, session.memberLabel.slice(0, 1));
  updateAdminMemberSummary(session.memberLabel);
  setText(
    elements.sessionDescription,
    source === 'passkey'
      ? '通行密钥已验证'
      : source === 'proof'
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
  if (clientState.adminRoutePath === 'settings') void loadMemberGovernance();
  if (clientState.adminRoutePath === 'lab') void loadQualityDiagnosticSnapshot();
  void loadKnowledgeSettings();
  void loadKnowledgeSources();
  if (clientState.adminRoutePath === 'overview') void loadReviewInbox();
  void loadChildProfile();
  if (clientState.adminRoutePath === 'child/journal') void loadChildGrowthJournals();
  void loadAsqReports();
  void loadAsqOcrStatus();
  void loadHealthExamStatus();
  void loadHealthExamReports();
  void loadConversations();
  if (!elements.resourceLibraryPanel.hidden) void loadResourceLibrary();
}

function clearSession(showExpired) {
  clearPasskeySecrets();
  clearMemberGovernance();
  clientState.governanceAdmin = undefined;
  clientState.governanceSaving = false;
  clientState.backgroundReports?.reset();
  clientState.sessionGeneration += 1;
  clientState.authenticated = false;
  clientState.passkeySession = false;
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
  clearQualityDiagnostics();
  clearRuntimeDependencyStatus();
  clearKnowledgeSettings();
  clearReviewInbox();
  clearChildProfile();
  clearAsqReports();
  clearHealthExam();
  clearDocumentIntake();
  clearResourceLibrary();
  elements.loginMethods.hidden = false;
  elements.identitySummary.hidden = true;
  updateAdminMemberSummary();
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
      clientState.passkeyEnabled
        ? '会话已到期，可使用通行密钥重新登录。'
        : clientState.quickLoginEnabled
          ? '可以重新选择本地身份建立短会话；如需严格身份验证，也可以展开并使用新的 proof。'
          : '一次性 proof 已使用，不能再次登录；需要由本地操作者恢复有效会话或补发 proof。',
    );
  }
}

async function handleLogout() {
  if (clientState.busy || !clientState.authenticated) return;
  if (
    childProfileHasUnsavedLocalInput() &&
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm('退出登录会清除当前页面尚未保存的基础资料或成长日志。确定退出吗？')
  ) {
    return;
  }
  cancelPendingConversationTurn();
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
      clientState.passkeyEnabled
        ? '已退出。可以使用通行密钥重新登录。'
        : clientState.quickLoginEnabled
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
  const loginBusy = clientState.busy || clientState.authenticated;
  elements.proofFile.disabled = loginBusy || !clientState.proofLoginEnabled;
  elements.loginButton.disabled = loginBusy || !clientState.proofLoginEnabled;
  elements.passkeyClaimCode.disabled = loginBusy || !clientState.passkeyEnabled;
  elements.passkeyRegister.disabled = elements.passkeyClaimCode.disabled;
  elements.passkeyLogin.disabled = elements.passkeyClaimCode.disabled;
  elements.passkeyReissue.hidden = !(
    clientState.authenticated &&
    clientState.passkeySession &&
    clientState.passkeyEnabled
  );
  elements.passkeyReissue.disabled = clientState.busy || elements.passkeyReissue.hidden;
  elements.passkeyRebindCode.disabled = elements.passkeyClaimCode.disabled;
  elements.passkeyRebindSubmit.disabled = elements.passkeyClaimCode.disabled;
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
  updateQualityDiagnosticAvailability();
  updateRuntimeDependencyAvailability();
  updateKnowledgeAvailability();
  updateChildProfileControlAvailability();
  updateAsqControlAvailability();
  updateResourceLibraryAvailability();
}

function randomIdempotencyKey() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  bytes.fill(0);
  return globalThis.btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

function resourceCreateIdempotencyKey(scope, payload) {
  const signature = JSON.stringify(payload);
  const existing = clientState.resourceCreateAttempts.get(scope);
  if (existing?.signature === signature) return existing.idempotencyKey;
  const idempotencyKey = randomIdempotencyKey();
  clientState.resourceCreateAttempts.set(scope, Object.freeze({ signature, idempotencyKey }));
  return idempotencyKey;
}

function clearResourceCreateAttempt(scope) {
  if (scope !== undefined) clientState.resourceCreateAttempts.delete(scope);
}

function shouldRetainResourceCreateAttempt(error) {
  const normalized = normalizeError(error);
  return (
    normalized.networkFailure ||
    normalized.status === 0 ||
    normalized.status >= 500 ||
    ['invalid_response', 'request_timeout', 'network_failure'].includes(normalized.code)
  );
}

function resourceMutationIsCurrent(kind, generation, sessionGeneration, csrfToken) {
  const generationKey = kind === 'toy' ? 'toyRequestGeneration' : 'bookRequestGeneration';
  return (
    clientState.authenticated &&
    clientState.sessionGeneration === sessionGeneration &&
    clientState.csrfToken === csrfToken &&
    clientState[generationKey] === generation
  );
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

function validChildResourceContextDate(value) {
  if (typeof value !== 'string') return false;
  const match = CHILD_PROFILE_DATE_PATTERN.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return (
    year >= 1_000 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function validGrowthJournalContext(value) {
  if (value === null) return null;
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 3 ||
    !Object.hasOwn(value, 'status') ||
    !Object.hasOwn(value, 'disclosure') ||
    !Object.hasOwn(value, 'sources') ||
    !GROWTH_JOURNAL_CONTEXT_STATUSES.has(value.status) ||
    !CHILD_RESOURCE_CONTEXT_DISCLOSURES.has(value.disclosure) ||
    !Array.isArray(value.sources) ||
    value.sources.length > GROWTH_JOURNAL_CONTEXT_SOURCE_LIMIT ||
    (value.status === 'retrieved'
      ? value.sources.length < 1
      : value.sources.length !== 0 || value.disclosure !== 'not_disclosed')
  ) {
    return undefined;
  }
  const journalIds = new Set();
  const sources = [];
  for (const source of value.sources) {
    if (
      !isRecord(source) ||
      Object.keys(source).length !== 5 ||
      !Object.hasOwn(source, 'journalId') ||
      !Object.hasOwn(source, 'version') ||
      !Object.hasOwn(source, 'observedOn') ||
      !Object.hasOwn(source, 'interestsCount') ||
      !Object.hasOwn(source, 'hasRoutineNotes') ||
      typeof source.journalId !== 'string' ||
      !RESOURCE_ID_PATTERN.test(source.journalId) ||
      journalIds.has(source.journalId) ||
      !Number.isSafeInteger(source.version) ||
      source.version < 1 ||
      source.version > 2_147_483_647 ||
      !validChildResourceContextDate(source.observedOn) ||
      !Number.isSafeInteger(source.interestsCount) ||
      source.interestsCount < 0 ||
      source.interestsCount > 12 ||
      typeof source.hasRoutineNotes !== 'boolean'
    ) {
      return undefined;
    }
    journalIds.add(source.journalId);
    sources.push(
      Object.freeze({
        journalId: source.journalId,
        version: source.version,
        observedOn: source.observedOn,
        interestsCount: source.interestsCount,
        hasRoutineNotes: source.hasRoutineNotes,
      }),
    );
  }
  return Object.freeze({
    status: value.status,
    disclosure: value.disclosure,
    sources: Object.freeze(sources),
  });
}

function validChildResourceContext(value) {
  if (value === null) return null;
  const inventoryIntent = isRecord(value) && CHILD_RESOURCE_INVENTORY_INTENTS.has(value.intent);
  if (
    !isRecord(value) ||
    !CHILD_RESOURCE_CONTEXT_INTENTS.has(value.intent) ||
    !CHILD_RESOURCE_CONTEXT_STATUSES.has(value.status) ||
    !CHILD_RESOURCE_CONTEXT_DISCLOSURES.has(value.disclosure) ||
    (inventoryIntent && value.disclosure !== 'not_disclosed') ||
    !Array.isArray(value.sources) ||
    value.sources.length > CHILD_RESOURCE_CONTEXT_SOURCE_LIMIT ||
    (value.status === 'retrieved' ? value.sources.length < 1 : value.sources.length !== 0)
  ) {
    return undefined;
  }
  const resourceIds = new Set();
  const eventIds = new Set();
  let eventCount = 0;
  const sources = [];
  for (const source of value.sources) {
    if (
      !isRecord(source) ||
      !['toy', 'book'].includes(source.kind) ||
      typeof source.resourceId !== 'string' ||
      !RESOURCE_ID_PATTERN.test(source.resourceId) ||
      !Number.isSafeInteger(source.version) ||
      source.version < 1 ||
      source.version > 2_147_483_647 ||
      typeof source.label !== 'string' ||
      Array.from(source.label).length < 1 ||
      Array.from(source.label).length > 512 ||
      !Array.isArray(source.events) ||
      (inventoryIntent && source.events.length !== 0) ||
      source.events.length > CHILD_RESOURCE_CONTEXT_EVENT_LIMIT
    ) {
      return undefined;
    }
    const resourceKey = `${source.kind}:${source.resourceId}`;
    if (resourceIds.has(resourceKey)) return undefined;
    resourceIds.add(resourceKey);
    const events = [];
    for (const event of source.events) {
      eventCount += 1;
      if (
        !isRecord(event) ||
        eventCount > CHILD_RESOURCE_CONTEXT_EVENT_LIMIT ||
        typeof event.eventId !== 'string' ||
        !RESOURCE_ID_PATTERN.test(event.eventId) ||
        !Number.isSafeInteger(event.version) ||
        event.version < 1 ||
        event.version > 2_147_483_647 ||
        !validChildResourceContextDate(event.occurredOn)
      ) {
        return undefined;
      }
      const eventKey = `${source.kind}:${event.eventId}`;
      if (eventIds.has(eventKey)) return undefined;
      eventIds.add(eventKey);
      events.push(
        Object.freeze({
          eventId: event.eventId,
          version: event.version,
          occurredOn: event.occurredOn,
        }),
      );
    }
    sources.push(
      Object.freeze({
        kind: source.kind,
        resourceId: source.resourceId,
        version: source.version,
        label: source.label,
        events: Object.freeze(events),
      }),
    );
  }
  return Object.freeze({
    intent: value.intent,
    status: value.status,
    disclosure: value.disclosure,
    sources: Object.freeze(sources),
  });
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
  const hasGrowthJournalContext = Object.hasOwn(payload, 'growthJournalContext');
  const growthJournalContext = validGrowthJournalContext(payload.growthJournalContext);
  const hasChildResourceContext = Object.hasOwn(payload, 'childResourceContext');
  const childResourceContext = validChildResourceContext(payload.childResourceContext);
  const childResourceTargetDisposition = payload.childResourceTargetDisposition;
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
    !hasGrowthJournalContext ||
    growthJournalContext === undefined ||
    !hasChildResourceContext ||
    childResourceContext === undefined ||
    (childResourceTargetDisposition !== undefined &&
      childResourceTargetDisposition !== 'none' &&
      childResourceTargetDisposition !== 'applied' &&
      childResourceTargetDisposition !== 'ignored') ||
    (childProfileVersionUsed !== null &&
      (!Number.isSafeInteger(childProfileVersionUsed) || childProfileVersionUsed < 1))
  ) {
    return undefined;
  }
  const source = normalizeReplySource(payload, replayed);
  if (source === 'unknown' || source === 'stored_replay') return undefined;
  if (
    growthJournalContext !== null &&
    (growthJournalContext.disclosure === 'provider_context') !==
      (source === 'provider' || source === 'provider_fallback')
  ) {
    return undefined;
  }
  if (
    childResourceContext !== null &&
    (childResourceContext.disclosure === 'provider_context') !==
      (source === 'provider' || source === 'provider_fallback')
  ) {
    return undefined;
  }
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
    growthJournalContext,
    childResourceContext,
    ...(childResourceTargetDisposition === undefined ? {} : { childResourceTargetDisposition }),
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

function isGroundedChildResourceFallback(turn) {
  return (
    turn.source === 'provider_fallback' &&
    turn.childResourceContext?.status === 'retrieved' &&
    turn.childResourceContext.disclosure === 'provider_context' &&
    groundedChildResourcePublicFailureCodes.has(turn.providerFailureCode) &&
    groundedChildResourceFallbackPrefixes.some((prefix) => turn.reply.startsWith(prefix)) &&
    !genericStoredProviderFallbackPrefixes.some((prefix) => turn.reply.startsWith(prefix))
  );
}

function providerFallbackPresentation(turn) {
  if (turn.source !== 'provider_fallback') return undefined;
  if (isGroundedChildResourceFallback(turn)) {
    // The provider failed, but the server produced a bounded answer directly
    // from the disclosed family-resource projection. Keep that useful answer
    // visible instead of replacing it with a generic retry message.
    return undefined;
  }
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
    clientState.conversationListBusy ||
    clientState.conversationDeleteBusy;
  const activeId = clientState.activeConversation?.conversation.conversationId;
  for (const button of elements.conversationList.querySelectorAll('[data-conversation-id]')) {
    button.disabled =
      disabled ||
      clientState.conversationDetailBusy ||
      (clientState.turnBusy && button.dataset.conversationId === activeId);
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
          ? '该 1/1 份绑定报告已成为历史版本；历史可查看，请用当前报告新建对话。'
          : '该对话已冻结绑定 1/1 份报告；不会跟随后续报告切换。',
    );
    return;
  }

  const confirmedReports = clientState.asqReports.filter(
    ({ status, isCurrent }) => status === 'confirmed' && isCurrent,
  );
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
    ({ id, status, isCurrent }) =>
      id === elements.conversationAsqReport.value && status === 'confirmed' && isCurrent,
  );
  clientState.newConversationAsq3Report =
    report === undefined ? null : Object.freeze({ id: report.id, version: report.version });
  clientState.retry = undefined;
  setText(elements.sendButton.firstElementChild, '发送');
  renderConversationAsqBinding();
  updateConversationBinding();
}

// Keep these anchored grammars in lockstep with the agent/core contextual
// follow-up boundary. They reject any request which introduces a new topic or
// write operation; the why form remains a guided answer, never a detailed one.
const LOCAL_REAL_TEXT_ALPHA_TOPIC_FREE_ELABORATION_PATTERN =
  /^(?:请)?(?:再)?(?:给我)?(?:详细(?:解释|说明|分析)(?:一下)?|展开(?:讲讲|说说|解释|说明)(?:一下)?|(?:再)?具体(?:说说|讲讲|解释|说明|分析)(?:一下)?|逐项(?:说明|解释|分析)(?:一下)?|一项一项(?:说明|解释|分析)(?:一下)?|多说(?:一点|一些)|给出(?:具体)?依据|说明(?:一下)?依据|依据是什么)(?:(?:并|还|以及|同时)(?:请)?(?:给我)?(?:详细(?:解释|说明|分析)(?:一下)?|展开(?:讲讲|说说|解释|说明)(?:一下)?|具体(?:说说|讲讲|解释|说明|分析)(?:一下)?|逐项(?:说明|解释|分析)(?:一下)?|一项一项(?:说明|解释|分析)(?:一下)?|多说(?:一点|一些)|给出(?:具体)?依据|说明(?:一下)?依据|依据是什么))*(?:吧|呢|可以吗)?[。！？?!]*$/u;
const LOCAL_REAL_TEXT_ALPHA_DEICTIC_ELABORATION_PATTERN =
  /^(?:(?:请)?(?:再)?(?:给我)?(?:详细(?:解释|说明|分析)(?:一下)?|具体(?:解释|说明|分析|说说|讲讲)(?:一下)?)(?:刚才|上(?:一)?轮)(?:的)?(?:回答|回复|判断|结论|内容)|(?:请)?(?:再)?把(?:刚才|上(?:一)?轮)(?:的)?(?:回答|回复|判断|结论|内容)(?:再)?(?:详细)?(?:展开(?:讲讲|说说|解释|说明)(?:一下)?|具体(?:解释|说明|分析|说说|讲讲)(?:一下)?|详细(?:解释|说明|分析)(?:一下)?)|(?:请)?(?:再)?针对(?:刚才|上(?:一)?轮)(?:的)?(?:回答|回复|判断|结论|内容)(?:给出(?:具体)?依据|说明(?:一下)?依据|展开(?:讲讲|说说|解释|说明)(?:一下)?))(?:吧|呢|可以吗)?[。！？?!]*$/u;
const LOCAL_REAL_TEXT_ALPHA_TOPIC_FREE_WHY_PATTERN =
  /^(?:那)?为什么(?:会这样|这么(?:说|判断))?(?:呢|啊|呀)?[。！？?!]*$/u;

function isLocalRealTextAlphaTopicFreeContextualFollowUp(text) {
  const normalized = String(text ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, '')
    .replace(/[，,、；;]/gu, '');
  return (
    Array.from(normalized).length <= 32 &&
    (LOCAL_REAL_TEXT_ALPHA_TOPIC_FREE_ELABORATION_PATTERN.test(normalized) ||
      LOCAL_REAL_TEXT_ALPHA_DEICTIC_ELABORATION_PATTERN.test(normalized) ||
      LOCAL_REAL_TEXT_ALPHA_TOPIC_FREE_WHY_PATTERN.test(normalized))
  );
}

function shouldBlockContextualFollowUpAfterVisibleFailure(
  text,
  isRetry,
  visibleFailedTurn,
  hasExplicitChildResourceTarget,
) {
  return (
    visibleFailedTurn === true &&
    isRetry !== true &&
    hasExplicitChildResourceTarget !== true &&
    isLocalRealTextAlphaTopicFreeContextualFollowUp(text)
  );
}

function effectiveOutboundChildResourceTarget(text, target) {
  void text;
  if (target === null) return null;
  return Object.freeze({
    kind: target.kind,
    resourceId: target.resourceId,
    version: target.version,
  });
}

function sameChildResourceTarget(left, right) {
  if (left === null || right === null) return left === right;
  return (
    left.kind === right.kind &&
    left.resourceId === right.resourceId &&
    left.version === right.version
  );
}

function childResourceContextMatchesTarget(context, target, disposition) {
  if (target === null) return disposition === 'none';
  if (disposition === 'ignored') return context === null;
  if (disposition !== 'applied' || context === null) return false;
  return (
    context.status === 'retrieved' &&
    context.sources.length === 1 &&
    context.sources[0].kind === target.kind &&
    context.sources[0].resourceId === target.resourceId &&
    context.sources[0].version === target.version
  );
}

function renderChildResourceTarget() {
  const target = clientState.childResourceTarget;
  elements.conversationResourceTarget.hidden = target === null;
  if (target === null) {
    setText(elements.conversationResourceTargetLabel, '');
    return;
  }
  setText(
    elements.conversationResourceTargetLabel,
    `${target.kind === 'toy' ? '玩具' : '图书'} · ${target.label} · v${target.version}`,
  );
  elements.conversationResourceTargetClear.disabled =
    !clientState.authenticated || clientState.busy || clientState.turnBusy;
}

function clearChildResourceTarget(announcement) {
  const hadTarget = clientState.childResourceTarget !== null;
  clientState.childResourceTarget = null;
  clientState.retry = undefined;
  renderChildResourceTarget();
  renderToyDetail();
  renderBookDetail();
  if (hadTarget && announcement) showToast(announcement);
}

function selectChildResourceForAnalysis(kind) {
  const detail = kind === 'toy' ? clientState.toyDetail : clientState.bookDetail;
  const resource = detail?.[kind];
  const resourceId = resourceIdentifier(resource, kind === 'toy' ? 'toyId' : 'bookId');
  const version = resourceVersion(resource);
  const label = kind === 'toy' ? resource?.name : resource?.title;
  if (
    !clientState.authenticated ||
    resource?.status !== 'active' ||
    resourceId === undefined ||
    version === undefined ||
    typeof label !== 'string' ||
    label.length === 0
  ) {
    showToast('只有当前仍在使用的玩具或馆藏图书可以作为分析对象。', true);
    return;
  }
  clientState.childResourceTarget = Object.freeze({ kind, resourceId, version, label });
  clientState.retry = undefined;
  renderChildResourceTarget();
  renderToyDetail();
  renderBookDetail();
  navigateAdminRoute('assistant', {
    targetId: 'message-input',
    focusTarget: !elements.messageInput.disabled,
  });
  showToast(`已选择${kind === 'toy' ? '玩具' : '图书'}“${label}”作为当前分析对象。`);
}

async function openChildResourceSource(source) {
  if (!clientState.authenticated) return;
  const sessionGeneration = clientState.sessionGeneration;
  const isToy = source.kind === 'toy';
  selectChildProfileTab('resources', false, false, false);
  selectResourceLibraryTab(isToy ? 'toys' : 'books', false, false);
  await Promise.all([loadResourceLibraryCapabilities(), loadResourceCollection(source.kind)]);
  if (!clientState.authenticated || sessionGeneration !== clientState.sessionGeneration) return;
  const loaded = isToy
    ? await loadToyDetail(source.resourceId)
    : await loadBookDetail(source.resourceId);
  if (!clientState.authenticated || sessionGeneration !== clientState.sessionGeneration) return;
  if (!loaded) {
    showToast('该历史来源对应的档案已删除或当前不可读取。', true);
    return;
  }
  const historyStatus = await loadChildResourceSourceEventHistory(source, sessionGeneration);
  if (
    historyStatus === 'cancelled' ||
    !clientState.authenticated ||
    sessionGeneration !== clientState.sessionGeneration
  ) {
    return;
  }
  const detail = isToy ? clientState.toyDetail : clientState.bookDetail;
  const resource = detail?.[isToy ? 'toy' : 'book'];
  const loadedId = resourceIdentifier(resource, isToy ? 'toyId' : 'bookId');
  const loadedVersion = resourceVersion(resource);
  if (loadedId !== source.resourceId || loadedVersion === undefined) {
    showToast('该历史来源对应的档案已删除或当前不可读取。', true);
    return;
  }
  const highlighted = highlightChildResourceSourceEvents(source, detail);
  (highlighted ?? (isToy ? elements.toyDetail : elements.bookDetail)).scrollIntoView({
    behavior: 'smooth',
    block: 'start',
  });
  showToast(
    historyStatus === 'partial'
      ? '已打开当前档案，但未能完整载入本轮引用的历史事件。'
      : loadedVersion === source.version
        ? `已打开本轮引用的${isToy ? '玩具' : '图书'}档案。`
        : `已打开当前档案 v${loadedVersion}；本轮回答引用的是历史 v${source.version}。`,
    historyStatus === 'partial',
  );
}

async function loadChildResourceSourceEventHistory(source, sessionGeneration) {
  const isToy = source.kind === 'toy';
  const detailKey = isToy ? 'toyDetail' : 'bookDetail';
  const resourceKey = isToy ? 'toy' : 'book';
  const eventsKey = isToy ? 'playEvents' : 'readingEvents';
  const parentKey = isToy ? 'toyId' : 'bookId';
  const detail = clientState[detailKey];
  const parentId = resourceIdentifier(detail?.[resourceKey], parentKey);
  if (detail === null || parentId !== source.resourceId) return 'partial';
  const citedEventIds = new Set(source.events.map(({ eventId }) => eventId));
  const knownEventIds = new Set(
    detail[eventsKey].map((event) => resourceIdentifier(event, 'eventId')),
  );
  const hasAllCitedEvents = () => [...citedEventIds].every((eventId) => knownEventIds.has(eventId));
  if (hasAllCitedEvents() || typeof detail.nextEventCursor !== 'string') return 'complete';

  const generationKey = isToy ? 'toyRequestGeneration' : 'bookRequestGeneration';
  const busyKey = isToy ? 'toyBusy' : 'bookBusy';
  const generation = ++clientState[generationKey];
  const seenCursors = new Set();
  const events = [...detail[eventsKey]];
  let cursor = detail.nextEventCursor;
  let loadedPages = 0;
  clientState[busyKey] = true;
  elements.resourceLibraryPanel.setAttribute('aria-busy', 'true');
  updateResourceLibraryAvailability();
  try {
    while (
      !hasAllCitedEvents() &&
      typeof cursor === 'string' &&
      loadedPages < RESOURCE_SOURCE_NAVIGATION_MAX_PAGES
    ) {
      if (seenCursors.has(cursor)) {
        throw new AlphaRequestError(500, 'invalid_response', '成长事件分页游标重复。');
      }
      seenCursors.add(cursor);
      const collection = isToy ? 'play-events' : 'reading-events';
      const query = new globalThis.URLSearchParams({
        cursor,
        limit: String(RESOURCE_LIST_LIMIT),
      });
      const payload = await requestJson(
        `/pilot/v1/${isToy ? 'toys' : 'books'}/${encodeURIComponent(parentId)}/${collection}?${query.toString()}`,
        { method: 'GET' },
      );
      if (
        !clientState.authenticated ||
        sessionGeneration !== clientState.sessionGeneration ||
        generation !== clientState[generationKey]
      ) {
        return 'cancelled';
      }
      const page = resourceEventPageFromPayload(payload, source.kind);
      if (
        page === undefined ||
        events.length + page.events.length > RESOURCE_EVENT_MAX_ITEMS ||
        page.events.some(
          (event) =>
            resourceIdentifier(event, parentKey) !== parentId ||
            knownEventIds.has(resourceIdentifier(event, 'eventId')),
        )
      ) {
        throw new AlphaRequestError(500, 'invalid_response', '成长事件分页响应无效或重复。');
      }
      events.push(...page.events);
      page.events.forEach((event) => knownEventIds.add(resourceIdentifier(event, 'eventId')));
      cursor = page.nextCursor;
      loadedPages += 1;
    }
    if (typeof cursor === 'string' && loadedPages >= RESOURCE_SOURCE_NAVIGATION_MAX_PAGES) {
      throw new AlphaRequestError(500, 'invalid_response', '成长事件分页超出容量边界。');
    }
    clientState[detailKey] = Object.freeze({
      ...detail,
      [eventsKey]: Object.freeze(events),
      nextEventCursor: cursor,
    });
    if (isToy) renderToyDetail();
    else renderBookDetail();
    return 'complete';
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      generation !== clientState[generationKey]
    ) {
      return 'cancelled';
    }
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      return 'cancelled';
    }
    return 'partial';
  } finally {
    if (generation === clientState[generationKey]) {
      clientState[busyKey] = false;
      elements.resourceLibraryPanel.setAttribute('aria-busy', 'false');
      updateResourceLibraryAvailability();
    }
  }
}

function highlightChildResourceSourceEvents(source, detail) {
  const isToy = source.kind === 'toy';
  const citedEventIds = new Set(source.events.map(({ eventId }) => eventId));
  const events = detail[isToy ? 'playEvents' : 'readingEvents'];
  const rendered = [
    ...(isToy ? elements.toyEventList : elements.bookEventList).querySelectorAll(
      '.resource-timeline-item',
    ),
  ];
  let first;
  events.forEach((event, index) => {
    const eventId = namedValue(event, ['eventId']);
    if (!citedEventIds.has(eventId)) return;
    const item = rendered[index];
    if (item === undefined) return;
    item.classList.add('is-cited');
    item.setAttribute('aria-label', '本轮回答采用的成长记录');
    first ??= item;
  });
  return first;
}

function updateConversationBinding() {
  renderConversationAsqBinding();
  renderChildResourceTarget();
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

function withdrawPendingConversationMessages(userMessage, assistantMessage, notice) {
  userMessage.remove();
  assistantMessage.remove();
  if (clientState.retry?.assistantMessage === assistantMessage) {
    clientState.retry.userMessage = undefined;
    clientState.retry.assistantMessage = undefined;
  }
  if (clientState.activeConversation === null) {
    showEmptyConversation(notice, '提问已保留，可以手动重新发送。');
  }
  setText(elements.replyState, notice);
}

function cancelPendingConversationTurn() {
  const pending = clientState.pendingTurn;
  if (pending === undefined) return;
  clientState.turnGeneration += 1;
  pending.controller.abort();
  clientState.pendingTurn = undefined;
  withdrawPendingConversationMessages(
    pending.userMessage,
    pending.assistantMessage,
    '已停止接收这条回复。',
  );
  clientState.visibleFailedTurn = true;
  setBusy(false, 'turn');
}

function clearConversationWorkspace(loadState) {
  cancelPendingConversationTurn();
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
  clientState.childResourceTarget = null;
  clientState.retry = undefined;
  clientState.visibleFailedTurn = false;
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
        : '先登录成员账号',
    loadState === 'loading'
      ? '正文只从当前认证的本地服务读取，不会写入浏览器存储。'
      : '登录后会从服务端恢复当前成员的私有对话。',
  );
  elements.messageInput.value = '';
  renderChildResourceTarget();
  setText(elements.sendButton.firstElementChild, '发送');
  updateCharacterCount();
  updateConversationBinding();
  updateConversationAvailability();
}

function startNewConversation() {
  if (
    !clientState.authenticated ||
    clientState.busy ||
    clientState.conversationListBusy ||
    clientState.conversationDeleteBusy
  ) {
    return false;
  }
  enterNewConversationState();
  return true;
}

function enterNewConversationState() {
  cancelPendingConversationTurn();
  clientState.conversationDetailGeneration += 1;
  clientState.conversationDetailBusy = false;
  clientState.activeConversation = null;
  clientState.conversationBindingVerified = false;
  clientState.conversationAsqBindingUnavailable = false;
  clientState.newConversation = true;
  clientState.newConversationAsq3Report = null;
  clientState.childResourceTarget = null;
  clientState.retry = undefined;
  clientState.visibleFailedTurn = false;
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
    (clientState.turnBusy &&
      clientState.activeConversation?.conversation.conversationId === conversationId) ||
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
  cancelPendingConversationTurn();
  if (clientState.activeConversation?.conversation.conversationId !== summary.conversationId) {
    elements.messageInput.value = '';
    updateCharacterCount();
  }
  setText(elements.sendButton.firstElementChild, '发送');
  const sessionGeneration = clientState.sessionGeneration;
  const requestGeneration = ++clientState.conversationDetailGeneration;
  const conversationId = summary.conversationId;
  clientState.conversationDetailBusy = true;
  clientState.conversationBindingVerified = true;
  clientState.conversationAsqBindingUnavailable = false;
  clientState.newConversation = false;
  clientState.newConversationAsq3Report = null;
  clientState.childResourceTarget = null;
  clientState.retry = undefined;
  clientState.visibleFailedTurn = false;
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
    const assistant = createMessage('assistant', turn.reply, turn.source, turn.createdAt);
    completeAssistantMessage(assistant, turn, detail.conversation);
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

function createGrowthJournalUsageBadge(context) {
  if (context === null) return undefined;
  const disclosed = context.disclosure === 'provider_context';
  const label =
    context.status === 'no_match'
      ? '成长日志 · 暂无匹配记录'
      : context.status === 'unavailable'
        ? '成长日志 · 暂时无法读取'
        : disclosed
          ? `成长日志 · ${context.sources.length} 条`
          : '找到成长日志 · 本轮未使用';
  const badge = createElement(
    'span',
    `growth-journal-usage-badge${disclosed ? '' : ' is-not-used'}`,
    label,
  );
  badge.title = disclosed
    ? '本轮已把这些成长日志提供给智能回答；不代表回答逐条采用了全部内容。'
    : '本轮没有把成长日志内容提供给智能回答。';
  return badge;
}

function formatGrowthJournalSourceDate(observedOn) {
  const [year, month, day] = observedOn.split('-').map(Number);
  return `${year}年${month}月${day}日`;
}

function createGrowthJournalContextPanel(context, replySource) {
  if (context === null) return undefined;
  const details = createElement(
    'details',
    'message-resource-context message-growth-journal-context',
  );
  const summary = createElement(
    'summary',
    'message-resource-context__summary',
    context.status === 'retrieved'
      ? `查看本轮读取的成长日志（${context.sources.length} 条）`
      : '查看本轮成长日志读取状态',
  );
  const body = createElement('div', 'message-resource-context__body');
  let status;
  if (context.status === 'no_match') {
    status = '没有找到符合本轮条件的活动成长日志；这不代表宝宝从未有过相关记录。';
  } else if (context.status === 'unavailable') {
    status = '当前无法读取成长日志，不能据此判断没有记录。';
  } else if (context.disclosure !== 'provider_context') {
    status = '系统找到了以下成长日志，但本轮没有把它们提供给智能回答。';
  } else if (replySource === 'provider_fallback') {
    status =
      '系统已把以下记录提供给本轮智能回答，但模型回答未被采用；当前提示不代表这些记录不存在或无效。';
  } else {
    status = '系统已把以下记录提供给本轮智能回答，但这不代表回答逐条采用了所有内容。';
  }
  body.append(createElement('p', 'message-resource-context__status', status));
  if (context.sources.length > 0) {
    const list = createElement('div', 'message-resource-context__list');
    for (const source of context.sources) {
      const item = createElement('div', 'message-resource-context__source');
      const interestText =
        source.interestsCount === 0
          ? '未记录兴趣偏好'
          : `记录了 ${source.interestsCount} 项兴趣偏好`;
      item.append(
        createElement('strong', undefined, formatGrowthJournalSourceDate(source.observedOn)),
        createElement(
          'span',
          undefined,
          `${interestText} · ${source.hasRoutineNotes ? '记录了作息' : '未记录作息'} · 回答时采用第 ${source.version} 版`,
        ),
        actionButton(
          '查看当前记录',
          'text-button message-resource-context__open',
          () => void openGrowthJournalSource(source),
        ),
      );
      list.append(item);
    }
    body.append(list);
  }
  body.append(
    createElement(
      'small',
      'message-resource-context__note',
      '这里只说明本轮实际读取的成长日志，不代表发育诊断，也不能把过去记录直接当作当前状态。',
    ),
  );
  details.append(summary, body);
  return details;
}

function childResourceContextCounts(context) {
  let toys = 0;
  let books = 0;
  for (const source of context.sources) {
    if (source.kind === 'toy') toys += 1;
    else books += 1;
  }
  return Object.freeze({ toys, books });
}

function createChildResourceDisclosureBadge(context, replySource, groundedFallback = false) {
  if (context === null) return undefined;
  let label;
  if (context.status === 'no_match') label = '家庭记录 · 未匹配';
  else if (context.status === 'unavailable') label = '家庭记录 · 读取不可用';
  else {
    const { toys, books } = childResourceContextCounts(context);
    label = `家庭记录 · ${[
      ...(toys > 0 ? [`玩具 ${toys}`] : []),
      ...(books > 0 ? [`图书 ${books}`] : []),
    ].join(' / ')}`;
  }
  const disclosed = context.disclosure === 'provider_context';
  const badge = createElement(
    'span',
    `child-resource-disclosure-badge${disclosed ? '' : ' is-not-disclosed'}`,
    label,
  );
  badge.title = disclosed
    ? replySource === 'provider_fallback'
      ? groundedFallback
        ? '本轮资源上下文已进入生成适配器；模型回答未被采用，当前本地回退答复基于这些已确认记录生成。'
        : '本轮资源上下文已进入生成适配器，但生成失败后的通用回退回答没有采用这些记录。'
      : '本轮资源检索状态和有界家庭记录已进入生成适配器；这不证明远端供应商成功接收。'
    : '本轮资源检索状态没有进入生成请求。';
  return badge;
}

function childResourceIntentLabel(intent) {
  if (intent === 'toy_progress') return '玩具进度';
  if (intent === 'book_reading') return '图书阅读';
  if (intent === 'book_comprehension') return '图书理解';
  if (intent === 'toy_inventory') return '已保存玩具';
  if (intent === 'book_inventory') return '已保存图书';
  if (intent === 'mixed_inventory') return '已保存玩具与图书';
  return '玩具与图书进度';
}

function childResourceEventRange(events) {
  if (events.length === 0) return '本轮未采用成长事件';
  const dates = events.map(({ occurredOn }) => occurredOn).sort();
  const first = dates[0];
  const last = dates.at(-1);
  return first === last
    ? `${events.length} 条观察 · ${first}`
    : `${events.length} 条观察 · ${first} 至 ${last}`;
}

function createChildResourceContextPanel(context, replySource, groundedFallback = false) {
  if (context === null) return undefined;
  const details = createElement('details', 'message-resource-context');
  const summary = createElement(
    'summary',
    'message-resource-context__summary',
    context.status === 'retrieved'
      ? `查看本轮参考的家庭记录（${context.sources.length} 项）`
      : '查看本轮家庭记录检索状态',
  );
  const body = createElement('div', 'message-resource-context__body');
  const intent = childResourceIntentLabel(context.intent);
  let status;
  if (context.status === 'no_match') {
    status = `本轮按“${intent}”检查了家庭资料，但没有找到匹配记录；这不代表宝宝没有相关经历。`;
  } else if (context.status === 'unavailable') {
    status = `本轮“${intent}”家庭资料读取不可用，不能据此判断没有记录。`;
  } else if (context.disclosure !== 'provider_context') {
    status = `本轮匹配到“${intent}”家庭记录，但没有把这些记录带入生成请求。`;
  } else if (replySource === 'provider_fallback') {
    status = groundedFallback
      ? `本轮匹配到“${intent}”家庭记录并带入生成适配器；模型回答未被采用，当前回答由本地逻辑根据这些已确认记录生成。`
      : `本轮匹配到“${intent}”家庭记录并带入生成适配器，但当前是通用本地回退回答，没有采用这些记录。`;
  } else {
    status = `本轮按“${intent}”把以下有界家庭记录带入生成适配器。`;
  }
  body.append(createElement('p', 'message-resource-context__status', status));
  if (context.sources.length > 0) {
    const list = createElement('div', 'message-resource-context__list');
    for (const source of context.sources) {
      const item = createElement('div', 'message-resource-context__source');
      item.append(
        createElement(
          'strong',
          undefined,
          `${source.kind === 'toy' ? '玩具' : '图书'} · ${source.label}`,
        ),
        createElement(
          'span',
          undefined,
          `档案 v${source.version} · ${childResourceEventRange(source.events)}`,
        ),
      );
      item.append(
        actionButton(
          '打开当前档案',
          'text-button message-resource-context__open',
          () => void openChildResourceSource(source),
        ),
      );
      list.append(item);
    }
    body.append(list);
  }
  body.append(
    createElement(
      'small',
      'message-resource-context__note',
      '这里只说明本轮实际读取的家庭记录，不代表发育诊断、年龄达标或自动判定“已掌握”。',
    ),
  );
  details.append(summary, body);
  return details;
}

function markMessagePending(article) {
  article.classList.remove('is-error');
  article.classList.add('is-pending');
  const bubble = article.querySelector('.message__bubble');
  if (bubble !== null) setText(bubble, '正在重试原请求…');
  for (const badge of article.querySelectorAll(
    '.reply-source, .message-binding, .profile-usage-badge, .asq-disclosure-badge, .health-disclosure-badge, .growth-journal-usage-badge, .child-resource-disclosure-badge',
  ))
    badge.remove();
  for (const panel of article.querySelectorAll('.message-resource-context')) panel.remove();
  article.querySelector('.message-feedback')?.remove();
}

function showTurnProgress(article, label, text) {
  let status = article.querySelector('[data-stream-status]');
  if (status === null) {
    status = createElement('span', 'message__stream-status');
    status.dataset.streamStatus = 'true';
    status.setAttribute('role', 'status');
    article.querySelector('.message__meta').append(status);
  }
  setText(status, label);
  setText(article.querySelector('.message__bubble'), text);
  scrollChatToBottom();
}

function markMessageFailed(article, message, retryable = true) {
  article.querySelector('[data-stream-status]')?.remove();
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

function completeAssistantMessage(article, turn, conversation) {
  article.querySelector('[data-stream-status]')?.remove();
  article.classList.remove('is-pending', 'is-error');
  article.dataset.conversationId = turn.conversationId;
  article.dataset.requestId = turn.requestId;
  const bubble = article.querySelector('.message__bubble');
  if (bubble !== null) setText(bubble, turn.reply);
  const time = article.querySelector('time');
  if (time !== null) setText(time, formatTime(turn.createdAt));
  const meta = article.querySelector('.message__meta');
  if (meta !== null) {
    for (const badge of meta.querySelectorAll(
      '.reply-source, .message-binding, .profile-usage-badge, .asq-disclosure-badge, .health-disclosure-badge, .growth-journal-usage-badge, .child-resource-disclosure-badge',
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
    const growthJournalUsageBadge = createGrowthJournalUsageBadge(turn.growthJournalContext);
    if (growthJournalUsageBadge !== undefined) badges.push(growthJournalUsageBadge);
    const groundedChildResourceFallback = isGroundedChildResourceFallback(turn);
    const childResourceDisclosureBadge = createChildResourceDisclosureBadge(
      turn.childResourceContext,
      turn.source,
      groundedChildResourceFallback,
    );
    if (childResourceDisclosureBadge !== undefined) badges.push(childResourceDisclosureBadge);
    meta.append(...badges);
    if (turn.replayed) meta.append(createReplayBadge());
  }
  for (const panel of article.querySelectorAll('.message-resource-context')) panel.remove();
  const growthJournalPanel = createGrowthJournalContextPanel(
    turn.growthJournalContext,
    turn.source,
  );
  if (growthJournalPanel !== undefined) article.append(growthJournalPanel);
  const childResourcePanel = createChildResourceContextPanel(
    turn.childResourceContext,
    turn.source,
    isGroundedChildResourceFallback(turn),
  );
  if (childResourcePanel !== undefined) article.append(childResourcePanel);
  const fallbackPresentation = providerFallbackPresentation(turn);
  if (fallbackPresentation !== undefined && fallbackPresentation.reason !== turn.reply) {
    article.append(createElement('p', 'message__failure-note', fallbackPresentation.reason));
  }
  appendFeedbackControls(article, turn, conversation);
  return fallbackPresentation;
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
  const inspectRun = createElement('button', 'quality-diagnostic-button', '查看运行诊断');
  inspectRun.type = 'button';
  inspectRun.disabled = busy;
  inspectRun.addEventListener('click', () => {
    void loadConversationQualityDiagnostic(turn.requestId);
  });
  actions.append(helpful, notHelpful, inspectRun);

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

function conversationStreamEnabled() {
  return (
    documentRef.querySelector?.('meta[name="conversation-stream-enabled"]')?.content === 'true'
  );
}

function turnMatchesRequestedContext(turn, asqReport, target, event) {
  const turnAsqReport = turn.asq3ReportContext;
  if (!sameAsq3ReportReference(asqReport, turnAsqReport)) return false;
  // Receipts project the saved turn, so they carry provenance but no submission disposition.
  if (event === 'receipt' && turn.childResourceTargetDisposition === undefined) {
    return (
      target === null ||
      turn.childResourceContext === null ||
      childResourceContextMatchesTarget(turn.childResourceContext, target, 'applied')
    );
  }
  return childResourceContextMatchesTarget(
    turn.childResourceContext,
    target,
    turn.childResourceTargetDisposition,
  );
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
  const targetConversationId = active?.conversation.conversationId ?? null;
  const requestedAsq3Report =
    active === null ? clientState.newConversationAsq3Report : active.conversation.asq3Report;
  const requestedChildResourceTarget = effectiveOutboundChildResourceTarget(
    text,
    clientState.childResourceTarget,
  );
  const sessionGeneration = clientState.sessionGeneration;
  const isRetry =
    clientState.retry?.text === text &&
    clientState.retry.conversationId === targetConversationId &&
    clientState.retry.sessionGeneration === sessionGeneration &&
    sameAsq3ReportReference(clientState.retry.asq3Report, requestedAsq3Report) &&
    sameChildResourceTarget(clientState.retry.childResourceTarget, requestedChildResourceTarget);
  if (
    shouldBlockContextualFollowUpAfterVisibleFailure(
      text,
      isRetry,
      clientState.visibleFailedTurn,
      requestedChildResourceTarget !== null,
    )
  ) {
    showToast('上一条请求未完成，请补充要追问的主题或先重试原问题。', true);
    return;
  }
  if (active !== null) invalidateConversationListRefreshForTurn();
  const idempotencyKey = isRetry ? clientState.retry.idempotencyKey : randomIdempotencyKey();
  let userMessage;
  let assistantMessage;
  if (isRetry && clientState.retry.assistantMessage !== undefined) {
    userMessage = clientState.retry.userMessage;
    assistantMessage = clientState.retry.assistantMessage;
    markMessagePending(assistantMessage);
  } else {
    removeEmptyChat();
    userMessage = appendMessage('user', text, undefined, new Date());
    assistantMessage = appendMessage('assistant', '正在处理…', undefined, new Date(), true);
  }
  clientState.retry = {
    text,
    idempotencyKey,
    userMessage,
    assistantMessage,
    conversationId: targetConversationId,
    sessionGeneration,
    asq3Report: requestedAsq3Report,
    childResourceTarget: requestedChildResourceTarget,
  };
  const requestGeneration = ++clientState.turnGeneration;
  const controller = new globalThis.AbortController();
  clientState.pendingTurn = { controller, userMessage, assistantMessage };
  const isCurrentTurn = () =>
    clientState.pendingTurn?.controller === controller &&
    !controller.signal.aborted &&
    clientState.authenticated &&
    sessionGeneration === clientState.sessionGeneration &&
    requestGeneration === clientState.turnGeneration &&
    (clientState.activeConversation?.conversation.conversationId ?? null) === targetConversationId;
  const body = {
    text,
    ...(targetConversationId === null && requestedAsq3Report !== null
      ? { asq3Report: requestedAsq3Report }
      : {}),
    ...(requestedChildResourceTarget === null
      ? {}
      : { childResourceTarget: requestedChildResourceTarget }),
  };
  const headers = postHeaders(clientState.csrfToken, idempotencyKey);
  const validateTurn = (payload, eventType) => {
    const turn = validTurnPayload(payload, targetConversationId ?? undefined);
    if (
      turn === undefined ||
      turn.request !== text.trim() ||
      (targetConversationId === null && turn.conversationId !== turn.requestId) ||
      !turnMatchesRequestedContext(
        turn,
        requestedAsq3Report,
        requestedChildResourceTarget,
        eventType,
      )
    ) {
      return undefined;
    }
    return turn;
  };
  setBusy(true, 'turn');

  try {
    let turn;
    if (
      conversationStreamEnabled() &&
      typeof globalThis.sendPrivateConversationTurn === 'function'
    ) {
      const result = await globalThis.sendPrivateConversationTurn({
        conversationId: targetConversationId,
        headers,
        body,
        signal: controller.signal,
        validateTurn,
        makeError: (status, code) =>
          new AlphaRequestError(status, code, errorMessage(status, code)),
        onOpened: (mode) => {
          if (isCurrentTurn()) {
            showTurnProgress(
              assistantMessage,
              mode === 'replay' ? '正在恢复' : '生成中',
              mode === 'replay' ? '正在读取已保存的回复…' : '正在生成回复…',
            );
          }
        },
        onPreview: (preview) => {
          if (isCurrentTurn()) showTurnProgress(assistantMessage, '生成中', preview);
        },
        onLookup: () => {
          if (isCurrentTurn()) showTurnProgress(assistantMessage, '正在核对是否已保存…', '');
        },
      });
      turn = result.turn;
    } else {
      const path =
        targetConversationId === null
          ? ALPHA_API_PATHS.conversations
          : `/pilot/v1/private-conversations/${encodeURIComponent(targetConversationId)}/turns`;
      const payload = await requestJson(path, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      turn = validateTurn(payload, 'json');
      if (turn === undefined) {
        throw new AlphaRequestError(500, 'invalid_response', '对话响应与本次提问不匹配。');
      }
    }
    if (!isCurrentTurn()) return;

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

    const fallbackPresentation = completeAssistantMessage(assistantMessage, turn, conversation);
    clientState.childResourceTarget = null;
    renderChildResourceTarget();
    renderToyDetail();
    renderBookDetail();
    updateSourceStatus(turn.source);
    clientState.retry = undefined;
    clientState.visibleFailedTurn = false;
    if (fallbackPresentation === undefined) {
      elements.messageInput.value = '';
    } else {
      elements.messageInput.value = text;
      showToast(`本次本地回退已保存，原输入已保留。${fallbackPresentation.retryHint}`, true);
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
    clientState.visibleFailedTurn = true;
    const asqBindingUnavailable = normalized.code === 'asq3_report_binding_unavailable';
    const resourceTargetUnavailable = normalized.code === 'child_resource_target_unavailable';
    if (normalized.status === 403 && normalized.code === 'forbidden') {
      clearSession(false);
      showToast('当前账号已无权访问这段对话，请重新登录。', true);
      return;
    }
    if (normalized.status === 404 && normalized.code === 'not_found') {
      clearConversationWorkspace('loading');
      void loadConversations();
      showToast('这段对话已无法访问，正在刷新本人会话。', true);
      return;
    }
    if (
      normalized.code === 'turn_receipt_missing' ||
      normalized.code === 'turn_receipt_unavailable'
    ) {
      withdrawPendingConversationMessages(userMessage, assistantMessage, normalized.publicMessage);
      showToast(normalized.publicMessage + '提问已保留，可以手动重新发送。', true);
      return;
    }
    markMessageFailed(
      assistantMessage,
      normalized.publicMessage,
      !asqBindingUnavailable && !resourceTargetUnavailable,
    );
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
    } else if (resourceTargetUnavailable) {
      clearChildResourceTarget();
      showToast('所选玩具或图书已归档、删除或出现新版本；已取消分析对象，请重新打开档案。', true);
    } else {
      showToast(`${normalized.publicMessage} 可用同一内容重试，页面会复用请求标识。`, true);
    }
  } finally {
    if (
      sessionGeneration === clientState.sessionGeneration &&
      requestGeneration === clientState.turnGeneration
    ) {
      clientState.pendingTurn = undefined;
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
    clientState.childResourceTarget = null;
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
  return [
    ...new Set(
      value
        .split(/[,，]/u)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

function validOptionalResourceText(value, maximumBytes) {
  return value === null || utf8ByteLength(value) <= maximumBytes;
}

function validResourceTextList(values, maximumItems, maximumItemBytes) {
  return (
    values.length <= maximumItems &&
    values.every((value) => utf8ByteLength(value) <= maximumItemBytes)
  );
}

function validOptionalResourceDate(value) {
  return value === null || validAsqAssessmentDate(value);
}

function validOptionalPublicationDate(value) {
  return validOptionalResourceText(value, 40);
}

function joinedValues(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string').join('，') : '';
}

function resourceIdentifier(value, key) {
  return isRecord(value) && typeof value[key] === 'string' && RESOURCE_ID_PATTERN.test(value[key])
    ? value[key]
    : undefined;
}

function resourceVersion(value) {
  return isRecord(value) && Number.isSafeInteger(value.version) && value.version >= 1
    ? value.version
    : undefined;
}

function resourceStatus(value) {
  return isRecord(value) && ['active', 'archived'].includes(value.status)
    ? value.status
    : undefined;
}

function resourceHoldingStatus(value) {
  return isRecord(value) && ['held', 'sold', 'gifted'].includes(value.holdingStatus)
    ? value.holdingStatus
    : 'held';
}

const resourceHoldingStatusLabels = Object.freeze({
  held: '持有',
  sold: '已售出',
  gifted: '已赠出',
});

function resourceListFromPayload(payload, idKey) {
  if (
    !isRecord(payload) ||
    !Array.isArray(payload.items) ||
    payload.items.length > RESOURCE_LIST_LIMIT
  ) {
    return undefined;
  }
  const items = payload.items.filter(
    (item) =>
      resourceIdentifier(item, idKey) !== undefined &&
      resourceVersion(item) !== undefined &&
      resourceStatus(item) !== undefined,
  );
  if (items.length !== payload.items.length) return undefined;
  if (
    payload.nextCursor !== undefined &&
    payload.nextCursor !== null &&
    (typeof payload.nextCursor !== 'string' ||
      payload.nextCursor.length === 0 ||
      payload.nextCursor.length > 512)
  )
    return undefined;
  const payloadKey = idKey === 'toyId' ? 'toy' : 'book';
  return Object.freeze({
    items: Object.freeze(
      items.map((item) =>
        Object.freeze({ ...item, ...(isRecord(item[payloadKey]) ? item[payloadKey] : {}) }),
      ),
    ),
    nextCursor: payload.nextCursor ?? null,
  });
}

function commonResourcePermissions(pages) {
  const permissions = {};
  for (const key of Object.keys(pages[0]?.permissions ?? {})) {
    permissions[key] = pages.every((page) => page.permissions?.[key] === true);
  }
  return permissions;
}

async function loadAllResourceStatusPages(path, status, idKey, maximumItems) {
  const grants = [];
  const items = [];
  const identifiers = new Set();
  const cursors = new Set();
  let cursor = null;
  let pageCount = 0;
  do {
    pageCount += 1;
    if (pageCount > Math.ceil(maximumItems / RESOURCE_LIST_LIMIT) + 1) return undefined;
    const query = new globalThis.URLSearchParams({
      status,
      limit: String(RESOURCE_LIST_LIMIT),
      ...(cursor === null ? {} : { cursor }),
    });
    const payload = await requestJson(`${path}?${query.toString()}`, { method: 'GET' });
    const page = resourceListFromPayload(payload, idKey);
    grants.push({ permissions: payload?.permissions });
    if (page === undefined) return undefined;
    for (const item of page.items) {
      const identifier = resourceIdentifier(item, idKey);
      if (identifier === undefined || identifiers.has(identifier)) return undefined;
      identifiers.add(identifier);
      items.push(item);
      if (items.length > maximumItems) return undefined;
    }
    cursor = page.nextCursor;
    if (cursor !== null) {
      if (cursors.has(cursor)) return undefined;
      cursors.add(cursor);
    }
  } while (cursor !== null);
  return { items: Object.freeze(items), permissions: commonResourcePermissions(grants) };
}

function flattenedNested(value, payloadKey) {
  return Object.freeze({ ...value, ...(isRecord(value?.[payloadKey]) ? value[payloadKey] : {}) });
}

function namedValue(value, keys, fallback = '') {
  if (!isRecord(value)) return fallback;
  for (const key of keys) {
    if (typeof value[key] === 'string') return value[key];
  }
  return fallback;
}

function catalogProviderLabel(provider) {
  const labels = {
    qwen_web_toy_lookup: 'Qwen 联网玩具查询',
    open_library_book_lookup: 'Open Library 书目',
    google_books_book_lookup: 'Google Books 书目',
    qwen_web_book_enrichment: 'Qwen 中文联网补全',
  };
  return labels[provider] ?? provider;
}

function catalogErrorMessage(error, kind) {
  if (kind === 'book' && error.code === 'catalog_response_invalid' && error.catalogReason) {
    const message =
      error.catalogReason === 'missing_title_source'
        ? '联网候选缺少可核对的书名来源。可补充 ISBN 或出版社后手动查找，也可继续手工录入。'
        : '联网资料响应无法解析。可稍后手动重试，或继续手工录入。';
    return error.requestId === undefined ? message : `${message} 请求编号 ${error.requestId}。`;
  }
  if (error.code === 'request_timeout') {
    return kind === 'book'
      ? '联网资料查询超时，照片线索和表单已保留；可重试或切换图书查询服务。'
      : '联网资料查询超时，照片线索和表单已保留；可稍后重试或手工录入。';
  }
  return catalogFailurePresentations[error.code] ?? error.publicMessage;
}

function providerIdFromStatus(value) {
  if (!isRecord(value)) return undefined;
  const provider = stringValue(value.provider || value.providerId || value.id);
  return provider === TOY_LOOKUP_PROVIDER || BOOK_LOOKUP_PROVIDERS.has(provider)
    ? provider
    : undefined;
}

function providerReadyFromStatus(value) {
  return (
    isRecord(value) &&
    (value.ready === true ||
      value.status === 'ready' ||
      value.readiness === 'ready' ||
      (value.available === true && value.configured === true))
  );
}

function catalogStatusFromPayload(value) {
  if (!isRecord(value)) return undefined;
  const rawProviders = Array.isArray(value.providers)
    ? value.providers
    : Array.isArray(value.toyProviders) && Array.isArray(value.bookProviders)
      ? [...value.toyProviders, ...value.bookProviders]
      : undefined;
  if (rawProviders === undefined) return undefined;
  const providers = [];
  const seen = new Set();
  for (const raw of rawProviders) {
    const provider = providerIdFromStatus(raw);
    if (provider === undefined || seen.has(provider)) return undefined;
    seen.add(provider);
    providers.push(
      Object.freeze({
        ...raw,
        provider,
        ready: providerReadyFromStatus(raw),
      }),
    );
  }
  return Object.freeze({
    canManage: value.canManage === true,
    providers: Object.freeze(providers),
  });
}

function providerStatus(provider) {
  return clientState.catalogLookupProviders.find((item) => item.provider === provider);
}

function setFormDisabled(form, disabled) {
  for (const control of form.elements) control.disabled = disabled;
}

function candidatePrefillElements(kind) {
  return kind === 'toy'
    ? [
        elements.toyName,
        elements.toyBrand,
        elements.toySeries,
        elements.toyModel,
        elements.toyBarcode,
        elements.toyManufacturer,
        elements.toyType,
        elements.toyAgeMin,
        elements.toyAgeMax,
        elements.toyPlaySummary,
        elements.toyMaterialSummary,
        elements.toySafetyNotes,
        elements.toyImageUrl,
      ]
    : [
        elements.bookTitle,
        elements.bookSubtitle,
        elements.bookAuthors,
        elements.bookTranslators,
        elements.bookIllustrators,
        elements.bookPublisher,
        elements.bookPublishedOn,
        elements.bookEdition,
        elements.bookBinding,
        elements.bookIsbn10,
        elements.bookIsbn13,
        elements.bookLanguage,
        elements.bookPageCount,
        elements.bookSeries,
        elements.bookVolume,
        elements.bookType,
        elements.bookSubjects,
        elements.bookAgeMin,
        elements.bookAgeMax,
        elements.bookDescription,
        elements.bookCoverUrl,
      ];
}

function rollbackCandidatePrefill(kind) {
  const key = kind === 'toy' ? 'toyCandidatePrefill' : 'bookCandidatePrefill';
  const prefill = clientState[key];
  const manuallyChanged = new Set();
  if (isRecord(prefill) && Array.isArray(prefill.changes)) {
    for (const change of prefill.changes) {
      if (!isRecord(change) || !candidatePrefillElements(kind).includes(change.element)) continue;
      if (change.element.value === change.injectedValue) {
        change.element.value = change.previousValue;
      } else {
        manuallyChanged.add(change.element);
      }
    }
  }
  clientState[key] = undefined;
  return manuallyChanged;
}

function discardCandidatePrefill(kind) {
  clientState[kind === 'toy' ? 'toyCandidatePrefill' : 'bookCandidatePrefill'] = undefined;
}

function clearLookupCandidates(kind, message, { keepRequest = false } = {}) {
  const isToy = kind === 'toy';
  const controllerKey = isToy ? 'toyLookupAbortController' : 'bookLookupAbortController';
  const generationKey = isToy ? 'toyLookupGeneration' : 'bookLookupGeneration';
  const candidatesKey = isToy ? 'toyLookupCandidates' : 'bookLookupCandidates';
  const selectedKey = isToy ? 'toySelectedCandidate' : 'bookSelectedCandidate';
  const manuallyChanged = rollbackCandidatePrefill(kind);
  if (!keepRequest) {
    const activeController = clientState[controllerKey];
    activeController?.abort();
    clientState[controllerKey] = undefined;
    if (activeController !== undefined) {
      if (isToy) clientState.toyBusy = false;
      else clientState.bookBusy = false;
    }
    clientState[generationKey] += 1;
  }
  clientState[candidatesKey] = Object.freeze([]);
  clientState[selectedKey] = undefined;
  if (isToy) {
    clientState.toyLookupProviderDescriptor = undefined;
    clientState.toyLookupProviderId = undefined;
  } else {
    clientState.bookLookupProviderDescriptor = undefined;
    clientState.bookLookupProviderId = undefined;
  }
  const container = isToy ? elements.toyLookupCandidates : elements.bookLookupCandidates;
  const status = isToy ? elements.toyLookupStatus : elements.bookLookupStatus;
  container.replaceChildren();
  if (message !== undefined) {
    setText(
      status,
      `${message}${manuallyChanged.size > 0 ? ' 候选后手工修改的字段已转为人工输入并保留。' : ''}`,
    );
  }
  if (isToy) {
    elements.toyFieldReview.hidden = true;
    elements.toyFieldSources.replaceChildren();
    elements.toyCandidateConfirmed.checked = false;
  } else {
    elements.bookFieldReview.hidden = true;
    elements.bookFieldSources.replaceChildren();
    elements.bookCandidateConfirmed.checked = false;
  }
  updateResourceLibraryAvailability();
}

function resetToySubrecordForms() {
  clientState.toyAbilityEditing = null;
  clientState.toyChallengeEditing = null;
  clientState.toyEventEditing = null;
  elements.toyAbilityForm.reset();
  elements.toyChallengeForm.reset();
  elements.toyEventForm.reset();
  elements.toyEventDate.value = currentLocalDateString();
  setText(elements.toyAbilitySaveButton, '添加能力关联');
  setText(elements.toyChallengeSaveButton, '添加挑战');
  setText(elements.toyEventSaveButton, '记录玩耍事件');
}

function resetBookSubrecordForms() {
  clientState.bookGoalEditing = null;
  clientState.bookEventEditing = null;
  elements.bookGoalForm.reset();
  elements.bookEventForm.reset();
  elements.bookEventDate.value = currentLocalDateString();
  setText(elements.bookGoalSaveButton, '添加目标');
  setText(elements.bookEventSaveButton, '记录阅读事件');
}

function resetToyEditor(clearCandidate = true) {
  if (typeof clearResourcePhotoIntake === 'function') clearResourcePhotoIntake('toy');
  clearResourceCreateAttempt('toy:create');
  discardCandidatePrefill('toy');
  clientState.toyEditing = null;
  clientState.toySelectedCandidate = undefined;
  elements.toyForm.reset();
  elements.toyHoldingStatus.value = 'held';
  clearResourceDuplicateReview('toy');
  setText(elements.toyFormTitle, '手工录入玩具');
  setText(elements.toyFormVersion, '新档案');
  setText(elements.toySaveButton, '保存玩具');
  setText(elements.toyArchiveButton, '归档');
  setText(elements.toyFormStatus, '可以手工录入，或先联网查找并复核候选。');
  elements.toyFieldReview.hidden = true;
  elements.toyFieldSources.replaceChildren();
  elements.toyCandidateConfirmed.checked = false;
  if (clearCandidate) clearLookupCandidates('toy');
  updateResourceLibraryAvailability();
}

function resetBookEditor(clearCandidate = true) {
  if (typeof clearResourcePhotoIntake === 'function') clearResourcePhotoIntake('book');
  clearResourceCreateAttempt('book:create');
  discardCandidatePrefill('book');
  clientState.bookEditing = null;
  clientState.bookSelectedCandidate = undefined;
  elements.bookForm.reset();
  elements.bookHoldingStatus.value = 'held';
  clearResourceDuplicateReview('book');
  setText(elements.bookFormTitle, '手工录入图书');
  setText(elements.bookFormVersion, '新档案');
  setText(elements.bookSaveButton, '保存图书');
  setText(elements.bookArchiveButton, '归档');
  setText(elements.bookFormStatus, '可以手工录入，或先联网查找并复核具体版本。');
  elements.bookFieldReview.hidden = true;
  elements.bookFieldSources.replaceChildren();
  elements.bookCandidateConfirmed.checked = false;
  if (clearCandidate) clearLookupCandidates('book');
  updateResourceLibraryAvailability();
}

function clearResourceLibrary() {
  clientState.toyRequestGeneration += 1;
  clientState.bookRequestGeneration += 1;
  clientState.catalogLookupStatusGeneration += 1;
  clientState.resourcePhotoStatusGeneration += 1;
  if (typeof clearAllResourcePhotoIntake === 'function') clearAllResourcePhotoIntake();
  clientState.resourcePhotoStatus = undefined;
  clientState.resourceCreateAttempts.clear();
  clientState.toyBusy = false;
  clientState.bookBusy = false;
  clientState.toys = Object.freeze([]);
  clientState.books = Object.freeze([]);
  clientState.toyPermissions = null;
  clientState.toyDetail = null;
  clientState.bookPermissions = null;
  clientState.bookDetail = null;
  clientState.catalogLookupCanManage = false;
  clientState.catalogLookupProviders = Object.freeze([]);
  clientState.bookLookupProviderUserSelected = false;
  elements.bookLookupProviderSelect.value = 'open_library_book_lookup';
  clearLookupCandidates('toy');
  clearLookupCandidates('book');
  elements.googleBooksApiKey.value = '';
  elements.googleBooksConfigForm.hidden = true;
  elements.catalogLookupProviderStatusList.replaceChildren();
  elements.toyListSearch.value = '';
  elements.bookListSearch.value = '';
  elements.toyListStatus.value = 'all';
  elements.bookListStatus.value = 'all';
  elements.toyListHoldingStatus.value = 'all';
  elements.bookListHoldingStatus.value = 'all';
  elements.toyList.replaceChildren();
  elements.bookList.replaceChildren();
  elements.toyDetail.hidden = true;
  elements.bookDetail.hidden = true;
  elements.toyAbilityList.replaceChildren();
  elements.toyChallengeList.replaceChildren();
  elements.toyEventList.replaceChildren();
  elements.bookGoalList.replaceChildren();
  elements.bookEventList.replaceChildren();
  resetToySubrecordForms();
  resetBookSubrecordForms();
  resetToyEditor(false);
  resetBookEditor(false);
  setText(elements.resourceLibraryState, '等待登录');
  elements.resourceLibraryState.className = 'connection-state';
  setText(elements.toyListCount, '尚未载入');
  setText(elements.bookListCount, '尚未载入');
  setText(elements.toyLookupProvider, '供应商待载入');
  setText(elements.bookLookupProvider, '供应商待载入');
  setText(elements.toyLookupStatus, '登录后可联网查找，也可以直接手工录入。');
  setText(elements.bookLookupStatus, '登录后可联网查找，也可以直接手工录入。');
  setText(elements.toyPhotoProvider, '服务待载入');
  setText(elements.bookPhotoProvider, '服务待载入');
  setText(elements.toyPhotoStatus, '登录后可选择照片；选择不会自动上传。');
  setText(elements.bookPhotoStatus, '登录后可选择照片；选择不会自动上传。');
  selectResourceLibraryView('toy', 'library');
  selectResourceLibraryView('book', 'library');
  elements.resourceLibraryPanel.setAttribute('aria-busy', 'false');
  updateResourceLibraryAvailability();
}

function updateResourceLibraryAvailability() {
  const ready = clientState.authenticated && !clientState.busy;
  const toyEditingAllowed = ready && !clientState.toyBusy;
  const bookEditingAllowed = ready && !clientState.bookBusy;
  const toyFormMutable =
    clientState.toyPermissions?.canEdit === true &&
    toyEditingAllowed &&
    clientState.toyEditing?.status !== 'archived';
  const bookFormMutable =
    clientState.bookPermissions?.canEdit === true &&
    bookEditingAllowed &&
    clientState.bookEditing?.status !== 'archived';
  setFormDisabled(elements.toyForm, !toyFormMutable);
  setFormDisabled(elements.bookForm, !bookFormMutable);
  setFormDisabled(elements.toyLookupForm, !toyFormMutable);
  setFormDisabled(elements.bookLookupForm, !bookFormMutable);
  elements.toyLookupButton.disabled =
    !toyFormMutable || providerStatus(TOY_LOOKUP_PROVIDER)?.ready !== true;
  elements.bookLookupButton.disabled =
    !bookFormMutable || providerStatus(elements.bookLookupProviderSelect.value)?.ready !== true;
  elements.toyLookupCancelButton.disabled =
    !ready ||
    (clientState.toyLookupAbortController === undefined &&
      (clientState.toyBusy || clientState.toyLookupCandidates.length === 0));
  elements.bookLookupCancelButton.disabled =
    !ready ||
    (clientState.bookLookupAbortController === undefined &&
      (clientState.bookBusy || clientState.bookLookupCandidates.length === 0));
  if (typeof updateResourcePhotoAvailability === 'function') {
    updateResourcePhotoAvailability(ready, toyFormMutable, bookFormMutable);
  }
  for (const button of elements.toyLookupCandidates.querySelectorAll('button')) {
    button.disabled = !toyFormMutable;
  }
  for (const button of elements.bookLookupCandidates.querySelectorAll('button')) {
    button.disabled = !bookFormMutable;
  }
  elements.resourceLibraryReloadButton.disabled =
    !ready || clientState.toyBusy || clientState.bookBusy;
  elements.toyListSearch.disabled = !ready;
  elements.toyListStatus.disabled = !ready || clientState.toyBusy;
  elements.toyListHoldingStatus.disabled = !ready || clientState.toyBusy;
  elements.bookListSearch.disabled = !ready;
  elements.bookListStatus.disabled = !ready || clientState.bookBusy;
  elements.bookListHoldingStatus.disabled = !ready || clientState.bookBusy;
  const hasToy = clientState.toyDetail?.toy.status === 'active';
  const hasBook = clientState.bookDetail?.book.status === 'active';
  elements.toyAnalyzeButton.disabled = !toyEditingAllowed || !hasToy || clientState.turnBusy;
  elements.bookAnalyzeButton.disabled = !bookEditingAllowed || !hasBook || clientState.turnBusy;
  setFormDisabled(
    elements.toyAbilityForm,
    !toyEditingAllowed || !hasToy || clientState.toyPermissions?.canEdit !== true,
  );
  setFormDisabled(
    elements.toyChallengeForm,
    !toyEditingAllowed || !hasToy || clientState.toyPermissions?.canEdit !== true,
  );
  setFormDisabled(
    elements.toyEventForm,
    !toyEditingAllowed || !hasToy || clientState.toyPermissions?.canEditEvent !== true,
  );
  setFormDisabled(
    elements.bookGoalForm,
    !bookEditingAllowed || !hasBook || clientState.bookPermissions?.canEdit !== true,
  );
  setFormDisabled(
    elements.bookEventForm,
    !bookEditingAllowed || !hasBook || clientState.bookPermissions?.canEditEvent !== true,
  );
  for (const [detail, permissions, available, active] of [
    [elements.toyDetail, clientState.toyPermissions, toyEditingAllowed, hasToy],
    [elements.bookDetail, clientState.bookPermissions, bookEditingAllowed, hasBook],
  ]) {
    for (const button of detail.querySelectorAll('.resource-subrecord-card__actions button')) {
      const paging = button.dataset.resourceHistoryPaging === 'true';
      button.hidden = !paging && permissions?.[button.dataset.requiredPermission] !== true;
      button.disabled = !available || (!paging && (!active || button.hidden));
    }
  }
  elements.toyArchiveButton.hidden = clientState.toyPermissions?.canArchiveRestore !== true;
  elements.toyArchiveButton.disabled =
    elements.toyArchiveButton.hidden || !toyEditingAllowed || clientState.toyEditing === null;
  elements.toyDeleteButton.hidden = clientState.toyPermissions?.canDelete !== true;
  elements.toyDeleteButton.disabled =
    elements.toyDeleteButton.hidden ||
    !toyEditingAllowed ||
    clientState.toyEditing?.status !== 'active';
  elements.bookArchiveButton.hidden = clientState.bookPermissions?.canArchiveRestore !== true;
  elements.bookArchiveButton.disabled =
    elements.bookArchiveButton.hidden || !bookEditingAllowed || clientState.bookEditing === null;
  elements.bookDeleteButton.hidden = clientState.bookPermissions?.canDelete !== true;
  elements.bookDeleteButton.disabled =
    elements.bookDeleteButton.hidden ||
    !bookEditingAllowed ||
    clientState.bookEditing?.status !== 'active';
  elements.toyFormResetButton.disabled = !toyEditingAllowed;
  elements.bookFormResetButton.disabled = !bookEditingAllowed;
  elements.googleBooksConfigForm.hidden = !clientState.catalogLookupCanManage;
  elements.googleBooksApiKey.disabled = !ready || !clientState.catalogLookupCanManage;
  elements.googleBooksConfigSaveButton.disabled =
    !ready || !clientState.catalogLookupCanManage || clientState.bookBusy;
}

function updateResourcePhotoAvailability(ready, toyFormMutable, bookFormMutable) {
  if (typeof resourcePhotoElements !== 'function' || typeof resourcePhotoStateKeys !== 'function') {
    return;
  }
  const photoReady = clientState.resourcePhotoStatus?.available === true;
  for (const kind of ['toy', 'book']) {
    const controls = resourcePhotoElements(kind);
    const keys = resourcePhotoStateKeys(kind);
    const formMutable = kind === 'toy' ? toyFormMutable : bookFormMutable;
    const analyzing = clientState[keys.abortController] !== undefined;
    const files = clientState[keys.files];
    const result = clientState[keys.result];
    const candidate = result?.candidates?.[result.selectedIndex];
    const classificationMatches = result?.classification?.value === kind;
    const hasEvidenceBackedValues =
      candidate !== undefined && Object.keys(candidate.values).length > 0;
    const hasLookupAnchor = resourcePhotoCandidateHasLookupAnchor(kind, candidate);
    // Choosing a local file does not disclose it. Keep selection available while the
    // cloud capability is still loading or unavailable; consent and analysis remain gated.
    controls.input.disabled = !formMutable || analyzing;
    controls.disclosure.disabled = !formMutable || !photoReady || analyzing || files.length === 0;
    controls.analyze.disabled =
      !formMutable ||
      !photoReady ||
      analyzing ||
      files.length === 0 ||
      !controls.disclosure.checked;
    controls.cancel.disabled = !ready || (files.length === 0 && result === undefined && !analyzing);
    controls.apply.disabled =
      !formMutable ||
      analyzing ||
      candidate === undefined ||
      !classificationMatches ||
      !hasEvidenceBackedValues;
    const lookupProvider =
      kind === 'toy' ? TOY_LOOKUP_PROVIDER : renderBookPhotoLookupProviderChoice(candidate);
    const lookupProviderReady = providerStatus(lookupProvider)?.ready === true;
    controls.lookup.disabled =
      !formMutable ||
      analyzing ||
      candidate === undefined ||
      !classificationMatches ||
      !hasLookupAnchor ||
      !lookupProviderReady ||
      !isRecord(candidate.lookupQuery);
  }
}

const toyAbilityLabels = Object.freeze({
  fine_motor: '精细动作',
  gross_motor_coordination: '大运动与身体协调',
  visual_spatial: '视觉空间',
  cognitive_problem_solving: '认知与问题解决',
  language_communication: '语言与沟通',
  attention_executive_function: '专注与执行功能',
  social_emotional_cooperation: '社交情绪与合作',
  imagination_creativity: '想象与创造',
  sensory_exploration: '感官探索',
});

const toyEvidenceLabels = Object.freeze({
  professional: '专业来源证据',
  manufacturer: '厂商说明',
  general_web: '一般网络来源',
  inference_only: '仅模型推断',
});

const toyStageLabels = Object.freeze({
  introduced: '初次接触',
  exploring: '正在探索',
  completed_with_support: '协助下完成',
  completed_independently: '独立完成',
  repeated_independently: '连续多次独立完成（家长观察）',
});

const toyModeLabels = Object.freeze({
  guided: '家长引导',
  independent: '自主玩耍',
  shared: '共同玩耍',
  other: '其他玩法',
});

const bookModeLabels = Object.freeze({
  co_reading: '亲子共读',
  listening: '听读',
  independent_browsing: '自主翻阅',
  independent_reading: '自主阅读',
  discussion: '讨论',
});

const comprehensionSignalLabels = Object.freeze({
  recognition: '指认',
  recall: '回忆',
  retell: '复述',
  explanation: '解释',
  connection_application: '联系 / 应用',
});

function renderCatalogProviderStatus() {
  elements.catalogLookupProviderStatusList.replaceChildren();
  if (clientState.catalogLookupProviders.length === 0) {
    elements.catalogLookupProviderStatusList.append(
      createElement('span', 'catalog-provider-status is-unavailable', '未读取到联网查询服务状态'),
    );
  } else {
    for (const provider of clientState.catalogLookupProviders) {
      const item = createElement(
        'span',
        `catalog-provider-status${provider.ready ? ' is-ready' : ' is-unavailable'}`,
      );
      const region = namedValue(provider, ['region']);
      const model = namedValue(provider, ['model']);
      item.append(
        createElement(
          'strong',
          undefined,
          `${namedValue(provider, ['label'], catalogProviderLabel(provider.provider))} · ${provider.ready ? '可用' : '未就绪'}`,
        ),
        createElement(
          'small',
          undefined,
          [model, region, namedValue(provider, ['retention'])].filter(Boolean).join(' · ') ||
            '未提供模型、区域或保留策略说明',
        ),
      );
      elements.catalogLookupProviderStatusList.append(item);
    }
  }
  const toyProvider = providerStatus(TOY_LOOKUP_PROVIDER);
  setText(
    elements.toyLookupProvider,
    toyProvider === undefined ? 'Qwen 状态未知' : toyProvider.ready ? 'Qwen 已就绪' : 'Qwen 未就绪',
  );
  const selectedBookProvider = providerStatus(elements.bookLookupProviderSelect.value);
  setText(
    elements.bookLookupProvider,
    selectedBookProvider === undefined
      ? '所选服务状态未知'
      : selectedBookProvider.ready
        ? '所选服务已就绪'
        : '所选服务未就绪',
  );
}

async function loadCatalogLookupStatus() {
  if (!clientState.authenticated) return;
  const generation = ++clientState.catalogLookupStatusGeneration;
  try {
    const payload = await requestJson('/pilot/v1/catalog-lookup/status', { method: 'GET' });
    if (!clientState.authenticated || generation !== clientState.catalogLookupStatusGeneration)
      return;
    const status = catalogStatusFromPayload(payload);
    if (status === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '联网资料查询状态响应缺少必要字段。');
    }
    clientState.catalogLookupCanManage = status.canManage;
    clientState.catalogLookupProviders = status.providers;
    renderCatalogProviderStatus();
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.catalogLookupStatusGeneration)
      return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      return;
    }
    clientState.catalogLookupCanManage = false;
    clientState.catalogLookupProviders = Object.freeze([]);
    renderCatalogProviderStatus();
    setText(elements.toyLookupStatus, `${normalized.publicMessage} 仍可手工录入玩具。`);
    setText(elements.bookLookupStatus, `${normalized.publicMessage} 仍可手工录入图书。`);
  } finally {
    if (generation === clientState.catalogLookupStatusGeneration) {
      updateResourceLibraryAvailability();
    }
  }
}

function candidateData(candidate, kind) {
  if (!isRecord(candidate)) return undefined;
  const nested = candidate[kind];
  return isRecord(nested) ? { ...candidate, ...nested } : candidate;
}

function catalogCandidatesFromPayload(payload, kind) {
  const limit = kind === 'toy' ? 5 : 10;
  if (
    !isRecord(payload) ||
    !Array.isArray(payload.candidates) ||
    payload.candidates.length > limit ||
    typeof payload.provider !== 'string' ||
    !isRecord(payload.descriptor)
  ) {
    return undefined;
  }
  if (
    (kind === 'toy' && payload.provider !== TOY_LOOKUP_PROVIDER) ||
    (kind === 'book' && !BOOK_LOOKUP_PROVIDERS.has(payload.provider))
  ) {
    return undefined;
  }
  const candidates = [];
  for (const candidate of payload.candidates) {
    const data = candidateData(candidate, kind);
    if (data === undefined) return undefined;
    const title =
      kind === 'toy' ? namedValue(data, ['name', 'title']) : namedValue(data, ['title', 'name']);
    if (title.length === 0) return undefined;
    candidates.push(
      Object.freeze({
        ...candidate,
        retrievedAt: catalogRetrievedAt(payload.descriptor, candidate),
      }),
    );
  }
  return Object.freeze({
    provider: payload.provider,
    descriptor: Object.freeze({ ...payload.descriptor }),
    candidates: Object.freeze(candidates),
    hasDiscardedCandidates: kind === 'book' && payload.hasDiscardedCandidates === true,
    latencyMs: Number.isFinite(payload.latencyMs) ? payload.latencyMs : null,
    correlationId: stringValue(payload.correlationId),
  });
}

function safeExternalUrl(value) {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  if (normalized.length === 0) return undefined;
  try {
    const url = new globalThis.URL(normalized);
    const canonical = url.href;
    return url.protocol === 'https:' &&
      url.username.length === 0 &&
      url.password.length === 0 &&
      utf8ByteLength(canonical) <= 2_048
      ? canonical
      : undefined;
  } catch {
    return undefined;
  }
}

function candidateSources(candidate, showSourceSummaries = false) {
  const data = candidateData(candidate, 'toy') ?? candidateData(candidate, 'book');
  if (!isRecord(data)) return [];
  const sources = Array.isArray(data.sources) ? data.sources : [];
  return sources
    .filter(isRecord)
    .map((source) => ({
      label: namedValue(source, ['title', 'label', 'publisher'], '来源'),
      url: safeExternalUrl(source.url),
      type: namedValue(source, ['sourceType', 'type']),
      summary: showSourceSummaries && typeof source.summary === 'string' ? source.summary : null,
    }))
    .slice(0, showSourceSummaries ? sources.length : 8);
}

function rawCandidateSources(candidate) {
  if (!isRecord(candidate)) return [];
  const data = candidateData(candidate, 'toy') ?? candidateData(candidate, 'book');
  return Array.isArray(data?.sources) ? data.sources.filter(isRecord) : [];
}

function sourceUrlsForIds(candidate, sourceIds) {
  if (!Array.isArray(sourceIds)) return [];
  const wanted = new Set(sourceIds.filter((value) => typeof value === 'string'));
  return rawCandidateSources(candidate)
    .filter((source) => wanted.has(source.sourceId))
    .map((source) => safeExternalUrl(source.url))
    .filter((url) => url?.startsWith('https://') === true);
}

function appendCandidateSources(container, candidate, showSourceSummaries) {
  const sources = candidateSources(candidate, showSourceSummaries);
  if (sources.length === 0) {
    container.append(createElement('small', undefined, '供应商未提供可展示的来源链接。'));
    return;
  }
  const list = createElement('ul', 'catalog-source-list');
  for (const source of sources) {
    const item = createElement('li');
    if (source.url === undefined) {
      item.append(
        createElement(
          'span',
          undefined,
          `${source.label}${source.type ? ` · ${source.type}` : ''}`,
        ),
      );
    } else {
      const link = createElement('a', undefined, source.label);
      link.href = source.url;
      link.target = '_blank';
      link.rel = 'noreferrer noopener';
      item.append(link, createElement('small', undefined, source.type ? ` · ${source.type}` : ''));
    }
    if (source.summary !== null) {
      const details = createElement('details');
      details.append(
        createElement('summary', undefined, '来源摘要'),
        createElement('p', 'catalog-source-summary', source.summary),
      );
      item.append(details);
    }
    list.append(item);
  }
  container.append(list);
}

const omittedBookFieldLabels = new Map(
  Object.entries({
    subtitle: '副标题',
    authors: '作者',
    translators: '译者',
    illustrators: '绘者',
    publishers: '出版社',
    publishedDate: '出版日期',
    editionStatement: '版次',
    binding: '装帧',
    pageCount: '页数',
    languages: '语言',
    isbn: 'ISBN',
    isbn10: 'ISBN-10',
    isbn13: 'ISBN-13',
    series: '系列',
    volume: '卷册',
    subjects: '主题',
    audienceAge: '建议月龄',
    summary: '简介',
    coverUrl: '封面链接',
  }),
);

function omittedBookFieldsMessage(candidate) {
  if (!Array.isArray(candidate.omittedFields)) return '';
  const labels = [
    ...new Set(
      candidate.omittedFields
        .slice(0, omittedBookFieldLabels.size)
        .map((field) => omittedBookFieldLabels.get(field))
        .filter(Boolean),
    ),
  ];
  return labels.length === 0 ? '' : `未采用的字段：${labels.join('、')}。`;
}

function renderLookupCandidates(kind) {
  const isToy = kind === 'toy';
  const candidates = isToy ? clientState.toyLookupCandidates : clientState.bookLookupCandidates;
  const container = isToy ? elements.toyLookupCandidates : elements.bookLookupCandidates;
  container.replaceChildren();
  if (candidates.length === 0) return;
  candidates.forEach((candidate, index) => {
    const data = candidateData(candidate, kind);
    if (data === undefined) return;
    const card = createElement('article', 'catalog-candidate');
    const header = createElement('div', 'catalog-candidate__heading');
    const summary = createElement('div', 'catalog-candidate__summary');
    const title =
      kind === 'toy' ? namedValue(data, ['name', 'title']) : namedValue(data, ['title', 'name']);
    const meta =
      kind === 'toy'
        ? [namedValue(data, ['brand']), namedValue(data, ['model'])]
        : [
            joinedValues(data.authors),
            joinedValues(data.publishers) || namedValue(data, ['publisher']),
            namedValue(data, ['isbn13']),
          ];
    const providerId = isToy ? clientState.toyLookupProviderId : clientState.bookLookupProviderId;
    summary.append(
      createElement(
        'span',
        'resource-origin-badge resource-origin-badge--network',
        `联网资料 · ${catalogProviderLabel(providerId || (isToy ? TOY_LOOKUP_PROVIDER : elements.bookLookupProviderSelect.value))}`,
      ),
      createElement('strong', undefined, `${index + 1}. ${title}`),
      createElement('small', undefined, meta.filter(Boolean).join(' · ') || '详细信息待复核'),
    );
    const choose = createElement('button', 'secondary-button', '选择并预填');
    choose.type = 'button';
    choose.addEventListener('click', () => {
      if (isToy) prefillToyCandidate(candidate);
      else prefillBookCandidate(candidate);
    });
    header.append(summary, choose);
    card.append(header);
    if (kind === 'toy' && Array.isArray(data.abilityLinks ?? data.abilities)) {
      const abilityText = (data.abilityLinks ?? data.abilities)
        .slice(0, 9)
        .map((ability) =>
          isRecord(ability)
            ? (toyAbilityLabels[ability.dimension] ??
              namedValue(ability, ['label', 'dimension', 'domain']))
            : '',
        )
        .filter(Boolean)
        .join('、');
      if (abilityText) {
        card.append(
          createElement('p', 'catalog-candidate__ability', `可能支持练习：${abilityText}`),
        );
      }
    }
    if (!isToy) {
      const omissionMessage = omittedBookFieldsMessage(data);
      if (omissionMessage) card.append(createElement('p', undefined, omissionMessage));
    }
    appendCandidateSources(card, candidate, !isToy && providerId === 'qwen_web_book_enrichment');
    container.append(card);
  });
}

function candidateFieldSources(candidate) {
  if (!isRecord(candidate)) return [];
  const data = candidateData(candidate, 'toy') ?? candidateData(candidate, 'book');
  const raw = data?.fieldProvenance ?? data?.fieldSources ?? candidate.fieldSources;
  if (Array.isArray(raw)) return raw.filter(isRecord).slice(0, 40);
  if (!isRecord(raw)) return [];
  return Object.entries(raw)
    .slice(0, 40)
    .map(([field, source]) => ({ field, ...(isRecord(source) ? source : { source }) }));
}

function currentResourceFormValues(kind) {
  const textValue = (element) => optionalTrimmedValue(element.value);
  const integerValue = (element) => {
    const parsed = optionalIntegerValue(element.value);
    return parsed === undefined ? textValue(element) : parsed;
  };
  return kind === 'toy'
    ? {
        name: textValue(elements.toyName),
        brand: textValue(elements.toyBrand),
        series: textValue(elements.toySeries),
        model: textValue(elements.toyModel),
        barcode: textValue(elements.toyBarcode),
        manufacturer: textValue(elements.toyManufacturer),
        toyType: textValue(elements.toyType),
        playDescription: textValue(elements.toyPlaySummary),
        material: textValue(elements.toyMaterialSummary),
        'recommendedAge.minimumMonths': integerValue(elements.toyAgeMin),
        'recommendedAge.maximumMonths': integerValue(elements.toyAgeMax),
        safetyNotes: textValue(elements.toySafetyNotes),
        imageUrl: textValue(elements.toyImageUrl),
      }
    : {
        title: textValue(elements.bookTitle),
        subtitle: textValue(elements.bookSubtitle),
        authors: commaSeparatedValues(elements.bookAuthors.value),
        translators: commaSeparatedValues(elements.bookTranslators.value),
        illustrators: commaSeparatedValues(elements.bookIllustrators.value),
        publisher: textValue(elements.bookPublisher),
        publishedOn: textValue(elements.bookPublishedOn),
        edition: textValue(elements.bookEdition),
        binding: textValue(elements.bookBinding),
        pageCount: integerValue(elements.bookPageCount),
        language: textValue(elements.bookLanguage),
        isbn10: textValue(elements.bookIsbn10),
        isbn13: textValue(elements.bookIsbn13),
        series: textValue(elements.bookSeries),
        volumeNumber: textValue(elements.bookVolume),
        subjects: commaSeparatedValues(elements.bookSubjects.value),
        bookType: textValue(elements.bookType),
        'recommendedAge.minimumMonths': integerValue(elements.bookAgeMin),
        'recommendedAge.maximumMonths': integerValue(elements.bookAgeMax),
        description: textValue(elements.bookDescription),
        coverUrl: textValue(elements.bookCoverUrl),
      };
}

function renderCandidateFieldReview(
  kind,
  candidate,
  currentValues = currentResourceFormValues(kind),
) {
  const isToy = kind === 'toy';
  const review = isToy ? elements.toyFieldReview : elements.bookFieldReview;
  const container = isToy ? elements.toyFieldSources : elements.bookFieldSources;
  const canonicalCandidate = isToy
    ? canonicalToyCandidate(candidate)
    : canonicalBookCandidate(candidate);
  container.replaceChildren();
  const fields = candidateFieldSources(candidate);
  const showSourceSummaries =
    !isToy && clientState.bookLookupProviderId === 'qwen_web_book_enrichment';
  const sources = candidateSources(candidate, showSourceSummaries);
  const summary = createElement('div', 'catalog-field-source-grid');
  const ageFieldNames = new Set([
    ...candidateFieldAliases(kind, 'recommendedAge.minimumMonths'),
    ...candidateFieldAliases(kind, 'recommendedAge.maximumMonths'),
  ]);
  const ageFields = fields.filter((field) =>
    ageFieldNames.has(namedValue(field, ['field', 'path'])),
  );
  const candidateMinimum = canonicalCandidate['recommendedAge.minimumMonths'];
  const candidateMaximum = canonicalCandidate['recommendedAge.maximumMonths'];
  if (ageFields.length > 0 || candidateMinimum !== null || candidateMaximum !== null) {
    const currentMinimum = currentValues['recommendedAge.minimumMonths'];
    const currentMaximum = currentValues['recommendedAge.maximumMonths'];
    const candidateDetails = candidateData(candidate, kind);
    const candidateRange = resourceAgeRangeLabel(
      candidateMinimum,
      candidateMaximum,
      valueFromCandidate(candidateDetails, isToy ? 'advertisedAge.label' : 'audienceAge.label'),
    );
    const currentRange = resourceAgeRangeLabel(currentMinimum, currentMaximum);
    const comparison =
      (currentMinimum === null || currentMinimum === undefined) &&
      (currentMaximum === null || currentMaximum === undefined)
        ? ' · 当前为空，将成组预填'
        : sourceValueComparable([currentMinimum, currentMaximum]) ===
            sourceValueComparable([candidateMinimum, candidateMaximum])
          ? ' · 与当前范围一致'
          : ` · 当前范围：${currentRange}（保留，不自动覆盖）`;
    const ageSourceLabels = [
      ...new Set(
        ageFields.flatMap((field) =>
          rawCandidateSources(candidate)
            .filter(
              (source) =>
                Array.isArray(field.sourceIds) && field.sourceIds.includes(source.sourceId),
            )
            .map((source) => namedValue(source, ['title'], source.sourceId))
            .filter(Boolean),
        ),
      ),
    ];
    summary.append(
      createElement(
        'span',
        'catalog-field-source',
        `建议月龄范围：${candidateRange}${comparison} · ${ageSourceLabels.join('、') || namedValue(ageFields[0], ['provider', 'source', 'sourceType'], '来源未标注')}`,
      ),
    );
  }
  if (fields.length === 0) {
    summary.append(
      createElement(
        'span',
        'catalog-field-source',
        '候选没有逐字段来源；保存前请对照下方来源人工核对。',
      ),
    );
  } else {
    for (const field of fields) {
      const fieldName = namedValue(field, ['field', 'path'], '字段');
      if (ageFieldNames.has(fieldName)) continue;
      const candidateValue = catalogCandidateValueLabel(candidate, kind, fieldName);
      const domainField =
        Object.keys(canonicalCandidate).find((name) =>
          candidateFieldAliases(kind, name).includes(fieldName),
        ) ?? fieldName;
      const currentValue = currentValues[domainField];
      const proposedValue = canonicalCandidate[domainField];
      const comparison =
        currentValue === null ||
        currentValue === undefined ||
        currentValue === '' ||
        (Array.isArray(currentValue) && currentValue.length === 0)
          ? ' · 当前为空，将预填'
          : sourceValueComparable(currentValue) === sourceValueComparable(proposedValue)
            ? ' · 与当前值一致'
            : ` · 当前值：${resourceReviewValueLabel(currentValue)}（保留，不自动覆盖）`;
      const sourceLabels = rawCandidateSources(candidate)
        .filter(
          (source) => Array.isArray(field.sourceIds) && field.sourceIds.includes(source.sourceId),
        )
        .map((source) => namedValue(source, ['title'], source.sourceId))
        .filter(Boolean);
      summary.append(
        createElement(
          'span',
          'catalog-field-source',
          `${fieldName}${candidateValue.length > 0 ? `：${candidateValue}` : ''}${comparison} · ${sourceLabels.join('、') || namedValue(field, ['provider', 'source', 'sourceType'], '来源未标注')}`,
        ),
      );
    }
  }
  container.append(summary);
  if (sources.length > 0) appendCandidateSources(container, candidate, showSourceSummaries);
  review.hidden = false;
}

function resourceAgeRangeLabel(minimum, maximum, fallback) {
  if (!Number.isSafeInteger(minimum) && !Number.isSafeInteger(maximum)) {
    return typeof fallback === 'string' && fallback.trim().length > 0 ? fallback : '未提供';
  }
  if (!Number.isSafeInteger(minimum)) return `不高于 ${maximum} 个月`;
  if (!Number.isSafeInteger(maximum)) return `${minimum} 个月以上`;
  return `${minimum}–${maximum} 个月`;
}

function resourceReviewValueLabel(value) {
  const label = Array.isArray(value)
    ? value.filter((item) => typeof item === 'string').join('、')
    : isRecord(value)
      ? JSON.stringify(value)
      : String(value);
  return label.length > 64 ? `${label.slice(0, 61)}…` : label;
}

function valueFromCandidate(data, ...keys) {
  for (const key of keys) {
    const parts = key.split('.');
    let current = data;
    for (const part of parts) current = isRecord(current) ? current[part] : undefined;
    if (current !== undefined && current !== null) return current;
  }
  return undefined;
}

function catalogCandidateValueLabel(candidate, kind, field) {
  const data = candidateData(candidate, kind);
  if (data === undefined) return '';
  const value = valueFromCandidate(data, field);
  let label = '';
  if (Array.isArray(value)) {
    label = value.filter((item) => typeof item === 'string').join('、');
  } else if (isRecord(value)) {
    label = namedValue(value, ['label']);
    if (label.length === 0) {
      const minimum = Number.isSafeInteger(value.minMonths) ? `${value.minMonths} 个月` : '';
      const maximum = Number.isSafeInteger(value.maxMonths) ? `${value.maxMonths} 个月` : '';
      label = [minimum, maximum].filter(Boolean).join('–');
    }
  } else if (typeof value === 'string' || typeof value === 'number') {
    label = String(value);
  }
  return label.length > 96 ? `${label.slice(0, 93)}…` : label;
}

function setInputValue(element, value) {
  element.value = value === undefined || value === null ? '' : String(value);
}

function prefillToyCandidate(candidate) {
  const data = candidateData(candidate, 'toy');
  if (data === undefined) return;
  const manuallyChanged = rollbackCandidatePrefill('toy');
  const currentValues = currentResourceFormValues('toy');
  const changes = [];
  const setCandidateValue = (element, value) => {
    if (
      value === undefined ||
      value === null ||
      (typeof value === 'string' && value.trim().length === 0)
    )
      return;
    if (manuallyChanged.has(element) || element.value.trim().length > 0) return;
    const previousValue = element.value;
    setInputValue(element, value);
    if (element.value !== previousValue) {
      changes.push(Object.freeze({ element, injectedValue: element.value, previousValue }));
    }
  };
  clientState.toySelectedCandidate = candidate;
  elements.toyCandidateConfirmed.checked = false;
  setCandidateValue(elements.toyName, valueFromCandidate(data, 'name', 'title'));
  setCandidateValue(elements.toyBrand, valueFromCandidate(data, 'brand'));
  setCandidateValue(elements.toySeries, valueFromCandidate(data, 'series'));
  setCandidateValue(elements.toyModel, valueFromCandidate(data, 'model'));
  setCandidateValue(elements.toyBarcode, valueFromCandidate(data, 'barcode'));
  setCandidateValue(elements.toyManufacturer, valueFromCandidate(data, 'manufacturer'));
  setCandidateValue(
    elements.toyType,
    Array.isArray(data.toyTypes) ? data.toyTypes[0] : valueFromCandidate(data, 'toyType', 'type'),
  );
  setCandidateValue(
    elements.toyAgeMin,
    valueFromCandidate(
      data,
      'recommendedAge.minimumMonths',
      'advertisedAge.minMonths',
      'recommendedAgeMonths.min',
      'recommendedAge.minMonths',
      'ageRange.minimumMonths',
      'minimumAgeMonths',
    ),
  );
  setCandidateValue(
    elements.toyAgeMax,
    valueFromCandidate(
      data,
      'recommendedAge.maximumMonths',
      'advertisedAge.maxMonths',
      'recommendedAgeMonths.max',
      'recommendedAge.maxMonths',
      'ageRange.maximumMonths',
      'maximumAgeMonths',
    ),
  );
  setCandidateValue(
    elements.toyPlaySummary,
    valueFromCandidate(data, 'playDescription', 'playSummary', 'description'),
  );
  setCandidateValue(
    elements.toyMaterialSummary,
    valueFromCandidate(data, 'material', 'materialsSummary', 'materialSummary', 'materials'),
  );
  setCandidateValue(
    elements.toySafetyNotes,
    valueFromCandidate(data, 'safetyNotes', 'safetyNotice', 'safety'),
  );
  setCandidateValue(elements.toyImageUrl, valueFromCandidate(data, 'imageUrl'));
  clientState.toyCandidatePrefill = Object.freeze({ changes: Object.freeze(changes) });
  renderCandidateFieldReview('toy', candidate, currentValues);
  setText(
    elements.toyFormStatus,
    '联网候选只填入了空白字段；现有手工值和照片线索均未覆盖。请核对字段与来源并勾选确认，再点击“保存玩具”。',
  );
  elements.toyName.focus();
  updateResourceLibraryAvailability();
}

function prefillBookCandidate(candidate) {
  const data = candidateData(candidate, 'book');
  if (data === undefined) return;
  const manuallyChanged = rollbackCandidatePrefill('book');
  const currentValues = currentResourceFormValues('book');
  const changes = [];
  const setCandidateValue = (element, value) => {
    if (
      value === undefined ||
      value === null ||
      (typeof value === 'string' && value.trim().length === 0)
    )
      return;
    if (manuallyChanged.has(element) || element.value.trim().length > 0) return;
    const previousValue = element.value;
    setInputValue(element, value);
    if (element.value !== previousValue) {
      changes.push(Object.freeze({ element, injectedValue: element.value, previousValue }));
    }
  };
  clientState.bookSelectedCandidate = candidate;
  elements.bookCandidateConfirmed.checked = false;
  setCandidateValue(elements.bookTitle, valueFromCandidate(data, 'title', 'name'));
  setCandidateValue(elements.bookSubtitle, valueFromCandidate(data, 'subtitle'));
  setCandidateValue(elements.bookAuthors, joinedValues(valueFromCandidate(data, 'authors')));
  setCandidateValue(
    elements.bookTranslators,
    joinedValues(valueFromCandidate(data, 'translators')),
  );
  setCandidateValue(
    elements.bookIllustrators,
    joinedValues(valueFromCandidate(data, 'illustrators')),
  );
  setCandidateValue(
    elements.bookPublisher,
    Array.isArray(data.publishers) ? data.publishers[0] : valueFromCandidate(data, 'publisher'),
  );
  const candidatePublishedOn = valueFromCandidate(data, 'publishedOn', 'publishedDate');
  setCandidateValue(
    elements.bookPublishedOn,
    typeof candidatePublishedOn === 'string' && validOptionalPublicationDate(candidatePublishedOn)
      ? candidatePublishedOn
      : '',
  );
  setCandidateValue(elements.bookEdition, valueFromCandidate(data, 'edition', 'editionStatement'));
  setCandidateValue(elements.bookBinding, valueFromCandidate(data, 'binding'));
  setCandidateValue(elements.bookIsbn10, valueFromCandidate(data, 'isbn10'));
  setCandidateValue(elements.bookIsbn13, valueFromCandidate(data, 'isbn13', 'isbn'));
  setCandidateValue(
    elements.bookLanguage,
    Array.isArray(data.languages) ? data.languages[0] : valueFromCandidate(data, 'language'),
  );
  setCandidateValue(elements.bookPageCount, valueFromCandidate(data, 'pageCount'));
  setCandidateValue(elements.bookSeries, valueFromCandidate(data, 'series'));
  setCandidateValue(elements.bookVolume, valueFromCandidate(data, 'volumeNumber', 'volume'));
  setCandidateValue(elements.bookType, valueFromCandidate(data, 'bookType', 'type'));
  setCandidateValue(
    elements.bookSubjects,
    joinedValues(valueFromCandidate(data, 'subjects', 'topics')),
  );
  setCandidateValue(
    elements.bookAgeMin,
    valueFromCandidate(
      data,
      'recommendedAge.minimumMonths',
      'audienceAge.minMonths',
      'recommendedAgeMonths.min',
      'ageRange.minimumMonths',
    ),
  );
  setCandidateValue(
    elements.bookAgeMax,
    valueFromCandidate(
      data,
      'recommendedAge.maximumMonths',
      'audienceAge.maxMonths',
      'recommendedAgeMonths.max',
      'ageRange.maximumMonths',
    ),
  );
  setCandidateValue(elements.bookDescription, valueFromCandidate(data, 'description', 'summary'));
  setCandidateValue(elements.bookCoverUrl, valueFromCandidate(data, 'coverUrl', 'imageUrl'));
  const prefilledValues = currentResourceFormValues('book');
  const adoptedFields = Object.keys(prefilledValues).filter(
    (field) =>
      sourceValueComparable(prefilledValues[field]) !== sourceValueComparable(currentValues[field]),
  );
  clientState.bookCandidatePrefill = Object.freeze({
    changes: Object.freeze(changes),
    adoptedFields: Object.freeze(adoptedFields),
  });
  renderCandidateFieldReview('book', candidate, currentValues);
  setText(
    elements.bookFormStatus,
    '联网候选只填入了空白字段；现有手工值和照片线索均未覆盖。请核对书目字段与来源并勾选确认，再点击“保存图书”。',
  );
  elements.bookTitle.focus();
  updateResourceLibraryAvailability();
}

function fillToyEditor(toy) {
  discardCandidatePrefill('toy');
  clientState.toyEditing = toy;
  clientState.toySelectedCandidate = undefined;
  elements.toyCandidateConfirmed.checked = false;
  elements.toyFieldReview.hidden = true;
  setInputValue(elements.toyName, toy.name);
  setInputValue(elements.toyBrand, toy.brand);
  setInputValue(elements.toySeries, toy.series);
  setInputValue(elements.toyModel, toy.model);
  setInputValue(elements.toyBarcode, toy.barcode);
  setInputValue(elements.toyManufacturer, toy.manufacturer);
  setInputValue(elements.toyType, toy.toyType);
  setInputValue(elements.toyAgeMin, valueFromCandidate(toy, 'recommendedAge.minimumMonths'));
  setInputValue(elements.toyAgeMax, valueFromCandidate(toy, 'recommendedAge.maximumMonths'));
  setInputValue(elements.toyPlaySummary, toy.playDescription);
  setInputValue(elements.toyMaterialSummary, toy.material);
  setInputValue(elements.toySafetyNotes, toy.safetyNotes);
  setInputValue(elements.toyImageUrl, toy.imageUrl);
  setInputValue(elements.toyAcquiredOn, toy.acquiredOn);
  setInputValue(elements.toyAcquisitionSource, toy.acquisitionMethod);
  elements.toyHoldingStatus.value = resourceHoldingStatus(toy);
  setInputValue(elements.toyPurchaseChannel, toy.purchaseChannel);
  setInputValue(elements.toyPurchaseAmount, toy.purchaseAmount);
  setInputValue(elements.toyPurchaseCurrency, toy.purchaseCurrency);
  setInputValue(elements.toyTags, joinedValues(toy.tags));
  setInputValue(elements.toyNotes, toy.notes);
  elements.toyFieldReview.hidden = true;
  elements.toyCandidateConfirmed.checked = false;
  clearResourceDuplicateReview('toy');
  setText(elements.toyFormTitle, toy.status === 'active' ? '编辑玩具档案' : '查看归档玩具');
  setText(
    elements.toyFormVersion,
    `v${toy.version} · ${toy.status === 'active' ? '使用中' : '已归档'}`,
  );
  setText(elements.toySaveButton, toy.status === 'active' ? '保存修改' : '已归档（只读）');
  setText(elements.toyArchiveButton, toy.status === 'active' ? '归档' : '恢复使用');
  setText(
    elements.toyFormStatus,
    toy.status === 'active'
      ? '修改使用乐观版本校验；联网重新查询不会自动覆盖人工字段。'
      : '归档档案只读；可以查看历史记录，恢复使用后才能修改或删除。',
  );
  updateResourceLibraryAvailability();
}

function fillBookEditor(book) {
  discardCandidatePrefill('book');
  clientState.bookEditing = book;
  clientState.bookSelectedCandidate = undefined;
  elements.bookCandidateConfirmed.checked = false;
  elements.bookFieldReview.hidden = true;
  setInputValue(elements.bookTitle, book.title);
  setInputValue(elements.bookSubtitle, book.subtitle);
  setInputValue(elements.bookAuthors, joinedValues(book.authors));
  setInputValue(elements.bookTranslators, joinedValues(book.translators));
  setInputValue(elements.bookIllustrators, joinedValues(book.illustrators));
  setInputValue(elements.bookPublisher, book.publisher);
  setInputValue(elements.bookPublishedOn, book.publishedOn);
  setInputValue(elements.bookEdition, book.edition);
  setInputValue(elements.bookBinding, book.binding);
  setInputValue(elements.bookIsbn10, book.isbn10);
  setInputValue(elements.bookIsbn13, book.isbn13);
  setInputValue(elements.bookLanguage, book.language);
  setInputValue(elements.bookPageCount, book.pageCount);
  setInputValue(elements.bookSeries, book.series);
  setInputValue(elements.bookVolume, book.volumeNumber);
  setInputValue(elements.bookType, book.bookType);
  setInputValue(elements.bookSubjects, joinedValues(book.subjects));
  setInputValue(elements.bookAgeMin, valueFromCandidate(book, 'recommendedAge.minimumMonths'));
  setInputValue(elements.bookAgeMax, valueFromCandidate(book, 'recommendedAge.maximumMonths'));
  setInputValue(elements.bookDescription, book.description);
  setInputValue(elements.bookCoverUrl, book.coverUrl);
  setInputValue(elements.bookAcquiredOn, book.acquiredOn);
  setInputValue(elements.bookAcquisitionSource, book.acquisitionMethod);
  elements.bookHoldingStatus.value = resourceHoldingStatus(book);
  setInputValue(elements.bookPurchaseChannel, book.purchaseChannel);
  setInputValue(elements.bookPurchaseAmount, book.purchaseAmount);
  setInputValue(elements.bookPurchaseCurrency, book.purchaseCurrency);
  setInputValue(elements.bookTags, joinedValues(book.tags));
  setInputValue(elements.bookNotes, book.notes);
  elements.bookFieldReview.hidden = true;
  elements.bookCandidateConfirmed.checked = false;
  clearResourceDuplicateReview('book');
  setText(elements.bookFormTitle, book.status === 'active' ? '编辑具体图书版本' : '查看归档图书');
  setText(
    elements.bookFormVersion,
    `v${book.version} · ${book.status === 'active' ? '馆藏中' : '已归档'}`,
  );
  setText(elements.bookSaveButton, book.status === 'active' ? '保存修改' : '已归档（只读）');
  setText(elements.bookArchiveButton, book.status === 'active' ? '归档' : '恢复馆藏');
  setText(
    elements.bookFormStatus,
    book.status === 'active'
      ? '修改使用乐观版本校验；同一 ISBN 允许保存多份。'
      : '归档档案只读；可以查看历史记录，恢复馆藏后才能修改或删除。',
  );
  updateResourceLibraryAvailability();
}

function renderResourceEmpty(container, title, description) {
  const empty = createElement('div', 'child-profile-empty child-profile-empty--compact');
  empty.append(createElement('strong', undefined, title));
  if (description) empty.append(createElement('span', undefined, description));
  container.append(empty);
}

function resourceMatchesSearch(resource, query, keys) {
  if (query.length === 0) return true;
  const haystack = keys
    .flatMap((key) => {
      const value = resource[key];
      return Array.isArray(value) ? value : [value];
    })
    .filter((value) => typeof value === 'string')
    .join(' ')
    .toLocaleLowerCase('zh-CN');
  return haystack.includes(query.toLocaleLowerCase('zh-CN'));
}

function renderToyList() {
  elements.toyList.replaceChildren();
  const query = elements.toyListSearch.value.trim();
  const holdingStatus = elements.toyListHoldingStatus.value;
  const visible = clientState.toys.filter(
    (toy) =>
      (holdingStatus === 'all' || resourceHoldingStatus(toy) === holdingStatus) &&
      resourceMatchesSearch(toy, query, ['name', 'brand', 'series', 'model', 'barcode', 'tags']),
  );
  setText(elements.toyListCount, `${visible.length} / ${clientState.toys.length} 个`);
  if (visible.length === 0) {
    renderResourceEmpty(
      elements.toyList,
      clientState.toys.length === 0 ? '还没有符合状态的玩具' : '没有匹配搜索的玩具',
      '可以手工录入，或先联网查找产品资料。',
    );
    return;
  }
  for (const toy of visible) {
    const card = createElement(
      'article',
      `resource-card${clientState.toyDetail?.toy.toyId === toy.toyId ? ' is-selected' : ''}`,
    );
    const info = createElement('div', 'resource-card__content');
    info.append(
      createElement('strong', undefined, toy.name),
      createElement(
        'span',
        undefined,
        [toy.brand, toy.model, toy.toyType]
          .filter((value) => typeof value === 'string' && value)
          .join(' · ') || '未填写品牌或型号',
      ),
      createElement(
        'small',
        undefined,
        `v${toy.version} · ${toy.status === 'active' ? '使用中' : '已归档'} · ${resourceHoldingStatusLabels[resourceHoldingStatus(toy)]}`,
      ),
    );
    const actions = createElement('div', 'resource-card__actions');
    const open = createElement('button', 'secondary-button', '打开详情');
    open.type = 'button';
    open.addEventListener('click', () => void loadToyDetail(toy.toyId, true));
    const edit = createElement(
      'button',
      'text-button',
      toy.status === 'active' ? '编辑档案' : '查看并恢复',
    );
    edit.type = 'button';
    edit.addEventListener('click', () => void loadToyDetail(toy.toyId, true, true));
    actions.append(open);
    if (
      clientState.toyPermissions?.[toy.status === 'active' ? 'canEdit' : 'canArchiveRestore'] ===
      true
    )
      actions.append(edit);
    card.append(info, actions);
    elements.toyList.append(card);
  }
}

function renderBookList() {
  elements.bookList.replaceChildren();
  const query = elements.bookListSearch.value.trim();
  const holdingStatus = elements.bookListHoldingStatus.value;
  const visible = clientState.books.filter(
    (book) =>
      (holdingStatus === 'all' || resourceHoldingStatus(book) === holdingStatus) &&
      resourceMatchesSearch(book, query, [
        'title',
        'subtitle',
        'authors',
        'publisher',
        'isbn10',
        'isbn13',
        'tags',
      ]),
  );
  setText(elements.bookListCount, `${visible.length} / ${clientState.books.length} 本`);
  if (visible.length === 0) {
    renderResourceEmpty(
      elements.bookList,
      clientState.books.length === 0 ? '还没有符合状态的图书' : '没有匹配搜索的图书',
      '可以手工录入，或按 ISBN / 书名联网查找具体版本。',
    );
    return;
  }
  for (const book of visible) {
    const card = createElement(
      'article',
      `resource-card${clientState.bookDetail?.book.bookId === book.bookId ? ' is-selected' : ''}`,
    );
    const info = createElement('div', 'resource-card__content');
    info.append(
      createElement('strong', undefined, book.title),
      createElement(
        'span',
        undefined,
        [joinedValues(book.authors), book.publisher, book.isbn13]
          .filter((value) => typeof value === 'string' && value)
          .join(' · ') || '未填写作者、出版社或 ISBN',
      ),
      createElement(
        'small',
        undefined,
        `v${book.version} · ${book.status === 'active' ? '馆藏中' : '已归档'} · ${resourceHoldingStatusLabels[resourceHoldingStatus(book)]}`,
      ),
    );
    const actions = createElement('div', 'resource-card__actions');
    const open = createElement('button', 'secondary-button', '打开详情');
    open.type = 'button';
    open.addEventListener('click', () => void loadBookDetail(book.bookId, true));
    const edit = createElement(
      'button',
      'text-button',
      book.status === 'active' ? '编辑档案' : '查看并恢复',
    );
    edit.type = 'button';
    edit.addEventListener('click', () => void loadBookDetail(book.bookId, true, true));
    actions.append(open);
    if (
      clientState.bookPermissions?.[book.status === 'active' ? 'canEdit' : 'canArchiveRestore'] ===
      true
    )
      actions.append(edit);
    card.append(info, actions);
    elements.bookList.append(card);
  }
}

function toyDetailFromPayload(payload) {
  if (
    !isRecord(payload) ||
    resourceIdentifier(payload.toy, 'toyId') === undefined ||
    resourceVersion(payload.toy) === undefined ||
    resourceStatus(payload.toy) === undefined ||
    !Array.isArray(payload.abilityLinks) ||
    !Array.isArray(payload.challenges) ||
    !Array.isArray(payload.playEvents) ||
    (payload.nextEventCursor !== undefined &&
      payload.nextEventCursor !== null &&
      typeof payload.nextEventCursor !== 'string')
  ) {
    return undefined;
  }
  return Object.freeze({
    toy: Object.freeze({
      ...payload.toy,
      ...(isRecord(payload.toy.toy) ? payload.toy.toy : {}),
    }),
    abilityLinks: Object.freeze(
      payload.abilityLinks.map((value) => flattenedNested(value, 'link')),
    ),
    challenges: Object.freeze(
      payload.challenges.map((value) => flattenedNested(value, 'challenge')),
    ),
    playEvents: Object.freeze(payload.playEvents.map((value) => flattenedNested(value, 'event'))),
    nextEventCursor: payload.nextEventCursor,
  });
}

function bookDetailFromPayload(payload) {
  if (
    !isRecord(payload) ||
    resourceIdentifier(payload.book, 'bookId') === undefined ||
    resourceVersion(payload.book) === undefined ||
    resourceStatus(payload.book) === undefined ||
    !Array.isArray(payload.goals) ||
    !Array.isArray(payload.readingEvents) ||
    (payload.nextEventCursor !== undefined &&
      payload.nextEventCursor !== null &&
      typeof payload.nextEventCursor !== 'string')
  ) {
    return undefined;
  }
  return Object.freeze({
    book: Object.freeze({
      ...payload.book,
      ...(isRecord(payload.book.book) ? payload.book.book : {}),
    }),
    goals: Object.freeze(payload.goals.map((value) => flattenedNested(value, 'goal'))),
    readingEvents: Object.freeze(
      payload.readingEvents.map((value) => flattenedNested(value, 'event')),
    ),
    nextEventCursor: payload.nextEventCursor,
  });
}

function resourceEventPageFromPayload(payload, kind) {
  const isToy = kind === 'toy';
  const collectionKey = isToy ? 'playEvents' : 'readingEvents';
  const parentKey = isToy ? 'toyId' : 'bookId';
  if (
    !isRecord(payload) ||
    !Array.isArray(payload[collectionKey]) ||
    payload[collectionKey].length > RESOURCE_LIST_LIMIT ||
    (payload.nextCursor !== undefined &&
      payload.nextCursor !== null &&
      (typeof payload.nextCursor !== 'string' ||
        payload.nextCursor.length === 0 ||
        payload.nextCursor.length > 512))
  ) {
    return undefined;
  }
  const events = payload[collectionKey].map((value) => flattenedNested(value, 'event'));
  if (
    events.some(
      (value) =>
        resourceIdentifier(value, 'eventId') === undefined ||
        resourceIdentifier(value, parentKey) === undefined ||
        resourceVersion(value) === undefined,
    )
  ) {
    return undefined;
  }
  return Object.freeze({
    events: Object.freeze(events),
    nextCursor: payload.nextCursor ?? null,
  });
}

function subrecordActions() {
  return createElement('div', 'resource-subrecord-card__actions');
}

function actionButton(label, className, handler) {
  const button = createElement('button', className, label);
  button.type = 'button';
  button.addEventListener('click', handler);
  return button;
}

function beginToyAbilityEdit(ability) {
  clientState.toyAbilityEditing = ability;
  elements.toyAbilityDomain.value = namedValue(ability, ['dimension', 'domain'], 'fine_motor');
  elements.toyAbilityMechanism.value = namedValue(ability, ['summary', 'mechanism']);
  elements.toyAbilitySourceType.value = namedValue(ability, ['sourceType'], 'general_web');
  elements.toyAbilitySourceUrl.value = Array.isArray(ability.sourceUrls)
    ? (ability.sourceUrls[0] ?? '')
    : '';
  setText(elements.toyAbilitySaveButton, '保存能力关联修改');
  elements.toyAbilityMechanism.focus();
}

function beginToyChallengeEdit(challenge) {
  clientState.toyChallengeEditing = challenge;
  elements.toyChallengeName.value = namedValue(challenge, ['title', 'name']);
  elements.toyChallengeCriteria.value = namedValue(challenge, ['successCriteria', 'criteria']);
  setText(elements.toyChallengeSaveButton, '保存挑战修改');
  elements.toyChallengeName.focus();
}

function beginToyEventEdit(playEvent) {
  clientState.toyEventEditing = playEvent;
  elements.toyEventDate.value = namedValue(playEvent, ['occurredOn', 'eventDate']);
  elements.toyEventChallenge.value = namedValue(playEvent, ['challengeId']);
  elements.toyEventStage.value = namedValue(playEvent, ['stage', 'observationStage'], 'introduced');
  elements.toyEventMode.value = namedValue(playEvent, ['playMode', 'mode'], 'guided');
  elements.toyEventNotes.value = namedValue(playEvent, ['notes']);
  setText(elements.toyEventSaveButton, '保存玩耍记录修改');
  elements.toyEventDate.focus();
}

function beginBookGoalEdit(goal) {
  clientState.bookGoalEditing = goal;
  elements.bookGoalType.value = namedValue(goal, ['type', 'goalType'], 'reading');
  elements.bookGoalName.value = namedValue(goal, ['title', 'name']);
  elements.bookGoalCriteria.value = namedValue(goal, ['successCriteria', 'criteria']);
  setText(elements.bookGoalSaveButton, '保存目标修改');
  elements.bookGoalName.focus();
}

function beginBookEventEdit(readingEvent) {
  clientState.bookEventEditing = readingEvent;
  elements.bookEventDate.value = namedValue(readingEvent, ['occurredOn', 'eventDate']);
  elements.bookEventMode.value = namedValue(readingEvent, ['readingMode', 'mode'], 'co_reading');
  elements.bookEventGoal.value = namedValue(readingEvent, ['goalId']);
  elements.bookEventStage.value = namedValue(
    readingEvent,
    ['observationStage', 'stage', 'participationStage'],
    'introduced',
  );
  const signals = Array.isArray(readingEvent.comprehensionSignals)
    ? readingEvent.comprehensionSignals
    : [];
  for (const input of bookSignalControls()) input.checked = signals.includes(input.value);
  elements.bookEventNotes.value = namedValue(readingEvent, ['notes']);
  setText(elements.bookEventSaveButton, '保存阅读记录修改');
  elements.bookEventDate.focus();
}

function resourceMutationButton(permission, label, className, handler) {
  const button = actionButton(label, className, handler);
  button.dataset.requiredPermission = permission;
  return button;
}

function renderToyDetail() {
  const detail = clientState.toyDetail;
  if (detail === null) {
    elements.toyDetail.hidden = true;
    return;
  }
  const mutable = detail.toy.status === 'active';
  elements.toyDetail.hidden = false;
  const selectedForAnalysis = sameChildResourceTarget(clientState.childResourceTarget, {
    kind: 'toy',
    resourceId: detail.toy.toyId,
    version: detail.toy.version,
  });
  setText(elements.toyAnalyzeButton, selectedForAnalysis ? '已选择为分析对象' : '让助手分析');
  setText(
    elements.toyDetailSummary,
    `${detail.toy.name} · ${detail.abilityLinks.length} 项能力关联 · ${detail.challenges.length} 个挑战 · ${detail.playEvents.length} 条玩耍记录`,
  );
  elements.toyAbilityList.replaceChildren();
  for (const ability of detail.abilityLinks) {
    const domain = namedValue(ability, ['dimension', 'domain']);
    const card = createElement('article', 'resource-subrecord-card');
    card.append(
      createElement('strong', undefined, toyAbilityLabels[domain] ?? domain ?? '能力关联'),
      createElement(
        'span',
        undefined,
        namedValue(ability, ['summary', 'mechanism'], '未填写玩法机制'),
      ),
      createElement(
        'small',
        undefined,
        `${toyEvidenceLabels[namedValue(ability, ['evidenceLevel'])] ?? (namedValue(ability, ['derivation'], 'user') === 'model_inference' || namedValue(ability, ['sourceType']) === 'model_inference' ? '模型推断' : namedValue(ability, ['sourceType'], '家长记录'))} · 可能支持练习`,
      ),
    );
    const sourceUrls = Array.isArray(ability.sourceUrls)
      ? ability.sourceUrls
          .map(safeExternalUrl)
          .filter((url) => url?.startsWith('https://') === true)
          .slice(0, 8)
      : [];
    if (sourceUrls.length > 0) {
      const sources = createElement('ul', 'catalog-source-list');
      sourceUrls.forEach((url, index) => {
        const link = createElement('a', undefined, `查看来源 ${index + 1}`);
        link.href = url;
        link.target = '_blank';
        link.rel = 'noreferrer noopener';
        const item = createElement('li');
        item.append(link);
        sources.append(item);
      });
      card.append(sources);
    }
    if (mutable) {
      const actions = subrecordActions();
      actions.append(
        resourceMutationButton('canEdit', '编辑', 'text-button', () =>
          beginToyAbilityEdit(ability),
        ),
        resourceMutationButton(
          'canDeleteAbilityLink',
          '删除',
          'text-button danger-text-button',
          () => void deleteToyNested('abilities', ability, 'abilityLinkId'),
        ),
      );
      card.append(actions);
    }
    elements.toyAbilityList.append(card);
  }
  if (detail.abilityLinks.length === 0) {
    renderResourceEmpty(
      elements.toyAbilityList,
      '尚未记录能力关联',
      '可以手工添加或从联网候选导入。',
    );
  }

  elements.toyChallengeList.replaceChildren();
  elements.toyEventChallenge.replaceChildren(createElement('option', undefined, '不关联挑战'));
  elements.toyEventChallenge.firstElementChild.value = '';
  for (const challenge of detail.challenges) {
    const id = namedValue(challenge, ['challengeId']);
    const status = namedValue(challenge, ['status'], 'active');
    const option = createElement('option', undefined, namedValue(challenge, ['title', 'name']));
    option.value = id;
    option.disabled = status === 'retired';
    elements.toyEventChallenge.append(option);
    const card = createElement('article', 'resource-subrecord-card');
    card.append(
      createElement('strong', undefined, namedValue(challenge, ['title', 'name'], '未命名挑战')),
      createElement(
        'span',
        undefined,
        namedValue(challenge, ['successCriteria', 'criteria'], '未填写成功标准'),
      ),
      createElement('small', undefined, status === 'retired' ? '已停用' : '使用中'),
    );
    const actions = subrecordActions();
    if (mutable && status === 'active') {
      actions.append(
        resourceMutationButton('canEdit', '编辑', 'text-button', () =>
          beginToyChallengeEdit(challenge),
        ),
        resourceMutationButton(
          'canRetireGoalOrChallenge',
          '停用',
          'text-button',
          () => void retireToyChallenge(challenge),
        ),
      );
    }
    if (mutable) {
      actions.append(
        resourceMutationButton(
          'canDelete',
          '删除',
          'text-button danger-text-button',
          () => void deleteToyNested('challenges', challenge, 'challengeId'),
        ),
      );
      card.append(actions);
    }
    elements.toyChallengeList.append(card);
  }
  if (detail.challenges.length === 0) {
    renderResourceEmpty(elements.toyChallengeList, '尚未创建挑战', '先定义一个可观察的挑战。');
  }

  elements.toyEventList.replaceChildren();
  for (const playEvent of detail.playEvents) {
    const stage = namedValue(playEvent, ['stage', 'observationStage']);
    const mode = namedValue(playEvent, ['playMode', 'mode']);
    const challengeId = namedValue(playEvent, ['challengeId']);
    const linkedChallenge = detail.challenges.find(
      (challenge) => namedValue(challenge, ['challengeId']) === challengeId,
    );
    const card = createElement('article', 'resource-timeline-item');
    card.append(
      createElement('time', 'resource-event-date', childResourceEventDateLabel(playEvent)),
      createElement('strong', undefined, toyStageLabels[stage] ?? stage ?? '阶段未填写'),
      createElement('span', undefined, toyModeLabels[mode] ?? (mode || '未填写玩法')),
    );
    if (challengeId.length > 0) {
      card.append(
        createElement(
          'span',
          undefined,
          linkedChallenge === undefined
            ? '关联挑战：未知或已删除'
            : `关联挑战：${namedValue(linkedChallenge, ['title', 'name'], '未命名挑战')}${namedValue(linkedChallenge, ['status']) === 'retired' ? '（已停用）' : ''}`,
        ),
      );
    }
    const notes = namedValue(playEvent, ['notes']);
    if (notes) card.append(createElement('small', undefined, notes));
    if (mutable) {
      const actions = subrecordActions();
      actions.append(
        resourceMutationButton('canEditEvent', '编辑', 'text-button', () =>
          beginToyEventEdit(playEvent),
        ),
        resourceMutationButton(
          'canDeleteEvent',
          '删除',
          'text-button danger-text-button',
          () => void deleteToyNested('play-events', playEvent, 'eventId'),
        ),
      );
      card.append(actions);
    }
    elements.toyEventList.append(card);
  }
  if (detail.playEvents.length === 0) {
    renderResourceEmpty(
      elements.toyEventList,
      '尚未记录玩耍事件',
      '每次记录都会保留为独立时间点。',
    );
  }
  if (detail.nextEventCursor !== null && detail.nextEventCursor !== undefined) {
    const actions = subrecordActions();
    const loadMoreButton = actionButton(
      '加载更早的玩耍记录',
      'secondary-button',
      () => void loadMoreResourceEvents('toy'),
    );
    loadMoreButton.dataset.resourceHistoryPaging = 'true';
    actions.append(loadMoreButton);
    elements.toyEventList.append(actions);
  }
  updateResourceLibraryAvailability();
}

function bookSignalControls() {
  return [
    elements.bookSignalRecognition,
    elements.bookSignalRecall,
    elements.bookSignalRetell,
    elements.bookSignalExplanation,
    elements.bookSignalApplication,
  ];
}

function renderBookDetail() {
  const detail = clientState.bookDetail;
  if (detail === null) {
    elements.bookDetail.hidden = true;
    return;
  }
  const mutable = detail.book.status === 'active';
  elements.bookDetail.hidden = false;
  const selectedForAnalysis = sameChildResourceTarget(clientState.childResourceTarget, {
    kind: 'book',
    resourceId: detail.book.bookId,
    version: detail.book.version,
  });
  setText(elements.bookAnalyzeButton, selectedForAnalysis ? '已选择为分析对象' : '让助手分析');
  setText(
    elements.bookDetailSummary,
    `${detail.book.title} · ${detail.goals.length} 个目标 · ${detail.readingEvents.length} 条阅读记录`,
  );
  elements.bookGoalList.replaceChildren();
  elements.bookEventGoal.replaceChildren(createElement('option', undefined, '不关联目标'));
  elements.bookEventGoal.firstElementChild.value = '';
  for (const goal of detail.goals) {
    const id = namedValue(goal, ['goalId']);
    const status = namedValue(goal, ['status'], 'active');
    const option = createElement('option', undefined, namedValue(goal, ['title', 'name']));
    option.value = id;
    option.disabled = status === 'retired';
    elements.bookEventGoal.append(option);
    const card = createElement('article', 'resource-subrecord-card');
    card.append(
      createElement('strong', undefined, namedValue(goal, ['title', 'name'], '未命名目标')),
      createElement(
        'span',
        undefined,
        namedValue(goal, ['successCriteria', 'criteria'], '未填写成功标准'),
      ),
      createElement(
        'small',
        undefined,
        `${namedValue(goal, ['type', 'goalType']) === 'comprehension' ? '理解目标' : '阅读目标'} · ${status === 'retired' ? '已停用' : '使用中'}`,
      ),
    );
    const actions = subrecordActions();
    if (mutable && status === 'active') {
      actions.append(
        resourceMutationButton('canEdit', '编辑', 'text-button', () => beginBookGoalEdit(goal)),
        resourceMutationButton(
          'canRetireGoalOrChallenge',
          '停用',
          'text-button',
          () => void retireBookGoal(goal),
        ),
      );
    }
    if (mutable) {
      actions.append(
        resourceMutationButton(
          'canDelete',
          '删除',
          'text-button danger-text-button',
          () => void deleteBookNested('goals', goal, 'goalId'),
        ),
      );
      card.append(actions);
    }
    elements.bookGoalList.append(card);
  }
  if (detail.goals.length === 0) {
    renderResourceEmpty(elements.bookGoalList, '尚未创建目标', '阅读记录也可以不关联目标。');
  }

  elements.bookEventList.replaceChildren();
  for (const readingEvent of detail.readingEvents) {
    const mode = namedValue(readingEvent, ['readingMode', 'mode']);
    const stage = namedValue(readingEvent, ['observationStage', 'stage']);
    const signals = Array.isArray(readingEvent.comprehensionSignals)
      ? readingEvent.comprehensionSignals.filter((value) => BOOK_COMPREHENSION_SIGNALS.has(value))
      : [];
    const goalId = namedValue(readingEvent, ['goalId']);
    const linkedGoal = detail.goals.find((goal) => namedValue(goal, ['goalId']) === goalId);
    const card = createElement('article', 'resource-timeline-item');
    card.append(
      createElement('time', 'resource-event-date', childResourceEventDateLabel(readingEvent)),
      createElement(
        'strong',
        undefined,
        `${bookModeLabels[mode] ?? (mode || '阅读方式未填写')} · ${toyStageLabels[stage] ?? (stage || '阶段未填写')}`,
      ),
      createElement(
        'span',
        undefined,
        signals.length > 0
          ? `观察到：${signals.map((signal) => comprehensionSignalLabels[signal]).join('、')}`
          : '本次未记录理解信号',
      ),
    );
    if (goalId.length > 0) {
      card.append(
        createElement(
          'span',
          undefined,
          linkedGoal === undefined
            ? '关联目标：未知或已删除'
            : `关联目标：${namedValue(linkedGoal, ['title', 'name'], '未命名目标')}${namedValue(linkedGoal, ['status']) === 'retired' ? '（已停用）' : ''}`,
        ),
      );
    }
    const notes = namedValue(readingEvent, ['notes']);
    if (notes) card.append(createElement('small', undefined, notes));
    if (mutable) {
      const actions = subrecordActions();
      actions.append(
        resourceMutationButton('canEditEvent', '编辑', 'text-button', () =>
          beginBookEventEdit(readingEvent),
        ),
        resourceMutationButton(
          'canDeleteEvent',
          '删除',
          'text-button danger-text-button',
          () => void deleteBookNested('reading-events', readingEvent, 'eventId'),
        ),
      );
      card.append(actions);
    }
    elements.bookEventList.append(card);
  }
  if (detail.readingEvents.length === 0) {
    renderResourceEmpty(
      elements.bookEventList,
      '尚未记录阅读事件',
      '阅读次数不会自动推导理解程度。',
    );
  }
  if (detail.nextEventCursor !== null && detail.nextEventCursor !== undefined) {
    const actions = subrecordActions();
    const loadMoreButton = actionButton(
      '加载更早的阅读记录',
      'secondary-button',
      () => void loadMoreResourceEvents('book'),
    );
    loadMoreButton.dataset.resourceHistoryPaging = 'true';
    actions.append(loadMoreButton);
    elements.bookEventList.append(actions);
  }
  updateResourceLibraryAvailability();
}

async function loadMoreResourceEvents(kind) {
  if (!clientState.authenticated) return;
  const isToy = kind === 'toy';
  const detail = isToy ? clientState.toyDetail : clientState.bookDetail;
  const cursor = detail?.nextEventCursor;
  const busyKey = isToy ? 'toyBusy' : 'bookBusy';
  if (detail === null || typeof cursor !== 'string' || clientState[busyKey]) return;
  const parentId = resourceIdentifier(detail[isToy ? 'toy' : 'book'], isToy ? 'toyId' : 'bookId');
  if (parentId === undefined) return;
  const generationKey = isToy ? 'toyRequestGeneration' : 'bookRequestGeneration';
  const generation = ++clientState[generationKey];
  clientState[busyKey] = true;
  elements.resourceLibraryPanel.setAttribute('aria-busy', 'true');
  updateResourceLibraryAvailability();
  try {
    const collection = isToy ? 'play-events' : 'reading-events';
    const query = new globalThis.URLSearchParams({
      cursor,
      limit: String(RESOURCE_LIST_LIMIT),
    });
    const payload = await requestJson(
      `/pilot/v1/${isToy ? 'toys' : 'books'}/${encodeURIComponent(parentId)}/${collection}?${query.toString()}`,
      { method: 'GET' },
    );
    if (!clientState.authenticated || generation !== clientState[generationKey]) return;
    const page = resourceEventPageFromPayload(payload, kind);
    if (
      page === undefined ||
      detail[isToy ? 'playEvents' : 'readingEvents'].length + page.events.length >
        RESOURCE_EVENT_MAX_ITEMS ||
      page.events.some(
        (event) =>
          resourceIdentifier(event, isToy ? 'toyId' : 'bookId') !== parentId ||
          detail[isToy ? 'playEvents' : 'readingEvents'].some(
            (existing) =>
              resourceIdentifier(existing, 'eventId') === resourceIdentifier(event, 'eventId'),
          ),
      )
    ) {
      throw new AlphaRequestError(500, 'invalid_response', '成长事件分页响应无效或重复。');
    }
    if (isToy) {
      clientState.toyDetail = Object.freeze({
        ...detail,
        playEvents: Object.freeze([...detail.playEvents, ...page.events]),
        nextEventCursor: page.nextCursor,
      });
      renderToyDetail();
    } else {
      clientState.bookDetail = Object.freeze({
        ...detail,
        readingEvents: Object.freeze([...detail.readingEvents, ...page.events]),
        nextEventCursor: page.nextCursor,
      });
      renderBookDetail();
    }
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState[generationKey]) return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) clearSession(true);
    showToast(normalized.publicMessage, true);
  } finally {
    if (generation === clientState[generationKey]) {
      clientState[busyKey] = false;
      elements.resourceLibraryPanel.setAttribute('aria-busy', 'false');
      updateResourceLibraryAvailability();
    }
  }
}

async function loadResourceCollection(kind, announce = false) {
  if (!clientState.authenticated) return;
  const isToy = kind === 'toy';
  if (isToy ? clientState.toyBusy : clientState.bookBusy) return;
  const generationKey = isToy ? 'toyRequestGeneration' : 'bookRequestGeneration';
  const busyKey = isToy ? 'toyBusy' : 'bookBusy';
  const generation = ++clientState[generationKey];
  clientState[busyKey] = true;
  elements.resourceLibraryPanel.setAttribute('aria-busy', 'true');
  setText(elements.resourceLibraryState, `正在读取${isToy ? '玩具' : '图书'}`);
  elements.resourceLibraryState.className = 'connection-state';
  updateResourceLibraryAvailability();
  try {
    const status = isToy ? elements.toyListStatus.value : elements.bookListStatus.value;
    const path = isToy ? '/pilot/v1/toys' : '/pilot/v1/books';
    const statuses = status === 'all' ? ['active', 'archived'] : [status];
    const maximumItems = isToy ? 256 : 512;
    const payloads = await Promise.all(
      statuses.map((itemStatus) =>
        loadAllResourceStatusPages(path, itemStatus, isToy ? 'toyId' : 'bookId', maximumItems),
      ),
    );
    if (!clientState.authenticated || generation !== clientState[generationKey]) return;
    if (payloads.some((items) => items === undefined)) {
      throw new AlphaRequestError(
        500,
        'invalid_response',
        `${isToy ? '玩具' : '图书'}列表响应无效。`,
      );
    }
    const items = payloads.flatMap((page) => page.items);
    if (
      items.length > maximumItems ||
      new Set(items.map((item) => resourceIdentifier(item, isToy ? 'toyId' : 'bookId'))).size !==
        items.length
    ) {
      throw new AlphaRequestError(
        500,
        'invalid_response',
        `${isToy ? '玩具' : '图书'}列表分页响应重复或超出容量。`,
      );
    }
    clientState[isToy ? 'toyPermissions' : 'bookPermissions'] = commonResourcePermissions(payloads);
    if (isToy) {
      clientState.toys = Object.freeze(items);
      renderToyList();
    } else {
      clientState.books = Object.freeze(items);
      renderBookList();
    }
    setText(elements.resourceLibraryState, '成长资源已载入');
    elements.resourceLibraryState.className = 'connection-state is-ready';
    if (announce) showToast(`${isToy ? '玩具' : '图书'}列表已重新载入。`);
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState[generationKey]) return;
    const normalized = normalizeError(error);
    if (normalized.status === 403) {
      clientState[isToy ? 'toyPermissions' : 'bookPermissions'] = null;
      updateResourceLibraryAvailability();
    }
    if (normalized.status === 401) {
      clearSession(true);
      showToast(normalized.publicMessage, true);
      return;
    }
    setText(elements.resourceLibraryState, `${isToy ? '玩具' : '图书'}读取失败`);
    elements.resourceLibraryState.className = 'connection-state is-error';
    const container = isToy ? elements.toyList : elements.bookList;
    container.replaceChildren();
    renderResourceEmpty(container, '无法读取数据', normalized.publicMessage);
    if (announce) showToast(normalized.publicMessage, true);
  } finally {
    if (generation === clientState[generationKey]) {
      clientState[busyKey] = false;
      elements.resourceLibraryPanel.setAttribute('aria-busy', 'false');
      updateResourceLibraryAvailability();
    }
  }
}

async function loadToyDetail(toyId, announce = false, edit = false) {
  if (!clientState.authenticated || clientState.toyBusy || !RESOURCE_ID_PATTERN.test(toyId)) {
    return false;
  }
  const generation = ++clientState.toyRequestGeneration;
  clientState.toyBusy = true;
  elements.resourceLibraryPanel.setAttribute('aria-busy', 'true');
  updateResourceLibraryAvailability();
  try {
    const payload = await requestJson(`/pilot/v1/toys/${encodeURIComponent(toyId)}`, {
      method: 'GET',
    });
    if (!clientState.authenticated || generation !== clientState.toyRequestGeneration) return false;
    const detail = toyDetailFromPayload(payload);
    if (detail === undefined || detail.toy.toyId !== toyId) {
      throw new AlphaRequestError(500, 'invalid_response', '玩具详情响应无效。');
    }
    clientState.toyPermissions = payload.permissions;
    clientState.toyDetail = detail;
    resetToySubrecordForms();
    renderToyDetail();
    renderToyList();
    if (edit) {
      fillToyEditor(detail.toy);
      selectResourceLibraryView('toy', 'import');
    } else {
      selectResourceLibraryView('toy', 'library');
    }
    if (announce) showToast(`已打开“${detail.toy.name}”的详情。`);
    return true;
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.toyRequestGeneration) return false;
    const normalized = normalizeError(error);
    if (normalized.status === 403) {
      clientState.toyPermissions = null;
      renderToyList();
    }
    if (normalized.status === 401) clearSession(true);
    showToast(normalized.publicMessage, true);
    return false;
  } finally {
    if (generation === clientState.toyRequestGeneration) {
      clientState.toyBusy = false;
      elements.resourceLibraryPanel.setAttribute('aria-busy', 'false');
      updateResourceLibraryAvailability();
    }
  }
}

async function loadBookDetail(bookId, announce = false, edit = false) {
  if (!clientState.authenticated || clientState.bookBusy || !RESOURCE_ID_PATTERN.test(bookId)) {
    return false;
  }
  const generation = ++clientState.bookRequestGeneration;
  clientState.bookBusy = true;
  elements.resourceLibraryPanel.setAttribute('aria-busy', 'true');
  updateResourceLibraryAvailability();
  try {
    const payload = await requestJson(`/pilot/v1/books/${encodeURIComponent(bookId)}`, {
      method: 'GET',
    });
    if (!clientState.authenticated || generation !== clientState.bookRequestGeneration)
      return false;
    const detail = bookDetailFromPayload(payload);
    if (detail === undefined || detail.book.bookId !== bookId) {
      throw new AlphaRequestError(500, 'invalid_response', '图书详情响应无效。');
    }
    clientState.bookPermissions = payload.permissions;
    clientState.bookDetail = detail;
    resetBookSubrecordForms();
    renderBookDetail();
    renderBookList();
    if (edit) {
      fillBookEditor(detail.book);
      selectResourceLibraryView('book', 'import');
    } else {
      selectResourceLibraryView('book', 'library');
    }
    if (announce) showToast(`已打开《${detail.book.title}》的详情。`);
    return true;
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.bookRequestGeneration)
      return false;
    const normalized = normalizeError(error);
    if (normalized.status === 403) {
      clientState.bookPermissions = null;
      renderBookList();
    }
    if (normalized.status === 401) clearSession(true);
    showToast(normalized.publicMessage, true);
    return false;
  } finally {
    if (generation === clientState.bookRequestGeneration) {
      clientState.bookBusy = false;
      elements.resourceLibraryPanel.setAttribute('aria-busy', 'false');
      updateResourceLibraryAvailability();
    }
  }
}

async function loadResourceLibrary(announce = false) {
  if (!clientState.authenticated) return;
  await Promise.all([
    loadResourceLibraryCapabilities(),
    loadResourceCollection(
      clientState.resourceLibraryActiveTab === 'books' ? 'book' : 'toy',
      announce,
    ),
  ]);
}

async function loadResourceLibraryCapabilities() {
  if (!clientState.authenticated) return;
  await Promise.all([loadCatalogLookupStatus(), loadResourcePhotoIntakeStatus()]);
}

function resourcePhotoElements(kind) {
  return kind === 'toy'
    ? Object.freeze({
        input: elements.toyPhotoInput,
        previews: elements.toyPhotoPreviews,
        disclosure: elements.toyPhotoDisclosure,
        analyze: elements.toyPhotoAnalyze,
        cancel: elements.toyPhotoCancel,
        status: elements.toyPhotoStatus,
        provider: elements.toyPhotoProvider,
        result: elements.toyPhotoResult,
        fields: elements.toyPhotoFields,
        apply: elements.toyPhotoApply,
        lookup: elements.toyPhotoLookup,
      })
    : Object.freeze({
        input: elements.bookPhotoInput,
        previews: elements.bookPhotoPreviews,
        disclosure: elements.bookPhotoDisclosure,
        analyze: elements.bookPhotoAnalyze,
        cancel: elements.bookPhotoCancel,
        status: elements.bookPhotoStatus,
        provider: elements.bookPhotoProvider,
        result: elements.bookPhotoResult,
        fields: elements.bookPhotoFields,
        apply: elements.bookPhotoApply,
        lookup: elements.bookPhotoLookup,
      });
}

function resourcePhotoStateKeys(kind) {
  return kind === 'toy'
    ? Object.freeze({
        files: 'toyPhotoFiles',
        objectUrls: 'toyPhotoObjectUrls',
        result: 'toyPhotoResult',
        generation: 'toyPhotoGeneration',
        abortController: 'toyPhotoAbortController',
      })
    : Object.freeze({
        files: 'bookPhotoFiles',
        objectUrls: 'bookPhotoObjectUrls',
        result: 'bookPhotoResult',
        generation: 'bookPhotoGeneration',
        abortController: 'bookPhotoAbortController',
      });
}

function resourcePhotoStatusFromPayload(value) {
  const status = isRecord(value?.status) ? value.status : value;
  if (
    !isRecord(status) ||
    status.capability !== 'resource_photo_understanding' ||
    typeof status.available !== 'boolean' ||
    typeof status.configured !== 'boolean' ||
    status.execution !== 'cloud' ||
    status.sourceLeavesDevice !== true ||
    status.requiresExplicitConsent !== true ||
    status.usage !== 'preview_only'
  ) {
    return undefined;
  }
  const maxImages = Number.isSafeInteger(status.maxImages)
    ? status.maxImages
    : RESOURCE_PHOTO_DEFAULT_MAX_IMAGES;
  const maxImageBytes = Number.isSafeInteger(status.maxImageBytes)
    ? status.maxImageBytes
    : RESOURCE_PHOTO_DEFAULT_MAX_IMAGE_BYTES;
  const maxTotalBytes = Number.isSafeInteger(status.maxTotalBytes)
    ? status.maxTotalBytes
    : RESOURCE_PHOTO_DEFAULT_MAX_TOTAL_BYTES;
  const supportedMimeTypes = Array.isArray(status.supportedMimeTypes)
    ? status.supportedMimeTypes.filter((mimeType) => RESOURCE_PHOTO_MIME_TYPES.has(mimeType))
    : [...RESOURCE_PHOTO_MIME_TYPES];
  if (
    maxImages < 1 ||
    maxImages > RESOURCE_PHOTO_DEFAULT_MAX_IMAGES ||
    maxImageBytes < 1 ||
    maxTotalBytes < maxImageBytes ||
    supportedMimeTypes.length === 0
  ) {
    return undefined;
  }
  return Object.freeze({
    available: status.available,
    configured: status.configured,
    providerId: stringValue(status.providerId),
    model: stringValue(status.model),
    region: stringValue(status.region),
    retention: stringValue(status.retention),
    maxImages,
    maxImageBytes,
    maxTotalBytes,
    supportedMimeTypes: Object.freeze(supportedMimeTypes),
    sourceLeavesDevice: status.sourceLeavesDevice,
  });
}

function renderResourcePhotoProviderStatus() {
  const status = clientState.resourcePhotoStatus;
  const label =
    status === undefined
      ? '视觉服务状态未知'
      : status.available
        ? `${status.model || '视觉模型'} 已就绪`
        : status.configured
          ? '已配置，待家庭数据批准'
          : '视觉服务未配置';
  setText(elements.toyPhotoProvider, label);
  setText(elements.bookPhotoProvider, label);
  if (status !== undefined && status.sourceLeavesDevice) {
    const detail = [status.model, status.region, status.retention].filter(Boolean).join(' · ');
    for (const [kind, element] of [
      ['toy', elements.toyPhotoStatus],
      ['book', elements.bookPhotoStatus],
    ]) {
      const keys = resourcePhotoStateKeys(kind);
      const files = clientState[keys.files];
      const idleSelection =
        files.length > 0 &&
        clientState[keys.result] === undefined &&
        clientState[keys.abortController] === undefined;
      if (idleSelection) {
        setText(
          element,
          status.available
            ? `已选择 ${files.length} 张照片；尚未上传，请阅读并勾选云端披露同意。`
            : status.configured
              ? `已在本页选择 ${files.length} 张照片，照片尚未上传；Qwen 尚未获准处理家庭数据。`
              : `已在本页选择 ${files.length} 张照片，照片尚未上传；请先配置并批准 Qwen。`,
        );
        continue;
      }
      if (element.textContent.includes('登录后') || element.textContent.includes('服务状态')) {
        setText(
          element,
          status.available
            ? `照片只会在点击识别并同意披露后发送${detail ? `；${detail}` : ''}。`
            : status.configured
              ? 'Qwen 已配置，但尚未批准用于家庭数据。请到“模型供应商”设置完成批准；当前仍可手工录入或联网查找。'
              : 'Qwen 照片识别尚未配置。请先到“模型供应商”设置保存并批准 Qwen；当前仍可手工录入或联网查找。',
        );
      }
    }
  }
}

async function loadResourcePhotoIntakeStatus() {
  if (!clientState.authenticated) return;
  const generation = ++clientState.resourcePhotoStatusGeneration;
  try {
    const payload = await requestJson('/pilot/v1/resource-photo-intake/status', { method: 'GET' });
    if (!clientState.authenticated || generation !== clientState.resourcePhotoStatusGeneration)
      return;
    const status = resourcePhotoStatusFromPayload(payload);
    if (status === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '照片识别服务状态响应无效。');
    }
    clientState.resourcePhotoStatus = status;
    renderResourcePhotoProviderStatus();
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState.resourcePhotoStatusGeneration)
      return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      return;
    }
    clientState.resourcePhotoStatus = undefined;
    renderResourcePhotoProviderStatus();
    setText(elements.toyPhotoStatus, `${normalized.publicMessage} 仍可手工录入玩具。`);
    setText(elements.bookPhotoStatus, `${normalized.publicMessage} 仍可手工录入图书。`);
  } finally {
    if (generation === clientState.resourcePhotoStatusGeneration)
      updateResourceLibraryAvailability();
  }
}

function resourcePhotoFieldDefinitions(kind) {
  return kind === 'toy'
    ? Object.freeze({
        name: Object.freeze({ label: '玩具名称', element: elements.toyName }),
        brand: Object.freeze({ label: '品牌', element: elements.toyBrand }),
        series: Object.freeze({ label: '系列', element: elements.toySeries }),
        model: Object.freeze({ label: '型号', element: elements.toyModel }),
        barcode: Object.freeze({ label: '条码', element: elements.toyBarcode }),
        manufacturer: Object.freeze({ label: '厂商', element: elements.toyManufacturer }),
      })
    : Object.freeze({
        title: Object.freeze({ label: '书名', element: elements.bookTitle }),
        subtitle: Object.freeze({ label: '副标题', element: elements.bookSubtitle }),
        authors: Object.freeze({ label: '作者', element: elements.bookAuthors }),
        publisher: Object.freeze({ label: '出版社', element: elements.bookPublisher }),
        isbn10: Object.freeze({ label: 'ISBN-10', element: elements.bookIsbn10 }),
        isbn13: Object.freeze({ label: 'ISBN-13', element: elements.bookIsbn13 }),
        series: Object.freeze({ label: '系列', element: elements.bookSeries }),
        volumeNumber: Object.freeze({ label: '册号', element: elements.bookVolume }),
      });
}

function resourcePhotoDisplayValue(value) {
  if (Array.isArray(value)) {
    const strings = value.filter((item) => typeof item === 'string').map((item) => item.trim());
    return strings.length > 0 && strings.every(Boolean) ? strings.join('，') : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (Number.isFinite(value)) return String(value);
  return undefined;
}

function resourcePhotoCandidateHasMatchingLookupAnchor(candidate, valueField, queryField) {
  if (!isRecord(candidate) || !isRecord(candidate.values) || !isRecord(candidate.lookupQuery)) {
    return false;
  }
  const value = resourcePhotoDisplayValue(candidate.values[valueField]);
  const queryValue = resourcePhotoDisplayValue(candidate.lookupQuery[queryField]);
  const evidence = isRecord(candidate.evidence) ? candidate.evidence[valueField] : undefined;
  return (
    value !== undefined &&
    queryValue !== undefined &&
    Array.isArray(evidence) &&
    evidence.length > 0 &&
    (value === queryValue || (valueField === 'name' && value.startsWith(queryValue)))
  );
}

function resourcePhotoCandidateHasLookupAnchor(kind, candidate) {
  if (kind === 'toy') {
    return (
      resourcePhotoCandidateHasMatchingLookupAnchor(candidate, 'name', 'name') ||
      resourcePhotoCandidateHasMatchingLookupAnchor(candidate, 'barcode', 'barcode')
    );
  }
  return (
    resourcePhotoCandidateHasMatchingLookupAnchor(candidate, 'title', 'title') ||
    resourcePhotoCandidateHasMatchingLookupAnchor(candidate, 'isbn13', 'isbn') ||
    resourcePhotoCandidateHasMatchingLookupAnchor(candidate, 'isbn10', 'isbn')
  );
}

function recommendedBookPhotoLookupProvider(candidate) {
  const title = resourcePhotoDisplayValue(candidate?.lookupQuery?.title);
  const hasGroundedTitle = resourcePhotoCandidateHasMatchingLookupAnchor(
    candidate,
    'title',
    'title',
  );
  const hasGroundedIsbn =
    resourcePhotoCandidateHasMatchingLookupAnchor(candidate, 'isbn13', 'isbn') ||
    resourcePhotoCandidateHasMatchingLookupAnchor(candidate, 'isbn10', 'isbn');
  return hasGroundedTitle &&
    !hasGroundedIsbn &&
    title !== undefined &&
    /\p{Script=Han}/u.test(title) &&
    providerStatus('qwen_web_book_enrichment')?.ready === true
    ? 'qwen_web_book_enrichment'
    : undefined;
}

function bookPhotoLookupProviderForCandidate(candidate) {
  const recommendation = recommendedBookPhotoLookupProvider(candidate);
  return recommendation !== undefined && !clientState.bookLookupProviderUserSelected
    ? recommendation
    : elements.bookLookupProviderSelect.value;
}

function renderBookPhotoLookupProviderChoice(candidate) {
  const provider = bookPhotoLookupProviderForCandidate(candidate);
  if (!resourcePhotoCandidateHasLookupAnchor('book', candidate)) {
    delete elements.bookPhotoLookup.dataset.catalogProvider;
    setText(elements.bookPhotoLookup, '使用该线索联网补全');
    setText(
      elements.bookPhotoLookupProviderHint,
      '识别出线索后会在这里显示本次查询服务；点击确认前不会联网。',
    );
    return provider;
  }
  const recommendation = recommendedBookPhotoLookupProvider(candidate);
  const recommended = recommendation === provider && !clientState.bookLookupProviderUserSelected;
  const ready = providerStatus(provider)?.ready === true;
  const label = catalogProviderLabel(provider);
  elements.bookPhotoLookup.dataset.catalogProvider = provider;
  setText(elements.bookPhotoLookup, `确认用 ${label} 查找`);
  setText(
    elements.bookPhotoLookupProviderHint,
    recommended
      ? `推荐并将在点击后使用：${label}（已就绪）。识别到中文书名且没有 ISBN；点击按钮才会联网，不会自动改用其他服务。`
      : `点击后将使用：${label}${ready ? '（已就绪）' : '（未就绪）'}。如需更换，请先在下方选择查询服务；系统不会自动联网或切换服务。`,
  );
  return provider;
}

function resourcePhotoResultFromPayload(payload, kind) {
  if (
    !isRecord(payload) ||
    payload.resourceKind !== kind ||
    !isRecord(payload.classification) ||
    !['toy', 'book', 'unknown'].includes(payload.classification.value) ||
    !Number.isFinite(payload.classification.confidence) ||
    payload.classification.confidence < 0 ||
    payload.classification.confidence > 1 ||
    typeof payload.insufficient !== 'boolean' ||
    !Array.isArray(payload.candidates) ||
    payload.candidates.length > 3 ||
    !isRecord(payload.metadata)
  ) {
    return undefined;
  }
  const definitions = resourcePhotoFieldDefinitions(kind);
  const candidates = [];
  for (const rawCandidate of payload.candidates) {
    if (
      !isRecord(rawCandidate) ||
      !isRecord(rawCandidate.data) ||
      !Array.isArray(rawCandidate.fieldEvidence)
    ) {
      return undefined;
    }
    const flattened =
      kind === 'toy'
        ? canonicalToyCandidate(rawCandidate.data)
        : canonicalBookCandidate(rawCandidate.data);
    const values = {};
    for (const field of Object.keys(definitions)) {
      const value = resourcePhotoDisplayValue(flattened[field]);
      if (value !== undefined) values[field] = value;
    }
    const evidence = {};
    for (const fieldEvidence of rawCandidate.fieldEvidence) {
      if (
        !isRecord(fieldEvidence) ||
        typeof fieldEvidence.field !== 'string' ||
        !Array.isArray(fieldEvidence.evidence)
      ) {
        continue;
      }
      const canonicalFields = Object.keys(definitions).filter((field) =>
        candidateFieldAliases(kind, field).includes(fieldEvidence.field),
      );
      if (canonicalFields.length === 0) continue;
      const accepted = fieldEvidence.evidence
        .filter(
          (item) =>
            isRecord(item) &&
            Number.isSafeInteger(item.sourceIndex) &&
            item.sourceIndex >= 0 &&
            item.sourceIndex < RESOURCE_PHOTO_DEFAULT_MAX_IMAGES &&
            ['visible_text', 'visual_inference'].includes(item.evidenceKind) &&
            Number.isFinite(item.confidence) &&
            item.confidence >= 0 &&
            item.confidence <= 1,
        )
        .map((item) =>
          Object.freeze({
            sourceIndex: item.sourceIndex,
            evidenceKind: item.evidenceKind,
            confidence: item.confidence,
            evidenceText: typeof item.evidenceText === 'string' ? item.evidenceText : null,
          }),
        );
      if (accepted.length > 0) {
        for (const canonicalField of canonicalFields) {
          evidence[canonicalField] = Object.freeze(accepted);
        }
      }
    }
    for (const field of Object.keys(values)) {
      if (evidence[field] === undefined) delete values[field];
    }
    const lookupQuery = isRecord(rawCandidate.lookupQuery)
      ? Object.freeze({ ...rawCandidate.lookupQuery })
      : Object.freeze({});
    candidates.push(
      Object.freeze({
        values: Object.freeze(values),
        evidence: Object.freeze(evidence),
        lookupQuery,
      }),
    );
  }
  const firstLookupCandidate = candidates.findIndex((candidate) =>
    resourcePhotoCandidateHasLookupAnchor(kind, candidate),
  );
  return Object.freeze({
    classification: Object.freeze({ ...payload.classification }),
    // Older provider responses could mark a title-only cover as insufficient merely
    // because no exact edition was visible. A grounded title/ISBN (or toy name/barcode)
    // is already sufficient for the separate catalog lookup step.
    insufficient: firstLookupCandidate < 0,
    candidates: Object.freeze(candidates),
    selectedIndex: Math.max(0, firstLookupCandidate),
    metadata: Object.freeze({ ...payload.metadata }),
  });
}

function resourcePhotoResultStatus(kind, result) {
  const wrongKind = ![kind, 'unknown'].includes(result.classification.value);
  if (wrongKind) {
    return `模型认为照片更像${kind === 'toy' ? '图书' : '玩具'}；未生成联网检索线索，请检查照片。`;
  }
  const lookupCandidates = result.candidates.filter((candidate) =>
    resourcePhotoCandidateHasLookupAnchor(kind, candidate),
  );
  if (lookupCandidates.length === 0) {
    return kind === 'book'
      ? '未从照片中读到可用于联网查找的书名或 ISBN；可裁剪到封面标题后重试，或直接手工输入书名进行联网查找。'
      : '未从照片中读到可用于联网查找的玩具名称或条码；可裁剪到名称或条码后重试，或直接手工输入玩具名称进行联网查找。';
  }
  if (result.classification.value === 'unknown') {
    return '模型未能确认资料类型；请检查照片后重试，当前手工表单未改变。';
  }
  const selected = result.candidates[result.selectedIndex] ?? lookupCandidates[0];
  const titleOnly =
    kind === 'book' &&
    resourcePhotoCandidateHasMatchingLookupAnchor(selected, 'title', 'title') &&
    !resourcePhotoCandidateHasMatchingLookupAnchor(selected, 'isbn13', 'isbn') &&
    !resourcePhotoCandidateHasMatchingLookupAnchor(selected, 'isbn10', 'isbn');
  if (titleOnly) {
    return `已识别 ${lookupCandidates.length} 组联网检索线索；可见书名足以联网查找，具体版次需由联网候选补全并确认。`;
  }
  return `已识别 ${lookupCandidates.length} 组联网检索线索，当前候选包含 ${Object.keys(selected.values).length} 个关键字段；请选对候选后联网补全。`;
}

function revokeResourcePhotoObjectUrls(kind) {
  const keys = resourcePhotoStateKeys(kind);
  for (const url of clientState[keys.objectUrls]) globalThis.URL.revokeObjectURL(url);
  clientState[keys.objectUrls] = Object.freeze([]);
}

function renderResourcePhotoPreviews(kind) {
  const controls = resourcePhotoElements(kind);
  const keys = resourcePhotoStateKeys(kind);
  revokeResourcePhotoObjectUrls(kind);
  controls.previews.replaceChildren();
  const urls = [];
  clientState[keys.files].forEach((file, index) => {
    const url = globalThis.URL.createObjectURL(file);
    urls.push(url);
    const item = createElement('div', 'resource-photo-preview');
    const image = createElement('img');
    image.src = url;
    image.alt = `${kind === 'toy' ? '玩具' : '图书'}待识别照片 ${index + 1}`;
    const remove = createElement('button', undefined, '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `移除照片 ${index + 1}`);
    remove.addEventListener('click', () => removeResourcePhoto(kind, index));
    item.append(image, createElement('small', undefined, `${index + 1}. ${file.name}`), remove);
    controls.previews.append(item);
  });
  clientState[keys.objectUrls] = Object.freeze(urls);
}

function clearResourcePhotoResult(kind) {
  const controls = resourcePhotoElements(kind);
  const keys = resourcePhotoStateKeys(kind);
  clientState[keys.result] = undefined;
  controls.result.hidden = true;
  controls.fields.replaceChildren();
}

function clearResourcePhotoIntake(kind, message) {
  const controls = resourcePhotoElements(kind);
  const keys = resourcePhotoStateKeys(kind);
  clientState[keys.abortController]?.abort();
  clientState[keys.abortController] = undefined;
  clientState[keys.generation] += 1;
  clientState[keys.files] = Object.freeze([]);
  controls.input.value = '';
  controls.disclosure.checked = false;
  revokeResourcePhotoObjectUrls(kind);
  controls.previews.replaceChildren();
  clearResourcePhotoResult(kind);
  if (message !== undefined) setText(controls.status, message);
  updateResourceLibraryAvailability();
}

function clearAllResourcePhotoIntake() {
  clearResourcePhotoIntake('toy');
  clearResourcePhotoIntake('book');
}

function cancelOrClearResourcePhotoIntake(kind) {
  const controls = resourcePhotoElements(kind);
  const keys = resourcePhotoStateKeys(kind);
  const controller = clientState[keys.abortController];
  if (controller !== undefined) {
    controller.abort();
    setText(controls.status, '正在取消照片识别；所选照片会保留以便重试…');
    return;
  }
  clearResourcePhotoIntake(kind, '照片和识别候选已清除；当前手工表单未改变。');
}

function removeResourcePhoto(kind, index) {
  const keys = resourcePhotoStateKeys(kind);
  const controls = resourcePhotoElements(kind);
  if (clientState[keys.abortController] !== undefined) return;
  const next = clientState[keys.files].filter((_, fileIndex) => fileIndex !== index);
  clientState[keys.files] = Object.freeze(next);
  controls.input.value = '';
  controls.disclosure.checked = false;
  clearResourcePhotoResult(kind);
  renderResourcePhotoPreviews(kind);
  setText(
    controls.status,
    next.length === 0
      ? '照片已清除；当前手工表单未改变。'
      : `已保留 ${next.length} 张照片，请重新确认云端披露。`,
  );
  updateResourceLibraryAvailability();
}

function updateResourcePhotoFiles(kind) {
  const controls = resourcePhotoElements(kind);
  const keys = resourcePhotoStateKeys(kind);
  const status = clientState.resourcePhotoStatus;
  const files = [...(controls.input.files ?? [])];
  const maxImages = status?.maxImages ?? RESOURCE_PHOTO_DEFAULT_MAX_IMAGES;
  const maxImageBytes = status?.maxImageBytes ?? RESOURCE_PHOTO_DEFAULT_MAX_IMAGE_BYTES;
  const maxTotalBytes = status?.maxTotalBytes ?? RESOURCE_PHOTO_DEFAULT_MAX_TOTAL_BYTES;
  const supported = new Set(status?.supportedMimeTypes ?? RESOURCE_PHOTO_MIME_TYPES);
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  if (
    files.length < 1 ||
    files.length > maxImages ||
    totalBytes > maxTotalBytes ||
    files.some((file) => !supported.has(file.type) || file.size < 1 || file.size > maxImageBytes)
  ) {
    clearResourcePhotoIntake(
      kind,
      `请选择 1～${maxImages} 张有效 JPEG / PNG；单张及总大小需符合服务限制。当前手工表单未改变。`,
    );
    return;
  }
  clientState[keys.files] = Object.freeze(files);
  controls.disclosure.checked = false;
  clearResourcePhotoResult(kind);
  renderResourcePhotoPreviews(kind);
  setText(
    controls.status,
    status?.available === true
      ? `已选择 ${files.length} 张照片；尚未上传，请阅读并勾选云端披露同意。`
      : `已在本页选择 ${files.length} 张照片，照片尚未上传；视觉服务状态确认后才可同意并识别。`,
  );
  updateResourceLibraryAvailability();
}

function resourcePhotoEvidenceLabel(item) {
  const kind = item.evidenceKind === 'visible_text' ? '可见文字' : '视觉推断';
  const confidence = item.confidence <= 1 ? item.confidence * 100 : item.confidence;
  const evidenceText =
    item.evidenceText === null
      ? ''
      : ` · 证据“${item.evidenceText.length > 80 ? `${item.evidenceText.slice(0, 77)}…` : item.evidenceText}”`;
  return `照片 ${item.sourceIndex + 1} · ${kind} · 置信 ${Math.round(confidence)}%${evidenceText}`;
}

function selectResourcePhotoCandidate(kind, index) {
  const keys = resourcePhotoStateKeys(kind);
  const result = clientState[keys.result];
  if (result === undefined || result.candidates[index] === undefined) return;
  clientState[keys.result] = Object.freeze({ ...result, selectedIndex: index });
  renderResourcePhotoResult(kind);
  updateResourceLibraryAvailability();
}

function renderResourcePhotoResult(kind) {
  const controls = resourcePhotoElements(kind);
  const keys = resourcePhotoStateKeys(kind);
  const result = clientState[keys.result];
  controls.fields.replaceChildren();
  if (result === undefined || result.candidates.length === 0) {
    controls.result.hidden = true;
    return;
  }
  const candidate = result.candidates[result.selectedIndex];
  const definitions = resourcePhotoFieldDefinitions(kind);
  if (result.candidates.length > 1) {
    const switcher = createElement('div', 'resource-photo-candidate-switcher');
    result.candidates.forEach((item, index) => {
      const identity = item.values[kind === 'toy' ? 'name' : 'title'];
      const button = createElement(
        'button',
        index === result.selectedIndex ? 'is-selected' : undefined,
        identity === undefined ? `候选 ${index + 1}` : `${index + 1}. ${identity}`,
      );
      button.type = 'button';
      button.setAttribute('aria-pressed', String(index === result.selectedIndex));
      button.addEventListener('click', () => selectResourcePhotoCandidate(kind, index));
      switcher.append(button);
    });
    controls.fields.append(switcher);
  }
  for (const [field, value] of Object.entries(candidate.values)) {
    const definition = definitions[field];
    if (definition === undefined) continue;
    const current = definition.element.value.trim();
    const difference =
      current.length === 0
        ? '当前为空，可应用'
        : current === value
          ? '与当前表单一致'
          : `当前表单：${current}`;
    const evidence = candidate.evidence[field] ?? [];
    const item = createElement('div', 'resource-photo-field');
    const fieldValue = createElement('div', 'resource-photo-field__value');
    fieldValue.append(
      createElement('span', undefined, value),
      createElement('span', 'resource-origin-badge resource-origin-badge--photo', '照片线索'),
    );
    item.append(
      createElement('strong', undefined, definition.label),
      fieldValue,
      createElement(
        'small',
        undefined,
        `${evidence.length > 0 ? evidence.map(resourcePhotoEvidenceLabel).join('；') : '模型未返回逐字段照片证据'} · ${difference}`,
      ),
    );
    controls.fields.append(item);
  }
  controls.result.hidden = false;
}

function resourcePhotoErrorMessage(error) {
  const messages = {
    resource_photo_authentication_failed: '照片识别凭据无效或没有调用权限。',
    resource_photo_rate_limited: '照片识别服务限流或额度不足，请稍后重试。',
    resource_photo_timeout: '云端视觉模型识别超时，请稍后重试。',
    resource_photo_cancelled: '照片识别已取消。',
    resource_photo_not_configured: '照片识别服务尚未配置好。',
    resource_photo_response_invalid: '云端视觉模型返回了无法采用的结构。',
    resource_photo_upstream_error: '云端视觉模型暂时不可用。',
    invalid_request: '照片格式、数量或大小不符合要求。',
  };
  return messages[error.code] ?? error.publicMessage;
}

async function handleResourcePhotoAnalyze(kind) {
  const controls = resourcePhotoElements(kind);
  const keys = resourcePhotoStateKeys(kind);
  const files = clientState[keys.files];
  if (
    !clientState.authenticated ||
    clientState[keys.abortController] !== undefined ||
    clientState.resourcePhotoStatus?.available !== true
  ) {
    return;
  }
  if (files.length < 1 || !controls.disclosure.checked) {
    showToast('请先选择照片并确认同意本次云端照片识别。', true);
    return;
  }
  clearResourcePhotoResult(kind);
  const generation = ++clientState[keys.generation];
  const sessionGeneration = clientState.sessionGeneration;
  const controller = new globalThis.AbortController();
  clientState[keys.abortController] = controller;
  setText(controls.status, '正在读取照片并等待云端视觉模型识别关键线索；可随时取消…');
  updateResourceLibraryAvailability();
  let sources = [];
  try {
    sources = await Promise.all(
      files.map(async (file) => ({ mimeType: file.type, dataBase64: await asqFileToBase64(file) })),
    );
    if (
      !clientState.authenticated ||
      generation !== clientState[keys.generation] ||
      sessionGeneration !== clientState.sessionGeneration
    ) {
      return;
    }
    const payload = await requestJson('/pilot/v1/resource-photo-intake:preview', {
      method: 'POST',
      headers: postHeaders(clientState.csrfToken, undefined),
      body: JSON.stringify({ kind, sources, cloudDisclosureConsent: true }),
      signal: controller.signal,
      timeoutMs: RESOURCE_PHOTO_REQUEST_TIMEOUT_MS,
    });
    if (
      !clientState.authenticated ||
      generation !== clientState[keys.generation] ||
      sessionGeneration !== clientState.sessionGeneration
    ) {
      return;
    }
    const result = resourcePhotoResultFromPayload(payload, kind);
    if (result === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '照片识别响应缺少必要字段。');
    }
    clientState[keys.result] = result;
    renderResourcePhotoResult(kind);
    setText(controls.status, resourcePhotoResultStatus(kind, result));
  } catch (error) {
    if (
      !clientState.authenticated ||
      generation !== clientState[keys.generation] ||
      sessionGeneration !== clientState.sessionGeneration
    ) {
      return;
    }
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      return;
    }
    const cancelled = controller.signal.aborted && normalized.code !== 'request_timeout';
    setText(
      controls.status,
      cancelled
        ? '照片识别已取消；照片与手工表单未改变。'
        : `${resourcePhotoErrorMessage(normalized)} 照片与手工表单仍保留，可重试或手工录入。`,
    );
    if (!cancelled) showToast(resourcePhotoErrorMessage(normalized), true);
  } finally {
    sources = [];
    if (generation === clientState[keys.generation]) {
      clientState[keys.abortController] = undefined;
      updateResourceLibraryAvailability();
    }
  }
}

function applyResourcePhotoCandidate(kind) {
  const controls = resourcePhotoElements(kind);
  const keys = resourcePhotoStateKeys(kind);
  const result = clientState[keys.result];
  if (result === undefined || result.candidates.length === 0) return;
  const candidate = result.candidates[result.selectedIndex];
  const definitions = resourcePhotoFieldDefinitions(kind);
  let applied = 0;
  let preserved = 0;
  for (const [field, value] of Object.entries(candidate.values)) {
    const element = definitions[field]?.element;
    if (element === undefined) continue;
    if (element.value.trim().length > 0) {
      preserved += 1;
      continue;
    }
    element.value = value;
    applied += 1;
  }
  renderResourcePhotoResult(kind);
  setText(
    controls.status,
    `已将 ${applied} 个照片关键线索填入空白字段${preserved > 0 ? `；保留 ${preserved} 个已有输入` : ''}。其他资料尚未补全，也未保存。`,
  );
  showToast(
    applied > 0 ? '仅填入了照片关键线索；可继续联网补全。' : '现有字段均已保留，未覆盖任何内容。',
  );
}

function applyResourcePhotoLookup(kind) {
  const keys = resourcePhotoStateKeys(kind);
  const result = clientState[keys.result];
  if (result === undefined || result.candidates.length === 0) return;
  const candidate = result.candidates[result.selectedIndex];
  if (!resourcePhotoCandidateHasLookupAnchor(kind, candidate)) {
    showToast(
      kind === 'toy'
        ? '识别结果没有足够的玩具联网查询线索。'
        : '识别结果没有足够的图书联网查询线索。',
      true,
    );
    return;
  }
  const disclosedBookProvider =
    kind === 'book' ? stringValue(elements.bookPhotoLookup.dataset.catalogProvider) : '';
  if (
    kind === 'book' &&
    (!BOOK_LOOKUP_PROVIDERS.has(disclosedBookProvider) ||
      providerStatus(disclosedBookProvider)?.ready !== true)
  ) {
    showToast('照片线索对应的图书查询服务未就绪；请在下方明确选择可用服务后重试。', true);
    return;
  }
  const query = candidate.lookupQuery;
  if (kind === 'toy') {
    elements.toyLookupName.value = stringValue(query.name).trim();
    elements.toyLookupBrand.value = stringValue(query.brand).trim();
    elements.toyLookupModel.value = stringValue(query.model).trim();
    elements.toyLookupBarcode.value = stringValue(query.barcode).trim();
    if (
      elements.toyLookupName.value.trim().length === 0 &&
      elements.toyLookupBarcode.value.trim().length === 0
    ) {
      showToast('识别结果没有足够的玩具联网查询线索。', true);
      return;
    }
    setText(
      elements.toyPhotoStatus,
      '已将当前照片线索填入联网查询条件；查找进度与结果请查看下方联网查询区域。',
    );
    showToast('已用照片线索填写玩具联网查询条件。');
    elements.toyLookupForm.requestSubmit();
    revealResourceCatalogLookup('toy');
    return;
  }
  elements.bookLookupIsbn.value = stringValue(query.isbn).trim();
  elements.bookLookupTitleInput.value = stringValue(query.title).trim();
  elements.bookLookupAuthor.value = stringValue(query.author).trim();
  elements.bookLookupPublisher.value = stringValue(query.publisher).trim();
  elements.bookLookupProviderSelect.value = disclosedBookProvider;
  if (
    elements.bookLookupIsbn.value.trim().length === 0 &&
    elements.bookLookupTitleInput.value.trim().length === 0
  ) {
    showToast('识别结果没有足够的图书联网查询线索。', true);
    return;
  }
  setText(
    elements.bookPhotoStatus,
    `已将当前照片线索填入联网查询条件，并按你的点击确认使用 ${catalogProviderLabel(disclosedBookProvider)}；查找进度与结果请查看下方联网查询区域。`,
  );
  showToast(`已确认通过 ${catalogProviderLabel(disclosedBookProvider)} 使用照片线索查找图书。`);
  elements.bookLookupForm.requestSubmit();
  revealResourceCatalogLookup('book');
}

function revealResourceCatalogLookup(kind) {
  const form = kind === 'toy' ? elements.toyLookupForm : elements.bookLookupForm;
  const catalogSection =
    typeof form.closest === 'function' ? form.closest('.catalog-lookup') : undefined;
  const target = catalogSection ?? form;
  if (typeof target.scrollIntoView !== 'function') return;
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function toyLookupQuery() {
  const name = optionalTrimmedValue(elements.toyLookupName.value);
  const brand = optionalTrimmedValue(elements.toyLookupBrand.value);
  const model = optionalTrimmedValue(elements.toyLookupModel.value);
  const barcode = optionalTrimmedValue(elements.toyLookupBarcode.value);
  return {
    ...(name === null ? {} : { name }),
    ...(brand === null ? {} : { brand }),
    ...(model === null ? {} : { model }),
    ...(barcode === null ? {} : { barcode }),
    locale: 'zh-CN',
    region: 'CN',
  };
}

function bookLookupQuery() {
  const isbn = optionalTrimmedValue(elements.bookLookupIsbn.value);
  const title = optionalTrimmedValue(elements.bookLookupTitleInput.value);
  const author = optionalTrimmedValue(elements.bookLookupAuthor.value);
  const publisher = optionalTrimmedValue(elements.bookLookupPublisher.value);
  return {
    ...(isbn === null ? {} : { isbn }),
    ...(title === null ? {} : { title }),
    ...(author === null ? {} : { author }),
    ...(publisher === null ? {} : { publisher }),
    locale: 'zh-CN',
  };
}

function renderBookLookupRetrySuggestion(provider, query) {
  if (
    provider === 'qwen_web_book_enrichment' ||
    query.isbn !== undefined ||
    typeof query.title !== 'string' ||
    !/\p{Script=Han}/u.test(query.title) ||
    providerStatus('qwen_web_book_enrichment')?.ready !== true
  ) {
    return false;
  }
  const button = createElement('button', 'secondary-button', '改用 Qwen 中文联网补全再查一次');
  button.type = 'button';
  button.disabled = clientState.bookBusy;
  button.addEventListener('click', () => {
    if (
      !clientState.authenticated ||
      clientState.bookBusy ||
      providerStatus('qwen_web_book_enrichment')?.ready !== true
    ) {
      showToast('Qwen 中文联网补全当前未就绪；没有发起新的查询。', true);
      return;
    }
    clientState.bookLookupProviderUserSelected = true;
    elements.bookLookupProviderSelect.value = 'qwen_web_book_enrichment';
    clearLookupCandidates('book', '已明确改用 Qwen 中文联网补全；等待重新查找。');
    renderCatalogProviderStatus();
    elements.bookLookupForm.requestSubmit();
  });
  elements.bookLookupCandidates.append(button);
  return true;
}

function catalogNoCandidatesMessage(kind, provider, query, qwenRetryAvailable) {
  const chineseOpenLibraryTitle =
    kind === 'book' &&
    provider === 'open_library_book_lookup' &&
    query.isbn === undefined &&
    typeof query.title === 'string' &&
    /\p{Script=Han}/u.test(query.title);
  return `${catalogProviderLabel(provider)} 没有找到候选；${chineseOpenLibraryTitle ? 'Open Library 对中文译名和具体版本的覆盖可能有限。' : ''}表单未改变，${qwenRetryAvailable ? '可点击下方按钮明确改用 Qwen 中文联网补全再查一次，也可' : '可'}补充 ISBN、调整查询或手工录入。`;
}

async function handleCatalogLookup(event, kind) {
  event.preventDefault();
  const isToy = kind === 'toy';
  const busyKey = isToy ? 'toyBusy' : 'bookBusy';
  if (!clientState.authenticated || clientState[busyKey]) return;
  const provider = isToy ? TOY_LOOKUP_PROVIDER : elements.bookLookupProviderSelect.value;
  if (
    (isToy && provider !== TOY_LOOKUP_PROVIDER) ||
    (!isToy && !BOOK_LOOKUP_PROVIDERS.has(provider))
  ) {
    showToast('请选择有效的联网查询服务。', true);
    return;
  }
  if (providerStatus(provider)?.ready !== true) {
    showToast('所选联网资料服务尚未就绪；请检查上方状态或继续手工录入。', true);
    return;
  }
  const query = isToy ? toyLookupQuery() : bookLookupQuery();
  const hasQuery = isToy
    ? query.name !== undefined || query.barcode !== undefined
    : query.isbn !== undefined || query.title !== undefined;
  if (!hasQuery) {
    showToast(
      isToy ? '请填写玩具名称或条码；品牌和型号可用于缩小范围。' : '请填写 ISBN 或书名。',
      true,
    );
    return;
  }
  if (
    isToy &&
    ((query.name !== undefined && utf8ByteLength(query.name) > 120) ||
      (query.brand !== undefined && utf8ByteLength(query.brand) > 120) ||
      (query.model !== undefined && utf8ByteLength(query.model) > 120) ||
      (query.barcode !== undefined && !validToyProductCode(query.barcode)))
  ) {
    showToast(
      '玩具名称、品牌和型号各最多 120 字节；条码需为 4–64 位字母、数字、_ 或 -，标准长度的纯数字 GTIN 还需通过校验位。',
      true,
    );
    return;
  }
  const catalogIsbn = isToy ? null : normalizedCatalogIsbn(query.isbn);
  if (
    !isToy &&
    ((query.isbn !== undefined && catalogIsbn === undefined) ||
      (query.title !== undefined && utf8ByteLength(query.title) > 300) ||
      (query.author !== undefined && utf8ByteLength(query.author) > 160) ||
      (query.publisher !== undefined && utf8ByteLength(query.publisher) > 200))
  ) {
    showToast('请检查 ISBN-10 / ISBN-13 格式与校验位，以及书名、作者和出版社的长度。', true);
    return;
  }
  if (!isToy && catalogIsbn !== null && catalogIsbn !== undefined) query.isbn = catalogIsbn;
  const qwenBook = !isToy && provider === 'qwen_web_book_enrichment';
  if (!qwenBook) clearLookupCandidates(kind);
  const generationKey = isToy ? 'toyLookupGeneration' : 'bookLookupGeneration';
  const controllerKey = isToy ? 'toyLookupAbortController' : 'bookLookupAbortController';
  const generation = ++clientState[generationKey];
  const controller = new globalThis.AbortController();
  clientState[controllerKey] = controller;
  clientState[busyKey] = true;
  const status = isToy ? elements.toyLookupStatus : elements.bookLookupStatus;
  try {
    setText(status, `正在通过 ${catalogProviderLabel(provider)} 查找；可随时取消…`);
    updateResourceLibraryAvailability();
    const payload = await requestJson(
      isToy ? '/pilot/v1/toy-catalog:lookup' : '/pilot/v1/book-catalog:lookup',
      {
        method: 'POST',
        headers: postHeaders(clientState.csrfToken, undefined),
        body: JSON.stringify({ provider, query }),
        signal: controller.signal,
        timeoutMs: CATALOG_LOOKUP_REQUEST_TIMEOUT_MS,
      },
    );
    if (!clientState.authenticated || generation !== clientState[generationKey]) return;
    const result = catalogCandidatesFromPayload(payload, kind);
    if (result === undefined || result.provider !== provider) {
      throw new AlphaRequestError(500, 'invalid_response', '联网资料候选响应无效。');
    }
    if (qwenBook) clearLookupCandidates(kind, undefined, { keepRequest: true });
    if (isToy) {
      clientState.toyLookupCandidates = result.candidates;
      clientState.toyLookupProviderDescriptor = result.descriptor;
      clientState.toyLookupProviderId = result.provider;
    } else {
      clientState.bookLookupCandidates = result.candidates;
      clientState.bookLookupProviderDescriptor = result.descriptor;
      clientState.bookLookupProviderId = result.provider;
    }
    renderLookupCandidates(kind);
    const qwenRetryAvailable =
      !isToy && result.candidates.length === 0
        ? renderBookLookupRetrySuggestion(provider, query)
        : false;
    const partialNotes = [];
    if (!isToy && result.hasDiscardedCandidates) partialNotes.push('部分候选未采用。');
    if (!isToy && result.candidates.some((candidate) => omittedBookFieldsMessage(candidate))) {
      partialNotes.push('部分字段未采用，详情见候选卡片。');
    }
    setText(
      status,
      result.candidates.length === 0
        ? catalogNoCandidatesMessage(kind, provider, query, qwenRetryAvailable)
        : `找到 ${result.candidates.length} 个联网资料候选。${partialNotes.join('')}请选择一项预填并核对网络来源；当前尚未保存。`,
    );
  } catch (error) {
    if (!clientState.authenticated || generation !== clientState[generationKey]) return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      return;
    }
    const publicMessage = catalogErrorMessage(normalized, kind);
    setText(
      status,
      controller.signal.aborted
        ? '联网查找已取消；当前手工表单未改变。'
        : normalized.code === 'request_timeout'
          ? publicMessage
          : `${publicMessage} 当前手工表单未改变，也没有创建半成品。`,
    );
    if (!controller.signal.aborted) showToast(publicMessage, true);
  } finally {
    if (generation === clientState[generationKey]) {
      clientState[controllerKey] = undefined;
      clientState[busyKey] = false;
      updateResourceLibraryAvailability();
    }
  }
}

async function handleGoogleBooksConfig(event) {
  event.preventDefault();
  if (!clientState.authenticated || !clientState.catalogLookupCanManage || clientState.bookBusy)
    return;
  let apiKey = elements.googleBooksApiKey.value;
  if (apiKey.trim().length < 8 || apiKey.length > PROVIDER_KEY_MAX_LENGTH) {
    showToast('请输入有效的 Google Books API Key。', true);
    return;
  }
  const sessionGeneration = clientState.sessionGeneration;
  const csrfToken = clientState.csrfToken;
  clientState.bookBusy = true;
  setText(elements.googleBooksConfigSaveButton, '正在保存…');
  updateResourceLibraryAvailability();
  try {
    await requestJson('/pilot/v1/admin/catalog-lookup/google-books', {
      method: 'PUT',
      headers: postHeaders(csrfToken, undefined),
      body: JSON.stringify({ apiKey, approvedForCatalogLookup: true }),
    });
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      csrfToken !== clientState.csrfToken
    )
      return;
    apiKey = '';
    elements.googleBooksApiKey.value = '';
    showToast('Google Books 查询凭据已加密保存。');
    await loadCatalogLookupStatus();
  } catch (error) {
    if (
      !clientState.authenticated ||
      sessionGeneration !== clientState.sessionGeneration ||
      csrfToken !== clientState.csrfToken
    )
      return;
    apiKey = '';
    elements.googleBooksApiKey.value = '';
    const normalized = normalizeError(error);
    if (normalized.status === 401) clearSession(true);
    showToast(catalogErrorMessage(normalized), true);
  } finally {
    apiKey = '';
    if (sessionGeneration === clientState.sessionGeneration) {
      elements.googleBooksApiKey.value = '';
      clientState.bookBusy = false;
      setText(elements.googleBooksConfigSaveButton, '保存并批准用于书目查询');
      updateResourceLibraryAvailability();
    }
  }
}

function normalizedIsbn(value, length) {
  const normalized = value.replaceAll('-', '').replaceAll(' ', '').toUpperCase();
  if (normalized.length === 0) return null;
  const pattern = length === 10 ? /^\d{9}[\dX]$/u : /^97[89]\d{10}$/u;
  if (normalized.length !== length || !pattern.test(normalized)) return undefined;
  return validIsbnChecksum(normalized) ? normalized : undefined;
}

function validIsbnChecksum(value) {
  if (/^\d{9}[\dX]$/u.test(value)) {
    const total = [...value].reduce(
      (sum, character, index) => sum + (character === 'X' ? 10 : Number(character)) * (10 - index),
      0,
    );
    return total % 11 === 0;
  }
  if (/^97[89]\d{10}$/u.test(value)) {
    const total = [...value].reduce(
      (sum, character, index) => sum + Number(character) * (index % 2 === 0 ? 1 : 3),
      0,
    );
    return total % 10 === 0;
  }
  return false;
}

function normalizedCatalogIsbn(value) {
  if (value === undefined) return null;
  const compact = value.replaceAll('-', '').replaceAll(' ', '').toUpperCase();
  if (compact.length === 10) return normalizedIsbn(compact, 10);
  if (compact.length === 13) return normalizedIsbn(compact, 13);
  return undefined;
}

function validToyProductCode(value) {
  if (!/^[A-Za-z0-9_-]{4,64}$/u.test(value)) return false;
  if (!/^\d+$/u.test(value) || ![8, 12, 13, 14].includes(value.length)) return true;
  const digits = [...value].map(Number);
  const checkDigit = digits.pop();
  if (checkDigit === undefined) return false;
  const weighted = digits.reduce((sum, digit, index) => {
    const distanceFromRight = digits.length - index;
    return sum + digit * (distanceFromRight % 2 === 1 ? 3 : 1);
  }, 0);
  return checkDigit === (10 - (weighted % 10)) % 10;
}

function optionalHttpsUrl(value) {
  const normalized = optionalTrimmedValue(value);
  if (normalized === null) return null;
  const url = safeExternalUrl(normalized);
  return url?.startsWith('https://') === true ? url : undefined;
}

function sourceValueComparable(value) {
  if (Array.isArray(value)) return JSON.stringify(value);
  if (isRecord(value)) return JSON.stringify(value);
  return value === null || value === undefined ? '' : String(value);
}

function candidateIdentifier(candidate) {
  return namedValue(candidate, ['candidateId', 'externalId', 'editionId', 'id']);
}

function catalogRetrievedAt(descriptor, candidate) {
  for (const value of [candidate?.retrievedAt, descriptor?.retrievedAt, descriptor?.queriedAt]) {
    if (typeof value === 'string' && Number.isFinite(Date.parse(value))) {
      return new Date(value).toISOString();
    }
  }
  return new Date().toISOString();
}

function canonicalToyCandidate(candidate) {
  const data = candidateData(candidate, 'toy');
  if (data === undefined) return {};
  return {
    name: valueFromCandidate(data, 'name', 'title') ?? null,
    brand: valueFromCandidate(data, 'brand') ?? null,
    series: valueFromCandidate(data, 'series') ?? null,
    model: valueFromCandidate(data, 'model') ?? null,
    barcode: valueFromCandidate(data, 'barcode') ?? null,
    manufacturer: valueFromCandidate(data, 'manufacturer') ?? null,
    toyType: Array.isArray(data.toyTypes)
      ? (data.toyTypes[0] ?? null)
      : (valueFromCandidate(data, 'toyType', 'type') ?? null),
    playDescription:
      valueFromCandidate(data, 'playDescription', 'playSummary', 'description') ?? null,
    material:
      valueFromCandidate(data, 'material', 'materialsSummary', 'materialSummary', 'materials') ??
      null,
    'recommendedAge.minimumMonths':
      valueFromCandidate(
        data,
        'recommendedAge.minimumMonths',
        'advertisedAge.minMonths',
        'recommendedAgeMonths.min',
        'recommendedAge.minMonths',
        'ageRange.minimumMonths',
        'minimumAgeMonths',
      ) ?? null,
    'recommendedAge.maximumMonths':
      valueFromCandidate(
        data,
        'recommendedAge.maximumMonths',
        'advertisedAge.maxMonths',
        'recommendedAgeMonths.max',
        'recommendedAge.maxMonths',
        'ageRange.maximumMonths',
        'maximumAgeMonths',
      ) ?? null,
    safetyNotes: valueFromCandidate(data, 'safetyNotes', 'safetyNotice', 'safety') ?? null,
    imageUrl: valueFromCandidate(data, 'imageUrl') ?? null,
  };
}

function canonicalBookCandidate(candidate) {
  const data = candidateData(candidate, 'book');
  if (data === undefined) return {};
  return {
    title: valueFromCandidate(data, 'title', 'name') ?? null,
    subtitle: valueFromCandidate(data, 'subtitle') ?? null,
    authors: valueFromCandidate(data, 'authors') ?? [],
    translators: valueFromCandidate(data, 'translators') ?? [],
    illustrators: valueFromCandidate(data, 'illustrators') ?? [],
    publisher: Array.isArray(data.publishers)
      ? (data.publishers[0] ?? null)
      : (valueFromCandidate(data, 'publisher') ?? null),
    publishedOn:
      typeof valueFromCandidate(data, 'publishedOn', 'publishedDate') === 'string' &&
      validOptionalPublicationDate(valueFromCandidate(data, 'publishedOn', 'publishedDate'))
        ? valueFromCandidate(data, 'publishedOn', 'publishedDate')
        : null,
    edition: valueFromCandidate(data, 'edition', 'editionStatement') ?? null,
    binding: valueFromCandidate(data, 'binding') ?? null,
    pageCount: valueFromCandidate(data, 'pageCount') ?? null,
    language: Array.isArray(data.languages)
      ? (data.languages[0] ?? null)
      : (valueFromCandidate(data, 'language') ?? null),
    isbn10: valueFromCandidate(data, 'isbn10') ?? null,
    isbn13: valueFromCandidate(data, 'isbn13', 'isbn') ?? null,
    series: valueFromCandidate(data, 'series') ?? null,
    volumeNumber: valueFromCandidate(data, 'volumeNumber', 'volume') ?? null,
    subjects: valueFromCandidate(data, 'subjects', 'topics') ?? [],
    bookType: valueFromCandidate(data, 'bookType', 'type') ?? null,
    'recommendedAge.minimumMonths':
      valueFromCandidate(
        data,
        'recommendedAge.minimumMonths',
        'audienceAge.minMonths',
        'recommendedAgeMonths.min',
        'ageRange.minimumMonths',
      ) ?? null,
    'recommendedAge.maximumMonths':
      valueFromCandidate(
        data,
        'recommendedAge.maximumMonths',
        'audienceAge.maxMonths',
        'recommendedAgeMonths.max',
        'ageRange.maximumMonths',
      ) ?? null,
    description: valueFromCandidate(data, 'description', 'summary') ?? null,
    coverUrl: valueFromCandidate(data, 'coverUrl', 'imageUrl') ?? null,
  };
}

function flattenedResourceFields(value) {
  const result = {};
  for (const [key, fieldValue] of Object.entries(value)) {
    if (key === 'recommendedAge' && isRecord(fieldValue)) {
      result['recommendedAge.minimumMonths'] = fieldValue.minimumMonths ?? null;
      result['recommendedAge.maximumMonths'] = fieldValue.maximumMonths ?? null;
    } else if (!['catalogSource', 'fieldSources'].includes(key)) {
      result[key] = fieldValue;
    }
  }
  return result;
}

function candidateFieldAliases(kind, field) {
  const aliases = {
    toy: {
      toyType: ['toyType', 'toyTypes'],
      playDescription: ['playDescription', 'playSummary'],
      material: ['material', 'materialsSummary'],
      'recommendedAge.minimumMonths': [
        'recommendedAge.minimumMonths',
        'advertisedAge',
        'advertisedAge.label',
        'advertisedAge.minMonths',
        'recommendedAgeMonths.min',
        'recommendedAge.minMonths',
        'ageRange.minimumMonths',
        'minimumAgeMonths',
      ],
      'recommendedAge.maximumMonths': [
        'recommendedAge.maximumMonths',
        'advertisedAge',
        'advertisedAge.label',
        'advertisedAge.maxMonths',
        'recommendedAgeMonths.max',
        'recommendedAge.maxMonths',
        'ageRange.maximumMonths',
        'maximumAgeMonths',
      ],
      safetyNotes: ['safetyNotes', 'safetyNotice'],
    },
    book: {
      publisher: ['publisher', 'publishers'],
      publishedOn: ['publishedOn', 'publishedDate'],
      edition: ['edition', 'editionStatement'],
      language: ['language', 'languages'],
      volumeNumber: ['volumeNumber', 'volume'],
      'recommendedAge.minimumMonths': [
        'recommendedAge.minimumMonths',
        'audienceAge',
        'audienceAge.label',
        'audienceAge.minMonths',
        'recommendedAgeMonths.min',
        'ageRange.minimumMonths',
      ],
      'recommendedAge.maximumMonths': [
        'recommendedAge.maximumMonths',
        'audienceAge',
        'audienceAge.label',
        'audienceAge.maxMonths',
        'recommendedAgeMonths.max',
        'ageRange.maximumMonths',
      ],
      description: ['description', 'summary'],
    },
  };
  return aliases[kind]?.[field] ?? [field];
}

function sourceUrlForField(kind, candidate, field) {
  const aliases = candidateFieldAliases(kind, field);
  const match = candidateFieldSources(candidate).find((item) =>
    aliases.includes(namedValue(item, ['field', 'path'])),
  );
  const direct = safeExternalUrl(match?.sourceUrl ?? match?.url);
  if (direct?.startsWith('https://') === true) return direct;
  const provenanceUrl = sourceUrlsForIds(candidate, match?.sourceIds)[0];
  if (provenanceUrl !== undefined) return provenanceUrl;
  return null;
}

function buildFieldSources(kind, payload) {
  const isToy = kind === 'toy';
  const candidate = isToy ? clientState.toySelectedCandidate : clientState.bookSelectedCandidate;
  const editing = isToy ? clientState.toyEditing : clientState.bookEditing;
  const providerId = isToy ? clientState.toyLookupProviderId : clientState.bookLookupProviderId;
  const candidateValues =
    candidate === undefined
      ? {}
      : isToy
        ? canonicalToyCandidate(candidate)
        : canonicalBookCandidate(candidate);
  const previousSources = Array.isArray(editing?.fieldSources) ? editing.fieldSources : [];
  const fields = flattenedResourceFields(payload);
  const previousFields = editing === null ? {} : flattenedResourceFields(editing);
  return Object.entries(fields)
    .filter(([, value]) => {
      if (value === null) return false;
      if (Array.isArray(value)) return value.length > 0;
      return value !== '';
    })
    .map(([field, value]) => {
      const previousValue = previousFields[field];
      const unchanged = sourceValueComparable(previousValue) === sourceValueComparable(value);
      const adoptedBookField =
        !unchanged && clientState.bookCandidatePrefill?.adoptedFields.includes(field) === true;
      const candidateMatches =
        (isToy || adoptedBookField) &&
        candidate !== undefined &&
        sourceValueComparable(candidateValues[field]) === sourceValueComparable(value);
      const candidateSourceUrl =
        candidateMatches && candidate !== undefined
          ? sourceUrlForField(kind, candidate, field)
          : null;
      if (candidateMatches && providerId !== undefined && candidateSourceUrl !== null) {
        return {
          field,
          origin: 'catalog',
          providerId,
          sourceUrl: candidateSourceUrl,
        };
      }
      const previous = previousSources.find((source) => isRecord(source) && source.field === field);
      if (previous !== undefined && unchanged && ['user', 'catalog'].includes(previous.origin)) {
        return {
          field,
          origin: previous.origin,
          providerId: typeof previous.providerId === 'string' ? previous.providerId : null,
          sourceUrl:
            safeExternalUrl(previous.sourceUrl)?.startsWith('https://') === true
              ? safeExternalUrl(previous.sourceUrl)
              : null,
        };
      }
      return { field, origin: 'user', providerId: null, sourceUrl: null };
    });
}

function catalogSourceForForm(kind, payload) {
  const isToy = kind === 'toy';
  const candidate = isToy ? clientState.toySelectedCandidate : clientState.bookSelectedCandidate;
  const editing = isToy ? clientState.toyEditing : clientState.bookEditing;
  const providerId = isToy ? clientState.toyLookupProviderId : clientState.bookLookupProviderId;
  const descriptor = isToy
    ? clientState.toyLookupProviderDescriptor
    : clientState.bookLookupProviderDescriptor;
  if (candidate === undefined || providerId === undefined) return editing?.catalogSource ?? null;
  const candidateId = candidateIdentifier(candidate);
  if (candidateId.length === 0) return editing?.catalogSource ?? null;
  if (editing !== null) {
    const candidateValues = isToy
      ? canonicalToyCandidate(candidate)
      : canonicalBookCandidate(candidate);
    const savedValues = flattenedResourceFields(payload);
    const previousValues = flattenedResourceFields(editing);
    const identityFields = isToy
      ? ['name', 'brand', 'model', 'barcode', 'manufacturer']
      : ['title', 'authors', 'publisher', 'isbn10', 'isbn13', 'edition'];
    const isMeaningfulIdentityValue = (value) =>
      value !== null &&
      value !== undefined &&
      value !== '' &&
      (!Array.isArray(value) || value.length > 0);
    const conflictsWithCandidateIdentity = identityFields.some(
      (field) =>
        isMeaningfulIdentityValue(candidateValues[field]) &&
        isMeaningfulIdentityValue(savedValues[field]) &&
        sourceValueComparable(savedValues[field]) !== sourceValueComparable(candidateValues[field]),
    );
    const adoptedCandidateIdentity = identityFields.some((field) => {
      const candidateValue = candidateValues[field];
      if (!isMeaningfulIdentityValue(candidateValue)) return false;
      return (
        (isToy || clientState.bookCandidatePrefill?.adoptedFields.includes(field) === true) &&
        sourceValueComparable(savedValues[field]) === sourceValueComparable(candidateValue) &&
        sourceValueComparable(previousValues[field]) !== sourceValueComparable(savedValues[field])
      );
    });
    if (conflictsWithCandidateIdentity || !adoptedCandidateIdentity) {
      return editing.catalogSource ?? null;
    }
  }
  return {
    providerId,
    candidateId,
    retrievedAt: catalogRetrievedAt(descriptor, candidate),
  };
}

function canonicalPurchaseAmount(value) {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const match = /^(0|[1-9]\d{0,11})(?:\.(\d{1,4}))?$/u.exec(trimmed);
  if (match === null) return undefined;
  const fraction = match[2]?.replace(/0+$/u, '') ?? '';
  return fraction.length === 0 ? match[1] : `${match[1]}.${fraction}`;
}

function resourceHoldingFieldsForForm(kind) {
  const isToy = kind === 'toy';
  const holdingStatus = (isToy ? elements.toyHoldingStatus : elements.bookHoldingStatus).value;
  const purchaseChannel = optionalTrimmedValue(
    (isToy ? elements.toyPurchaseChannel : elements.bookPurchaseChannel).value,
  );
  const purchaseAmount = canonicalPurchaseAmount(
    (isToy ? elements.toyPurchaseAmount : elements.bookPurchaseAmount).value,
  );
  const purchaseCurrencyValue = optionalTrimmedValue(
    (isToy ? elements.toyPurchaseCurrency : elements.bookPurchaseCurrency).value,
  );
  const purchaseCurrency =
    purchaseCurrencyValue === null ? null : purchaseCurrencyValue.toUpperCase();
  if (
    !['held', 'sold', 'gifted'].includes(holdingStatus) ||
    !validOptionalResourceText(purchaseChannel, 120) ||
    purchaseAmount === undefined ||
    (purchaseCurrency !== null && !/^[A-Z]{3}$/u.test(purchaseCurrency)) ||
    (purchaseAmount === null) !== (purchaseCurrency === null)
  ) {
    return undefined;
  }
  return Object.freeze({ holdingStatus, purchaseChannel, purchaseAmount, purchaseCurrency });
}

function toyFormValue() {
  const name = elements.toyName.value.trim();
  const minimumMonths = optionalIntegerValue(elements.toyAgeMin.value);
  const maximumMonths = optionalIntegerValue(elements.toyAgeMax.value);
  const imageUrl = optionalHttpsUrl(elements.toyImageUrl.value);
  const brand = optionalTrimmedValue(elements.toyBrand.value);
  const series = optionalTrimmedValue(elements.toySeries.value);
  const model = optionalTrimmedValue(elements.toyModel.value);
  const barcode = optionalTrimmedValue(elements.toyBarcode.value);
  const manufacturer = optionalTrimmedValue(elements.toyManufacturer.value);
  const toyType = optionalTrimmedValue(elements.toyType.value);
  const playDescription = optionalTrimmedValue(elements.toyPlaySummary.value);
  const material = optionalTrimmedValue(elements.toyMaterialSummary.value);
  const safetyNotes = optionalTrimmedValue(elements.toySafetyNotes.value);
  const acquiredOn = optionalTrimmedValue(elements.toyAcquiredOn.value);
  const acquisitionMethod = optionalTrimmedValue(elements.toyAcquisitionSource.value);
  const tags = commaSeparatedValues(elements.toyTags.value);
  const notes = optionalTrimmedValue(elements.toyNotes.value);
  const holdingFields = resourceHoldingFieldsForForm('toy');
  if (
    name.length < 1 ||
    utf8ByteLength(name) > 200 ||
    !validOptionalResourceText(brand, 120) ||
    !validOptionalResourceText(series, 120) ||
    !validOptionalResourceText(model, 120) ||
    (barcode !== null &&
      (barcode.length < 4 || barcode.length > 64 || !/^[0-9A-Za-z_-]+$/u.test(barcode))) ||
    !validOptionalResourceText(manufacturer, 160) ||
    !validOptionalResourceText(toyType, 100) ||
    !validOptionalResourceText(playDescription, 2_000) ||
    !validOptionalResourceText(material, 500) ||
    !validOptionalResourceText(safetyNotes, 2_000) ||
    !validOptionalResourceDate(acquiredOn) ||
    !validOptionalResourceText(acquisitionMethod, 120) ||
    !validResourceTextList(tags, 20, 60) ||
    !validOptionalResourceText(notes, 2_000) ||
    minimumMonths === undefined ||
    maximumMonths === undefined ||
    (minimumMonths !== null && (minimumMonths < 0 || minimumMonths > 216)) ||
    (maximumMonths !== null && (maximumMonths < 0 || maximumMonths > 216)) ||
    (minimumMonths !== null && maximumMonths !== null && minimumMonths > maximumMonths) ||
    imageUrl === undefined ||
    holdingFields === undefined
  ) {
    return undefined;
  }
  const toy = {
    name,
    brand,
    series,
    model,
    barcode,
    manufacturer,
    toyType,
    playDescription,
    material,
    recommendedAge: { minimumMonths, maximumMonths },
    safetyNotes,
    acquiredOn,
    acquisitionMethod,
    tags,
    notes,
    imageUrl,
    catalogSource: null,
    fieldSources: [],
    ...holdingFields,
  };
  toy.catalogSource = catalogSourceForForm('toy', toy);
  toy.fieldSources = buildFieldSources('toy', toy);
  return toy;
}

function bookFormValue() {
  const title = elements.bookTitle.value.trim();
  const isbn10 = normalizedIsbn(elements.bookIsbn10.value, 10);
  const isbn13 = normalizedIsbn(elements.bookIsbn13.value, 13);
  const minimumMonths = optionalIntegerValue(elements.bookAgeMin.value);
  const maximumMonths = optionalIntegerValue(elements.bookAgeMax.value);
  const pageCount = optionalIntegerValue(elements.bookPageCount.value);
  const coverUrl = optionalHttpsUrl(elements.bookCoverUrl.value);
  const language = elements.bookLanguage.value.trim();
  const subtitle = optionalTrimmedValue(elements.bookSubtitle.value);
  const authors = commaSeparatedValues(elements.bookAuthors.value);
  const translators = commaSeparatedValues(elements.bookTranslators.value);
  const illustrators = commaSeparatedValues(elements.bookIllustrators.value);
  const publisher = optionalTrimmedValue(elements.bookPublisher.value);
  const publishedOn = optionalTrimmedValue(elements.bookPublishedOn.value);
  const edition = optionalTrimmedValue(elements.bookEdition.value);
  const binding = optionalTrimmedValue(elements.bookBinding.value);
  const series = optionalTrimmedValue(elements.bookSeries.value);
  const volumeNumber = optionalTrimmedValue(elements.bookVolume.value);
  const subjects = commaSeparatedValues(elements.bookSubjects.value);
  const bookType = optionalTrimmedValue(elements.bookType.value);
  const description = optionalTrimmedValue(elements.bookDescription.value);
  const acquiredOn = optionalTrimmedValue(elements.bookAcquiredOn.value);
  const acquisitionMethod = optionalTrimmedValue(elements.bookAcquisitionSource.value);
  const tags = commaSeparatedValues(elements.bookTags.value);
  const notes = optionalTrimmedValue(elements.bookNotes.value);
  const holdingFields = resourceHoldingFieldsForForm('book');
  if (
    title.length < 1 ||
    utf8ByteLength(title) > 300 ||
    !validOptionalResourceText(subtitle, 300) ||
    !validResourceTextList(authors, 24, 160) ||
    !validResourceTextList(translators, 24, 160) ||
    !validResourceTextList(illustrators, 24, 160) ||
    !validOptionalResourceText(publisher, 200) ||
    !validOptionalPublicationDate(publishedOn) ||
    !validOptionalResourceText(edition, 120) ||
    !validOptionalResourceText(binding, 80) ||
    !validOptionalResourceText(series, 200) ||
    !validOptionalResourceText(volumeNumber, 80) ||
    !validResourceTextList(subjects, 32, 100) ||
    !validOptionalResourceText(bookType, 100) ||
    !validOptionalResourceText(description, 4_000) ||
    !validOptionalResourceDate(acquiredOn) ||
    !validOptionalResourceText(acquisitionMethod, 120) ||
    !validResourceTextList(tags, 20, 60) ||
    !validOptionalResourceText(notes, 2_000) ||
    isbn10 === undefined ||
    isbn13 === undefined ||
    minimumMonths === undefined ||
    maximumMonths === undefined ||
    pageCount === undefined ||
    utf8ByteLength(language) < 2 ||
    utf8ByteLength(language) > 35 ||
    (pageCount !== null && (pageCount < 1 || pageCount > 100_000)) ||
    (minimumMonths !== null && (minimumMonths < 0 || minimumMonths > 216)) ||
    (maximumMonths !== null && (maximumMonths < 0 || maximumMonths > 216)) ||
    (minimumMonths !== null && maximumMonths !== null && minimumMonths > maximumMonths) ||
    coverUrl === undefined ||
    holdingFields === undefined
  ) {
    return undefined;
  }
  const book = {
    title,
    subtitle,
    authors,
    translators,
    illustrators,
    publisher,
    publishedOn,
    edition,
    binding,
    pageCount,
    language,
    isbn10,
    isbn13,
    series,
    volumeNumber,
    subjects,
    bookType,
    recommendedAge: { minimumMonths, maximumMonths },
    description,
    coverUrl,
    acquiredOn,
    acquisitionMethod,
    tags,
    notes,
    catalogSource: null,
    fieldSources: [],
    ...holdingFields,
  };
  book.catalogSource = catalogSourceForForm('book', book);
  book.fieldSources = buildFieldSources('book', book);
  return book;
}

function candidateToyAbilities() {
  const candidate = clientState.toySelectedCandidate;
  const data = candidateData(candidate, 'toy');
  if (data === undefined) return [];
  const values = Array.isArray(data.abilityLinks)
    ? data.abilityLinks
    : Array.isArray(data.abilities)
      ? data.abilities
      : [];
  return values
    .filter(isRecord)
    .map((ability) => {
      const dimension = namedValue(ability, ['dimension', 'domain']);
      const evidenceLevel = namedValue(ability, ['evidenceLevel']);
      const referencedSources = Array.isArray(ability.sourceIds)
        ? rawCandidateSources(candidate).filter((source) =>
            ability.sourceIds.includes(source.sourceId),
          )
        : [];
      const sourceType =
        evidenceLevel === 'professional'
          ? 'professional_standard'
          : evidenceLevel === 'manufacturer'
            ? 'manufacturer'
            : evidenceLevel === 'inference_only'
              ? 'model_inference'
              : referencedSources.some((source) => source.sourceType === 'retailer_or_media')
                ? 'retailer'
                : 'general_web';
      const derivation = namedValue(
        ability,
        ['generation'],
        sourceType === 'model_inference' ? 'model_inference' : 'source_statement',
      );
      if (
        !TOY_ABILITY_DOMAINS.has(dimension) ||
        !TOY_ABILITY_EVIDENCE_LEVELS.has(evidenceLevel) ||
        ![
          'professional_standard',
          'manufacturer',
          'retailer',
          'general_web',
          'model_inference',
        ].includes(sourceType) ||
        !['source_statement', 'model_inference'].includes(derivation)
      ) {
        return undefined;
      }
      const sourceUrls =
        Array.isArray(ability.sourceIds) && ability.sourceIds.length > 0
          ? sourceUrlsForIds(candidate, ability.sourceIds)
          : (Array.isArray(ability.sourceUrls) ? ability.sourceUrls : [ability.sourceUrl])
              .map(safeExternalUrl)
              .filter((url) => url?.startsWith('https://') === true);
      if (derivation === 'source_statement' && sourceUrls.length === 0) return undefined;
      const mechanism = namedValue(
        ability,
        ['summary', 'mechanism', 'playMechanism'],
        '供应商未提供玩法说明',
      );
      const applicableActivity = namedValue(ability, ['applicableActivity']);
      const summary = applicableActivity
        ? `${mechanism}；适用活动：${applicableActivity}`
        : mechanism;
      if (utf8ByteLength(summary) > 1_000) return undefined;
      return {
        dimension,
        summary,
        sourceType,
        evidenceLevel,
        derivation,
        sourceUrls,
        notes: null,
      };
    })
    .filter(Boolean)
    .slice(0, 9);
}

async function importCandidateToyAbilities(toyId, abilities, requestContext) {
  let imported = 0;
  for (const abilityLink of abilities) {
    if (
      !resourceMutationIsCurrent(
        'toy',
        requestContext.generation,
        requestContext.sessionGeneration,
        requestContext.csrfToken,
      )
    ) {
      return Object.freeze({ imported, stale: true });
    }
    const attemptScope = `toy:${toyId}:candidate-ability:${abilityLink.dimension}`;
    const idempotencyKey = resourceCreateIdempotencyKey(attemptScope, abilityLink);
    try {
      await requestJson(`/pilot/v1/toys/${encodeURIComponent(toyId)}/abilities`, {
        method: 'POST',
        headers: postHeaders(requestContext.csrfToken, idempotencyKey),
        body: JSON.stringify({ idempotencyKey, abilityLink }),
      });
      if (
        !resourceMutationIsCurrent(
          'toy',
          requestContext.generation,
          requestContext.sessionGeneration,
          requestContext.csrfToken,
        )
      ) {
        return Object.freeze({ imported, stale: true });
      }
      clearResourceCreateAttempt(attemptScope);
      imported += 1;
    } catch (error) {
      if (
        !resourceMutationIsCurrent(
          'toy',
          requestContext.generation,
          requestContext.sessionGeneration,
          requestContext.csrfToken,
        )
      ) {
        return Object.freeze({ imported, stale: true });
      }
      if (!shouldRetainResourceCreateAttempt(error)) clearResourceCreateAttempt(attemptScope);
      if (normalizeError(error).status === 401) {
        clearSession(true);
        return Object.freeze({ imported, stale: true });
      }
      // The toy remains usable; the UI reports the partial import and lets the parent add it manually.
    }
  }
  return Object.freeze({ imported, stale: false });
}

function refreshDeniedResourcePermissions(kind, generation, sessionGeneration, csrfToken) {
  clientState[kind === 'toy' ? 'toyPermissions' : 'bookPermissions'] = null;
  globalThis.queueMicrotask(() => {
    if (resourceMutationIsCurrent(kind, generation, sessionGeneration, csrfToken)) {
      void loadResourceCollection(kind);
    }
  });
}

function clearResourceDuplicateReview(kind) {
  const isToy = kind === 'toy';
  const review = isToy ? elements.toyDuplicateReview : elements.bookDuplicateReview;
  const list = isToy ? elements.toyDuplicateList : elements.bookDuplicateList;
  const confirmation = isToy ? elements.toyCreateAnyway : elements.bookCreateAnyway;
  review.hidden = true;
  list.replaceChildren();
  confirmation.checked = false;
  delete confirmation.dataset.resourceSignature;
  delete confirmation.dataset.resourceAttempt;
  delete confirmation.dataset.duplicateConfirmation;
}

function resourceDuplicateConfirmationCurrent(kind, resource, idempotencyKey) {
  const confirmation = kind === 'toy' ? elements.toyCreateAnyway : elements.bookCreateAnyway;
  if (
    confirmation.checked &&
    confirmation.dataset.resourceSignature === JSON.stringify(resource) &&
    confirmation.dataset.resourceAttempt === idempotencyKey
  ) {
    return confirmation.dataset.duplicateConfirmation;
  }
}

function renderResourceDuplicateReview(
  kind,
  matches,
  resource,
  idempotencyKey,
  duplicateConfirmation,
) {
  const isToy = kind === 'toy';
  const review = isToy ? elements.toyDuplicateReview : elements.bookDuplicateReview;
  const list = isToy ? elements.toyDuplicateList : elements.bookDuplicateList;
  const confirmation = isToy ? elements.toyCreateAnyway : elements.bookCreateAnyway;
  list.replaceChildren();
  for (const match of matches) {
    const id = resourceIdentifier(match, isToy ? 'toyId' : 'bookId');
    if (id === undefined) continue;
    const card = createElement('article', 'resource-duplicate-card');
    const title = namedValue(
      match,
      [isToy ? 'name' : 'title'],
      isToy ? '未命名玩具' : '未命名图书',
    );
    card.append(
      createElement('strong', undefined, title),
      createElement(
        'span',
        undefined,
        `${match.strength === 'strong' ? '强匹配' : '弱匹配'} · ${resourceHoldingStatusLabels[resourceHoldingStatus(match)]} · ${match.status === 'archived' ? '已归档' : '使用中'}`,
      ),
    );
    const open = createElement('button', 'secondary-button', '打开既有档案');
    open.type = 'button';
    open.addEventListener(
      'click',
      () => void (isToy ? loadToyDetail(id, true) : loadBookDetail(id, true)),
    );
    card.append(open);
    list.append(card);
  }
  confirmation.checked = false;
  confirmation.dataset.resourceSignature = JSON.stringify(resource);
  confirmation.dataset.resourceAttempt = idempotencyKey;
  confirmation.dataset.duplicateConfirmation = duplicateConfirmation;
  review.hidden = false;
}

async function preflightResourceCreate(kind, idempotencyKey, resource, csrfToken) {
  const isToy = kind === 'toy';
  const resourceKey = isToy ? 'toy' : 'book';
  const payload = await requestJson(`/pilot/v1/${isToy ? 'toys' : 'books'}/preflight`, {
    method: 'POST',
    headers: postHeaders(csrfToken, idempotencyKey),
    body: JSON.stringify({ idempotencyKey, [resourceKey]: resource }),
  });
  if (
    !isRecord(payload) ||
    !Array.isArray(payload.matches) ||
    payload.matches.length > (isToy ? 256 : 512)
  ) {
    throw new AlphaRequestError(500, 'invalid_response', '家庭资源查重响应无效。');
  }
  const idKey = isToy ? 'toyId' : 'bookId';
  if (
    payload.matches.some(
      (match) =>
        resourceIdentifier(match, idKey) === undefined ||
        !['strong', 'weak'].includes(match.strength),
    ) ||
    (payload.existingAttempt !== undefined &&
      resourceIdentifier(payload.existingAttempt, idKey) === undefined) ||
    (payload.matches.length === 0
      ? payload.duplicateConfirmation !== undefined
      : typeof payload.duplicateConfirmation !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/u.test(payload.duplicateConfirmation))
  ) {
    throw new AlphaRequestError(500, 'invalid_response', '家庭资源查重响应无效。');
  }
  return payload;
}

function applyResourceCreatePreflight(kind, payload, resource, idempotencyKey) {
  if (isRecord(payload.existingAttempt) || payload.matches.length === 0) {
    clearResourceDuplicateReview(kind);
    return true;
  }
  renderResourceDuplicateReview(
    kind,
    payload.matches,
    resource,
    idempotencyKey,
    payload.duplicateConfirmation,
  );
  return false;
}

async function refreshResourceDuplicateReview(
  kind,
  idempotencyKey,
  resource,
  generation,
  sessionGeneration,
  csrfToken,
) {
  const status = kind === 'toy' ? elements.toyFormStatus : elements.bookFormStatus;
  clearResourceDuplicateReview(kind);
  try {
    const current = await preflightResourceCreate(kind, idempotencyKey, resource, csrfToken);
    if (!resourceMutationIsCurrent(kind, generation, sessionGeneration, csrfToken)) return;
    const ready = applyResourceCreatePreflight(kind, current, resource, idempotencyKey);
    setText(
      status,
      ready
        ? '查重结果已变化，草稿仍保留。请再次保存。'
        : '查重候选已更新，草稿仍保留。请核对当前候选，再确认“仍然新增”。',
    );
  } catch (error) {
    if (!resourceMutationIsCurrent(kind, generation, sessionGeneration, csrfToken)) return;
    const normalized = normalizeError(error);
    if (normalized.status === 401) {
      clearSession(true);
      return;
    }
    if (normalized.status === 403)
      refreshDeniedResourcePermissions(kind, generation, sessionGeneration, csrfToken);
    setText(status, `查重结果未能刷新，草稿仍保留。${normalized.publicMessage}`);
  }
}

async function handleToySave(event) {
  event.preventDefault();
  if (!clientState.authenticated || clientState.toyBusy) return;
  if (clientState.toyEditing?.status === 'archived') {
    showToast('归档玩具只读；请先恢复使用后再修改。', true);
    return;
  }
  if (clientState.toySelectedCandidate !== undefined && !elements.toyCandidateConfirmed.checked) {
    showToast('请先逐项核对联网候选字段、能力和来源，并勾选确认。', true);
    elements.toyCandidateConfirmed.focus();
    return;
  }
  const toy = toyFormValue();
  if (toy === undefined) {
    showToast(
      '请检查名称、条码、持有状态、购买金额与币种、字段长度、标签、日期、月龄范围及 HTTPS 图片链接。',
      true,
    );
    return;
  }
  const editing = clientState.toyEditing;
  const abilities = editing === null ? candidateToyAbilities() : [];
  const selectedCandidate = clientState.toySelectedCandidate;
  const createAttemptScope = editing === null ? 'toy:create' : undefined;
  const idempotencyKey =
    editing === null ? resourceCreateIdempotencyKey(createAttemptScope, toy) : undefined;
  const sessionGeneration = clientState.sessionGeneration;
  const csrfToken = clientState.csrfToken;
  let generation = ++clientState.toyRequestGeneration;
  clientState.toyBusy = true;
  setText(elements.toySaveButton, editing === null ? '正在创建…' : '正在保存…');
  setText(elements.toyFormStatus, '正在加密保存玩具档案…');
  updateResourceLibraryAvailability();
  try {
    const duplicateConfirmation =
      editing === null
        ? resourceDuplicateConfirmationCurrent('toy', toy, idempotencyKey)
        : undefined;
    if (editing === null && duplicateConfirmation === undefined) {
      const preflight = await preflightResourceCreate('toy', idempotencyKey, toy, csrfToken);
      if (!resourceMutationIsCurrent('toy', generation, sessionGeneration, csrfToken)) return;
      if (!applyResourceCreatePreflight('toy', preflight, toy, idempotencyKey)) {
        setText(
          elements.toyFormStatus,
          '发现可能重复的家庭玩具。可打开既有档案核对，或确认“仍然新增”后再次保存。',
        );
        return;
      }
    }
    if (!resourceMutationIsCurrent('toy', generation, sessionGeneration, csrfToken)) return;
    const payload = await requestJson(
      editing === null ? '/pilot/v1/toys' : `/pilot/v1/toys/${encodeURIComponent(editing.toyId)}`,
      {
        method: editing === null ? 'POST' : 'PATCH',
        headers: postHeaders(csrfToken, editing === null ? idempotencyKey : undefined),
        body: JSON.stringify(
          editing === null
            ? {
                idempotencyKey,
                toy,
                ...(duplicateConfirmation === undefined
                  ? {}
                  : { createAnyway: true, duplicateConfirmation }),
              }
            : { expectedVersion: editing.version, toy },
        ),
      },
    );
    if (!resourceMutationIsCurrent('toy', generation, sessionGeneration, csrfToken)) return;
    if (!isRecord(payload.toy)) {
      throw new AlphaRequestError(500, 'invalid_response', '玩具保存响应无效。');
    }
    const savedId = resourceIdentifier(payload.toy, 'toyId');
    if (savedId === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '玩具保存响应缺少档案标识。');
    }
    clearResourceCreateAttempt(createAttemptScope);
    let imported = 0;
    if (editing === null && selectedCandidate !== undefined && abilities.length > 0) {
      const importResult = await importCandidateToyAbilities(savedId, abilities, {
        csrfToken,
        generation,
        sessionGeneration,
      });
      if (!resourceMutationIsCurrent('toy', generation, sessionGeneration, csrfToken)) return;
      imported = importResult.imported;
    }
    clientState.toyBusy = false;
    resetToyEditor(true);
    generation = clientState.toyRequestGeneration + 1;
    await loadResourceCollection('toy');
    if (!resourceMutationIsCurrent('toy', generation, sessionGeneration, csrfToken)) return;
    generation = clientState.toyRequestGeneration + 1;
    await loadToyDetail(savedId);
    if (!resourceMutationIsCurrent('toy', generation, sessionGeneration, csrfToken)) return;
    showToast(
      abilities.length === 0
        ? editing === null
          ? '玩具档案已保存。'
          : '玩具档案修改已保存。'
        : `玩具档案已保存；已导入 ${imported}/${abilities.length} 项能力关联${imported < abilities.length ? '，其余可手工补充' : ''}。`,
      imported < abilities.length,
    );
  } catch (error) {
    if (!resourceMutationIsCurrent('toy', generation, sessionGeneration, csrfToken)) return;
    const normalized = normalizeError(error);
    if (
      editing === null &&
      normalized.status === 409 &&
      normalized.code === 'child_resource_duplicate_confirmation_required'
    ) {
      await refreshResourceDuplicateReview(
        'toy',
        idempotencyKey,
        toy,
        generation,
        sessionGeneration,
        csrfToken,
      );
      return;
    }
    if (!shouldRetainResourceCreateAttempt(error)) clearResourceCreateAttempt(createAttemptScope);
    const message =
      normalized.status === 403
        ? '当前操作被拒绝，正在重新读取可用权限。'
        : normalized.publicMessage;
    if (normalized.status === 403)
      refreshDeniedResourcePermissions('toy', generation, sessionGeneration, csrfToken);
    if (normalized.status === 401) clearSession(true);
    setText(elements.toyFormStatus, `${message} 当前表单和候选仍保留。`);
    showToast(message, true);
  } finally {
    if (resourceMutationIsCurrent('toy', generation, sessionGeneration, csrfToken)) {
      clientState.toyBusy = false;
      setText(elements.toySaveButton, clientState.toyEditing === null ? '保存玩具' : '保存修改');
      updateResourceLibraryAvailability();
    }
  }
}

async function handleBookSave(event) {
  event.preventDefault();
  if (!clientState.authenticated || clientState.bookBusy) return;
  if (clientState.bookEditing?.status === 'archived') {
    showToast('归档图书只读；请先恢复馆藏后再修改。', true);
    return;
  }
  if (clientState.bookSelectedCandidate !== undefined && !elements.bookCandidateConfirmed.checked) {
    showToast('请先核对具体版本、书目字段和来源，并勾选确认。', true);
    elements.bookCandidateConfirmed.focus();
    return;
  }
  const book = bookFormValue();
  if (book === undefined) {
    showToast(
      '请检查书目字段长度、ISBN、持有状态、购买金额与币种、日期、页数、标签、月龄范围及 HTTPS 封面链接。',
      true,
    );
    return;
  }
  const editing = clientState.bookEditing;
  const createAttemptScope = editing === null ? 'book:create' : undefined;
  const idempotencyKey =
    editing === null ? resourceCreateIdempotencyKey(createAttemptScope, book) : undefined;
  const sessionGeneration = clientState.sessionGeneration;
  const csrfToken = clientState.csrfToken;
  let generation = ++clientState.bookRequestGeneration;
  clientState.bookBusy = true;
  setText(elements.bookSaveButton, editing === null ? '正在创建…' : '正在保存…');
  setText(elements.bookFormStatus, '正在加密保存具体图书版本…');
  updateResourceLibraryAvailability();
  try {
    const duplicateConfirmation =
      editing === null
        ? resourceDuplicateConfirmationCurrent('book', book, idempotencyKey)
        : undefined;
    if (editing === null && duplicateConfirmation === undefined) {
      const preflight = await preflightResourceCreate('book', idempotencyKey, book, csrfToken);
      if (!resourceMutationIsCurrent('book', generation, sessionGeneration, csrfToken)) return;
      if (!applyResourceCreatePreflight('book', preflight, book, idempotencyKey)) {
        setText(
          elements.bookFormStatus,
          '发现可能重复的家庭图书。可打开既有档案核对，或确认“仍然新增”后再次保存。',
        );
        return;
      }
    }
    if (!resourceMutationIsCurrent('book', generation, sessionGeneration, csrfToken)) return;
    const payload = await requestJson(
      editing === null
        ? '/pilot/v1/books'
        : `/pilot/v1/books/${encodeURIComponent(editing.bookId)}`,
      {
        method: editing === null ? 'POST' : 'PATCH',
        headers: postHeaders(csrfToken, editing === null ? idempotencyKey : undefined),
        body: JSON.stringify(
          editing === null
            ? {
                idempotencyKey,
                book,
                ...(duplicateConfirmation === undefined
                  ? {}
                  : { createAnyway: true, duplicateConfirmation }),
              }
            : { expectedVersion: editing.version, book },
        ),
      },
    );
    if (!resourceMutationIsCurrent('book', generation, sessionGeneration, csrfToken)) return;
    if (!isRecord(payload.book)) {
      throw new AlphaRequestError(500, 'invalid_response', '图书保存响应无效。');
    }
    const savedId = resourceIdentifier(payload.book, 'bookId');
    if (savedId === undefined) {
      throw new AlphaRequestError(500, 'invalid_response', '图书保存响应缺少档案标识。');
    }
    clearResourceCreateAttempt(createAttemptScope);
    clientState.bookBusy = false;
    resetBookEditor(true);
    generation = clientState.bookRequestGeneration + 1;
    await loadResourceCollection('book');
    if (!resourceMutationIsCurrent('book', generation, sessionGeneration, csrfToken)) return;
    generation = clientState.bookRequestGeneration + 1;
    await loadBookDetail(savedId);
    if (!resourceMutationIsCurrent('book', generation, sessionGeneration, csrfToken)) return;
    showToast(editing === null ? '具体图书版本已保存。' : '图书档案修改已保存。');
  } catch (error) {
    if (!resourceMutationIsCurrent('book', generation, sessionGeneration, csrfToken)) return;
    const normalized = normalizeError(error);
    if (
      editing === null &&
      normalized.status === 409 &&
      normalized.code === 'child_resource_duplicate_confirmation_required'
    ) {
      await refreshResourceDuplicateReview(
        'book',
        idempotencyKey,
        book,
        generation,
        sessionGeneration,
        csrfToken,
      );
      return;
    }
    if (!shouldRetainResourceCreateAttempt(error)) clearResourceCreateAttempt(createAttemptScope);
    const message =
      normalized.status === 403
        ? '当前操作被拒绝，正在重新读取可用权限。'
        : normalized.publicMessage;
    if (normalized.status === 403)
      refreshDeniedResourcePermissions('book', generation, sessionGeneration, csrfToken);
    if (normalized.status === 401) clearSession(true);
    setText(elements.bookFormStatus, `${message} 当前表单和候选仍保留。`);
    showToast(message, true);
  } finally {
    if (resourceMutationIsCurrent('book', generation, sessionGeneration, csrfToken)) {
      clientState.bookBusy = false;
      setText(elements.bookSaveButton, clientState.bookEditing === null ? '保存图书' : '保存修改');
      updateResourceLibraryAvailability();
    }
  }
}

async function mutateResourceLifecycle(kind, action) {
  const isToy = kind === 'toy';
  const editing = isToy ? clientState.toyEditing : clientState.bookEditing;
  const busyKey = isToy ? 'toyBusy' : 'bookBusy';
  const generationKey = isToy ? 'toyRequestGeneration' : 'bookRequestGeneration';
  const idKey = isToy ? 'toyId' : 'bookId';
  if (!clientState.authenticated || clientState[busyKey] || editing === null) return;
  const permissions = isToy ? clientState.toyPermissions : clientState.bookPermissions;
  if (permissions?.[action === 'delete' ? 'canDelete' : 'canArchiveRestore'] !== true) return;
  if (
    !['archive', 'restore', 'delete'].includes(action) ||
    (editing.status === 'archived' && action !== 'restore') ||
    (editing.status === 'active' && action === 'restore')
  ) {
    showToast('归档档案只允许恢复；恢复后才能修改或删除。', true);
    return;
  }
  const id = editing[idKey];
  const label = isToy ? editing.name : `《${editing.title}》`;
  if (
    action === 'delete' &&
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm(
      `确定永久删除${label}吗？\n\n该档案、能力/目标和全部成长事件会级联删除，页面无法恢复；此操作不代表 WAL、快照、备份或导出已清除。`,
    )
  ) {
    return;
  }
  const sessionGeneration = clientState.sessionGeneration;
  const csrfToken = clientState.csrfToken;
  let generation = ++clientState[generationKey];
  clientState[busyKey] = true;
  updateResourceLibraryAvailability();
  try {
    const base = `/pilot/v1/${isToy ? 'toys' : 'books'}/${encodeURIComponent(id)}`;
    await requestJson(action === 'delete' ? base : `${base}/${action}`, {
      method: action === 'delete' ? 'DELETE' : 'POST',
      headers: postHeaders(csrfToken, undefined),
      body: JSON.stringify({
        expectedVersion: editing.version,
        ...(action === 'delete' ? { confirmCascade: true } : {}),
      }),
    });
    if (!resourceMutationIsCurrent(kind, generation, sessionGeneration, csrfToken)) return;
    clientState[busyKey] = false;
    if (
      ['archive', 'delete'].includes(action) &&
      clientState.childResourceTarget?.kind === kind &&
      clientState.childResourceTarget.resourceId === id
    ) {
      clearChildResourceTarget();
    }
    if (isToy) {
      clientState.toyDetail = null;
      resetToyEditor(true);
      renderToyDetail();
    } else {
      clientState.bookDetail = null;
      resetBookEditor(true);
      renderBookDetail();
    }
    selectResourceLibraryView(kind, 'library');
    generation = clientState[generationKey] + 1;
    await loadResourceCollection(kind);
    if (!resourceMutationIsCurrent(kind, generation, sessionGeneration, csrfToken)) return;
    showToast(
      action === 'delete'
        ? `${label}及其关联记录已永久删除。`
        : action === 'archive'
          ? `${label}已归档，历史记录仍保留。`
          : `${label}已恢复。`,
    );
  } catch (error) {
    if (!resourceMutationIsCurrent(kind, generation, sessionGeneration, csrfToken)) return;
    const normalized = normalizeError(error);
    const message =
      normalized.status === 403
        ? '当前操作被拒绝，正在重新读取可用权限。'
        : normalized.publicMessage;
    if (normalized.status === 403)
      refreshDeniedResourcePermissions(kind, generation, sessionGeneration, csrfToken);
    if (normalized.status === 401) clearSession(true);
    showToast(message, true);
  } finally {
    if (resourceMutationIsCurrent(kind, generation, sessionGeneration, csrfToken)) {
      clientState[busyKey] = false;
      updateResourceLibraryAvailability();
    }
  }
}

async function runNestedMutation(kind, request, successMessage, resetForm) {
  const isToy = kind === 'toy';
  const detail = isToy ? clientState.toyDetail : clientState.bookDetail;
  const busyKey = isToy ? 'toyBusy' : 'bookBusy';
  const generationKey = isToy ? 'toyRequestGeneration' : 'bookRequestGeneration';
  const parent = detail?.[isToy ? 'toy' : 'book'];
  if (
    !clientState.authenticated ||
    clientState[busyKey] ||
    detail === null ||
    parent?.status !== 'active'
  ) {
    return;
  }
  const sessionGeneration = clientState.sessionGeneration;
  const csrfToken = clientState.csrfToken;
  let generation = ++clientState[generationKey];
  clientState[busyKey] = true;
  updateResourceLibraryAvailability();
  try {
    await requestJson(request.path, {
      ...request.options,
      headers: { ...request.options.headers, 'x-csrf-token': csrfToken },
    });
    if (!resourceMutationIsCurrent(kind, generation, sessionGeneration, csrfToken)) return;
    clearResourceCreateAttempt(request.createAttemptScope);
    clientState[busyKey] = false;
    resetForm();
    generation = clientState[generationKey] + 1;
    if (isToy) {
      await loadToyDetail(detail.toy.toyId);
    } else {
      await loadBookDetail(detail.book.bookId);
    }
    if (!resourceMutationIsCurrent(kind, generation, sessionGeneration, csrfToken)) return;
    showToast(successMessage);
  } catch (error) {
    if (!resourceMutationIsCurrent(kind, generation, sessionGeneration, csrfToken)) return;
    if (!shouldRetainResourceCreateAttempt(error)) {
      clearResourceCreateAttempt(request.createAttemptScope);
    }
    const normalized = normalizeError(error);
    const message =
      normalized.status === 403
        ? '当前操作被拒绝，正在重新读取可用权限。'
        : normalized.publicMessage;
    if (normalized.status === 403)
      refreshDeniedResourcePermissions(kind, generation, sessionGeneration, csrfToken);
    if (normalized.status === 401) clearSession(true);
    showToast(message, true);
  } finally {
    if (resourceMutationIsCurrent(kind, generation, sessionGeneration, csrfToken)) {
      clientState[busyKey] = false;
      updateResourceLibraryAvailability();
    }
  }
}

function handleToyAbilitySave(event) {
  event.preventDefault();
  const detail = clientState.toyDetail;
  if (detail === null) return;
  const dimension = elements.toyAbilityDomain.value;
  const summary = elements.toyAbilityMechanism.value.trim();
  const sourceType = elements.toyAbilitySourceType.value;
  const sourceUrl = optionalHttpsUrl(elements.toyAbilitySourceUrl.value);
  const editing = clientState.toyAbilityEditing;
  if (
    !TOY_ABILITY_DOMAINS.has(dimension) ||
    utf8ByteLength(summary) < 1 ||
    utf8ByteLength(summary) > 1_000 ||
    sourceUrl === undefined ||
    (sourceType !== 'model_inference' && sourceUrl === null)
  ) {
    showToast('请填写玩法机制；除模型推断外，能力关联必须提供 HTTPS 来源 URL。', true);
    return;
  }
  const existingSourceUrls = Array.isArray(editing?.sourceUrls)
    ? editing.sourceUrls
        .map(safeExternalUrl)
        .filter((value) => value?.startsWith('https://') === true)
    : [];
  const sourceUrls =
    sourceUrl === null
      ? []
      : sourceUrl === existingSourceUrls[0]
        ? existingSourceUrls.slice(0, 8)
        : [sourceUrl];
  const abilityLink = {
    dimension,
    summary,
    sourceType,
    evidenceLevel:
      sourceType === 'professional_standard'
        ? 'professional'
        : sourceType === 'manufacturer'
          ? 'manufacturer'
          : sourceType === 'model_inference'
            ? 'inference_only'
            : 'general_web',
    derivation: sourceType === 'model_inference' ? 'model_inference' : 'source_statement',
    sourceUrls,
    notes: typeof editing?.notes === 'string' ? editing.notes : null,
  };
  const createAttemptScope =
    editing === null ? `toy:${detail.toy.toyId}:ability:create` : undefined;
  const idempotencyKey =
    editing === null ? resourceCreateIdempotencyKey(createAttemptScope, abilityLink) : undefined;
  void runNestedMutation(
    'toy',
    {
      createAttemptScope,
      path:
        editing === null
          ? `/pilot/v1/toys/${encodeURIComponent(detail.toy.toyId)}/abilities`
          : `/pilot/v1/toys/${encodeURIComponent(detail.toy.toyId)}/abilities/${encodeURIComponent(editing.abilityLinkId)}`,
      options: {
        method: editing === null ? 'POST' : 'PATCH',
        headers: postHeaders(clientState.csrfToken, editing === null ? idempotencyKey : undefined),
        body: JSON.stringify(
          editing === null
            ? { idempotencyKey, abilityLink }
            : { expectedVersion: editing.version, abilityLink },
        ),
      },
    },
    editing === null ? '能力关联已添加。' : '能力关联已更新。',
    resetToySubrecordForms,
  );
}

function handleToyChallengeSave(event) {
  event.preventDefault();
  const detail = clientState.toyDetail;
  if (detail === null) return;
  const title = elements.toyChallengeName.value.trim();
  const successCriteria = optionalTrimmedValue(elements.toyChallengeCriteria.value);
  if (
    utf8ByteLength(title) < 1 ||
    utf8ByteLength(title) > 160 ||
    !validOptionalResourceText(successCriteria, 1_000)
  ) {
    showToast('请填写挑战名称（最多 160 字节）；成功标准最多 1000 字节。', true);
    return;
  }
  const editing = clientState.toyChallengeEditing;
  const challenge = {
    title,
    successCriteria,
    sortOrder: editing?.sortOrder ?? detail.challenges.length + 1,
  };
  const createAttemptScope =
    editing === null ? `toy:${detail.toy.toyId}:challenge:create` : undefined;
  const idempotencyKey =
    editing === null ? resourceCreateIdempotencyKey(createAttemptScope, challenge) : undefined;
  void runNestedMutation(
    'toy',
    {
      createAttemptScope,
      path:
        editing === null
          ? `/pilot/v1/toys/${encodeURIComponent(detail.toy.toyId)}/challenges`
          : `/pilot/v1/toys/${encodeURIComponent(detail.toy.toyId)}/challenges/${encodeURIComponent(editing.challengeId)}`,
      options: {
        method: editing === null ? 'POST' : 'PATCH',
        headers: postHeaders(clientState.csrfToken, editing === null ? idempotencyKey : undefined),
        body: JSON.stringify(
          editing === null
            ? { idempotencyKey, challenge }
            : { expectedVersion: editing.version, challenge },
        ),
      },
    },
    editing === null ? '玩具挑战已添加。' : '玩具挑战已更新。',
    resetToySubrecordForms,
  );
}

function handleToyEventSave(event) {
  event.preventDefault();
  const detail = clientState.toyDetail;
  const occurredOn = elements.toyEventDate.value;
  const observationStage = elements.toyEventStage.value;
  const playMode = elements.toyEventMode.value;
  const notes = optionalTrimmedValue(elements.toyEventNotes.value);
  if (
    detail === null ||
    !validAsqAssessmentDate(occurredOn) ||
    !TOY_EVENT_STAGES.has(observationStage) ||
    !TOY_PLAY_MODES.has(playMode) ||
    !validOptionalResourceText(notes, 2_000)
  ) {
    showToast('请选择有效且不晚于今天的发生日期和观察阶段；备注最多 2000 字节。', true);
    return;
  }
  const editing = clientState.toyEventEditing;
  const playEvent = {
    occurredOn,
    challengeId: optionalTrimmedValue(elements.toyEventChallenge.value),
    playMode,
    observationStage,
    notes,
  };
  const createAttemptScope =
    editing === null ? `toy:${detail.toy.toyId}:play-event:create` : undefined;
  const idempotencyKey =
    editing === null ? resourceCreateIdempotencyKey(createAttemptScope, playEvent) : undefined;
  void runNestedMutation(
    'toy',
    {
      createAttemptScope,
      path:
        editing === null
          ? `/pilot/v1/toys/${encodeURIComponent(detail.toy.toyId)}/play-events`
          : `/pilot/v1/toys/${encodeURIComponent(detail.toy.toyId)}/play-events/${encodeURIComponent(editing.eventId)}`,
      options: {
        method: editing === null ? 'POST' : 'PATCH',
        headers: postHeaders(clientState.csrfToken, editing === null ? idempotencyKey : undefined),
        body: JSON.stringify(
          editing === null
            ? { idempotencyKey, event: playEvent }
            : { expectedVersion: editing.version, event: playEvent },
        ),
      },
    },
    editing === null ? '玩耍事件已记录。' : '玩耍事件已更新。',
    resetToySubrecordForms,
  );
}

function handleBookGoalSave(event) {
  event.preventDefault();
  const detail = clientState.bookDetail;
  const type = elements.bookGoalType.value;
  const title = elements.bookGoalName.value.trim();
  const successCriteria = optionalTrimmedValue(elements.bookGoalCriteria.value);
  if (
    detail === null ||
    !BOOK_GOAL_TYPES.has(type) ||
    utf8ByteLength(title) < 1 ||
    utf8ByteLength(title) > 160 ||
    !validOptionalResourceText(successCriteria, 1_000)
  ) {
    showToast('请选择目标类型并填写名称（最多 160 字节）；成功标准最多 1000 字节。', true);
    return;
  }
  const editing = clientState.bookGoalEditing;
  const goal = {
    type,
    title,
    successCriteria,
    sortOrder: editing?.sortOrder ?? detail.goals.length + 1,
  };
  const createAttemptScope =
    editing === null ? `book:${detail.book.bookId}:goal:create` : undefined;
  const idempotencyKey =
    editing === null ? resourceCreateIdempotencyKey(createAttemptScope, goal) : undefined;
  void runNestedMutation(
    'book',
    {
      createAttemptScope,
      path:
        editing === null
          ? `/pilot/v1/books/${encodeURIComponent(detail.book.bookId)}/goals`
          : `/pilot/v1/books/${encodeURIComponent(detail.book.bookId)}/goals/${encodeURIComponent(editing.goalId)}`,
      options: {
        method: editing === null ? 'POST' : 'PATCH',
        headers: postHeaders(clientState.csrfToken, editing === null ? idempotencyKey : undefined),
        body: JSON.stringify(
          editing === null ? { idempotencyKey, goal } : { expectedVersion: editing.version, goal },
        ),
      },
    },
    editing === null ? '图书目标已添加。' : '图书目标已更新。',
    resetBookSubrecordForms,
  );
}

function handleBookEventSave(event) {
  event.preventDefault();
  const detail = clientState.bookDetail;
  const occurredOn = elements.bookEventDate.value;
  const readingMode = elements.bookEventMode.value;
  const observationStage = elements.bookEventStage.value;
  const notes = optionalTrimmedValue(elements.bookEventNotes.value);
  if (
    detail === null ||
    !validAsqAssessmentDate(occurredOn) ||
    !BOOK_READING_MODES.has(readingMode) ||
    !TOY_EVENT_STAGES.has(observationStage) ||
    !validOptionalResourceText(notes, 2_000)
  ) {
    showToast('请选择有效且不晚于今天的阅读日期、方式和观察阶段；备注最多 2000 字节。', true);
    return;
  }
  const editing = clientState.bookEventEditing;
  const readingEvent = {
    occurredOn,
    goalId: optionalTrimmedValue(elements.bookEventGoal.value),
    readingMode,
    observationStage,
    comprehensionSignals: bookSignalControls()
      .filter((input) => input.checked && BOOK_COMPREHENSION_SIGNALS.has(input.value))
      .map((input) => input.value),
    notes,
  };
  const createAttemptScope =
    editing === null ? `book:${detail.book.bookId}:reading-event:create` : undefined;
  const idempotencyKey =
    editing === null ? resourceCreateIdempotencyKey(createAttemptScope, readingEvent) : undefined;
  void runNestedMutation(
    'book',
    {
      createAttemptScope,
      path:
        editing === null
          ? `/pilot/v1/books/${encodeURIComponent(detail.book.bookId)}/reading-events`
          : `/pilot/v1/books/${encodeURIComponent(detail.book.bookId)}/reading-events/${encodeURIComponent(editing.eventId)}`,
      options: {
        method: editing === null ? 'POST' : 'PATCH',
        headers: postHeaders(clientState.csrfToken, editing === null ? idempotencyKey : undefined),
        body: JSON.stringify(
          editing === null
            ? { idempotencyKey, event: readingEvent }
            : { expectedVersion: editing.version, event: readingEvent },
        ),
      },
    },
    editing === null ? '阅读事件已记录。' : '阅读事件已更新。',
    resetBookSubrecordForms,
  );
}

function deleteToyNested(segment, record, idKey) {
  const detail = clientState.toyDetail;
  if (detail === null || !RESOURCE_ID_PATTERN.test(record[idKey] ?? '')) return;
  if (
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm('确定删除这条记录吗？\n\n删除后无法在页面恢复。')
  ) {
    return;
  }
  return runNestedMutation(
    'toy',
    {
      path: `/pilot/v1/toys/${encodeURIComponent(detail.toy.toyId)}/${segment}/${encodeURIComponent(record[idKey])}`,
      options: {
        method: 'DELETE',
        headers: postHeaders(clientState.csrfToken, undefined),
        body: JSON.stringify({ expectedVersion: record.version }),
      },
    },
    '记录已删除。',
    resetToySubrecordForms,
  );
}

function deleteBookNested(segment, record, idKey) {
  const detail = clientState.bookDetail;
  if (detail === null || !RESOURCE_ID_PATTERN.test(record[idKey] ?? '')) return;
  if (
    typeof globalThis.confirm === 'function' &&
    !globalThis.confirm('确定删除这条记录吗？\n\n删除后无法在页面恢复。')
  ) {
    return;
  }
  return runNestedMutation(
    'book',
    {
      path: `/pilot/v1/books/${encodeURIComponent(detail.book.bookId)}/${segment}/${encodeURIComponent(record[idKey])}`,
      options: {
        method: 'DELETE',
        headers: postHeaders(clientState.csrfToken, undefined),
        body: JSON.stringify({ expectedVersion: record.version }),
      },
    },
    '记录已删除。',
    resetBookSubrecordForms,
  );
}

function retireToyChallenge(challenge) {
  const detail = clientState.toyDetail;
  if (detail === null) return;
  return runNestedMutation(
    'toy',
    {
      path: `/pilot/v1/toys/${encodeURIComponent(detail.toy.toyId)}/challenges/${encodeURIComponent(challenge.challengeId)}/retire`,
      options: {
        method: 'POST',
        headers: postHeaders(clientState.csrfToken, undefined),
        body: JSON.stringify({ expectedVersion: challenge.version }),
      },
    },
    '挑战已停用，历史引用仍保留。',
    resetToySubrecordForms,
  );
}

function retireBookGoal(goal) {
  const detail = clientState.bookDetail;
  if (detail === null) return;
  return runNestedMutation(
    'book',
    {
      path: `/pilot/v1/books/${encodeURIComponent(detail.book.bookId)}/goals/${encodeURIComponent(goal.goalId)}/retire`,
      options: {
        method: 'POST',
        headers: postHeaders(clientState.csrfToken, undefined),
        body: JSON.stringify({ expectedVersion: goal.version }),
      },
    },
    '目标已停用，历史引用仍保留。',
    resetBookSubrecordForms,
  );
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
elements.passkeyClaimForm.addEventListener('submit', (event) => {
  event.preventDefault();
  void handlePasskey('registration');
});
elements.passkeyLogin.addEventListener('click', () => void handlePasskey('authentication'));
elements.passkeyReissue.addEventListener('click', () => void handlePasskey('reissue'));
elements.passkeyRebindForm.addEventListener('submit', (event) => {
  event.preventDefault();
  void handlePasskey('recovery');
});
elements.passkeyRebind.addEventListener('toggle', () => {
  if (!elements.passkeyRebind.open) elements.passkeyRebindCode.value = '';
});
elements.passkeyRecoveryCopy.addEventListener('click', () => void copyPasskeyRecoveryCode());
elements.passkeyRecoveryDone.addEventListener('click', clearPasskeySecrets);
elements.passkeyRecoveryDialog.addEventListener('cancel', (event) => event.preventDefault());
elements.proofForm.addEventListener('submit', handleLogin);
elements.quickLoginHusband.addEventListener('click', () => void handleQuickLogin('husband'));
elements.quickLoginWife.addEventListener('click', () => void handleQuickLogin('wife'));
elements.childProfileTabBasic.addEventListener('click', () => selectChildProfileTab('basic'));
elements.childProfileTabJournal.addEventListener('click', () => selectChildProfileTab('journal'));
elements.childProfileTabAsq.addEventListener('click', () => selectChildProfileTab('asq'));
elements.childProfileTabHealth.addEventListener('click', () => selectChildProfileTab('health'));
elements.childProfileTabBasic.addEventListener('keydown', handleChildProfileTabKeydown);
elements.childProfileTabJournal.addEventListener('keydown', handleChildProfileTabKeydown);
elements.childProfileTabAsq.addEventListener('keydown', handleChildProfileTabKeydown);
elements.childProfileTabHealth.addEventListener('keydown', handleChildProfileTabKeydown);
elements.childProfileBasicQueryTab.addEventListener('click', () =>
  selectChildProfileWorkspaceView('basic', 'query'),
);
elements.childProfileBasicEditTab.addEventListener('click', () => beginChildProfileIdentityEdit());
elements.childProfileJournalQueryTab.addEventListener('click', () =>
  selectChildProfileWorkspaceView('journal', 'query'),
);
elements.childProfileJournalCreateTab.addEventListener('click', () => startNewChildProfileStage());
elements.childGrowthJournalFilterForm.addEventListener(
  'submit',
  handleChildGrowthJournalFilterSubmit,
);
elements.childGrowthJournalFilterReset.addEventListener('click', resetChildGrowthJournalFilter);
elements.childGrowthJournalReload.addEventListener(
  'click',
  () => void loadChildGrowthJournals({ announce: true }),
);
elements.childGrowthJournalLoadMore.addEventListener(
  'click',
  () => void loadChildGrowthJournals({ append: true, announce: true }),
);
elements.childGrowthJournalDetailClose.addEventListener('click', closeChildGrowthJournalDetail);
elements.childGrowthJournalEdit.addEventListener('click', () => {
  const record = clientState.childGrowthJournalDetail;
  if (record !== null) beginChildGrowthJournalEdit(record);
});
elements.childGrowthJournalLifecycle.addEventListener('click', () => {
  const action =
    clientState.childGrowthJournalDetail?.status === 'archived' ? 'restore' : 'archive';
  void mutateChildGrowthJournalLifecycle(action);
});
elements.childGrowthJournalDelete.addEventListener(
  'click',
  () => void mutateChildGrowthJournalLifecycle('delete'),
);
elements.childProfileBasicQueryTab.addEventListener('keydown', (event) =>
  handleChildProfileWorkspaceKeydown(event, 'basic'),
);
elements.childProfileBasicEditTab.addEventListener('keydown', (event) =>
  handleChildProfileWorkspaceKeydown(event, 'basic'),
);
elements.childProfileJournalQueryTab.addEventListener('keydown', (event) =>
  handleChildProfileWorkspaceKeydown(event, 'journal'),
);
elements.childProfileJournalCreateTab.addEventListener('keydown', (event) =>
  handleChildProfileWorkspaceKeydown(event, 'journal'),
);
elements.resourceLibraryTabToys.addEventListener('click', () => selectResourceLibraryTab('toys'));
elements.resourceLibraryTabBooks.addEventListener('click', () => selectResourceLibraryTab('books'));
elements.resourceLibraryTabToys.addEventListener('keydown', handleResourceLibraryTabKeydown);
elements.resourceLibraryTabBooks.addEventListener('keydown', handleResourceLibraryTabKeydown);
elements.toyLibraryViewTab.addEventListener('click', () =>
  selectResourceLibraryView('toy', 'library'),
);
elements.toyImportViewTab.addEventListener('click', () =>
  selectResourceLibraryView('toy', 'import'),
);
elements.bookLibraryViewTab.addEventListener('click', () =>
  selectResourceLibraryView('book', 'library'),
);
elements.bookImportViewTab.addEventListener('click', () =>
  selectResourceLibraryView('book', 'import'),
);
elements.toyLibraryViewTab.addEventListener('keydown', (event) =>
  handleResourceLibraryViewKeydown(event, 'toy'),
);
elements.toyImportViewTab.addEventListener('keydown', (event) =>
  handleResourceLibraryViewKeydown(event, 'toy'),
);
elements.bookLibraryViewTab.addEventListener('keydown', (event) =>
  handleResourceLibraryViewKeydown(event, 'book'),
);
elements.bookImportViewTab.addEventListener('keydown', (event) =>
  handleResourceLibraryViewKeydown(event, 'book'),
);
elements.resourceLibraryReloadButton.addEventListener(
  'click',
  () => void loadResourceLibrary(true),
);
elements.toyPhotoInput.addEventListener('change', () => updateResourcePhotoFiles('toy'));
elements.bookPhotoInput.addEventListener('change', () => updateResourcePhotoFiles('book'));
elements.toyPhotoDisclosure.addEventListener('change', updateResourceLibraryAvailability);
elements.bookPhotoDisclosure.addEventListener('change', updateResourceLibraryAvailability);
elements.toyPhotoAnalyze.addEventListener('click', () => void handleResourcePhotoAnalyze('toy'));
elements.bookPhotoAnalyze.addEventListener('click', () => void handleResourcePhotoAnalyze('book'));
elements.toyPhotoCancel.addEventListener('click', () => cancelOrClearResourcePhotoIntake('toy'));
elements.bookPhotoCancel.addEventListener('click', () => cancelOrClearResourcePhotoIntake('book'));
elements.toyPhotoApply.addEventListener('click', () => applyResourcePhotoCandidate('toy'));
elements.bookPhotoApply.addEventListener('click', () => applyResourcePhotoCandidate('book'));
elements.toyPhotoLookup.addEventListener('click', () => applyResourcePhotoLookup('toy'));
elements.bookPhotoLookup.addEventListener('click', () => applyResourcePhotoLookup('book'));
elements.toyListSearch.addEventListener('input', renderToyList);
elements.bookListSearch.addEventListener('input', renderBookList);
elements.toyListStatus.addEventListener('change', () => void loadResourceCollection('toy'));
elements.bookListStatus.addEventListener('change', () => void loadResourceCollection('book'));
elements.toyListHoldingStatus.addEventListener('change', renderToyList);
elements.bookListHoldingStatus.addEventListener('change', renderBookList);
elements.toyLookupForm.addEventListener(
  'submit',
  (event) => void handleCatalogLookup(event, 'toy'),
);
elements.bookLookupForm.addEventListener(
  'submit',
  (event) => void handleCatalogLookup(event, 'book'),
);
elements.toyLookupCancelButton.addEventListener('click', () =>
  clearLookupCandidates('toy', '联网候选已清除；当前手工表单未改变。'),
);
elements.bookLookupCancelButton.addEventListener('click', () =>
  clearLookupCandidates('book', '联网候选已清除；当前手工表单未改变。'),
);
elements.bookLookupProviderSelect.addEventListener('change', () => {
  clientState.bookLookupProviderUserSelected = true;
  clearLookupCandidates('book', '查询服务已切换；请主动重新查找。');
  renderCatalogProviderStatus();
});
for (const element of candidatePrefillElements('toy')) {
  element.addEventListener('input', () => {
    if (clientState.toySelectedCandidate === undefined) return;
    elements.toyCandidateConfirmed.checked = false;
    setText(elements.toyFormStatus, '候选字段已被手工调整；请按当前内容重新核对并确认。');
  });
}
for (const element of candidatePrefillElements('book')) {
  element.addEventListener('input', () => {
    if (clientState.bookSelectedCandidate === undefined) return;
    elements.bookCandidateConfirmed.checked = false;
    setText(elements.bookFormStatus, '候选字段已被手工调整；请按当前内容重新核对并确认。');
  });
}
elements.googleBooksConfigForm.addEventListener(
  'submit',
  (event) => void handleGoogleBooksConfig(event),
);
elements.toyForm.addEventListener('submit', (event) => void handleToySave(event));
elements.bookForm.addEventListener('submit', (event) => void handleBookSave(event));
elements.toyForm.addEventListener('input', (event) => {
  if (event.target !== elements.toyCreateAnyway) clearResourceDuplicateReview('toy');
});
elements.bookForm.addEventListener('input', (event) => {
  if (event.target !== elements.bookCreateAnyway) clearResourceDuplicateReview('book');
});
elements.toyPurchaseCurrency.addEventListener('blur', () => {
  elements.toyPurchaseCurrency.value = elements.toyPurchaseCurrency.value.trim().toUpperCase();
});
elements.bookPurchaseCurrency.addEventListener('blur', () => {
  elements.bookPurchaseCurrency.value = elements.bookPurchaseCurrency.value.trim().toUpperCase();
});
elements.toyFormResetButton.addEventListener('click', () => resetToyEditor(true));
elements.bookFormResetButton.addEventListener('click', () => resetBookEditor(true));
elements.toyArchiveButton.addEventListener('click', () => {
  const action = clientState.toyEditing?.status === 'archived' ? 'restore' : 'archive';
  void mutateResourceLifecycle('toy', action);
});
elements.bookArchiveButton.addEventListener('click', () => {
  const action = clientState.bookEditing?.status === 'archived' ? 'restore' : 'archive';
  void mutateResourceLifecycle('book', action);
});
elements.toyDeleteButton.addEventListener(
  'click',
  () => void mutateResourceLifecycle('toy', 'delete'),
);
elements.bookDeleteButton.addEventListener(
  'click',
  () => void mutateResourceLifecycle('book', 'delete'),
);
elements.toyAnalyzeButton.addEventListener('click', () => selectChildResourceForAnalysis('toy'));
elements.bookAnalyzeButton.addEventListener('click', () => selectChildResourceForAnalysis('book'));
elements.toyAbilityForm.addEventListener('submit', handleToyAbilitySave);
elements.toyChallengeForm.addEventListener('submit', handleToyChallengeSave);
elements.toyEventForm.addEventListener('submit', handleToyEventSave);
elements.bookGoalForm.addEventListener('submit', handleBookGoalSave);
elements.bookEventForm.addEventListener('submit', handleBookEventSave);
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
elements.childProfileIdentityForm.addEventListener(
  'submit',
  (event) => void handleChildProfileIdentitySave(event),
);
elements.childProfileConfirmButton.addEventListener(
  'click',
  () => void handleChildProfileConfirm(),
);
elements.childProfileDiscardButton.addEventListener('click', handleChildProfileDiscard);
elements.childProfileDeactivateButton.addEventListener('click', handleChildProfileDeactivate);
elements.childProfileTestButton.addEventListener('click', testConfirmedChildProfile);
elements.childProfileNewStageButton.addEventListener('click', () => startNewChildProfileStage());
elements.childProfileCancelStageButton.addEventListener('click', cancelChildProfileStage);
elements.childProfileEditIdentityButton.addEventListener('click', () =>
  beginChildProfileIdentityEdit(),
);
elements.childProfileCancelIdentityButton.addEventListener('click', cancelChildProfileIdentityEdit);
elements.childProfileReloadButton.addEventListener('click', () => void loadChildProfile(true));
elements.adminImportAction.addEventListener('click', (event) => {
  event.preventDefault();
  navigateAdminRoute('child/asq');
  selectRecordWorkspaceView('asq', 'import', true);
});
elements.adminPendingRefresh.addEventListener('click', () => void loadReviewInbox(true));
for (const [tab, kind, view] of [
  [elements.asqLibraryViewTab, 'asq', 'library'],
  [elements.asqImportViewTab, 'asq', 'import'],
  [elements.healthLibraryViewTab, 'health', 'library'],
  [elements.healthImportViewTab, 'health', 'import'],
  [elements.knowledgeLibraryViewTab, 'knowledge', 'library'],
  [elements.knowledgeImportViewTab, 'knowledge', 'import'],
]) {
  tab.addEventListener('click', () => selectRecordWorkspaceView(kind, view));
  tab.addEventListener('keydown', (event) => handleRecordWorkspaceKeydown(event, kind));
}
for (const control of [elements.childProfileNickname, elements.childProfileBirthDate]) {
  control.addEventListener('input', markChildProfileIdentityDirty);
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
elements.asqSourceFile.addEventListener('change', () =>
  updateAsqSelectedFile(elements.asqSourceFile.files?.[0]),
);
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
elements.asqCorrectionParentButton.addEventListener('click', () =>
  focusCorrectionEditorParent('asq'),
);
elements.asqResetButton.addEventListener('click', handleAsqReset);
elements.asqReloadButton.addEventListener('click', () => void loadAsqReports(true));
elements.healthExamForm.addEventListener('submit', handleHealthExamSave);
elements.healthExamSourceFile.addEventListener('change', () =>
  updateHealthExamSelectedFile(elements.healthExamSourceFile.files?.[0]),
);
elements.healthExamAnalyzeButton.addEventListener('click', () => void handleHealthExamAnalyze());
elements.healthExamPreviewCloseButton.addEventListener('click', revokeHealthExamPreview);
elements.healthExamCorrectionParentButton.addEventListener('click', () =>
  focusCorrectionEditorParent('health'),
);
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
elements.conversationResourceTargetClear.addEventListener('click', () =>
  clearChildResourceTarget('已取消当前分析对象。'),
);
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
elements.refreshQualityDiagnosticsButton.addEventListener(
  'click',
  () => void loadQualityDiagnosticSnapshot(true),
);
elements.refreshRuntimeDependenciesButton.addEventListener(
  'click',
  () => void loadRuntimeDependencyStatus(true),
);
elements.knowledgeForm.addEventListener('submit', (event) => void handleKnowledgeSave(event));
elements.knowledgeEngine.addEventListener('change', handleKnowledgeEngineChange);
elements.knowledgeTestButton.addEventListener('click', () => void handleKnowledgeTest());
elements.knowledgePreviewButton.addEventListener('click', () => void handleKnowledgePreview());
elements.refreshKnowledgeButton.addEventListener('click', () => {
  void loadKnowledgeSettings(true);
  void loadKnowledgeSources(true);
});
elements.knowledgeSourceForm.addEventListener(
  'submit',
  (event) => void handleKnowledgeSourceCreate(event),
);
elements.knowledgeSourceRecognizeButton.addEventListener(
  'click',
  () => void handleKnowledgeSourceMetadataPreview(),
);
elements.knowledgeSourceFile.addEventListener('change', () => {
  if (elements.knowledgeSourceApproval.checked) void handleKnowledgeSourceMetadataPreview();
});
elements.knowledgeSourceApproval.addEventListener('change', () => {
  if (
    elements.knowledgeSourceApproval.checked &&
    elements.knowledgeSourceFile.files?.[0] !== undefined
  ) {
    void handleKnowledgeSourceMetadataPreview();
  }
});
elements.reviewForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const keyword = elements.reviewKeyword.value.trim();
  const targetMemberId = elements.reviewMember.value;
  void readPrivateReview('conversations', {
    ...(keyword && { keyword }),
    ...(targetMemberId && { targetMemberId }),
  });
});
elements.reviewMember.addEventListener('change', resetPrivateReviewResults);
elements.reviewKeyword.addEventListener('input', resetPrivateReviewResults);
globalThis.addEventListener('pagehide', cancelPendingConversationTurn);
globalThis.addEventListener('pagehide', clearPrivateReview);
elements.governanceReload.addEventListener('click', () => void loadMemberGovernance());
globalThis.document.addEventListener('visibilitychange', () => {
  if (clientState.adminRoutePath !== 'settings') return;
  if (globalThis.document.hidden) clearMemberGovernance();
  else void loadMemberGovernance();
});
globalThis.addEventListener('beforeunload', handleChildProfileBeforeUnload);
globalThis.addEventListener('pagehide', clearAsqTransientBrowserState);
globalThis.addEventListener('pagehide', clearHealthExamTransientBrowserState);
globalThis.addEventListener('pagehide', clearAllResourcePhotoIntake);
globalThis.addEventListener('pagehide', clearDocumentIntake);
globalThis.addEventListener('pagehide', clearPasskeySecrets);
globalThis.addEventListener('pagehide', () => {
  clearLookupCandidates('toy');
  clearLookupCandidates('book');
  elements.googleBooksApiKey.value = '';
});

clientState.backgroundReports = globalThis.createReportReviewForms?.({
  elements,
  clientState,
  requestJson,
  clearSession,
  showToast,
  validAsqSourceFile,
  sourceMimeType: normalizedAsqSourceMimeType,
  formatProfileTimestamp,
  forms: {
    asq: {
      control: asqOcrControl,
      update: updateAsqControlAvailability,
      reset: resetAsqEntryForm,
      load: loadAsqReports,
    },
    health: {
      control: (path) =>
        Object.hasOwn(healthExamControls, path) ? healthExamControls[path] : undefined,
      update: updateHealthExamControlAvailability,
      reset: resetHealthExamForm,
      load: loadHealthExamReports,
    },
  },
  selectRecordWorkspaceView,
});
clientState.storageAvailable = storageIsAvailable();
elements.childProfileBirthDate.max = currentLocalDateString();
elements.asqAssessmentDate.max = currentLocalDateString();
elements.healthExamDate.max = currentLocalDateString();
elements.toyAcquiredOn.max = currentLocalDateString();
elements.toyEventDate.max = currentLocalDateString();
elements.bookAcquiredOn.max = currentLocalDateString();
elements.bookEventDate.max = currentLocalDateString();
elements.toyEventDate.value = currentLocalDateString();
elements.bookEventDate.value = currentLocalDateString();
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

selectResourceLibraryView('toy', 'library');
selectResourceLibraryView('book', 'library');
initializeAdminRouter();
void initialize();
