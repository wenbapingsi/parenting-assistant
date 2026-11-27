import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  LocalPilotHealthExamPersistenceError,
  type LocalPilotHealthExam,
  type LocalPilotHealthExamData,
  type LocalPilotHealthExamSource,
} from '@parenting-assistant/db';
import { beginLocalPilotOperation } from '../operation-signal.js';
import type { LocalPilotPrincipal } from '../session-codec.js';
import { PilotApiError } from '../http/errors.js';
import { errorResponseSchemas, strictObjectSchema } from '../http/schema.js';
import {
  UUID_V7_PATTERN,
  exactPlainDataRecord,
  isCanonicalIsoInstant,
  requestParameter,
  requiredBodyBoolean,
  requiredBodyInteger,
  requiredCanonicalIdempotencyKey,
  isCanonicalCalendarDate,
} from '../http/request.js';
import { requireCsrf, requireSession } from '../http/session.js';
import type { ValidLocalPilotAppComposition } from './composition.js';
import {
  LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
  encodeRfc5987FileName,
  exactAsq3RequestRecord,
  LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH,
  LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
  asq3SourceMimeTypeSchema,
  isAsq3SourceMimeType,
  isValidAsq3SourceFileName,
} from './document-input.js';
import { requireActiveAlphaMember, isLegacyReportConfirmer } from './member-access.js';

import { hasValidPublicReportLineages, publicReportLineage } from './report-lineage.js';
import { deriveLocalPilotRequestId } from './request-id.js';

export function registerLocalAlphaHealthExamRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  const collection = async (principal: LocalPilotPrincipal, signal: AbortSignal) =>
    publicHealthExamCollection(
      await composition.runtimeDatabase.healthExams.list({ principal }, signal),
      principal,
    );

  app.get(
    '/pilot/v1/health-exams',
    {
      schema: {
        response: { 200: healthExamCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        return await collection(session.principal, operation.signal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/health-exams',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        body: healthExamDraftBodySchema,
        response: { 201: healthExamCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const examId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          requiredCanonicalIdempotencyKey(request),
          operation.signal,
        );
        const draft = requiredHealthExamDraft(request);
        if (draft.source === undefined) {
          throw new PilotApiError(400, 'invalid_request', 'Request rejected');
        }
        try {
          await composition.runtimeDatabase.healthExams.createDraft(
            {
              principal: session.principal,
              examId,
              exam: draft.exam,
              source: {
                filename: draft.source.fileName,
                mediaType: draft.source.mimeType,
                bytes: draft.source.bytes,
              },
            },
            operation.signal,
          );
        } finally {
          draft.source.bytes.fill(0);
        }
        return reply.status(201).send(await collection(session.principal, operation.signal));
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/health-exams/:id/corrections',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        params: healthExamIdParamsSchema,
        body: healthExamDraftUpdateBodySchema,
        response: { 201: healthExamCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const examId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          requiredCanonicalIdempotencyKey(request),
          operation.signal,
        );
        const draft = requiredHealthExamDraft(request, true);
        try {
          await composition.runtimeDatabase.healthExams.createCorrectionDraft(
            {
              principal: session.principal,
              examId,
              correctsExamId: requiredHealthExamId(request),
              expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
              exam: draft.exam,
              ...(draft.source === undefined
                ? {}
                : {
                    source: {
                      filename: draft.source.fileName,
                      mediaType: draft.source.mimeType,
                      bytes: draft.source.bytes,
                    },
                  }),
            },
            operation.signal,
          );
        } finally {
          draft.source?.bytes.fill(0);
        }
        return reply.status(201).send(await collection(session.principal, operation.signal));
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/health-exams/:id/draft',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        params: healthExamIdParamsSchema,
        body: healthExamDraftUpdateBodySchema,
        response: { 200: healthExamCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const draft = requiredHealthExamDraft(request, true);
        try {
          await composition.runtimeDatabase.healthExams.updateDraft(
            {
              principal: session.principal,
              examId: requiredHealthExamId(request),
              expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
              exam: draft.exam,
              ...(draft.source === undefined
                ? {}
                : {
                    source: {
                      filename: draft.source.fileName,
                      mediaType: draft.source.mimeType,
                      bytes: draft.source.bytes,
                    },
                  }),
            },
            operation.signal,
          );
        } finally {
          draft.source?.bytes.fill(0);
        }
        return await collection(session.principal, operation.signal);
      } finally {
        operation.dispose();
      }
    },
  );

  const lifecycle = (
    path: '/pilot/v1/health-exams/:id/confirm' | '/pilot/v1/health-exams/:id/deactivate',
    action: 'confirm' | 'deactivate',
  ) => {
    app.post(
      path,
      {
        schema: {
          params: healthExamIdParamsSchema,
          body: action === 'confirm' ? healthExamConfirmBodySchema : healthExamVersionBodySchema,
          response: { 200: healthExamCollectionResponseSchema, ...errorResponseSchemas },
        },
      },
      async (request, reply) => {
        const operation = beginLocalPilotOperation(request.raw, reply.raw);
        try {
          const session = requireSession(request, composition.sessionCodec);
          requireCsrf(request, composition.sessionCodec, session);
          await requireActiveAlphaMember(composition, session, operation.signal);
          if (!isLegacyReportConfirmer(session.principal)) {
            throw new PilotApiError(403, 'forbidden', 'Request forbidden');
          }
          const examId = requiredHealthExamId(request);
          if (action === 'confirm') {
            const reportsBeforeConfirm = await composition.runtimeDatabase.healthExams.list(
              { principal: session.principal },
              operation.signal,
            );
            const reportBeforeConfirm = reportsBeforeConfirm.find(
              (report) => report.examId === examId,
            );
            if (reportBeforeConfirm?.correctsId !== undefined) {
              requiredBodyBoolean(request, 'reviewedCorrectionDiff', true);
            }
          }
          const input = {
            principal: session.principal,
            examId,
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          };
          if (action === 'confirm') {
            await composition.runtimeDatabase.healthExams.confirmDraft(input, operation.signal);
          } else {
            await composition.runtimeDatabase.healthExams.deactivateConfirmed(
              input,
              operation.signal,
            );
          }
          return await collection(session.principal, operation.signal);
        } finally {
          operation.dispose();
        }
      },
    );
  };
  lifecycle('/pilot/v1/health-exams/:id/confirm', 'confirm');
  lifecycle('/pilot/v1/health-exams/:id/deactivate', 'deactivate');

  app.delete(
    '/pilot/v1/health-exams/:id/draft',
    {
      schema: {
        params: healthExamIdParamsSchema,
        body: healthExamVersionBodySchema,
        response: { 200: healthExamCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        await composition.runtimeDatabase.healthExams.discardDraft(
          {
            principal: session.principal,
            examId: requiredHealthExamId(request),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return await collection(session.principal, operation.signal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/health-exams/:id',
    {
      schema: {
        params: healthExamIdParamsSchema,
        body: healthExamPermanentDeleteBodySchema,
        response: { 200: healthExamCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        if (!isLegacyReportConfirmer(session.principal)) {
          throw new PilotApiError(403, 'forbidden', 'Request forbidden');
        }
        requiredBodyBoolean(request, 'confirmPermanentDeletion', true);
        await composition.runtimeDatabase.healthExams.deleteExam(
          {
            principal: session.principal,
            examId: requiredHealthExamId(request),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        return await collection(session.principal, operation.signal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/health-exams/:id/source',
    { schema: { params: healthExamIdParamsSchema, response: { ...errorResponseSchemas } } },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const examId = requiredHealthExamId(request);
        const source = publicHealthExamSource(
          await composition.runtimeDatabase.healthExams.getSource(
            { principal: session.principal, examId },
            operation.signal,
          ),
          examId,
        );
        const extension =
          source.mimeType === 'application/pdf'
            ? 'pdf'
            : source.mimeType === 'image/jpeg'
              ? 'jpg'
              : 'png';
        reply.header(
          'content-disposition',
          `attachment; filename="health-exam.${extension}"; filename*=UTF-8''${encodeRfc5987FileName(source.fileName)}`,
        );
        reply.header('x-content-type-options', 'nosniff');
        return reply.type(source.mimeType).send(Buffer.from(source.bytes));
      } finally {
        operation.dispose();
      }
    },
  );
}

function requiredHealthExamId(request: FastifyRequest): string {
  const examId = requestParameter(request, 'id');
  if (!UUID_V7_PATTERN.test(examId)) {
    throw new PilotApiError(404, 'not_found', 'Resource not found');
  }
  return examId;
}

function requiredHealthExamDraft(
  request: FastifyRequest,
  update = false,
): Readonly<{
  exam: LocalPilotHealthExamData;
  source:
    | Readonly<{
        fileName: string;
        mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
        bytes: Uint8Array;
      }>
    | undefined;
}> {
  let body: Record<string, unknown>;
  try {
    body = exactPlainDataRecord(
      request.body,
      update
        ? ['expectedVersion', 'source', 'exam', 'reviewedAgainstSource']
        : ['source', 'exam', 'reviewedAgainstSource'],
    );
    const required = update
      ? ['expectedVersion', 'exam', 'reviewedAgainstSource']
      : ['source', 'exam', 'reviewedAgainstSource'];
    if (required.some((key) => !Object.hasOwn(body, key))) {
      throw new TypeError('Health-exam draft fields are incomplete');
    }
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  if (body['reviewedAgainstSource'] !== true) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const exam = requiredHealthExamData(body['exam']);
  if (!Object.hasOwn(body, 'source')) return Object.freeze({ exam, source: undefined });
  const source = exactAsq3RequestRecord(body['source'], ['fileName', 'mimeType', 'dataBase64']);
  const fileName = source['fileName'];
  const mimeType = source['mimeType'];
  const dataBase64 = source['dataBase64'];
  if (
    typeof fileName !== 'string' ||
    !isValidAsq3SourceFileName(fileName) ||
    !isAsq3SourceMimeType(mimeType) ||
    typeof dataBase64 !== 'string' ||
    dataBase64.length < 4 ||
    dataBase64.length > LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const decoded = Buffer.from(dataBase64, 'base64');
  try {
    if (
      decoded.byteLength < 1 ||
      decoded.byteLength > LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES ||
      decoded.toString('base64') !== dataBase64
    ) {
      throw new PilotApiError(400, 'invalid_request', 'Request rejected');
    }
    return Object.freeze({
      exam,
      source: Object.freeze({ fileName, mimeType, bytes: new Uint8Array(decoded) }),
    });
  } finally {
    decoded.fill(0);
  }
}

function requiredHealthExamData(value: unknown): LocalPilotHealthExamData {
  const exam = exactAsq3RequestRecord(value, [
    'examDate',
    'ageMonths',
    'measurements',
    'assessment',
    'followUpDate',
  ]);
  const measurements = exactAsq3RequestRecord(exam['measurements'], [
    'heightCm',
    'weightKg',
    'headCircumferenceCm',
    'teethCount',
  ]);
  const examDate = exam['examDate'];
  const ageMonths = exam['ageMonths'];
  const assessment = exam['assessment'];
  const followUpDate = exam['followUpDate'];
  const heightCm = measurements['heightCm'];
  const weightKg = measurements['weightKg'];
  const headCircumferenceCm = measurements['headCircumferenceCm'];
  const teethCount = measurements['teethCount'];
  if (
    typeof examDate !== 'string' ||
    !isCanonicalCalendarDate(examDate) ||
    !Number.isSafeInteger(ageMonths) ||
    (ageMonths as number) < 0 ||
    (ageMonths as number) > 216 ||
    !isFiniteRange(heightCm, 20, 220) ||
    !isFiniteRange(weightKg, 0.5, 150) ||
    (headCircumferenceCm !== null && !isFiniteRange(headCircumferenceCm, 15, 80)) ||
    (teethCount !== null &&
      (!Number.isSafeInteger(teethCount) ||
        (teethCount as number) < 0 ||
        (teethCount as number) > 32)) ||
    typeof assessment !== 'string' ||
    assessment !== assessment.trim() ||
    Buffer.byteLength(assessment, 'utf8') > 2_000 ||
    hasForbiddenHealthExamTextControl(assessment) ||
    (followUpDate !== null &&
      (typeof followUpDate !== 'string' ||
        !isCanonicalCalendarDate(followUpDate) ||
        followUpDate < examDate))
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    examDate,
    ageMonths: ageMonths as number,
    measurements: Object.freeze({
      heightCm,
      weightKg,
      headCircumferenceCm,
      teethCount: teethCount as number | null,
    }),
    assessment,
    followUpDate,
  });
}

function isFiniteRange(value: unknown, minimum: number, maximum: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    !Object.is(value, -0) &&
    value >= minimum &&
    value <= maximum
  );
}

function hasForbiddenHealthExamTextControl(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return (codePoint <= 0x1f && codePoint !== 0x0a) || (codePoint >= 0x7f && codePoint <= 0x9f);
  });
}

const HEALTH_EXAM_CORRECTION_FIELD_PATHS = new Set([
  'examDate',
  'ageMonths',
  'measurements.heightCm',
  'measurements.weightKg',
  'measurements.headCircumferenceCm',
  'measurements.teethCount',
  'assessment',
  'followUpDate',
]);

function publicHealthExamCollection(
  value: unknown,
  principal: LocalPilotPrincipal,
): Readonly<{
  canEdit: true;
  canConfirm: boolean;
  canDeactivate: boolean;
  canDelete: boolean;
  reports: readonly (ReturnType<typeof publicHealthExam> &
    Readonly<{ canPermanentlyDelete: boolean }>)[];
}> {
  if (!Array.isArray(value)) throw new LocalPilotHealthExamPersistenceError();
  const snapshots = (value as readonly unknown[]).map((report) => publicHealthExam(report));
  if (
    new Set(snapshots.map(({ id }) => id)).size !== snapshots.length ||
    !hasValidPublicReportLineages(snapshots)
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  const canManageLifecycle = isLegacyReportConfirmer(principal);
  const referencedIds = new Set(
    snapshots.flatMap(({ correctedFromId }) => (correctedFromId === null ? [] : [correctedFromId])),
  );
  const reports = snapshots.map((report) =>
    Object.freeze({
      ...report,
      canPermanentlyDelete:
        canManageLifecycle &&
        !referencedIds.has(report.id) &&
        (report.correctedFromId === null ||
          (report.status === 'superseded' && report.confirmedAt === null)),
    }),
  );
  return Object.freeze({
    canEdit: true as const,
    canConfirm: canManageLifecycle,
    canDeactivate: canManageLifecycle,
    canDelete: canManageLifecycle,
    reports: Object.freeze(reports),
  });
}

function publicHealthExam(value: unknown): Readonly<{
  id: string;
  schemaId: 'child-health-exam/v1';
  version: number;
  status: 'draft' | 'confirmed' | 'superseded';
  exam: LocalPilotHealthExamData;
  source: Readonly<{ fileName: string; mimeType: string; sizeBytes: number }>;
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  retiredAt: string | null;
  lineageRootId: string;
  correctedFromId: string | null;
  revisionNumber: number;
  isCurrent: boolean;
  correctionDiff: Readonly<{ changedFields: readonly string[]; sourceChanged: boolean }> | null;
}> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  const snapshot = value as LocalPilotHealthExam;
  const confirmedAt = snapshot.confirmedAt ?? null;
  const retiredAt = snapshot.retiredAt ?? null;
  const retirementReason = snapshot.retirementReason ?? null;
  const discardedDraft = retirementReason === 'discarded_draft';
  const deactivatedConfirmed = retirementReason === 'deactivated_confirmed';
  const correctedFromId = snapshot.correctsId ?? null;
  if (
    !UUID_V7_PATTERN.test(snapshot.examId) ||
    snapshot.schemaId !== 'child-health-exam/v1' ||
    !Number.isSafeInteger(snapshot.version) ||
    snapshot.version < 1 ||
    snapshot.version > 2_147_483_647 ||
    (snapshot.status !== 'draft' &&
      snapshot.status !== 'confirmed' &&
      snapshot.status !== 'superseded') ||
    typeof snapshot.createdAt !== 'string' ||
    !isCanonicalIsoInstant(snapshot.createdAt) ||
    typeof snapshot.updatedAt !== 'string' ||
    !isCanonicalIsoInstant(snapshot.updatedAt) ||
    snapshot.updatedAt < snapshot.createdAt ||
    (confirmedAt !== null && !isCanonicalIsoInstant(confirmedAt)) ||
    (retiredAt !== null && !isCanonicalIsoInstant(retiredAt)) ||
    (snapshot.status === 'draft' &&
      (confirmedAt !== null || retiredAt !== null || retirementReason !== null)) ||
    (snapshot.status === 'confirmed' &&
      (confirmedAt === null || retiredAt !== null || retirementReason !== null)) ||
    (snapshot.status === 'superseded' &&
      (retiredAt === null || (!discardedDraft && !deactivatedConfirmed))) ||
    (discardedDraft && confirmedAt !== null) ||
    (deactivatedConfirmed && confirmedAt === null) ||
    (confirmedAt !== null && confirmedAt < snapshot.createdAt) ||
    (retiredAt !== null && retiredAt < snapshot.createdAt) ||
    (confirmedAt !== null && retiredAt !== null && retiredAt < confirmedAt)
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  const lineage = publicReportLineage(
    {
      id: snapshot.examId,
      lineageRootId: snapshot.lineageRootId,
      correctedFromId,
      revisionNumber: snapshot.revisionNumber,
      isCurrent: snapshot.isCurrent,
      changedFields: snapshot.changedFields,
      sourceChanged: snapshot.sourceChanged,
      status: snapshot.status,
    },
    HEALTH_EXAM_CORRECTION_FIELD_PATHS,
    () => new LocalPilotHealthExamPersistenceError(),
  );
  return Object.freeze({
    id: snapshot.examId,
    schemaId: 'child-health-exam/v1' as const,
    version: snapshot.version,
    status: snapshot.status,
    exam: publicHealthExamData(snapshot.exam),
    source: publicHealthExamSourceMetadata(snapshot.source),
    createdAt: snapshot.createdAt,
    updatedAt: snapshot.updatedAt,
    confirmedAt,
    retiredAt,
    ...lineage,
  });
}

function publicHealthExamData(value: unknown): LocalPilotHealthExamData {
  try {
    return requiredHealthExamData(value);
  } catch {
    throw new LocalPilotHealthExamPersistenceError();
  }
}

function publicHealthExamSourceMetadata(value: unknown): Readonly<{
  fileName: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  sizeBytes: number;
}> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  const source = value as Record<string, unknown>;
  const fileName = source['filename'];
  const mimeType = source['mediaType'];
  const sizeBytes = source['byteSize'];
  if (
    typeof fileName !== 'string' ||
    !isValidAsq3SourceFileName(fileName) ||
    !isAsq3SourceMimeType(mimeType) ||
    !Number.isSafeInteger(sizeBytes) ||
    (sizeBytes as number) < 1 ||
    (sizeBytes as number) > LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  return Object.freeze({ fileName, mimeType, sizeBytes: sizeBytes as number });
}

function publicHealthExamSource(
  value: LocalPilotHealthExamSource | undefined,
  examId: string,
): Readonly<{
  fileName: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  bytes: Uint8Array;
}> {
  if (value === undefined) throw new PilotApiError(404, 'not_found', 'Resource not found');
  const metadata = publicHealthExamSourceMetadata(value);
  if (
    value.examId !== examId ||
    !Number.isSafeInteger(value.version) ||
    value.version < 1 ||
    !(value.bytes instanceof Uint8Array) ||
    value.bytes.byteLength !== metadata.sizeBytes
  ) {
    throw new LocalPilotHealthExamPersistenceError();
  }
  return Object.freeze({
    fileName: metadata.fileName,
    mimeType: metadata.mimeType,
    bytes: value.bytes,
  });
}

const healthExamDataSchema = strictObjectSchema(
  ['examDate', 'ageMonths', 'measurements', 'assessment', 'followUpDate'],
  {
    examDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    ageMonths: { type: 'integer', minimum: 0, maximum: 216 },
    measurements: strictObjectSchema(
      ['heightCm', 'weightKg', 'headCircumferenceCm', 'teethCount'],
      {
        heightCm: { type: 'number', minimum: 20, maximum: 220 },
        weightKg: { type: 'number', minimum: 0.5, maximum: 150 },
        headCircumferenceCm: {
          anyOf: [{ type: 'number', minimum: 15, maximum: 80 }, { type: 'null' }],
        },
        teethCount: {
          anyOf: [{ type: 'integer', minimum: 0, maximum: 32 }, { type: 'null' }],
        },
      },
    ),
    assessment: { type: 'string', maxLength: 2_000 },
    followUpDate: {
      anyOf: [{ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, { type: 'null' }],
    },
  },
);

const healthExamDraftBodySchema = strictObjectSchema(['source', 'exam', 'reviewedAgainstSource'], {
  source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
    fileName: { type: 'string', minLength: 1, maxLength: 255 },
    mimeType: asq3SourceMimeTypeSchema,
    dataBase64: { type: 'string', minLength: 4, maxLength: LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH },
  }),
  exam: healthExamDataSchema,
  reviewedAgainstSource: { type: 'boolean', const: true },
});

const healthExamDraftUpdateBodySchema = strictObjectSchema(
  ['expectedVersion', 'exam', 'reviewedAgainstSource'],
  {
    expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
      fileName: { type: 'string', minLength: 1, maxLength: 255 },
      mimeType: asq3SourceMimeTypeSchema,
      dataBase64: { type: 'string', minLength: 4, maxLength: LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH },
    }),
    exam: healthExamDataSchema,
    reviewedAgainstSource: { type: 'boolean', const: true },
  },
);

const healthExamVersionBodySchema = strictObjectSchema(['expectedVersion'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
});

const healthExamConfirmBodySchema = strictObjectSchema(['expectedVersion'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  reviewedCorrectionDiff: { type: 'boolean', const: true },
});

const healthExamPermanentDeleteBodySchema = strictObjectSchema(
  ['expectedVersion', 'confirmPermanentDeletion'],
  {
    expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    confirmPermanentDeletion: { type: 'boolean', const: true },
  },
);

const healthExamIdParamsSchema = strictObjectSchema(['id'], { id: { type: 'string' } });

const healthExamSourceMetadataResponseSchema = strictObjectSchema(
  ['fileName', 'mimeType', 'sizeBytes'],
  {
    fileName: { type: 'string' },
    mimeType: asq3SourceMimeTypeSchema,
    sizeBytes: { type: 'integer', minimum: 1, maximum: LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES },
  },
);

const healthExamResponseSchema = strictObjectSchema(
  [
    'id',
    'schemaId',
    'version',
    'status',
    'exam',
    'source',
    'createdAt',
    'updatedAt',
    'confirmedAt',
    'retiredAt',
    'lineageRootId',
    'correctedFromId',
    'revisionNumber',
    'isCurrent',
    'correctionDiff',
    'canPermanentlyDelete',
  ],
  {
    id: { type: 'string' },
    schemaId: { type: 'string', const: 'child-health-exam/v1' },
    version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    status: { type: 'string', enum: ['draft', 'confirmed', 'superseded'] },
    exam: healthExamDataSchema,
    source: healthExamSourceMetadataResponseSchema,
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    confirmedAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    retiredAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    lineageRootId: { type: 'string', pattern: UUID_V7_PATTERN.source },
    correctedFromId: {
      anyOf: [{ type: 'string', pattern: UUID_V7_PATTERN.source }, { type: 'null' }],
    },
    revisionNumber: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    isCurrent: { type: 'boolean' },
    correctionDiff: {
      anyOf: [
        strictObjectSchema(['changedFields', 'sourceChanged'], {
          changedFields: {
            type: 'array',
            maxItems: HEALTH_EXAM_CORRECTION_FIELD_PATHS.size,
            uniqueItems: true,
            items: { type: 'string', enum: [...HEALTH_EXAM_CORRECTION_FIELD_PATHS] },
          },
          sourceChanged: { type: 'boolean' },
        }),
        { type: 'null' },
      ],
    },
    canPermanentlyDelete: { type: 'boolean' },
  },
);

const healthExamCollectionResponseSchema = strictObjectSchema(
  ['canEdit', 'canConfirm', 'canDeactivate', 'canDelete', 'reports'],
  {
    canEdit: { type: 'boolean', const: true },
    canConfirm: { type: 'boolean' },
    canDeactivate: { type: 'boolean' },
    canDelete: { type: 'boolean' },
    reports: { type: 'array', maxItems: 256, items: healthExamResponseSchema },
  },
);
