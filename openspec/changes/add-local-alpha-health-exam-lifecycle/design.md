## Context

`child-health-exam/v1` already separates business aliases, field types, units, and bounds from OCR and
Docling. The missing boundary is durable human review. Treating a preview as authoritative would let a
probabilistic parser silently create health facts; keeping it page-local prevents meaningful end-to-end
testing. The lifecycle therefore starts only after the user checks the exact source and saves.

## Component Boundaries

- `apps/pilot-api` understanding modules continue to own transient classification and prefill. They do
  not receive a repository or write permission.
- `packages/db` owns canonical health-exam validation, encrypted payload/source framing, optimistic
  versions, authority-scoped lifecycle transitions, latest-confirmed selection, and purge integration.
- The API owns exact request/response schemas, source admission, session/CSRF checks, idempotency,
  wife-only actions, no-store source delivery, and fixed public errors.
- The Web UI owns original comparison, explicit review acknowledgement, empty-only prefill, manual
  correction, lifecycle controls, and descriptive measurement comparison.
- The conversation layer may read one latest confirmed record and converts it to a smaller agent
  projection. Generation providers never receive repository objects or source material.

## Durable Review Flow

```text
PDF/JPEG/PNG -> OCR or Docling -> schema/model suggestions -> empty fields only
             -> family compares with original -> save encrypted draft
             -> edit/review -> wife confirms -> active measurement history
             -> next model request gets latest confirmed minimal measurements
```

Preview failure leaves manual entry available. Preview success creates no row. Create requires the
source, exact typed form, review acknowledgement, and a principal-bound idempotency coordinate. Draft
edits use an expected version and may retain the existing source or replace it with another admitted
source. Confirmation changes lifecycle metadata only. Discard and deactivation retain auditable
history; only active confirmed rows appear in measurement comparison or latest-confirmed lookup.

## Data Model and Migration

The canonical protected payload is versioned by `child-health-exam/v1` and contains:

- `examDate`, `ageMonths`;
- required `heightCm` and `weightKg`;
- optional `headCircumferenceCm` and `teethCount`;
- bounded printed `assessment`; and
- optional `followUpDate`, which cannot precede the exam date.

The protected source contains the user filename and bounded PDF/JPEG/PNG bytes in authenticated chunks.
Only MIME type, byte size, and a keyed source fingerprint remain visible within FORCE-RLS storage.

Migration `0010` adds immutable `document_type` and `schema_id` columns to the existing hardened report
relation. Existing rows become `asq3_report` / `asq3-report/v1`; new health rows are
`child_health_exam` / `child-health-exam/v1`. Every repository query includes the logical discriminator.
This avoids duplicating encryption, authority, retention, and purge machinery during the Alpha, at the
cost of a misleading physical table name. The logical contract, not that physical name, is public.

Exact runtime attestation, migration receipts, offline archive/quarantine/purge contracts, startup
markers, and upgrade allowlists advance together. Purge removes both logical types before it may emit a
completion receipt.

## API and Web Contract

- `GET /pilot/v1/health-exams` lists a bounded server-authoritative collection.
- `POST /pilot/v1/health-exams` creates or exactly replays a reviewed draft.
- `PATCH /pilot/v1/health-exams/:id/draft` revises an exact draft version and optionally replaces its
  source.
- `POST /pilot/v1/health-exams/:id/confirm` is wife-only.
- `DELETE /pilot/v1/health-exams/:id/draft` discards a draft for either spouse.
- `POST /pilot/v1/health-exams/:id/deactivate` is wife-only for a confirmed record.
- `GET /pilot/v1/health-exams/:id/source` returns the authorized original with no-store and `nosniff`.

The UI shows drafts, confirmed reports, and retired history. It renders measurements by exam date but
does not infer percentiles, diagnoses, or causal trends. Stale request generations and version conflicts
cannot overwrite current form state. Source object URLs and byte buffers are released on reset, session
change, or page exit.

## Minimal Answer Context

Before each new generation request, the conversation layer selects the latest active confirmed exam by
exam date and update time. It passes exactly:

```json
{
  "examDate": "2026-09-01",
  "ageMonths": 20,
  "measurements": {
    "heightCm": 82.5,
    "weightKg": 10.8,
    "headCircumferenceCm": 47.2,
    "teethCount": 12
  }
}
```

Null optional values are omitted from provider input. The source, filename, assessment, follow-up date,
IDs, lifecycle metadata, other reports, drafts, and deactivated records are excluded. This is context
for a personalized non-diagnostic answer, not a clinical interpretation.

The selected version is resolved at request time and is not yet recorded as turn-level provenance.
Consequently a historical answer can be viewed but the UI cannot prove which health-exam version it
used. Adding explicit turn provenance is a later change and must not be implied here.

## Failure and Privacy Handling

- Invalid dates, ranges, text, signatures, MIME, bytes, stale versions, wrong lifecycle states, capacity,
  or cross-household coordinates fail before mutation or without partial mutation.
- Either active spouse may create/edit/discard and read; only the wife may confirm/deactivate.
- Logs and public errors contain no report values, filename, source bytes, ciphertext, fingerprints, or
  stable raw family coordinates.
- Stop-use blocks normal reads/writes. Household purge and offline evidence include both logical
  document types.
- OCR/model suggestions remain untrusted until a separate save; provider failure never prevents manual
  entry or mutates a stored draft.

## Verification

Repository tests cover validation, encryption contexts, idempotency, optimistic edits, authority,
source integrity, history, capacity, and latest-confirmed selection. Migration tests cover exact prior
state, discriminators, grants, transitions, purge ledger, rollback, and attestation. API/Web tests cover
the complete husband/wife lifecycle, source download, retained-source edits, stale UI state, and safe
errors. Conversation tests prove the exact minimal provider projection and exclusion of assessment,
follow-up, source, filename, and IDs.
