// Key by the schema object used by the handler. An unrelated API can have identical JSON
// fields today and still evolve independently under its own contract.
import * as asq3 from '../apps/pilot-api/dist/routes/asq3-reports.js';
import * as exams from '../apps/pilot-api/dist/routes/health-exams.js';
import * as profile from '../apps/pilot-api/dist/routes/child-profile.js';
import * as journals from '../apps/pilot-api/dist/routes/child-growth-journals.js';
import * as books from '../apps/pilot-api/dist/routes/books.js';
import * as toys from '../apps/pilot-api/dist/routes/toys.js';
import { workspaceTurnResponseSchema } from '../apps/pilot-api/dist/routes/conversation-schemas.js';
import {
  knowledgeEngineStateResponseSchema,
  knowledgeSourceCollectionResponseSchema,
} from '../apps/pilot-api/dist/routes/admin/knowledge-schemas.js';
import { providerAdminStateResponseSchema } from '../apps/pilot-api/dist/routes/admin/provider-schemas.js';
import {
  localAlphaQualityRunResponseSchema,
  runDataScopeSchema,
} from '../apps/pilot-api/dist/local-quality-diagnostics.js';

const businessSchemas = {
  Asq3ReportCollection: asq3.asq3ReportCollectionResponseSchema,
  Asq3ReportData: asq3.asq3ReportDataSchema,
  Asq3DomainResult: asq3.asq3DomainResultSchema,
  HealthExamCollection: exams.healthExamCollectionResponseSchema,
  HealthExamData: exams.healthExamDataSchema,
  ChildProfileState: profile.childProfileStateResponseSchema,
  ChildProfileData: profile.childProfileDataSchema,
  ChildProfileSnapshot: profile.childProfileSnapshotResponseSchema,
  ChildGrowthJournalMutation: journals.childGrowthJournalMutationResponseSchema,
  ChildGrowthJournalRecord: journals.childGrowthJournalRecordResponseSchema,
  ChildGrowthJournalData: journals.childGrowthJournalDataSchema,
  BookMutation: books.bookMutationResponseSchema,
  BookRecord: books.bookRecordResponseSchema,
  BookData: books.bookDataSchema,
  BookGoal: books.bookGoalResponseSchema,
  BookReadingEvent: books.bookReadingEventResponseSchema,
  ToyMutation: toys.toyMutationResponseSchema,
  ToyRecord: toys.toyRecordResponseSchema,
  ToyData: toys.toyDataSchema,
  ToyAbility: toys.toyAbilityResponseSchema,
  ToyChallenge: toys.toyChallengeResponseSchema,
  ToyPlayEvent: toys.toyPlayEventResponseSchema,
  ConversationTurn: workspaceTurnResponseSchema,
  KnowledgeSourceCollection: knowledgeSourceCollectionResponseSchema,
  KnowledgeEngineState: knowledgeEngineStateResponseSchema,
  ProviderAdminState: providerAdminStateResponseSchema,
  QualityDiagnosticRun: localAlphaQualityRunResponseSchema,
  QualityDiagnosticDataScope: runDataScopeSchema,
};

const names = new Map();
for (const [name, schema] of Object.entries(businessSchemas)) {
  if (!schema || names.has(schema))
    throw new Error('Missing or duplicate business schema: ' + name);
  names.set(schema, name);
}

export function createBusinessSchemaRegistry() {
  const definitions = new Map();
  function copyWithReferences(value) {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(copyWithReferences);
    const name = names.get(value);
    if (!name) return copyObject(value);
    if (!definitions.has(name)) {
      definitions.set(name, { $id: name, ...copyObject(value) });
    }
    return { $ref: name + '#' };
  }
  function copyObject(value) {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, copyWithReferences(child)]),
    );
  }
  return { copyWithReferences, definitions };
}
