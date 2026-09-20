## ADDED Requirements

### Requirement: The local Alpha MUST expose Docling as an independently selected ASQ-3 parser

The exact loopback real-text Alpha HTTPS composition MUST expose exactly `local_pipeline`,
`docling_local`, and `qwen_ocr` in the existing ASQ-3 parser selector. `docling_local` MUST identify a
fixed local `docling` / `docling-standard-pipeline` parser, require no credential, declare that source
bytes do not leave the device, and support the product's admitted PDF, JPEG, and PNG sources. It MUST
NOT appear in default, production, demo, durable, worker, or official-channel composition.

Only the husband/admin MAY change the selection; both active members MAY read it. Applying a selection
MUST NOT read a source, invoke Docling/OCR/generation, run a readiness check, alter the selected chat
provider, create a report, or write a business record. A legacy vault record without this selection
MUST continue to select `local_pipeline`.

#### Scenario: An administrator selects local Docling

- **WHEN** the husband/admin selects `docling_local` and explicitly applies the parser choice
- **THEN** the owner-only local vault records that parser, the chat provider/model remains unchanged,
  and no source, parser, OCR, semantic, report, or repository operation starts

#### Scenario: A non-administrator views parser state

- **WHEN** the wife opens the ASQ-3 form after `docling_local` was selected
- **THEN** she can see the fixed local execution and fallback status but cannot mutate the selection

#### Scenario: A non-local composition is built

- **WHEN** a default, production, demo, durable, worker, or official-channel entrypoint starts
- **THEN** it does not construct or expose the Docling parser or sidecar lifecycle

### Requirement: A Docling ASQ-3 preview MUST pass through RawDocument and remain review-only

When an active member explicitly starts recognition for one admitted ASQ-3 PDF/JPEG/PNG while
`docling_local` is selected, the application MUST pass request-local source bytes to the fixed local
`RawDocumentProvider`, require strict `RawDocument v1`, project ordered text/table/cell evidence through
the reviewed transient bridge, run deterministic ASQ mapping, and return only validated temporary
document routing and field suggestions. The active product source limit MUST remain 8 MiB even when
the lower provider boundary declares a larger capacity.

The parser and bridge MUST NOT write a report, source, RawDocument, OCR derivative, proposal, profile,
or storage destination. The browser MUST apply suggestions only to empty fields and MUST require the
existing separate source comparison, draft-save, and spouse-confirmation actions before reviewed
values can become retained/active data. `unknown` MUST produce no automatic prefill or storage target.

#### Scenario: A local Docling ASQ-3 parse succeeds

- **WHEN** a user explicitly recognizes an admitted report and Docling returns a valid RawDocument
  whose grounded evidence supports ASQ-3 fields
- **THEN** the response declares `selectedParser=docling_local`, `appliedParser=docling_local`, and
  `status=applied`, returns only validated temporary suggestions, and performs zero repository writes

#### Scenario: A report field already has a manual value

- **WHEN** a valid Docling-backed suggestion targets a non-empty form field
- **THEN** the browser preserves the manual value and identifies the candidate as not applied

#### Scenario: Evidence does not establish ASQ-3

- **WHEN** Docling extracts a valid RawDocument but deterministic/consented semantic analysis cannot
  establish the code-owned `asq3_report` route
- **THEN** the response remains `unknown`, the browser applies no field, and no generic or health-exam
  destination is inferred

### Requirement: Docling source locality and semantic disclosure MUST be independent

The `docling_local` path MUST keep original source bytes on the supervised machine and MUST NOT
require or consume permission to disclose the source to a cloud parser. If a selected approved
generation provider is available for semantic classification or synonymous-field matching, the
browser MUST explain that only bounded recognized evidence may leave the device and obtain consent
for that specific recognition action before the application calls it.

Declining recognized-text disclosure MUST skip the semantic provider and retain deterministic local
mapping. Semantic analysis MUST receive neither source bytes nor provider-native Docling JSON, MUST use
only current bounded evidence, and MUST NOT invoke another OCR/parser, choose an unregistered business
destination, or persist output.

#### Scenario: The user declines semantic analysis

- **WHEN** Docling is selected, a cloud generation provider is available, and the user declines the
  per-request recognized-text disclosure
- **THEN** the original remains local, no semantic provider is called, and deterministic Docling-backed
  suggestions remain available for manual review

#### Scenario: No semantic provider is available

- **WHEN** local Docling succeeds without a configured and selected approved generation provider
- **THEN** the application completes deterministic classification/mapping without disclosing source or
  recognized evidence and without treating the missing model as a parser failure

### Requirement: Docling failure MUST fall back once to the local OCR pipeline

