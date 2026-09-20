## Why

The supervised local Alpha can recognize a child health-exam report and prefill a typed form, but the
result disappears on reload. Families cannot preserve the source, correct a draft, distinguish OCR
suggestions from confirmed facts, review measurements over time, or test whether a real generation
provider can use the latest reviewed measurements.

This change completes that smallest useful product loop. Recognition remains a transient suggestion;
the family must compare the form with the original and explicitly save a draft before any durable data
exists. The wife/family steward then confirms or deactivates the record. New assistant requests receive
only a minimal projection of the latest confirmed exam.

## What Changes

- Add an encrypted `child-health-exam/v1` repository for one source-backed report per stable exam ID,
  with bounded history, optimistic draft revision, wife confirmation, draft discard, confirmed-record
  deactivation, source retrieval, and latest-confirmed lookup.
- Add ordered local-pilot migration `0010` that distinguishes ASQ-3 and health-exam logical documents
  with code-owned `document_type` and `schema_id`, preserves FORCE RLS and transition rules, and extends
  exact attestation, upgrade, archive, quarantine, stop-use, and purge evidence.
- Add authenticated health-exam list/create/edit/confirm/discard/deactivate/source APIs. Saving requires
  an explicit `reviewedAgainstSource=true`; preview still performs zero writes.
- Replace the temporary health form with a durable Web workflow: original preview, OCR/Docling
  prefill, manual correction, draft save/edit, wife review, retained history, source access, and a
  chronological measurement table.
- Resolve the latest active confirmed report for every new generation request and disclose only exam
  date, age in months, height, weight, optional head circumference, and optional tooth count.
- Update product architecture, requirements, OpenSpec, retention policy, provider matrix, traceability,
  and the local testing runbook.

## Capabilities

### New Capabilities

- `local-alpha-health-exam-lifecycle`: Source-backed health-exam drafts, wife confirmation, retained
  history, measurement comparison, and minimal latest-confirmed answer context in the supervised local
  Alpha.

## Non-goals

- Automatic saving or confirmation of OCR, Docling, or model output
- Diagnosis, percentile calculation, growth alerts, treatment advice, or replacing clinicians
- Sending an original, filename, printed assessment, follow-up date, OCR evidence, or inactive/draft
  report to the conversation generation provider
- Binding a health-exam version to a persisted turn, historical answer re-generation, or retrieval over
  multiple reports
- Multiple children, generic document inbox/schema editing, DOCX, batch upload, reprocessing queues,
  or production document ingestion
- Renaming the hardened physical ASQ-3 compatibility table in this migration

## Dependencies

- Existing `child-health-exam/v1` schema/preview, strict PDF/JPEG/PNG source admission, local
  OCR/Docling selection, optional consented semantic matching, session/CSRF boundary, PAF2 field
  protector, principal-scoped database transactions, and wife authority rule
- Existing local-pilot ASQ-3 lifecycle table and migration `0009`

## Rollout Assumptions

- Existing databases run the ordered Alpha upgrade through `0010` before the new runtime starts.
- The physical table remains `local_pilot_asq3_reports` for this slice; exact logical discriminators
  isolate ASQ-3 from health-exam rows. A future generic structured-document table migration may remove
  this naming debt without changing either logical schema ID.
- This remains attended, loopback-only, single-household, and `productionReady=false`.
- Real reports are tested only under the existing two-adult and provider-disclosure prerequisites.

## Breaking-change Impact

- The exact standalone database contract advances from migrations `0001..0009` to `0001..0010`; an
  older runtime must fail attestation against the upgraded database.
- Processing status now truthfully returns `persistenceAvailable=true`, and the health tab gains save
  and lifecycle actions.
- Conversation-provider input may gain one optional `latestConfirmedHealthExam` object. Existing turns,
  ASQ-3 bindings, child-profile versions, and provider selections are not rewritten.
