import { rawDocumentSchema } from '@parenting-assistant/providers';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { PilotApiError } from '../http/errors.js';
import { errorResponseSchemas, strictObjectSchema } from '../http/schema.js';
import { requireCsrf, requireSession } from '../http/session.js';
import { analyzeLocalDocumentIntake } from '../local-document-intake.js';
import {
  LocalRawDocumentAnalysisError,
  projectClientOcrDocument,
} from '../local-raw-document-analysis.js';
import { beginLocalPilotOperation } from '../operation-signal.js';
import type { ValidLocalPilotAppComposition } from './composition.js';
import { LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT } from './document-input.js';
import { documentIntakeResultSchema } from './documents.js';
import { requireFamilyMemberAction } from './member-access.js';

const clientOcrBody = z.strictObject({
  document: rawDocumentSchema,
  targetDocumentType: z.enum(['auto', 'asq3_report', 'child_health_exam']).optional(),
});
const clientOcrBodyJsonSchema = z.toJSONSchema(clientOcrBody, { target: 'draft-7', io: 'input' });
// Fastify embeds this object in the generated OpenAPI schema.
delete clientOcrBodyJsonSchema.$schema;

export function registerClientOcrPreviewRoute(
  app: FastifyInstance,
  composition: ValidLocalPilotAppComposition,
): void {
  app.post<{ Body: z.infer<typeof clientOcrBody> }>(
    '/pilot/v1/documents/client-ocr-preview',
    {
      bodyLimit: LOCAL_PILOT_ASQ3_UPLOAD_BODY_LIMIT,
      schema: {
        body: clientOcrBodyJsonSchema,
        response: {
          200: strictObjectSchema(['source', ...documentIntakeResultSchema.required], {
            source: { type: 'string', const: 'client_ocr' },
            ...documentIntakeResultSchema.properties,
          }),
          ...errorResponseSchemas,
        },
      },
      // The same Zod schema drives documentation and strict validation, including cross-page
      // references, unique element IDs and table bounds. Preserve the submitted JSON types.
      validatorCompiler: () => (value: unknown) => {
        const result = clientOcrBody.safeParse(value);
        return result.success
          ? { value: result.data }
          : { error: new PilotApiError(400, 'invalid_request', 'Request rejected') };
      },
    },
    async (request, reply) => {
      const operation = beginLocalPilotOperation(request.raw, reply.raw);
      try {
        const session = requireSession(request, composition.sessionCodec);
        requireCsrf(request, composition.sessionCodec, session);
        await requireFamilyMemberAction(
          composition,
          session,
          'document:intake_preview',
          operation.signal,
        );
        const correlationId = ('client-ocr-' + request.id).slice(0, 128);
        const ocrResult = projectClientOcrDocument(request.body.document, correlationId);
        const intake = await analyzeLocalDocumentIntake({
          ocrResult,
          targetDocumentType: request.body.targetDocumentType ?? 'auto',
          semanticAnalysisConsent: false,
          correlationId,
          signal: operation.signal,
        });
        return { source: 'client_ocr', ...intake };
      } catch (error) {
        if (error instanceof LocalRawDocumentAnalysisError) {
          throw new PilotApiError(400, 'invalid_request', 'OCR document exceeds preview limits');
        }
        throw error;
      } finally {
        operation.dispose();
      }
    },
  );
}
