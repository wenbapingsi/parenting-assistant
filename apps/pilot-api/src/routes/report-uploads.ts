import { ReportReviewFieldsSchema } from '@parenting-assistant/contracts';
import {
  LocalPilotAsq3ReportValidationError,
  LocalPilotHealthExamValidationError,
} from '@parenting-assistant/db';
import { asq3ReportDataSchema, requiredAsq3ReportData } from './asq3-reports.js';
import { healthExamDataSchema, requiredHealthExamData } from './health-exams.js';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { LocalAlphaProviderAdmin } from '../local-provider-admin.js';
import { PilotApiError } from '../http/errors.js';
import { errorResponseSchemas } from '../http/schema.js';
import { requireCsrf, requireSession } from '../http/session.js';
import { beginLocalPilotOperation } from '../operation-signal.js';
import type { ValidLocalPilotAppComposition } from './composition.js';
import { requireFamilyMemberAction } from './member-access.js';

const docType = z.enum(['asq3_report', 'child_health_exam']);
const form = z.strictObject({
  // The client and PostgreSQL must use the same UUID spelling in the authenticated data.
  operationId: z
    .string()
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u),
  documentType: docType,
  mediaType: z.enum(['application/pdf', 'image/png', 'image/jpeg']),
  plainLength: z
    .int()
    .min(1)
    .max(8 * 1024 * 1024),
  cipherSha256: z.string().regex(/^[0-9a-f]{64}$/),
  key: z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/),
  iv: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
  backgroundPrefillConsent: z.literal(true),
});
const receipt = z.strictObject({
  id: z.uuid(),
  reportId: z.uuid(),
  documentType: docType,
  status: z.enum(['issued', 'planned', 'confirmed', 'filed', 'cancelled', 'expired']),
  jobId: z.uuid().nullable(),
  sourceVersion: z.literal(1).nullable(),
  ticketExpiresAt: z.string(),
  reviewExpiresAt: z.string().nullable(),
});
const upload = z.strictObject({
  url: z.string(),
  expiresAt: z.iso.datetime(),
  headers: z.strictObject({
    'content-type': z.literal('application/octet-stream'),
    'if-none-match': z.literal('*'),
    'x-amz-checksum-sha256': z.string(),
  }),
});
const jobStatus = z.enum(['queued', 'running', 'succeeded', 'failed', 'uncertain']).nullable();
const identifier = z.strictObject({ id: z.uuid() });
const reviewedForm = z
  .strictObject({
    documentType: docType,
    expectedReviewVersion: z.int().positive(),
    reviewedAgainstSource: z.literal(true),
    fields: z.unknown(),
  })
  .transform((input) => ({
    ...input,
    fields:
      input.documentType === 'asq3_report'
        ? requiredAsq3ReportData(input.fields)
        : requiredHealthExamData(input.fields),
  }));

// Use original JSON types. Coercing an unobserved tooth count from null to zero changes the report.
function validateInput(schema: z.ZodType) {
  return (value: unknown) => {
    try {
      return { value: schema.parse(value) };
    } catch {
      return { error: new PilotApiError(400, 'invalid_request', 'Request rejected') };
    }
  };
}

function json(schema: z.ZodType) {
  const out = z.toJSONSchema(schema, { target: 'draft-7' });
  delete out.$schema;
  return out;
}
const base = '/pilot/v1/report-uploads';
const response = (out: z.ZodType) => ({ 200: json(out), ...errorResponseSchemas });
const unavailable = () =>
  new PilotApiError(503, 'pilot_unavailable', 'Report uploads are unavailable');
function uploadError(error: unknown) {
  if (error instanceof PilotApiError) return error;
  if (
    error instanceof LocalPilotAsq3ReportValidationError ||
    error instanceof LocalPilotHealthExamValidationError
  )
    return new PilotApiError(400, 'invalid_request', 'Reviewed fields are invalid');
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  switch (code) {
    case 'upload_missing':
      return new PilotApiError(404, 'not_found', 'Upload not found');
    case 'invalid':
    case '22023':
      return new PilotApiError(400, 'invalid_request', 'Upload data is invalid');
    case '55000':
    case '23505':
    case 'conflict':
      return new PilotApiError(409, 'conflict', 'Upload state changed');
    case '42501':
      return new PilotApiError(403, 'forbidden', 'Request forbidden');
    case '54000':
      return new PilotApiError(429, 'resource_capacity_reached', 'Upload capacity reached');
    default:
      return unavailable();
  }
}

