export const LOCAL_DOCUMENT_SCHEMA_REGISTRY_VERSION = 'local-business-schema-registry-v1' as const;

export const LOCAL_REGISTERED_DOCUMENT_TYPES = Object.freeze([
  'asq3_report',
  'child_health_exam',
] as const);
export type LocalRegisteredDocumentType = (typeof LOCAL_REGISTERED_DOCUMENT_TYPES)[number];
export type LocalRoutableDocumentType = LocalRegisteredDocumentType | 'unknown';

export const LOCAL_DOCUMENT_STORAGE_TARGETS = Object.freeze([
  'asq3_report_draft',
  'child_health_exam_draft',
] as const);
export type LocalDocumentStorageTarget = (typeof LOCAL_DOCUMENT_STORAGE_TARGETS)[number];

export type LocalDocumentFieldKind = 'date' | 'integer' | 'decimal' | 'text';

export type LocalDocumentFieldDefinition = Readonly<{
  path: string;
  label: string;
  kind: LocalDocumentFieldKind;
  unit: string | null;
  aliases: readonly string[];
  minimum: number | null;
  maximum: number | null;
  required: boolean;
}>;

export type LocalDocumentBusinessSchema = Readonly<{
  id: string;
  version: 1;
  documentType: LocalRegisteredDocumentType;
  label: string;
  storageTarget: LocalDocumentStorageTarget;
  documentAliases: readonly string[];
  fields: readonly LocalDocumentFieldDefinition[];
}>;

const ASQ3_SCHEMA = Object.freeze({
  id: 'asq3-report/v1',
  version: 1,
  documentType: 'asq3_report',
  label: 'ASQ-3 评测报告',
  storageTarget: 'asq3_report_draft',
  documentAliases: Object.freeze(['ASQ-3', 'ASQ 第三版', '年龄与发育进程问卷']),
  fields: Object.freeze([
    field(
      'questionnaireIntervalMonths',
      '问卷阶段',
      'integer',
      'month',
      ['问卷月龄', '阶段月龄'],
      2,
      60,
      true,
    ),
    field('assessmentDate', '评测日期', 'date', null, ['评测日期', '完成日期'], null, null, true),
    field(
      'domains.communication.score',
      '沟通分数',
      'decimal',
      'point',
      ['沟通', '交流', '语言理解与表达'],
      0,
      60,
      true,
    ),
    field(
      'domains.communication.result',
      '沟通报告区间',
      'text',
      null,
      ['沟通结果', '交流结果', '语言理解与表达结果'],
      null,
      null,
      true,
    ),
    field(
      'domains.grossMotor.score',
      '粗大动作分数',
      'decimal',
      'point',
      ['粗大动作', '大运动', '身体移动'],
      0,
      60,
      true,
    ),
    field(
      'domains.grossMotor.result',
      '粗大动作报告区间',
      'text',
      null,
      ['粗大动作结果', '大运动结果', '身体移动结果'],
      null,
      null,
      true,
    ),
    field(
      'domains.fineMotor.score',
      '精细动作分数',
      'decimal',
      'point',
      ['精细动作', '手眼协调'],
      0,
      60,
      true,
    ),
    field(
      'domains.fineMotor.result',
      '精细动作报告区间',
      'text',
      null,
      ['精细动作结果', '手眼协调结果'],
      null,
      null,
      true,
    ),
    field(
      'domains.problemSolving.score',
      '解决问题分数',
      'decimal',
      'point',
      ['解决问题', '认知学习'],
      0,
      60,
      true,
    ),
    field(
      'domains.problemSolving.result',
      '解决问题报告区间',
      'text',
      null,
      ['解决问题结果', '认知学习结果'],
      null,
      null,
      true,
    ),
    field(
      'domains.personalSocial.score',
      '个人社会分数',
      'decimal',
      'point',
      ['个人社会', '自理与社交'],
      0,
      60,
      true,
    ),
    field(
      'domains.personalSocial.result',
      '个人社会报告区间',
      'text',
      null,
      ['个人社会结果', '自理与社交结果'],
      null,
      null,
      true,
    ),
  ]),
} as const satisfies LocalDocumentBusinessSchema);

const CHILD_HEALTH_EXAM_SCHEMA = Object.freeze({
  id: 'child-health-exam/v1',
  version: 1,
  documentType: 'child_health_exam',
  label: '儿童健康体检报告',
  storageTarget: 'child_health_exam_draft',
  documentAliases: Object.freeze([
    '儿童健康检查记录',
    '儿童健康体检报告',
    '婴幼儿健康检查',
    '儿童保健体检',
    '儿童保健随访记录',
    '儿童健康管理服务记录',
    '体格检查',
  ]),
  fields: Object.freeze([
    field(
      'examDate',
      '体检日期',
      'date',
      null,
      ['体检日期', '检查日期', '记录日期', '保健日期'],
      null,
      null,
      true,
    ),
    field('ageMonths', '体检月龄', 'integer', 'month', ['月龄', '体检月龄', '年龄'], 0, 216, false),
    field(
      'measurements.heightCm',
      '身高/身长',
      'decimal',
      'cm',
      ['身高', '身长', '立位身高', '卧位身长', '身高（cm）', '身长（cm）'],
      20,
      220,
      false,
    ),
    field(
      'measurements.weightKg',
      '体重',
      'decimal',
      'kg',
      ['体重', '裸重', '净重', '体重（kg）'],
      0.5,
      150,
      false,
    ),
    field(
      'measurements.headCircumferenceCm',
      '头围',
      'decimal',
      'cm',
      ['头围', '头围（cm）'],
      15,
      80,
      false,
    ),
    field(
      'measurements.teethCount',
      '出牙数',
      'integer',
      'count',
      ['出牙数', '牙齿数', '乳牙数', '牙数'],
      0,
      32,
      false,
    ),
    field(
      'assessment',
      '检查结论',
      'text',
      null,
      ['检查结论', '体检结论', '发育评价', '生长发育评价', '综合意见', '医生意见'],
      null,
      null,
      false,
    ),
    field(
      'followUpDate',
      '复查/下次体检日期',
      'date',
      null,
      ['复查日期', '下次体检日期', '随访日期'],
      null,
      null,
      false,
    ),
  ]),
} as const satisfies LocalDocumentBusinessSchema);

export const LOCAL_DOCUMENT_BUSINESS_SCHEMAS = Object.freeze([
  ASQ3_SCHEMA,
  CHILD_HEALTH_EXAM_SCHEMA,
] as const satisfies readonly LocalDocumentBusinessSchema[]);

export function localDocumentBusinessSchema(
  documentType: LocalRegisteredDocumentType,
): LocalDocumentBusinessSchema {
  const schema = LOCAL_DOCUMENT_BUSINESS_SCHEMAS.find(
    (candidate) => candidate.documentType === documentType,
  );
  if (schema === undefined) throw new Error('Registered document schema is missing');
  return schema;
}

function field(
  path: string,
  label: string,
  kind: LocalDocumentFieldKind,
  unit: string | null,
  aliases: readonly string[],
  minimum: number | null,
  maximum: number | null,
  required: boolean,
): LocalDocumentFieldDefinition {
  return Object.freeze({
    path,
    label,
    kind,
    unit,
    aliases: Object.freeze([...aliases]),
    minimum,
    maximum,
    required,
  });
}
