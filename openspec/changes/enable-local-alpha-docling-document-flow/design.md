## Context

`add-local-alpha-docling-raw-document` intentionally stopped after defining a strict neutral document
contract, a loopback Docling transport, and an uncomposed compatibility bridge. The current local
Alpha already has the surrounding ASQ-3 product controls: admitted source files, an owner-selected
parser, one explicit recognize action, deterministic and optional semantic suggestions, empty-field
prefill, spouse review, and a separate save/confirm lifecycle.

This change composes only the narrow missing edge. It does not turn RawDocument into a persistent
document record or generalize the ASQ-specific bridge into a Business Schema registry.

## Goals / Non-goals

**Goals:**

- Let a supervised local user select Docling and exercise a real ASQ-3 PDF/JPEG/PNG from the Web UI.
- Keep Docling source bytes on the machine and semantic evidence disclosure separately consented for
  every recognition action.
- Preserve explicit parser provenance, conservative field validation, manual review, and no automatic
  persistence.
- Make the sidecar version, endpoint, startup, health, synthetic canary, shutdown, limits, and failure
  recovery reproducible.
- Fall back once to the existing local OCR path when Docling cannot complete.

**Non-goals:**

- Generic document classification/storage, a health-exam schema, background ingestion, production
  enablement, or a Docling administration console
- Provider ensembles, cross-cloud fallback, automatic retries/repair, or automatic report writes
- A new model credential, standalone PaddleOCR service, or changes to generation-provider selection

## Component Boundaries

- `infra/compose/docker-compose.local-docling.yml` owns one pinned local-only Docling Serve runtime.
  It receives no application, database, household, or provider-vault credential and exposes only host
  loopback port `5002`; Docling continues to listen on container port `5001`.
- `packages/providers` continues to own Docling transport and strict conversion to `RawDocument v1`.
  It knows no ASQ field, form, member, database, or fallback provider.
- The exact local HTTPS composition constructs `DoclingRawDocumentProvider`. Default API/worker,
  production, synthetic demo, local durable, and official-channel compositions do not.
- `apps/pilot-api` owns the ASQ-only orchestration: selected parser, source admission, RawDocument
  evidence projection, deterministic mapping, optional semantic understanding, explicit fallback,
  fixed public status, and zero persistence during preview.
- The browser owns only an allowlisted three-choice selector, per-request disclosure interaction,
  empty-field application, stale-request fences, and visible provenance. It cannot set endpoints,
  models, provider identity, fallback identity, business destinations, or confidence.
- Existing ASQ repositories own only source/report records explicitly saved through the separate draft
  command. Neither Docling nor preview is given repository authority.

## Product Flow

```text
operator: alpha:docling:up
  -> exact v1.32.0 digest on host 127.0.0.1:5002 (container 5001)
  -> /ready
  -> in-memory non-PII synthetic PNG conversion

husband/admin: select docling_local + Apply parsing method
  -> owner-only local vault selection (no parse)

member: choose one admitted ASQ-3 PDF/JPEG/PNG + Recognize, understand and prefill
  -> if semantic provider is available, per-request recognized-text disclosure choice
  -> fixed local Docling RawDocumentProvider
  -> strict RawDocument v1
  -> transient ordered evidence projection
  -> deterministic ASQ mapping
  -> optional one-call selected-generation semantic classification/synonym mapping
  -> strict evidence/field fusion
  -> browser fills empty fields only
  -> user compares every field with the source
  -> separate save draft / wife confirmation commands
```

The Docling branch never needs `cloudDisclosureConsent` because original bytes do not leave the
machine. `semanticAnalysisConsent` is independent: cancelling it skips the generation call and keeps
only local deterministic evidence. If no selected approved generation provider is available, local
mapping still runs without presenting a meaningless consent prompt.

## Sidecar Lifecycle and Isolation

