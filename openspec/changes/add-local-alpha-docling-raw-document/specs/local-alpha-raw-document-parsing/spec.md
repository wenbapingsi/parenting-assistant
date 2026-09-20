## ADDED Requirements

### Requirement: Raw document parsing MUST use a strict provider-neutral versioned contract

The supervised local Alpha MUST represent parser output as `RawDocument v1` before a later business
classifier or extractor may consume it. The contract MUST contain admitted source MIME type and byte
length, contiguous one-based pages, canonical reading-order elements, text roles, tables and cells,
request-local evidence IDs, normalized page locations, and nullable recognition confidence. It MUST
NOT contain a business document type, form, route, command, database destination, household/member/
child/report coordinate, original filename, provider-native object, or arbitrary metadata.

Unavailable location or confidence evidence MUST remain empty or null according to the exact schema;
the adapter MUST NOT invent either value. Provider-specific output MUST pass complete strict validation
and configured page, element, table-cell, text, location, and source limits before any RawDocument is
returned.

#### Scenario: An ASQ-3 table has repeated scores

- **WHEN** a synthetic ASQ-3 summary contains five domain rows with repeated values such as two `50`
  scores and two `40` scores
- **THEN** RawDocument preserves the five distinct row/cell relationships, their canonical reading
  order, page locations, and request-local evidence IDs without assigning ASQ-3 business fields

#### Scenario: Provider does not supply compatible confidence

- **WHEN** a valid text element or table cell has no upstream confidence with the same defined meaning
  and range as RawDocument v1
- **THEN** the normalized confidence remains `null` and no heuristic score is substituted

#### Scenario: Provider output violates the neutral contract

- **WHEN** output contains duplicate node IDs, a noncontiguous or unknown page, an out-of-range bounding
  box, an invalid table span, excessive content, or any extra unsupported property
- **THEN** parsing fails with no partial RawDocument, business candidate, or persistence effect

### Requirement: The Docling adapter MUST remain a default-off bounded local sidecar

The initial Docling Serve adapter MUST be constructed only by an explicit supervised-local caller. It
MUST NOT be started or invoked by normal `alpha:web`, the existing parser selector, upload/preview/save
behavior, default API/worker entrypoints, synthetic Compose, or production composition. It MUST accept
only an already admitted inline PDF, JPEG, or PNG and MUST call only its exact code-validated literal
loopback endpoint. It MUST NOT accept a browser-supplied endpoint, remote source URL, redirect, user
filename, provider credential, or stable product coordinate.

The adapter MUST declare local execution, no credential requirement, and that source bytes do not
leave the device. It MUST bound request and response sizes, timeout and cancellation, validate content
type and the entire response, and expose only content-free failure categories. It MUST NOT retry,
repair, or invoke Qwen, another OCR/parser, or the selected generation provider.

#### Scenario: A synthetic document is parsed through injected Docling transport

- **WHEN** an explicitly constructed adapter receives one admitted synthetic PDF/image and a valid
  bounded Docling response from the exact loopback transport
- **THEN** it returns one strictly validated RawDocument v1 with local provider metadata and makes no
  other provider or persistence call

#### Scenario: The Docling sidecar is absent or invalid

- **WHEN** the local service is unavailable, times out, redirects, returns an unexpected content type,
  malformed/oversized JSON, or a document that fails RawDocument validation
- **THEN** the adapter returns a fixed content-free failure, releases request-local work, and neither
  retries nor changes any existing local Alpha behavior

#### Scenario: A non-loopback endpoint is configured

- **WHEN** construction is attempted with a hostname, non-loopback IP, remote URL, embedded credential,
  query, fragment, or otherwise unsupported coordinate
- **THEN** construction fails before source bytes or family data can be sent

### Requirement: Local Docling OCR MUST remain an explicit supervised-Alpha exception

If the attended Docling contract exercise enables a Docling OCR/layout engine, that execution MUST be
limited to the same supervised local machine, MUST remain default-off, and MUST NOT be represented as
an approved production OCR service. Normal default/production OCR MUST continue to require a mature
provider approved for its deployed region, retention, data handling, failure behavior, cost, and
synthetic quality.

Docling runtime/model installation MUST be completed separately from parsing. A document request MUST
NOT trigger package installation, model download, remote document retrieval, or plugin discovery.

#### Scenario: Production configuration attempts to enable Docling OCR

- **WHEN** a default or production composition attempts to construct or enable the local Docling
  adapter or its OCR runtime
- **THEN** readiness fails and no document is processed

#### Scenario: The local runtime needs a model artifact during parsing

- **WHEN** a supervised Docling request would require a runtime model download or other remote lookup
- **THEN** the request fails instead of initiating that network operation or claiming local-only
  processing has completed

### Requirement: RawDocument normalization MUST NOT imply business support or persistence

RawDocument and provider metadata MUST remain request-local parsing results. Neither Docling nor the
RawDocument contract may classify a document into an application kind, map a business field, select a
form/destination, create a proposal, or invoke a repository. This change MUST NOT add an HTTP product
route, queue event/job, browser payload, provider-vault entry, document-parser selection, or database
schema.

The current Qwen, local/cloud OCR, semantic, ASQ-3 preview, review, draft, and confirmation behaviors
MUST remain unchanged. A future consumer MAY project RawDocument into a separately reviewed Business
Schema, but that consumer is outside this change.

One app-internal compatibility bridge MAY project ordered RawDocument text/table evidence into the
existing deterministic ASQ mapper and no-model understanding pass for synthetic contract verification.
It MUST retain source element/cell associations, MUST remain transient and currently uncomposed, and
MUST NOT call a provider or repository. It MUST NOT be imported by a product route, Web UI, startup
composition, preview/save path, or background worker.

#### Scenario: A synthetic health-exam report is normalized

- **WHEN** a child health-exam fixture contains a date and metric/value/unit table
- **THEN** RawDocument may preserve those document-level relationships, but the system exposes no
  health-exam business type, field prefill, form, route, save, confirmation, profile fact, or answer
  context

#### Scenario: Normalization succeeds for an ASQ-3 layout

- **WHEN** Docling-shaped synthetic output satisfies RawDocument v1 for an ASQ-3 report
- **THEN** the bridge may project its five ordered domain rows into the existing deterministic ASQ
  mapper while preserving duplicate score values, but it does not invoke a provider, route, preview,
  save, repository, or existing runtime composition

### Requirement: RawDocument content MUST be transient and disclosure-safe

Source bytes, Docling request/response bodies, RawDocument text, table cells, bounding boxes, filenames,
filesystem paths, raw errors, and fixture contents MUST NOT be written to PostgreSQL, browser storage,
cache APIs, logs, metrics, traces, or public errors. The implementation MAY observe only fixed provider/
engine version, result category, latency, MIME category, page/element/table/cell counts, and a bounded
correlation ID.

Automated tests MUST use only repository-owned synthetic/redacted input and injected transport. They
MUST NOT discover, read, upload, or parse a selected, retained, or user-provided family source. An
attended real Docling Serve canary MUST remain unclaimed until it has actually run with non-PII
synthetic material and its exact runtime/version is recorded.

#### Scenario: Docling returns sensitive-looking extracted content in an error payload

- **WHEN** transport or response validation fails and upstream diagnostic material contains source
  text, values, paths, filenames, or identifiers
- **THEN** logs, metrics, traces, and the caller receive only an application-owned content-free outcome

#### Scenario: Only injected contract tests have passed

- **WHEN** RawDocument and Docling adapter tests pass without an attended real-sidecar execution
- **THEN** documentation reports contract implementation only and keeps real Docling interoperability
  explicitly pending
