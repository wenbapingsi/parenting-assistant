import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  LOCAL_PILOT_ASQ3_INTERVAL_MONTHS,
  LocalPilotAsq3ReportPersistenceError,
  type LocalPilotAsq3Report,
  type LocalPilotAsq3ReportData,
  type LocalPilotAsq3ReportSource,
} from '@parenting-assistant/db';
import type { OcrProvider, RawDocumentProvider } from '@parenting-assistant/providers';
import type { LocalAlphaProviderAdmin } from '../local-provider-admin.js';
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
import { requireActiveAlphaMember, isChildProfileConfirmer } from './member-access.js';

import { registerLocalAlphaAsq3OcrRoutes } from './asq3-ocr.js';

import { registerLocalAlphaDocumentIntakeRoutes } from './documents.js';
import { registerLocalAlphaHealthExamPreviewRoutes } from './health-exam-preview.js';

import { hasValidPublicReportLineages, publicReportLineage } from './report-lineage.js';
import { deriveLocalPilotRequestId } from './request-id.js';

export function registerLocalAlphaAsq3ReportRoutes(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  ocrProvider?: OcrProvider,
  providerAdmin?: LocalAlphaProviderAdmin,
  localOcrFallbackProvider?: OcrProvider,
  rawDocumentProvider?: RawDocumentProvider,
): void {
  if (ocrProvider !== undefined) {
    registerLocalAlphaAsq3OcrRoutes(
      app,
      composition,
      ocrProvider,
      providerAdmin,
      localOcrFallbackProvider ??
        (ocrProvider.capabilities.execution === 'local' ? ocrProvider : undefined),
      rawDocumentProvider,
    );
    registerLocalAlphaHealthExamPreviewRoutes(
      app,
      composition,
      providerAdmin,
      localOcrFallbackProvider ??
        (ocrProvider.capabilities.execution === 'local' ? ocrProvider : undefined),
      rawDocumentProvider,
    );
    registerLocalAlphaDocumentIntakeRoutes(
      app,
      composition,
      providerAdmin,
      localOcrFallbackProvider ??
        (ocrProvider.capabilities.execution === 'local' ? ocrProvider : undefined),
      rawDocumentProvider,
    );
  }
  app.get(
    '/pilot/v1/asq3-reports',
    {
      schema: {
        response: { 200: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return publicAsq3ReportCollection(reports, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/asq3-reports',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        body: asq3ReportDraftBodySchema,
        response: { 201: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const reportId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          requiredCanonicalIdempotencyKey(request),
          operation.signal,
        );
        const draft = requiredAsq3ReportDraft(request);
        if (draft.source === undefined) {
          throw new PilotApiError(400, 'invalid_request', 'Request rejected');
        }
        try {
          await composition.runtimeDatabase.asq3Reports.createDraft(
            {
              principal: session.principal,
              reportId,
              report: draft.report,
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
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return reply.status(201).send(publicAsq3ReportCollection(reports, session.principal));
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/asq3-reports/:id/corrections',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        params: asq3ReportIdParamsSchema,
        body: asq3ReportDraftUpdateBodySchema,
        response: { 201: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const reportId = await deriveLocalPilotRequestId(
          composition,
          session.principal,
          requiredCanonicalIdempotencyKey(request),
          operation.signal,
        );
        const draft = requiredAsq3ReportDraft(request, true);
        try {
          await composition.runtimeDatabase.asq3Reports.createCorrectionDraft(
            {
              principal: session.principal,
              reportId,
              correctsReportId: requiredAsq3ReportId(request),
              expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
              report: draft.report,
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
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return reply.status(201).send(publicAsq3ReportCollection(reports, session.principal));
      } finally {
        operation.dispose();
      }
    },
  );

  app.patch(
    '/pilot/v1/asq3-reports/:id/draft',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        params: asq3ReportIdParamsSchema,
        body: asq3ReportDraftUpdateBodySchema,
        response: { 200: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const draft = requiredAsq3ReportDraft(request, true);
        try {
          await composition.runtimeDatabase.asq3Reports.updateDraft(
            {
              principal: session.principal,
              reportId: requiredAsq3ReportId(request),
              expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
              report: draft.report,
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
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return publicAsq3ReportCollection(reports, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/asq3-reports/:id/confirm',
    {
      schema: {
        params: asq3ReportIdParamsSchema,
        body: asq3ReportConfirmBodySchema,
        response: { 200: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        if (!isChildProfileConfirmer(session.principal)) {
          throw new PilotApiError(403, 'forbidden', 'Request forbidden');
        }
        const reportId = requiredAsq3ReportId(request);
        const reportsBeforeConfirm = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        const reportBeforeConfirm = reportsBeforeConfirm.find(
          (report) => report.reportId === reportId,
        );
        if (reportBeforeConfirm?.correctsId !== undefined) {
          requiredBodyBoolean(request, 'reviewedCorrectionDiff', true);
        }
        await composition.runtimeDatabase.asq3Reports.confirmDraft(
          {
            principal: session.principal,
            reportId,
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return publicAsq3ReportCollection(reports, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/asq3-reports/:id/draft',
    {
      schema: {
        params: asq3ReportIdParamsSchema,
        body: asq3ReportVersionBodySchema,
        response: { 200: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        await composition.runtimeDatabase.asq3Reports.discardDraft(
          {
            principal: session.principal,
            reportId: requiredAsq3ReportId(request),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return publicAsq3ReportCollection(reports, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.post(
    '/pilot/v1/asq3-reports/:id/deactivate',
    {
      schema: {
        params: asq3ReportIdParamsSchema,
        body: asq3ReportVersionBodySchema,
        response: { 200: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        if (!isChildProfileConfirmer(session.principal)) {
          throw new PilotApiError(403, 'forbidden', 'Request forbidden');
        }
        await composition.runtimeDatabase.asq3Reports.deactivateConfirmed(
          {
            principal: session.principal,
            reportId: requiredAsq3ReportId(request),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return publicAsq3ReportCollection(reports, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.delete(
    '/pilot/v1/asq3-reports/:id',
    {
      schema: {
        params: asq3ReportIdParamsSchema,
        body: asq3ReportPermanentDeleteBodySchema,
        response: { 200: asq3ReportCollectionResponseSchema, ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireActiveAlphaMember(composition, session, operation.signal);
        if (!isChildProfileConfirmer(session.principal)) {
          throw new PilotApiError(403, 'forbidden', 'Request forbidden');
        }
        requiredBodyBoolean(request, 'confirmPermanentDeletion', true);
        await composition.runtimeDatabase.asq3Reports.deleteReport(
          {
            principal: session.principal,
            reportId: requiredAsq3ReportId(request),
            expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
          },
          operation.signal,
        );
        const reports = await composition.runtimeDatabase.asq3Reports.list(
          { principal: session.principal },
          operation.signal,
        );
        return publicAsq3ReportCollection(reports, session.principal);
      } finally {
        operation.dispose();
      }
    },
  );

  app.get(
    '/pilot/v1/asq3-reports/:id/source',
    {
      schema: {
        params: asq3ReportIdParamsSchema,
        response: { ...errorResponseSchemas },
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        await requireActiveAlphaMember(composition, session, operation.signal);
        const reportId = requiredAsq3ReportId(request);
        const source = publicAsq3ReportSource(
          await composition.runtimeDatabase.asq3Reports.getSource(
            { principal: session.principal, reportId },
            operation.signal,
          ),
          reportId,
        );
        const extension =
          source.mimeType === 'application/pdf'
            ? 'pdf'
            : source.mimeType === 'image/jpeg'
              ? 'jpg'
              : 'png';
        reply.header(
          'content-disposition',
          `attachment; filename="asq3-report.${extension}"; filename*=UTF-8''${encodeRfc5987FileName(source.fileName)}`,
        );
        reply.header('x-content-type-options', 'nosniff');
        return reply.type(source.mimeType).send(Buffer.from(source.bytes));
      } finally {
        operation.dispose();
      }
    },
  );
}

function requiredAsq3ReportId(request: FastifyRequest): string {
  const reportId = requestParameter(request, 'id');
  if (!UUID_V7_PATTERN.test(reportId)) {
    throw new PilotApiError(404, 'not_found', 'Resource not found');
  }
  return reportId;
}

function requiredAsq3ReportDraft(
  request: FastifyRequest,
  update = false,
): Readonly<{
  report: LocalPilotAsq3ReportData;
  source:
    | Readonly<{
        fileName: string;
        mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
        bytes: Uint8Array;
      }>
    | undefined;
}> {
  let body: Record<string, unknown>;
  if (update) {
    try {
      body = exactPlainDataRecord(request.body, [
        'expectedVersion',
        'source',
        'report',
        'reviewedAgainstSource',
      ]);
      if (
        !Object.hasOwn(body, 'expectedVersion') ||
        !Object.hasOwn(body, 'report') ||
        !Object.hasOwn(body, 'reviewedAgainstSource')
      ) {
        throw new TypeError('ASQ-3 update fields are incomplete');
      }
    } catch {
      throw new PilotApiError(400, 'invalid_request', 'Request rejected');
    }
  } else {
    body = exactAsq3RequestRecord(request.body, ['source', 'report', 'reviewedAgainstSource']);
  }
  if (body['reviewedAgainstSource'] !== true) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const report = requiredAsq3ReportData(body['report']);
  if (!Object.hasOwn(body, 'source')) {
    return Object.freeze({ report, source: undefined });
  }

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
      report,
      source: Object.freeze({ fileName, mimeType, bytes: new Uint8Array(decoded) }),
    });
  } finally {
    decoded.fill(0);
  }
}

function requiredAsq3ReportData(value: unknown): LocalPilotAsq3ReportData {
  const report = exactAsq3RequestRecord(value, [
    'questionnaireIntervalMonths',
    'assessmentDate',
    'domains',
    'notes',
  ]);
  const questionnaireIntervalMonths = report['questionnaireIntervalMonths'];
  const assessmentDate = report['assessmentDate'];
  const notes = report['notes'];
  if (
    typeof questionnaireIntervalMonths !== 'number' ||
    !LOCAL_PILOT_ASQ3_INTERVAL_MONTHS.includes(
      questionnaireIntervalMonths as (typeof LOCAL_PILOT_ASQ3_INTERVAL_MONTHS)[number],
    ) ||
    typeof assessmentDate !== 'string' ||
    !isCanonicalCalendarDate(assessmentDate) ||
    typeof notes !== 'string' ||
    Buffer.byteLength(notes, 'utf8') > 2_000 ||
    hasForbiddenAsq3NotesControl(notes)
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const domains = exactAsq3RequestRecord(report['domains'], [
    'communication',
    'grossMotor',
    'fineMotor',
    'problemSolving',
    'personalSocial',
  ]);
  return Object.freeze({
    questionnaireIntervalMonths:
      questionnaireIntervalMonths as LocalPilotAsq3ReportData['questionnaireIntervalMonths'],
    assessmentDate,
    domains: Object.freeze({
      communication: requiredAsq3DomainResult(domains['communication']),
      grossMotor: requiredAsq3DomainResult(domains['grossMotor']),
      fineMotor: requiredAsq3DomainResult(domains['fineMotor']),
      problemSolving: requiredAsq3DomainResult(domains['problemSolving']),
      personalSocial: requiredAsq3DomainResult(domains['personalSocial']),
    }),
    notes,
  });
}

function requiredAsq3DomainResult(
  value: unknown,
): LocalPilotAsq3ReportData['domains']['communication'] {
  const domain = exactAsq3RequestRecord(value, ['score', 'result']);
  const score = domain['score'];
  const result = domain['result'];
  if (
    typeof score !== 'number' ||
    !Number.isFinite(score) ||
    score < 0 ||
    score > 60 ||
    (result !== 'on_schedule' &&
      result !== 'above_cutoff' &&
      result !== 'monitoring' &&
      result !== 'below_cutoff')
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({ score, result });
}

const ASQ3_CORRECTION_FIELD_PATHS = new Set([
  'questionnaireIntervalMonths',
  'assessmentDate',
  'domains.communication.score',
  'domains.communication.result',
  'domains.grossMotor.score',
  'domains.grossMotor.result',
  'domains.fineMotor.score',
  'domains.fineMotor.result',
  'domains.problemSolving.score',
  'domains.problemSolving.result',
  'domains.personalSocial.score',
  'domains.personalSocial.result',
  'notes',
]);

function publicAsq3ReportCollection(
  value: unknown,
  principal: LocalPilotPrincipal,
): Readonly<{
  canEdit: true;
  canConfirm: boolean;
  canDeactivate: boolean;
  canDelete: boolean;
  reports: readonly (ReturnType<typeof publicAsq3Report> &
    Readonly<{ canPermanentlyDelete: boolean }>)[];
}> {
  if (!Array.isArray(value)) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const snapshots = (value as readonly unknown[]).map((report) => publicAsq3Report(report));
  if (
    new Set(snapshots.map((report) => report.id)).size !== snapshots.length ||
    !hasValidPublicReportLineages(snapshots)
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const canManageLifecycle = isChildProfileConfirmer(principal);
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

function publicAsq3Report(value: unknown): Readonly<{
  id: string;
  version: number;
  status: 'draft' | 'confirmed' | 'superseded';
  report: LocalPilotAsq3ReportData;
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
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const snapshot = value as LocalPilotAsq3Report;
  const confirmedAt = snapshot.confirmedAt ?? null;
  const retiredAt = snapshot.retiredAt ?? null;
  const retirementReason = snapshot.retirementReason ?? null;
  const discardedDraft = retirementReason === 'discarded_draft';
  const deactivatedConfirmed = retirementReason === 'deactivated_confirmed';
  const correctedFromId = snapshot.correctsId ?? null;
  if (
    !UUID_V7_PATTERN.test(snapshot.reportId) ||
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
    (confirmedAt !== null &&
      (typeof confirmedAt !== 'string' || !isCanonicalIsoInstant(confirmedAt))) ||
    (retiredAt !== null && (typeof retiredAt !== 'string' || !isCanonicalIsoInstant(retiredAt))) ||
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
    (confirmedAt !== null && retiredAt !== null && retiredAt < confirmedAt) ||
    (snapshot.status === 'confirmed' && snapshot.updatedAt !== confirmedAt) ||
    (snapshot.status === 'superseded' && snapshot.updatedAt !== retiredAt)
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const lineage = publicReportLineage(
    {
      id: snapshot.reportId,
      lineageRootId: snapshot.lineageRootId,
      correctedFromId,
      revisionNumber: snapshot.revisionNumber,
      isCurrent: snapshot.isCurrent,
      changedFields: snapshot.changedFields,
      sourceChanged: snapshot.sourceChanged,
      status: snapshot.status,
    },
    ASQ3_CORRECTION_FIELD_PATHS,
    () => new LocalPilotAsq3ReportPersistenceError(),
  );
  const report = publicAsq3ReportData(snapshot.report);
  const source = publicAsq3SourceMetadata(snapshot.source);
  return Object.freeze({
    id: snapshot.reportId,
    version: snapshot.version,
    status: snapshot.status,
    report,
    source,
    createdAt: snapshot.createdAt,
    updatedAt: snapshot.updatedAt,
    confirmedAt,
    retiredAt,
    ...lineage,
  });
}

function publicAsq3ReportData(value: unknown): LocalPilotAsq3ReportData {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const report = value as Record<string, unknown>;
  const questionnaireIntervalMonths = report['questionnaireIntervalMonths'];
  const assessmentDate = report['assessmentDate'];
  const notes = report['notes'];
  const domains = report['domains'];
  if (
    typeof questionnaireIntervalMonths !== 'number' ||
    !LOCAL_PILOT_ASQ3_INTERVAL_MONTHS.includes(
      questionnaireIntervalMonths as (typeof LOCAL_PILOT_ASQ3_INTERVAL_MONTHS)[number],
    ) ||
    typeof assessmentDate !== 'string' ||
    !isCanonicalCalendarDate(assessmentDate) ||
    typeof notes !== 'string' ||
    Buffer.byteLength(notes, 'utf8') > 2_000 ||
    hasForbiddenAsq3NotesControl(notes) ||
    typeof domains !== 'object' ||
    domains === null ||
    Array.isArray(domains)
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const candidateDomains = domains as Record<string, unknown>;
  return Object.freeze({
    questionnaireIntervalMonths:
      questionnaireIntervalMonths as LocalPilotAsq3ReportData['questionnaireIntervalMonths'],
    assessmentDate,
    domains: Object.freeze({
      communication: publicAsq3DomainResult(candidateDomains['communication']),
      grossMotor: publicAsq3DomainResult(candidateDomains['grossMotor']),
      fineMotor: publicAsq3DomainResult(candidateDomains['fineMotor']),
      problemSolving: publicAsq3DomainResult(candidateDomains['problemSolving']),
      personalSocial: publicAsq3DomainResult(candidateDomains['personalSocial']),
    }),
    notes,
  });
}

function publicAsq3DomainResult(
  value: unknown,
): LocalPilotAsq3ReportData['domains']['communication'] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  const domain = value as Record<string, unknown>;
  const score = domain['score'];
  const result = domain['result'];
  if (
    typeof score !== 'number' ||
    !Number.isFinite(score) ||
    score < 0 ||
    score > 60 ||
    (result !== 'on_schedule' &&
      result !== 'above_cutoff' &&
      result !== 'monitoring' &&
      result !== 'below_cutoff')
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  return Object.freeze({ score, result });
}

function publicAsq3SourceMetadata(value: unknown): Readonly<{
  fileName: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  sizeBytes: number;
}> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotAsq3ReportPersistenceError();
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
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  return Object.freeze({ fileName, mimeType, sizeBytes: sizeBytes as number });
}

function publicAsq3ReportSource(
  value: LocalPilotAsq3ReportSource | undefined,
  reportId: string,
): Readonly<{
  fileName: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  bytes: Uint8Array;
}> {
  if (value === undefined) {
    throw new PilotApiError(404, 'not_found', 'Resource not found');
  }
  const metadata = publicAsq3SourceMetadata(value);
  if (
    value.reportId !== reportId ||
    !Number.isSafeInteger(value.version) ||
    value.version < 1 ||
    !(value.bytes instanceof Uint8Array) ||
    value.bytes.byteLength !== metadata.sizeBytes
  ) {
    throw new LocalPilotAsq3ReportPersistenceError();
  }
  return Object.freeze({
    fileName: metadata.fileName,
    mimeType: metadata.mimeType,
    bytes: value.bytes,
  });
}

function hasForbiddenAsq3NotesControl(value: string): boolean {
  return [...value].some((character) => character !== '\n' && /\p{Cc}/u.test(character));
}

const asq3DomainResultSchema = strictObjectSchema(['score', 'result'], {
  score: { type: 'number', minimum: 0, maximum: 60 },
  result: { type: 'string', enum: ['on_schedule', 'above_cutoff', 'monitoring', 'below_cutoff'] },
});

const asq3DomainsSchema = strictObjectSchema(
  ['communication', 'grossMotor', 'fineMotor', 'problemSolving', 'personalSocial'],
  {
    communication: asq3DomainResultSchema,
    grossMotor: asq3DomainResultSchema,
    fineMotor: asq3DomainResultSchema,
    problemSolving: asq3DomainResultSchema,
    personalSocial: asq3DomainResultSchema,
  },
);

const asq3ReportDataSchema = strictObjectSchema(
  ['questionnaireIntervalMonths', 'assessmentDate', 'domains', 'notes'],
  {
    questionnaireIntervalMonths: {
      type: 'number',
      enum: [...LOCAL_PILOT_ASQ3_INTERVAL_MONTHS],
    },
    assessmentDate: {
      type: 'string',
      minLength: 10,
      maxLength: 10,
      pattern: '^\\d{4}-\\d{2}-\\d{2}$',
    },
    domains: asq3DomainsSchema,
    notes: { type: 'string', maxLength: 2_000 },
  },
);

const asq3ReportDraftBodySchema = strictObjectSchema(
  ['source', 'report', 'reviewedAgainstSource'],
  {
    source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
      fileName: { type: 'string', minLength: 1, maxLength: 255 },
      mimeType: asq3SourceMimeTypeSchema,
      dataBase64: {
        type: 'string',
        minLength: 4,
        maxLength: LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH,
      },
    }),
    report: asq3ReportDataSchema,
    reviewedAgainstSource: { type: 'boolean', const: true },
  },
);

const asq3ReportDraftUpdateBodySchema = strictObjectSchema(
  ['expectedVersion', 'report', 'reviewedAgainstSource'],
  {
    expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    source: strictObjectSchema(['fileName', 'mimeType', 'dataBase64'], {
      fileName: { type: 'string', minLength: 1, maxLength: 255 },
      mimeType: asq3SourceMimeTypeSchema,
      dataBase64: {
        type: 'string',
        minLength: 4,
        maxLength: LOCAL_PILOT_ASQ3_BASE64_MAX_LENGTH,
      },
    }),
    report: asq3ReportDataSchema,
    reviewedAgainstSource: { type: 'boolean', const: true },
  },
);

const asq3ReportVersionBodySchema = strictObjectSchema(['expectedVersion'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
});

const asq3ReportConfirmBodySchema = strictObjectSchema(['expectedVersion'], {
  expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
  reviewedCorrectionDiff: { type: 'boolean', const: true },
});

const asq3ReportPermanentDeleteBodySchema = strictObjectSchema(
  ['expectedVersion', 'confirmPermanentDeletion'],
  {
    expectedVersion: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    confirmPermanentDeletion: { type: 'boolean', const: true },
  },
);

const asq3ReportIdParamsSchema = strictObjectSchema(['id'], {
  id: { type: 'string' },
});

const asq3SourceMetadataResponseSchema = strictObjectSchema(['fileName', 'mimeType', 'sizeBytes'], {
  fileName: { type: 'string' },
  mimeType: asq3SourceMimeTypeSchema,
  sizeBytes: { type: 'integer', minimum: 1, maximum: LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES },
});

const asq3ReportResponseSchema = strictObjectSchema(
  [
    'id',
    'version',
    'status',
    'report',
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
    version: { type: 'integer', minimum: 1, maximum: 2_147_483_647 },
    status: { type: 'string', enum: ['draft', 'confirmed', 'superseded'] },
    report: asq3ReportDataSchema,
    source: asq3SourceMetadataResponseSchema,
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
            maxItems: ASQ3_CORRECTION_FIELD_PATHS.size,
            uniqueItems: true,
            items: { type: 'string', enum: [...ASQ3_CORRECTION_FIELD_PATHS] },
          },
          sourceChanged: { type: 'boolean' },
        }),
        { type: 'null' },
      ],
    },
    canPermanentlyDelete: { type: 'boolean' },
  },
);

const asq3ReportCollectionResponseSchema = strictObjectSchema(
  ['canEdit', 'canConfirm', 'canDeactivate', 'canDelete', 'reports'],
  {
    canEdit: { type: 'boolean', const: true },
    canConfirm: { type: 'boolean' },
    canDeactivate: { type: 'boolean' },
    canDelete: { type: 'boolean' },
    reports: { type: 'array', items: asq3ReportResponseSchema },
  },
);
