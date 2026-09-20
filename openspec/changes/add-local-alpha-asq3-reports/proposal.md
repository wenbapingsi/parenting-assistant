## Why

The local Alpha can retain one confirmed four-field child profile, but it cannot keep developmental
screening reports across age stages. Families currently have no durable way to upload an ASQ-3 result,
preserve its source, compare the five reported domains over time, or distinguish an unreviewed
transcription from a confirmed report.

This change adds the smallest useful ASQ-3 loop for local product testing: preserve one source file,
manually transcribe and review its result fields, let the wife/family steward confirm the report, and
show confirmed reports as a stage-by-domain history.

## What Changes

- Add ASQ-3 as an independent household-scoped child-record type rather than extending the basic child
  profile payload.
- Accept one PDF, JPEG, or PNG source with each report draft and store it under the existing local PAF2
  protection boundary.
- Structure every report by questionnaire interval, assessment date, the five ASQ-3 domain scores,
  the result zone printed by the source report, and bounded notes.
- Support all 21 ASQ-3 questionnaire intervals and allow repeated reports for the same interval.
- Bound the local Alpha to 256 retained reports per household while preserving exact retry behavior.
- Let either spouse create or discard a draft; only the wife/family steward may confirm or deactivate
  a confirmed report.
- Add an authenticated Web UI for upload, manual source comparison, report lifecycle, source download,
  and a stage-by-domain trend matrix.
- Extend local migration attestation, upgrade, stop-use/purge, offline evidence, and operating guidance
  to cover ASQ-3 report data and source bytes.

## Capabilities

### New Capabilities

- `local-alpha-asq3-reports`: Source-backed, structured, confirmed ASQ-3 report tracking for the
  single-child local Alpha.

### Modified Capabilities

- `local-real-text-alpha`: The browser gains an ASQ-3 record workspace inside baby data while retaining
  the existing loopback-only and health-answer-disabled boundaries.

## Non-goals

- ASQ:SE-2 or another developmental instrument
- Bundling questionnaire items, scoring sheets, proprietary cut-off tables, or automatic scoring
- Automatic PDF parsing, image OCR, model extraction, or extraction-confidence claims
- Diagnosis, clinical interpretation, treatment recommendations, or replacing a qualified evaluator
- Raw-score growth-rate claims across different questionnaire intervals
- DOCX, HEIC, batch upload, camera capture, remote access, production release, or multiple children
- Vector retrieval or automatic disclosure of report contents to a generation provider

## Dependencies

- The existing local Alpha session/CSRF boundary, fixed husband and wife principals, active-authority
  checks, PostgreSQL FORCE RLS, PAF2 keyring, and household purge workflow
- The current child-profile lifecycle for the product's wife/family-steward confirmation rule
- A browser capable of reading a selected local file; creating, confirming, listing, downloading, or
  deactivating a report performs no OCR or generation-provider call

## Rollout Assumptions

- The feature remains local, attended, one-household, and `productionReady=false`.
- Existing databases apply ordered migration `0008` before the updated runtime starts.
- Existing households begin with no ASQ-3 reports and require no inferred backfill.
- The family owns or is otherwise permitted to retain every uploaded source. The application stores
  only a family's completed report and manually transcribed results, not a bundled ASQ questionnaire.

## Breaking-change Impact

- The exact local database contract gains one table, ordered migration, policies, grants, purge
  coverage, and migration evidence; bootstrap and upgrade pins must advance together.
- The runtime database bundle gains an ASQ-3 report repository used by new Alpha routes.
- The Web asset contract gains another file input. The existing proof file input remains login-only.
- Existing basic profiles, conversations, provider settings, and stored turns are not rewritten.
