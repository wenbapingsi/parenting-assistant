## Context

> Historical scope note: `add-local-alpha-health-exam-lifecycle` later added a separate reviewed save,
> wife confirmation/history, and minimal latest-confirmed answer projection. The recognition preview
> designed here remains transient and cannot write by itself.

RawDocument v1 deliberately stops at parser-neutral page, text, table, cell, location, and confidence
evidence. The existing ASQ mapper then embeds its own business vocabulary. Reusing that mapper for
health reports would couple unrelated fields and make OCR/provider changes appear to improve or break
business semantics.

This slice introduces the missing boundary: a small versioned registry plus one dedicated health-exam
understanding module. The registry is code-owned so aliases and bounds are reviewable and testable;
neither OCR nor Docling chooses a database table or form.

## Goals / Non-goals

**Goals:**

- Make schema aliases, types, units, bounds, routing, and intended form destination independent of
  OCR/Docling providers.
- Let the user test a real PDF/JPEG/PNG from the existing loopback Web UI and compare every candidate
  with the original.
- Combine deterministic schema matching with an optional evidence-grounded semantic alias pass.
- Preserve explicit parser/model provenance, conflicts, missing fields, and zero preview writes.

**Non-goals:**

- Durable health records, original storage, confirmation lifecycle, timeline queries, assistant
  context, clinical interpretation, or production document ingestion
- A generic low-code schema builder or dynamic database migration system

## Component Boundaries

- `local-document-schema-registry.ts` owns versioned business definitions only: document type, label,
  aliases, fields, kinds, units, bounds, required flags, and allowlisted form destination. It imports no
  provider, HTTP, browser, or repository code.
- OCR and `RawDocumentProvider` continue to own recognition/normalization. They do not know
  `child_health_exam`, business field paths, or storage targets.
- `local-health-exam-understanding.ts` converts bounded OCR/RawDocument evidence into typed candidates,
  classifies only `child_health_exam | unknown`, and fuses deterministic and optional semantic results.
  It has no repository dependency.
- The API owns admission, authentication, CSRF, cancellation, parser choice, one local fallback, and
  public-response minimization. It strips request-local evidence IDs and never calls a health
  repository.
- The browser owns file preview and editable temporary fields. It fills only empty controls and
  exposes no save/confirm action.

## Request Flow

```text
active member selects PDF/JPEG/PNG and parser
  -> authenticated + CSRF-protected preview request
  -> local Docling -> strict RawDocument v1
       or local Vision OCR
  -> bounded evidence lines
  -> local-business-schema-registry-v1
  -> deterministic aliases/types/units/bounds
  -> optional separately consented selected-model synonym matching
  -> evidence grounding + deterministic/semantic conflict fusion
  -> child_health_exam or unknown
  -> validated temporary response without evidence text/IDs
  -> fill empty Web fields only + compare with original
  -> discard on reset/session change/reload
```

If Docling is uncomposed or fails for a non-abort reason, the same request runs local OCR once and
returns `selectedParser=docling_local`, `appliedParser=local_pipeline`, and an allowlisted failure code.
It never sends the original to a cloud parser. An aborted request ends without fallback.

## Business Schema v1

`child-health-exam/v1` defines:

- `examDate`: ISO date, required;
- `ageMonths`: integer `0..216`;
- `measurements.heightCm`: decimal `20..220 cm`;
- `measurements.weightKg`: decimal `0.5..150 kg`;
- `measurements.headCircumferenceCm`: decimal `15..80 cm`;
- `measurements.teethCount`: integer `0..32`;
- `assessment`: printed source text, at most 500 characters in the semantic contract; and
- `followUpDate`: ISO date.

Aliases live in the schema and are consumed by both the deterministic matcher and the semantic prompt.
For example, adding a reviewed synonym such as `裸重` does not require editing parser code. Dates are
accepted only when calendar-valid. Weight in clearly labeled grams may normalize to kilograms; no
growth-chart inference or medical calculation is performed.

