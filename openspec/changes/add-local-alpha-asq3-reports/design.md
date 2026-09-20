## Context

The basic child profile deliberately contains only nickname, birth date, interests, and routine notes.
It has one household-wide draft and confirmed revision, so attaching ASQ-3 data to that envelope would
couple independent reports to unrelated profile edits and would overwrite same-stage reassessments.

ASQ-3 has five fixed result areas and multiple questionnaire intervals. A report is useful here as a
source-backed observation over time, not as an application-owned questionnaire or diagnostic result.
The first slice therefore stores the family's existing report and the exact result values they review.

## Component Boundaries

- `packages/db` owns ASQ-3 validation, PAF2 envelopes, source chunk protection, lifecycle transitions,
  principal-scoped persistence, exact migration attestation, and purge integration.
- `apps/pilot-api` owns strict request/response schemas, upload size and file-signature admission,
  session/CSRF checks, wife-only confirmation/deactivation, idempotency-derived report IDs, and source
  download headers.
- The static Alpha Web UI owns transient file reading, manual result entry, explicit source-review
  acknowledgement, lifecycle actions, and deterministic trend rendering.
- Generation providers, OCR providers, workers, and the conversation orchestrator are not extended by
  this slice. No report operation calls an external provider.

## Message Flow

### Create and confirm a report

1. An authenticated spouse selects one PDF, JPEG, or PNG and enters its ASQ-3 interval, assessment
   date, five domain scores, five source-reported result zones, and optional notes.
2. The browser requires an explicit acknowledgement that the transcription was compared with the
   source, then submits the exact structured report and source bytes with a principal-bound
   idempotency key.
3. The API validates the exact JSON, canonical base64, decoded size, media signature, date, interval,
   scores, zones, and bounded text before persistence.
4. The repository serializes a canonical versioned report envelope, protects the source in bounded
   PAF2 chunks, and creates one draft with a server-derived UUIDv7 coordinate. An exact retry returns
   that same draft; conflicting reuse is rejected. A household may retain at most 256 reports in this
   local Alpha, including discarded or deactivated history.
5. The wife reviews the draft and confirms it. Confirmation changes only lifecycle metadata; the
   structured result and source remain immutable.

### Compare stages and stop use

1. The authenticated page lists a bounded newest-first view of drafts, confirmed reports, and retained
   deactivated history.
2. The trend matrix includes active confirmed reports only, orders them by assessment date and report
   coordinate, and retains same-stage reassessments as separate rows.
3. Every domain cell shows both its score and source-reported zone. The UI does not normalize,
   average, or claim a growth rate from raw scores across different forms.
4. A spouse may discard a draft. Only the wife may deactivate a confirmed report; deactivation removes
   it from the active trend without deleting its retained source-backed history.

## Data Model

`local_pilot_asq3_reports` stores one logical report per `(household_id, id)`:

- immutable UUIDv7 report ID and household coordinate;
- `draft`, `confirmed`, or `superseded` lifecycle status;
- one small PAF2-protected canonical report envelope;
- source media type, decoded byte count, keyed source fingerprint, and one protected source container;
- creator, confirmer, and retirement provenance with bounded timestamps and reasons.

The report envelope is versioned and contains only ASQ-3 result data:

```json
[
  1,
  {
    "fileName": "24-month-result.pdf",
    "report": {
      "assessmentDate": "2026-08-20",
      "domains": {
        "communication": { "result": "on_schedule", "score": 50 },
        "fineMotor": { "result": "monitoring", "score": 35 },
        "grossMotor": { "result": "on_schedule", "score": 55 },
        "personalSocial": { "result": "on_schedule", "score": 45 },
        "problemSolving": { "result": "on_schedule", "score": 50 }
      },
      "notes": "由家长按报告结果页录入。",
      "questionnaireIntervalMonths": 24
    }
  }
]
```

Scores are finite numbers from 0 through 60 and may contain a fractional adjusted result. A zone is
exactly `on_schedule`, `monitoring`, or `below_cutoff`; it is transcribed rather than calculated by the
application. The source container splits at most 8 MiB of decoded bytes into bounded chunks, encodes
each chunk canonically, protects each under report/chunk-specific authenticated context, and combines
the protected chunks in one versioned binary container. File name and whole-file digest stay inside
protected metadata; only bounded media type, size, and keyed fingerprint remain visible under RLS.

