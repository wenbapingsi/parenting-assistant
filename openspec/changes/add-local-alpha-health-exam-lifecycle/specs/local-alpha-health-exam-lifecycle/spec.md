## ADDED Requirements

### Requirement: Health-exam persistence MUST begin only after explicit source review

The supervised local Alpha MUST persist a health-exam report only when an active spouse submits one
admitted PDF/JPEG/PNG source, one valid `child-health-exam/v1` payload, and an explicit acknowledgement
that the structured fields were compared with that source. OCR, Docling, and generation-model preview
MUST remain zero-write and MUST NOT automatically create, revise, confirm, or deactivate a record.

The source and structured payload MUST be protected before SQL storage. The canonical record MUST retain
exam date, age in months, required height and weight, optional head circumference and tooth count,
bounded printed assessment, and optional follow-up date. It MUST reject invalid dates, ranges, files,
signatures, sizes, encodings, or unknown properties before a draft becomes visible.

#### Scenario: A preview successfully prefills fields

- **WHEN** OCR or Docling returns valid health-exam suggestions
- **THEN** the browser fills only empty controls and no durable record exists until the spouse reviews
  the original, acknowledges that review, and explicitly saves

#### Scenario: A source does not match its declared type

- **WHEN** a create or replacement source has an invalid MIME/signature/size combination
- **THEN** the request is rejected before retaining source bytes or a structured draft

### Requirement: The health-exam lifecycle MUST preserve family review authority and history

Either active spouse MUST be able to list records, read an authorized source, create/edit/discard a
draft, and retain the existing source during an edit. Draft edits MUST require the exact current version.
Only the authenticated wife/family steward MUST be able to confirm a draft or deactivate a confirmed
record. Confirmation MUST preserve the reviewed payload/source; deactivation and discard MUST retain
bounded history but exclude the record from active measurement views and latest-confirmed selection.

Exact idempotent retries MAY return the completed result. A stale, absent, wrong-household, wrong-state,
or unauthorized target MUST fail without mutation or existence disclosure.

#### Scenario: Husband creates and wife confirms

- **WHEN** the husband saves a reviewed draft and the wife confirms its exact current version
- **THEN** the same protected payload and source become an active confirmed health-exam record

#### Scenario: A draft is corrected without replacing its source

- **WHEN** either spouse edits the exact draft version and submits corrected fields without a source
- **THEN** the version advances while the previously reviewed protected source remains attached

#### Scenario: Husband attempts confirmation

- **WHEN** the husband submits a confirmation or confirmed-record deactivation
- **THEN** the operation is rejected and no payload, source, lifecycle metadata, or version changes

### Requirement: The Web UI MUST support attended health-exam maintenance

The child-profile health-exam tab MUST provide original preview, parser selection, recognition/prefill,
manual correction, explicit review acknowledgement, draft save/edit/reset, source access, retained
history, role-appropriate lifecycle actions, and a chronological active-confirmed measurement view.
Stale session/request/file state MUST NOT update the current form. Browser-held source data and object
URLs MUST be cleared on reset, logout, session change, replacement, and page exit.

The measurement view MUST remain descriptive. It MUST NOT calculate percentiles, diagnose abnormality,
infer a growth rate, replace the original report, or present model/OCR suggestions as confirmed facts.

#### Scenario: Multiple reports are confirmed

- **WHEN** the household has active confirmed records from different exam dates
- **THEN** the page displays their reviewed measurements in deterministic chronological order without
  making a clinical trend claim

#### Scenario: A confirmed report is deactivated

- **WHEN** the wife deactivates an exact confirmed version
- **THEN** it remains labelled in history but disappears from active measurement comparison and future
  latest-confirmed context

### Requirement: New assistant requests MUST use only minimal latest confirmed health context

For every new generation request, the local Alpha MUST resolve at most one latest active confirmed
health-exam record and MAY provide only exam date, age in months, height, weight, optional head
circumference, and optional tooth count to the already bound generation provider. It MUST NOT provide
the original, filename, assessment, follow-up date, identifiers, lifecycle metadata, OCR/RawDocument
evidence, draft, inactive record, or older report through this context object.

The projection MUST NOT authorize diagnosis or a database mutation. Existing stored turns MUST NOT be
rewritten when the health record changes. Until turn-level health provenance is implemented, the system
MUST NOT claim that a historical answer records the exact health-exam version used.

#### Scenario: Latest confirmed measurements exist

- **WHEN** a member sends a new non-medical question through a real selected provider
- **THEN** the provider input contains the exact minimal latest-confirmed measurement projection and no
  private report text or source metadata

#### Scenario: Only a draft or deactivated record exists

- **WHEN** no active confirmed health-exam record exists
- **THEN** the generation request contains no health-exam context

### Requirement: Structured health documents MUST remain household-scoped and purge-complete

Every health-exam operation MUST require the existing loopback session and a fresh active
household/member authority check. Stored rows MUST use logical `child_health_exam` and
`child-health-exam/v1` discriminators under FORCE RLS and narrow runtime grants. ASQ-3 repository
operations MUST be restricted to their own logical discriminator.

Household stop-use MUST block normal health-exam operations. A successful active-payload purge MUST
remove protected health payloads, sources, lifecycle metadata, and keyed source fingerprints before it
reports completion. Public errors, logs, migration evidence, and browser persistence MUST NOT disclose
report content or source data.

#### Scenario: Another household coordinate is requested

- **WHEN** a member requests a health-exam coordinate outside the active household
- **THEN** the service returns the same bounded result as an absent coordinate and reveals no content or
  existence signal

#### Scenario: Household purge completes

- **WHEN** the maintenance workflow emits a successful active-payload purge receipt
- **THEN** no ASQ-3 or health-exam protected document row for that household remains in active storage