export function registerReportUploads(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
  admin?: LocalAlphaProviderAdmin,
) {
  type Intake = NonNullable<typeof composition.runtimeDatabase.reportUploads>;
  type Principal = Parameters<Intake['issue']>[0];
  async function run<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    action: (service: Intake, principal: Principal, signal: AbortSignal) => Promise<T>,
  ) {
    reply.header('cache-control', 'no-store');
    const operation = beginLocalPilotOperation(request.raw, reply.raw);
    try {
      const session = requireSession(request, composition.sessionCodec);
      if (request.method !== 'GET' && request.method !== 'HEAD')
        requireCsrf(request, composition.sessionCodec, session);
      await requireFamilyMemberAction(composition, session, 'report:edit_draft', operation.signal);
      const service = composition.runtimeDatabase.reportUploads;
      if (!service) throw unavailable();
      return await action(service, session.principal, operation.signal);
    } catch (error) {
      throw uploadError(error);
    } finally {
      operation.dispose();
    }
  }
  app.post<{ Body: z.infer<typeof form> }>(
    base,
    {
      bodyLimit: 4096,
      schema: {
        body: json(form),
        response: response(receipt.extend({ upload: upload.nullable() })),
      },
      validatorCompiler: () => validateInput(form),
    },
    (req, reply) =>
      run(req, reply, (service, p, signal) => {
        if (admin?.publicState(false).selectedDocumentParser !== 'docling_local')
          throw unavailable();
        return service.issue(p, req.body, signal);
      }),
  );
  app.get(
    base,
    { schema: { response: response(z.object({ items: z.array(receipt.extend({ jobStatus })) })) } },
    (req, reply) =>
      run(req, reply, async (service, p, signal) => ({ items: await service.list(p, signal) })),
  );
  const params = json(identifier);
  app.get<{ Params: { id: string } }>(
    base + '/:id',
    { schema: { params, response: response(receipt.extend({ uploaded: z.boolean() })) } },
    (req, reply) => run(req, reply, (s, p, signal) => s.get(p, req.params.id, signal)),
  );
  app.post<{ Params: { id: string } }>(
    base + '/:id/confirm',
    { bodyLimit: 256, schema: { params, response: response(receipt) } },
    (req, reply) => run(req, reply, (s, p, signal) => s.confirm(p, req.params.id, signal)),
  );
  app.get<{ Params: { id: string } }>(
    base + '/:id/review',
    {
      schema: {
        params,
        response: response(
          z.strictObject({
            id: z.uuid(),
            reportId: z.uuid(),
            documentType: docType,
            status: receipt.shape.status,
            reviewVersion: z.int(),
            jobStatus,
            outcome: z.enum(['matched', 'type_mismatch', 'no_fields']).nullable(),
            fields: ReportReviewFieldsSchema,
          }),
        ),
      },
    },
    (req, reply) => run(req, reply, (s, p, signal) => s.review(p, req.params.id, signal)),
  );
  app.post<{ Params: { id: string }; Body: Parameters<Intake['file']>[2] }>(
    base + '/:id/draft',
    {
      validatorCompiler: ({ httpPart }) =>
        validateInput(httpPart === 'params' ? identifier : reviewedForm),
      bodyLimit: 16384,
      schema: {
        params,
        body: {
          oneOf: [
            ['asq3_report', asq3ReportDataSchema],
            ['child_health_exam', healthExamDataSchema],
          ].map(([kind, fields]) => ({
            type: 'object',
            additionalProperties: false,
            required: ['documentType', 'expectedReviewVersion', 'reviewedAgainstSource', 'fields'],
            properties: {
              documentType: { type: 'string', const: kind },
              expectedReviewVersion: { type: 'integer', minimum: 1 },
              reviewedAgainstSource: { const: true },
              fields,
            },
          })),
        },
        response: response(z.strictObject({ reportId: z.uuid(), documentType: docType })),
      },
    },
    (req, reply) => run(req, reply, (s, p, signal) => s.file(p, req.params.id, req.body, signal)),
  );
  app.delete<{ Params: { id: string } }>(
    base + '/:id',
    { schema: { params, response: response(receipt) } },
    (req, reply) => run(req, reply, (s, p, signal) => s.cancel(p, req.params.id, signal)),
  );
}