If selected Docling cannot run because it is uncomposed, unavailable, unsupported for the admitted
source, over an active limit, timed out, rejected, structurally invalid, or cannot be projected safely,
the ASQ-3 preview MUST invoke only the existing geometry-aware local OCR provider once in the same
request. It MUST report `selectedParser=docling_local`, `appliedParser=local_pipeline`,
`status=fallback`, and an allowlisted content-free failure code.

An aborted request MUST terminate without fallback. No Docling failure MAY disclose source bytes to
Qwen/Alibaba Cloud/a generation provider, invoke a second OCR/parser cloud, retry/repair Docling, write
a report, or replace manual values. If local OCR also fails, the operation MUST fail while manual entry
remains available.

#### Scenario: The sidecar is not running

- **WHEN** a user starts a Docling recognition request and the fixed loopback service is unavailable
- **THEN** the application runs local OCR once, labels the result as a Docling-to-local fallback with a
  fixed service failure reason, and makes no cloud parser/source-disclosure call

#### Scenario: The request is aborted

- **WHEN** the session, browser, or server aborts the in-flight Docling parse
- **THEN** the operation terminates without local OCR fallback, semantic execution, partial response,
  or persistence

### Requirement: The Docling sidecar MUST have a pinned attended lifecycle

The repository MUST provide an explicit local sidecar profile pinned to Docling Serve CPU `v1.32.0`
and an immutable image digest. It MUST publish only host `127.0.0.1:5002` mapped to container port
`5001`, use a dedicated bridge network,
receive no database/application/provider credential or host report volume, and disable remote services,
external plugins, custom remote-capable model configuration, UI, and retained artifacts. Runtime files
MUST be read-only or request-local tmpfs and resource use MUST be bounded.

Startup MUST wait for the fixed `/ready` endpoint and then parse a generated in-memory non-PII
synthetic image through the real provider contract before reporting ready. Doctor MUST perform only the
fixed readiness probe; canary MUST emit only provider/schema/MIME/byte/document-shape counts and never
recognized text, cells, bounding boxes, paths, or source content. Shutdown MUST remove only the exact
sidecar Compose resources and MUST NOT delete a host document.

A dedicated bridge MUST NOT be represented as an outbound firewall. The local-processing boundary
MUST instead depend on the fixed disabled remote/plugin/custom-configuration paths and absence of any
remote document URL. A report request MUST NOT install packages, pull an image, download model artifacts, fetch a remote
document, or discover plugins. Actual interoperability MUST remain unclaimed until the pinned
real-sidecar synthetic canary has run successfully.

#### Scenario: The pinned sidecar starts successfully

- **WHEN** an operator explicitly runs the sidecar startup command and the exact image becomes healthy
- **THEN** the command also requires the generated synthetic conversion to satisfy RawDocument before
  reporting a content-free ready result

#### Scenario: Health succeeds but conversion fails

- **WHEN** `/ready` responds but the synthetic image produces no usable strict RawDocument
- **THEN** startup/canary fails and documentation does not report live parser interoperability

#### Scenario: The sidecar is stopped after testing

- **WHEN** the operator invokes the exact shutdown command
- **THEN** only the named sidecar container/network are removed, no host report path is traversed or
  deleted, and normal local OCR/manual ASQ behavior remains usable

### Requirement: Real-data testing MUST remain an attended local ASQ-only exercise

Before a real family ASQ-3 report is tested, both adults MUST consent and the operator MUST understand
that the source crosses the browser/Node/Docling processes on the same machine, recognized evidence
may reach the selected generation provider only after separate per-request consent, and preview does
not save data. The exercise MUST use the exact loopback Alpha, pinned healthy sidecar, and existing
manual source-comparison workflow.

RawDocument, Docling request/response, OCR/semantic derivatives, table values, locations, filenames,
paths, digests, prompts, raw model responses, and raw failures MUST remain transient and absent from
PostgreSQL, browser storage, caches, logs, metrics, traces, and public errors. Only a separate reviewed
ASQ draft save MAY retain the original source and corrected structured ASQ fields under the existing
policy.

The exercise MUST NOT be described as health-exam support, generic document ingestion, automatic ASQ
scoring, diagnostic capability, representative accuracy validation, production readiness, or
production OCR approval.

#### Scenario: A family report is previewed but not saved

- **WHEN** a consenting user runs Docling recognition and then leaves or resets the form without the
  separate draft-save action
- **THEN** source/RawDocument/OCR/semantic derivatives from preview are not retained by the server and
  no ASQ report is created or changed

#### Scenario: A user uploads a non-ASQ document

- **WHEN** Docling structurally parses a health-exam or other unsupported document in the ASQ form
- **THEN** the code-owned route remains `unknown`, nothing is prefilled or stored automatically, and
  the system does not claim support for that document type