## APIs and Events

- `GET /pilot/v1/asq3-reports` returns the bounded report collection and server-derived action flags.
- `POST /pilot/v1/asq3-reports` accepts exactly `{report, source, reviewedAgainstSource}` plus CSRF and
  idempotency headers and creates or exactly replays one draft.
- `POST /pilot/v1/asq3-reports/:id/confirm` confirms an exact active draft for the wife.
- `DELETE /pilot/v1/asq3-reports/:id/draft` discards an active draft.
- `POST /pilot/v1/asq3-reports/:id/deactivate` deactivates an exact confirmed report for the wife.
- `GET /pilot/v1/asq3-reports/:id/source` returns the authorized original as an attachment.

Mutation responses return the same server-authoritative bounded collection as GET. There are no queue
events, OCR calls, generation calls, or background jobs.

## Provider Abstractions

No provider interface changes. In particular, the existing Aliyun OCR adapter is not composed, and a
configured generation key does not enable extraction. A later change may add reviewed extraction, but
it must not rewrite already confirmed transcriptions without a new explicit report revision.

## Security and Privacy

- Every route requires the existing authenticated local session and a fresh active-authority check;
  mutations also require CSRF, and confirmation/deactivation derive wife authority server-side.
- Source bytes and structured content are encrypted before SQL. PAF2 authenticated context binds the
  household, report, payload type, and source chunk number.
- PDF/image bytes are admitted as opaque attachment data after strict type, signature, and size checks;
  they are not executed, rendered inline, parsed, or sent to a provider.
- Downloads use attachment disposition, a fixed admitted media type, `nosniff`, and no-store handling.
- Logs and public failures exclude report values, filenames, source bytes, ciphertext, raw identifiers,
  and upstream metadata.

## Observability

Only content-free operation/result categories and bounded latency may be observed. The application
does not log ASQ scores, zones, dates, notes, file names, hashes, ciphertext, or source content.

## Failure Handling

- Invalid JSON, base64, signature, interval, date, score, zone, notes, or oversized source is rejected
  before a draft becomes visible.
- Notes admit line feeds but reject other control characters so an accepted API write cannot poison
  the browser collection. A 257th retained report is rejected explicitly rather than stored and then
  hidden; exact replay of an existing coordinate remains available at capacity.
- A reused idempotency coordinate returns the existing draft only when report and source fingerprints
  match exactly; otherwise it conflicts without overwriting.
- A stale, absent, other-household, or wrong-state lifecycle target returns a fixed non-enumerating or
  conflict result without revealing a report.
- Corrupted PAF2 data, source-container framing, chunk order, byte count, or fingerprint fails closed.
- A failed save, confirmation, deactivation, or discard leaves the prior authoritative collection
  visible and retryable.

## Deployment and Migration Strategy

Ordered migration `0008` requires the exact `0001` through `0007` ledger, creates the ASQ-3 table and
FORCE-RLS policies, extends the maintenance purge to remove ASQ-3 payloads before success, and advances
offline migration evidence. Runtime attestation admits no partial schema. Its down migration refuses
to remove a table containing any report.

The existing Alpha upgrade command applies `0008` before the HTTPS process restarts. Rollback first
stops the new runtime and is permitted only while the ASQ-3 table is empty.

## Alternatives and Trade-offs

### Put reports inside the basic child profile

Rejected. Independent stages and same-stage reassessments need stable report identity and lifecycle;
profile edits must not replace or version every report.

### Add automatic OCR now

Deferred. The current Alpha does not compose an approved OCR provider or a PDF parser. A manual review
loop provides truthful structured data and real source custody without claiming extraction that does
not exist.

### Plot raw scores as a single growth curve

Rejected. Questionnaire content and cut-offs vary by interval. The first UI shows score plus the
source-reported zone for every stage and leaves interpretation to the family and qualified evaluators.

### Store the source in a new object-store service

Deferred for the local Alpha. Its independent runtime has no object-store client. A bounded,
PAF2-protected PostgreSQL container keeps this slice runnable with the existing one-command local path;
production document ingestion still requires private object storage.