The registry also describes `asq3-report/v1` so the architectural boundary is demonstrably reusable,
but this slice does not refactor the accepted ASQ runtime onto the registry.

## Routing and Candidate Fusion

Deterministic routing rejects explicit ASQ content, accepts a registered health-document title, or
requires at least three supported health anchors. The optional model may propose only the registered
document type and fields. Every non-null semantic value must cite current request evidence, and code
must verify that the cited line literally supports the date, normalized number, or printed text.

For each field:

- one valid source becomes `suggested`;
- deterministic and semantic agreement remains `suggested` with `agreement` provenance;
- disagreement becomes `uncertain` and is not auto-applied;
- absent or ungrounded values remain `missing`; and
- an `unknown` route hides every candidate.

The model cannot create a field, table, storage path, command, diagnosis, or write. Its failure leaves
deterministic candidates available.

## API and Browser Contract

`GET /pilot/v1/health-exams/processing/status` reports the schema/registry versions, local parser
composition, selected semantic-provider availability, admitted MIME/size limits, and exact
`persistenceAvailable=false`.

`POST /pilot/v1/health-exams/preview` accepts one strict source envelope, `local_pipeline |
docling_local`, and optional per-request semantic consent. The response exposes provider/parser/model
provenance, routing, candidate status/value/confidence/page/source, and missing/uncertain paths. It does
not expose recognized text, RawDocument, provider-native output, evidence IDs, prompts, or raw errors.

The browser keeps no health data in local/session storage or Cache API. A valid suggested value is
applied only when its control is empty. A stale session, replaced file, later request generation, or
reset prevents an earlier response from changing the form.

## Security, Privacy, and Retention

- Local OCR and Docling originals stay on the supervised machine. Docling crosses only the local
  browser/Node/sidecar process boundary.
- Semantic analysis receives bounded recognized text only after a separate consent for that request;
  it never receives the original, user filename, RawDocument JSON, household/member/child ID, or
  database destination.
- Preview source copies, OCR/RawDocument evidence, model request/response, candidates, and browser
  object URLs are request/page-local and not persisted. Public errors and logs remain content-free.
- The UI states that no health record is saved and no value can influence assistant answers in this
  slice.

## Migration and Next Slice

No migration is added. The intended next change should introduce an encrypted health-exam repository,
member-visible draft/version lifecycle, explicit source comparison and confirmation, list/edit/delete
operations, and a minimal confirmed-record projection for answer context. That change must decide
source retention, field provenance retention, correction history, and confirmation authority before
`persistenceAvailable` can become true.

## Verification

- Registry tests prove two provider-neutral schemas and stable health field paths.
- Understanding tests cover schema aliases, dates, month conversion, gram-to-kilogram conversion,
  bounds, semantic synonyms, invented-value rejection, ASQ negative routing, conflicts, and no-model
  fallback.
- RawDocument tests prove a health table that remains unknown to ASQ becomes typed health candidates
  only in the dedicated schema mapper.
- API tests cover authenticated status/preview, local parser provenance, public-response minimization,
  and zero ASQ/health repository writes.
- Browser tests cover the health tab, file limits, local parser choice, per-request semantic consent,
  empty-only prefill, reset/stale fences, no persistent browser storage, and truthful no-save copy.

## Alternatives and Trade-offs

- **Build persistence first:** would retain poorly understood mappings and make schema changes harder to
  evaluate. A transient preview supplies real quality feedback before data semantics are committed.
- **Use one generic model prompt without a registry:** faster initially, but field names, units,
  destinations, and validation would drift with model/provider behavior.
- **Treat RawDocument as the business schema:** mixes provider-neutral layout evidence with product
  meaning and prevents independent evolution.
- **Send originals directly to a multimodal model:** may improve some layouts, but adds another source-
  disclosure path before the schema and review contract is proven. It remains outside this slice.
