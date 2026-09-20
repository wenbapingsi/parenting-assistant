## Why

The previous `add-local-alpha-docling-raw-document` slice established a provider-neutral
`RawDocument v1`, a bounded local Docling adapter, and a transient RawDocument-to-ASQ compatibility
bridge, but deliberately left them outside the product composition. A family could therefore test
only the older Vision/Qwen paths from the Web UI and could not evaluate whether Docling's layout and
table evidence improves a real ASQ-3 report.

The next supervised-local slice should compose that already reviewed boundary into the existing
ASQ-3 preview workflow, provide a reproducible pinned sidecar lifecycle, and preserve the product's
manual-review and no-automatic-save guarantees. This enables attended local real-data learning for
ASQ-3 only; it does not establish a general document-ingestion product or production OCR approval.

## What Changes

- Add `docling_local` to the existing independently selected document-parser catalog. The husband/admin
  may select it from the ASQ-3 form and persist the selection in the owner-only local provider vault;
  the wife may see the current read-only state. Selection does not start a parse or alter the chat
  model.
- Construct the fixed local `DoclingRawDocumentProvider` only in the exact loopback
  `real_text_alpha_https` composition. For one explicit ASQ-3 recognition request, admit a PDF/JPEG/PNG
  source, parse it to strict RawDocument v1, project its ordered evidence through the existing bridge,
  and return validated ASQ-3 suggestions to the existing empty-field-only preview UI.
- Keep original bytes local for Docling. If the currently selected generation provider is available,
  the browser separately asks for per-request consent before bounded recognized evidence may leave the
  device for semantic document classification and synonymous-field matching. Cancelling that
  disclosure retains deterministic local suggestions.
- If Docling is absent, unsupported, over the active product limit, times out, fails transport, or
  returns invalid output, run the existing geometry-aware local OCR pipeline once in the same request.
  Return an allowlisted content-free failure reason and explicit `docling_local -> local_pipeline`
  provenance; do not send the source to Qwen or another OCR/parser provider.
- Add a repository-owned Compose profile pinned to Docling Serve CPU `v1.32.0` and its immutable image
  digest, with host `127.0.0.1:5002` mapped to container port `5001`, without
  application/database/provider credentials. Add
  explicit `up`, `down`, `doctor`, and non-PII synthetic `canary` commands; `up` must not report ready
  until health and the synthetic conversion both pass.
- Update the Web UI, API contracts, tests, product architecture, privacy policy, provider matrix,
  traceability, and local real-text runbook for an attended local ASQ-3 real-data test.

## Capabilities

### New Capabilities

- `local-alpha-docling-document-flow`: An attended local-Alpha ASQ-3 product flow from a pinned local
  Docling sidecar through RawDocument v1 and conservative preview suggestions, with explicit local OCR
  fallback and manual confirmation.

### Modified Capabilities

- `local-alpha-raw-document-parsing`: Supersedes the previous foundation slice's deliberate
  non-composition boundary for the exact local Alpha ASQ-3 preview route only; the provider-neutral
  contract and transient-data constraints remain unchanged.
- `local-alpha-asq3-guided-workflow`: Adds local Docling as a third independently selected parser for
  the existing explicit recognize/review/save workflow.
- `document-ingestion`: Demonstrates one synchronous local parser consumer while leaving general
  document classification, business-schema registration, persistence, and background ingestion open.

## Non-goals

- A general document inbox, automatic document-type destination, health-exam/medical-report schema,
  form, prefill, storage, answer context, DOCX/web input, batch processing, jobs, or reprocessing
- Automatic save, report confirmation, ASQ scoring, cutoff inference, growth interpretation,
  diagnosis, or clinical advice
- Running Docling and Qwen or another OCR/parser cloud for the same source request; hidden retry,
  repair calls, or cross-cloud fallback
- Persisting RawDocument, OCR text, table cells, bounding boxes, semantic prompts/responses, or parser
  diagnostics
- Exposing an editable Docling endpoint, credentials, model selector, remote source URL, or arbitrary
  sidecar/plugin configuration in the browser
- Production composition, LAN/remote access, production OCR approval, high availability, or evidence
  that Docling meets the P2 quality gate across representative documents
- Replacing the TypeScript product backend with Python or deploying standalone PaddleOCR as another
  application service

## Dependencies

- Accepted `RawDocument v1`, `RawDocumentProvider`, `DoclingRawDocumentProvider`, and transient
  RawDocument-to-ASQ bridge from `add-local-alpha-docling-raw-document`
- Existing ASQ-3 source admission, deterministic mapper, semantic understanding, empty-field prefill,
  spouse review, draft/confirmation lifecycle, local OCR fallback, and owner-only parser selection
- Docker Desktop capable of pulling and running the exact pinned Docling Serve image on the supervised
  machine; image acquisition is an operator setup action, not part of processing a report
- Existing local real-text Alpha consent, local database, private secret root, and provider review
  prerequisites

## Rollout Assumptions

- The sidecar is started explicitly with `npm run alpha:docling:up` before `alpha:web`. The command may
  pull the exact pinned image, waits for `/ready`, and then runs an in-memory non-PII synthetic PNG
  conversion. A successful health endpoint alone is not sufficient.
- Runtime parsing uses the fixed numeric loopback endpoint on a dedicated bridge. The bridge is not an
  outbound firewall; report locality instead relies on disabled remote services/plugins/custom model
  configuration, no remote source URL, and the unchanged fixed Compose. Report bytes stay on the
  supervised machine while crossing the Node/Docling process boundary.
- The Web status reports configured product capability, not a continuously polled sidecar health
  state. Service readiness is exercised at parse time; an unavailable service produces the declared
  local OCR fallback.
- The ASQ-3 product source limit remains 8 MiB even though the provider/sidecar boundary is capable of
  a larger input. Existing extension, MIME, and magic-byte admission still applies.
- A real-family-document exercise occurs only after both adults consent and the operator understands
  the local process/storage boundary. No report is committed unless a spouse separately reviews and
  saves the form through the existing workflow.
- The attended pinned real-sidecar synthetic canary ran on 2026-09-11 with a generated 2,590-byte PNG,
  status `ok`, provider version `1.10.0`, one page, three elements/text elements, 48 characters, and no
  tables; no recognized text or family source was recorded. Repository tests and injected transports
  alone would not have been substitutes. Any real report test remains unclaimed until it actually runs.
- This remains `productionReady=false` and is limited to one trusted, supervised local machine.

## Breaking-change Impact

- The local provider-vault version remains `1`; older files without a parser selection continue to
  normalize to `local_pipeline`. `docling_local` is an additive enum value.
- The OCR status/preview response adds one allowlisted parser identity and local execution metadata.
  Existing `local_pipeline` and `qwen_ocr` behavior remains available.
- No database migration, persistent business schema, retained derivative, or production entrypoint is
  added.