The repository-owned Compose profile pins
`ghcr.io/docling-project/docling-serve-cpu:v1.32.0` at
`sha256:576fc2074ac77bcfbf3fe27633aa0dd89b452a170b2cd31689c8751e94d60f7a`. It uses one worker, CPU
execution, read-only root filesystem, tmpfs scratch/cache, no-new-privileges, dropped Linux
capabilities, bounded PID/CPU/memory/shared-memory resources, no restart, no UI, no remote services,
no external plugins, no custom VLM/picture-description/code-formula configuration, no artifact
storage, and single-use results. The host publication is exactly `127.0.0.1:5002:5001` on a dedicated
bridge network. That bridge is not an outbound firewall; the local-processing boundary instead relies
on disabled remote/plugin/custom-configuration paths, no remote document URL, and an unchanged fixed
Compose profile.

`alpha:docling:up` builds the TypeScript provider, starts the exact Compose service, waits at most ten
minutes for container health/model load, probes `/ready`, and requires a synthetic OCR conversion
before printing the content-free ready summary. `doctor` performs only the fixed five-second readiness
probe. `canary` repeats only the in-memory synthetic PNG conversion. `down` removes the sidecar
container/network without deleting a host data directory; the profile has no host document volume.

An initial image pull is an explicit setup network action and may be large. A report request does not
install a package, pull an image, download a model, fetch a remote source, or discover a plugin. If the
pinned image lacks required offline artifacts, startup/canary fails instead of silently enabling
runtime egress.

## Request Composition and Mapping

The product accepts exactly one source already bounded by the existing ASQ-3 8 MiB admission and
matching PDF/JPEG/PNG filename, declared MIME, and signature. The application makes a request-local
copy for `RawDocumentProvider.parse`, labels it `family_sensitive`, uses the existing 90-second ASQ
preview deadline/cancellation signal, and overwrites request buffers when the operation ends.

On success, the app-internal bridge that was synthetic-only in the previous slice becomes the product
projection for this exact route. It preserves Docling canonical element order and explicit table-row/
cell relationships while producing bounded evidence for the existing deterministic mapper and
semantic understanding contract. It does not persist RawDocument or introduce a generic business
schema. Code still owns the only supported route: validated `asq3_report` candidates may target the
existing ASQ draft form; `unknown` has no storage destination.

Semantic understanding, when separately consented, receives only bounded recognized evidence, not
source bytes or Docling JSON. The selected generation provider is snapshotted for that request. Its
strict output cannot create fields without current evidence, choose a new destination, write a record,
or cause a second OCR/parser call.

## Failure and Fallback

Before invoking Docling, unsupported MIME or excessive active limits map to an allowlisted parser
failure. Service unavailability, timeout, provider rejection, malformed/oversized output, strict
RawDocument failure, and bridge validation failure are reduced to fixed content-free codes. Aborted
requests terminate rather than starting fallback work.

For a non-abort failure, the application invokes only the preconstructed geometry-aware local OCR
provider once with the same source. The response declares:

- `selectedParser = docling_local`;
- `appliedParser = local_pipeline`;
- `status = fallback`; and
- one allowlisted content-free `failureCode`.

The fallback may perform the same separately consented semantic evidence analysis, but it never sends
the original source to Qwen, Alibaba Cloud, or the selected chat model, and it never starts another
OCR/parser after local OCR. If local OCR also fails, the request fails and manual entry remains.

## API and Browser Contract

The provider-admin response exposes exactly `local_pipeline | docling_local | qwen_ocr`. Docling has
fixed provider `docling`, model `docling-standard-pipeline`, local execution, no credentials, and
`sourceLeavesDevice=false`. Only the husband/admin may mutate the selection; both active members may
read it. Persisting a selection performs no health probe, source read, parse, semantic call, or write to
an ASQ report.

OCR status includes the selected parser and active MIME/size limits. “Available” means the exact local
Alpha composition has the adapter, not that the sidecar is continuously healthy. The UI therefore
says readiness is checked when parsing starts and clearly identifies local fallback if it occurs.

Preview accepts the two existing independent booleans for source-cloud disclosure and semantic-text
disclosure. The Docling branch ignores source-cloud permission because source bytes stay local; it
honors semantic permission before any recognized text leaves the device. Public output contains only
validated routing, suggestions, missing/uncertain fields, safe field mappings, parser provenance, and
fixed failure categories. The browser applies suggestions only to empty fields and discards responses
from a stale session, file, request generation, or replaced form.

## Security, Privacy, and Retention

- A family source crosses the browser/Node and Node/Docling process boundaries but not the supervised
  machine in the Docling path. The loopback coordinate is fixed in code and cannot be supplied by a
  request or provider-vault record.
- Multipart request/response, RawDocument, evidence lines, OCR fallback output, semantic prompt/raw
  response, table values, locations, filenames, local paths, raw errors, and source digests remain
  request-local and are excluded from logs, metrics, caches, browser storage, and PostgreSQL.
- The browser already holds the selected local file for preview. A later explicit draft save persists
  the original source and reviewed structured ASQ fields under the existing encrypted ASQ retention
  policy; it does not persist Docling/OCR derivatives.
- Operational output is limited to fixed runtime identity, status, MIME/byte and shape counts, and
  content-free failure codes. Sidecar diagnostics must be treated as potentially sensitive and must
  not be pasted into issues until checked for extracted content.
- Real family data may be used only in an attended session after both adults consent. The operator must
  stop the sidecar after testing and follow the existing ASQ draft/delete/purge boundaries for any
  source deliberately saved later.

## Migration and Compatibility

The earlier foundation change remains an accurate record of its own historical boundary. This change
explicitly supersedes only its statements that the bridge, parser catalog, and local Alpha HTTPS
composition are unconnected. It does not weaken RawDocument v1, transient processing, no-business-
schema, no-persistence, or production-default prohibitions.

Existing vault files without `selectedDocumentParser` remain readable and select `local_pipeline`.
Existing local/Qwen selections and report records require no migration. Removing/stopping the Docling
sidecar does not corrupt selection state; the next recognition request visibly falls back to local OCR,
and an admin can select `local_pipeline` explicitly.

## Verification

- Provider and bridge tests retain strict RawDocument, loopback, request, mapping, cancellation,
  resource, hierarchy, confidence, and content-free failure coverage.
- API/composition tests prove Docling success, exact ASQ suggestions, optional/consented semantic
  mapping, no source-cloud consent requirement, local fallback, abort behavior, public provenance,
  zero repository writes during preview, and absence from default/production compositions.
- Provider-admin/vault tests prove additive enum persistence, legacy defaulting, admin-only mutation,
  read-only spouse visibility, and selection without provider calls.
- Browser tests prove the single three-choice selector, truthful local/health/fallback copy, per-request
  semantic consent, empty-only prefill, safe failure labels, and stale response rejection.
- Command/Compose tests prove the exact image/tag/digest, loopback binding, hardening, fixed lifecycle
  arguments, readiness-plus-canary startup, content-free summaries, and zero selected-family-file use
  by automated tests.

On 2026-09-11, the actual pinned v1.32.0 digest completed the generated non-PII canary through host
`127.0.0.1:5002`. It reported provider version `1.10.0`; the 2,590-byte PNG produced status `ok`, one
page, three elements, three text elements, 48 text characters, and zero tables. A warm
`npm run alpha:docling:canary` took 5.82 seconds wall time including the provider TypeScript build; one
post-run Docker snapshot showed 8.89% CPU, 1.218 GiB of an effective 7.748 GiB memory limit, and 46
PIDs, under configured 4-CPU/8-GiB limits. No recognized text or family source was recorded. These are
single-machine snapshots, not latency/capacity benchmarks or real-report quality evidence. A later
real ASQ-3 exercise remains product-learning evidence only and must not be reported as production or
broad accuracy validation.

## Alternatives and Trade-offs

- **Keep Docling developer-only:** minimizes runtime work but does not let the user evaluate the new
  evidence pipeline on the actual ASQ form.
- **Replace the existing local pipeline:** removes user choice and a proven recovery path. The explicit
  third parser plus local fallback makes comparative testing possible.
- **Send Docling failure to Qwen:** might improve completion but creates an unapproved source-disclosure
  escalation. The source remains local and only local OCR may follow.
- **Continuously health-poll Docling from the browser:** could make status fresher but creates noisy
  background traffic and still races the real request. Parse-time readiness plus visible fallback is
  the current Alpha contract.
- **Create a generic Business Schema now:** would mix OCR quality learning with health-report field,
  validation, lifecycle, and persistence design. This slice stays ASQ-specific.
