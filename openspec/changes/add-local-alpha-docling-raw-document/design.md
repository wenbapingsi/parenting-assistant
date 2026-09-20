## Context

The current local Alpha can obtain positioned OCR words from macOS Vision/Aliyun or direct ASQ-3
business candidates from Qwen3.5-OCR. Those outputs are useful for the existing ASQ-only preview, but
they combine different abstraction levels and do not provide a reusable document boundary for a later
health-exam or parenting-material schema.

Docling is implemented in Python and exposes a richer page/layout/table model. The accepted TypeScript
baseline already allows a later Python document worker behind a typed adapter when local document/ML
quality requires it. This decision keeps all product, authorization, schema, orchestration, and
persistence authority in TypeScript and treats Docling Serve only as a local parsing dependency.

This design remains the historical foundation decision. The later
`enable-local-alpha-docling-document-flow` change supersedes the statements below that the bridge,
parser catalog, and exact local Alpha HTTPS route are uncomposed. The original provider boundary,
strict RawDocument v1 semantics, transient processing, no health-exam Business Schema, and
default/production prohibition remain in force.

## Goals / Non-goals

**Goals:**

- Define one strict provider-neutral RawDocument representation before adding a second business schema.
- Preserve enough page, reading-order, text-role, table-cell, and location evidence for later schema
  mapping.
- Implement a bounded local Docling Serve adapter without changing current product behavior.
- Exercise ASQ-3 and child health-exam document shapes using synthetic fixtures.
- Keep source/derivative privacy and content-free failure behavior explicit.

**Non-goals:**

- UI/provider-vault selection, automatic sidecar lifecycle, health-exam extraction/persistence,
  Business Schema registration, or database work
- Refactoring the current Qwen, OCR, semantic, or ASQ-3 save paths onto RawDocument in this slice
- Production OCR, production deployment, or live family-document quality evidence

## Component Boundaries

- `packages/providers` owns `RawDocument v1`, request/output validation, hard resource bounds,
  `RawDocumentProvider`, and the Docling transport adapter. It has no application, repository, browser,
  form, document-kind, or business-field dependency.
- The Docling Serve process owns local native/OCR/layout execution and returns untrusted Docling JSON.
  It has no database credential, provider vault, household coordinate, storage command, or application
  callback.
- `apps/pilot-api` owns one app-internal, transient compatibility bridge used only by synthetic
  contract tests. It projects ordered RawDocument text/table evidence into the existing no-model ASQ
  mapper and understanding pass while retaining source element/cell IDs. It is not imported by an HTTP
  route, browser entrypoint, startup composition, or repository.
- A future reviewed application adapter may project RawDocument element/cell IDs into a versioned
  Business Schema. The compatibility bridge is not that generic mapper and does not establish a new
  business schema.
- Existing macOS Vision/Aliyun OCR, Qwen parsing, semantic matching, Web UI, and ASQ-3 repository remain
  unchanged and do not call `RawDocumentProvider` in this slice.

## Message Flow

```text
synthetic admitted PDF/JPEG/PNG bytes
  -> RawDocumentProvider request validation
  -> fixed loopback Docling Serve transport
  -> untrusted Docling response
  -> provider-specific normalization
  -> strict RawDocument v1 validation and resource bounds
  -> request-local RawDocument result
  -> optional contract-test-only transient evidence projection
  -> existing deterministic ASQ mapper / unknown classification
  -> discard
```

The provider result is not composed into any application route. Synthetic ASQ-3 and health-exam
fixtures may continue through the uncomposed compatibility bridge only to verify that five ASQ rows
remain distinct and that a health-exam shape remains `unknown`; there is no model/provider call,
product response, or write. Constructing the adapter, selecting a file in the existing browser,
starting `alpha:web`, or saving an ASQ-3 draft does not invoke this flow. There is no implicit fallback
to Qwen, another OCR provider, or the selected generation model.

## RawDocument v1 Data Model

RawDocument v1 contains:

- exact schema version `1`;
- source MIME type and byte length, but no original filename, URL, household, member, child, report, or
  database identifier;
- contiguous one-based pages with dimensions and `point | pixel` units;
- complete bounded document text;
- a canonical ordered element list containing text or table elements;
- typed text roles such as title, heading, paragraph, list item, caption, header/footer, formula,
  key-value, and other;
- tables with bounded row/column counts, cells, spans, row/column/section header flags, and cell text;
- globally unique request-local element/cell IDs;
- zero-to-many source locations using one-based page numbers and normalized `0..1` top-left bounding
  boxes; and
- recognition confidence in `0..1` only when the upstream engine actually provides a compatible
  value, otherwise `null`.

Array order is the canonical reading order. Provider-native labels, provenance object graphs, file
paths, model internals, raw HTML/Markdown, arbitrary metadata, and business fields are not retained.
Unknown or unavailable evidence remains empty/null rather than being inferred.

## Provider Abstraction and Docling Mapping

`RawDocumentProvider.parse` accepts exactly one inline PDF, JPEG, or PNG plus data classification,
correlation ID, timeout, and optional abort signal. Capabilities disclose local/cloud execution,
supported MIME types, input/page bounds, coordinate space, credential need, and whether source bytes
leave the device.

The initial Docling adapter is local, credential-free, and reports `sourceLeavesDevice=false`. Its
endpoint is application-owned and must resolve to an exact literal loopback coordinate. It posts
inline bytes under a fixed non-user filename and never supplies a remote document URL. Redirects,
authentication challenges, unexpected content type, oversized response, malformed JSON, unsupported
schema shapes, out-of-range locations, duplicate IDs, noncontiguous pages, invalid tables, timeout,
and cancellation all fail closed through fixed provider error categories.

Docling text/layout/table objects are normalized locally. Docling-specific object IDs may be replaced
with deterministic request-local IDs. Bounding boxes are converted to normalized top-left coordinates
only when page dimensions and coordinate semantics are valid. A provider confidence is admitted only
when its meaning and range match the contract; the adapter never creates a confidence from heuristics.
Canonical reading order follows Docling's body/furniture/group/text/table child hierarchy: a referenced
text/table element is emitted before its declared children, and only unreferenced remainder uses a
bounded coordinate fallback. Cycles, excessive depth, unknown references, or duplicate source refs
fail the whole parse.

## APIs and Events

This change adds no HTTP product route, event, queue job, browser payload, or database command. The only
new callable boundary is the internal TypeScript provider port. A future composition requires a
separate reviewed change and must not be inferred from adapter availability.

## Security and Privacy

- Source bytes and RawDocument content are `family_sensitive` when their request says so. They remain
  inside the supervised local machine but cross from the Node process to a local sidecar.
- The adapter does not send the user filename, a URL, or stable product identifiers to Docling.
- Docling must not receive database/provider credentials. Its access logs and application logs must not
  contain multipart bodies, extracted text, tables, paths, filenames, or raw errors.
- Model/runtime installation is an operator setup action, not part of parsing a family document.
  Runtime model download, remote document fetch, plugins, and arbitrary egress are outside the accepted
  composition.
- RawDocument and upstream output remain transient and must not enter PostgreSQL, browser storage,
  cache APIs, metrics, traces, snapshots, or public errors.
- Automated fixtures are repository-owned and synthetic/redacted. A test must not discover or read a
  selected/retained family source.

## Observability

The application may report only provider ID, declared engine/version, fixed outcome category, latency
bucket, page/element/table/cell counts, source MIME category, and correlation ID. It must not record
document text, cell values, bounding boxes, filenames, raw Docling messages, filesystem paths, source
digests, or stable family/report coordinates.

## Failure Handling

Source/request validation fails before transport. Transport, timeout, cancellation, invalid output,
and resource-limit failures return one sanitized application-owned error and release request-local
buffers. There is no retry, repair call, cross-provider fallback, product write, or partial RawDocument
result in this slice. Existing local Alpha behavior remains available because it is not composed with
this adapter.

## Deployment

The adapter is default-off and not constructed by normal `alpha:web`, default API/worker, synthetic
Compose, or production entrypoints. An operator installs a pinned Docling Serve/runtime version,
prepares required model artifacts, starts it on the documented literal loopback coordinate, and then
runs a dedicated synthetic contract/canary command. The project does not silently install Python,
download models, start a daemon, or publish a sidecar port to LAN.

If Docling OCR is enabled for the attended local contract exercise, it is an explicit exception limited
to this supervised Alpha. Production still requires an approved mature cloud OCR service. The local
exception does not satisfy the production provider matrix, task 10.5, or a real-data release gate.

## Migration Strategy

No PostgreSQL or vault migration exists. Existing Web/API contracts remain unchanged. `RawDocument v1`
and the app-internal transient compatibility bridge are additive; current OCR/Qwen/semantic runtime
code is not refactored or composed with them. Incompatible future RawDocument semantics require a new
version and an explicit compatibility adapter. A future business projection requires a separate
reviewed change and schema-version policy.

## Verification

Schema tests cover valid/invalid pages, IDs, locations, bounds, reading order, tables, spans,
confidence, MIME types, source limits, and cancellation. Injected Docling transport tests cover exact
loopback request behavior, response mapping, output bounds, redirect/content-type/status failures,
timeouts, sanitization, and zero raw response reflection.

App-internal bridge tests verify that one synthetic ASQ-3 table preserves the exact score sequence
`[60, 50, 50, 40, 40]`, source row/cell associations, and unknown confidence when projected into the
existing no-model mapper. One synthetic health-exam table preserves its date/metric/value/unit
relationships while producing zero ASQ candidates and an `unknown` route. These are uncomposed
contract tests, not a provider call, business-schema implementation, product path, write, or clinical
quality evaluation.

A repository static boundary test parses non-test sources under the existing pilot/API/worker,
configuration, database, local Alpha core, browser assets, and `alpha:web` launcher. It fails if any
such production surface references Docling, RawDocument, or the app-internal bridge; only the bridge
implementation itself is allowlisted. This makes the current non-composition boundary executable
without adding a business runtime dependency.

At this foundation checkpoint an attended real Docling Serve canary using only non-PII synthetic
material remained a separate rollout gate. The follow-up product-flow change completed that gate on
2026-09-11 against the pinned v1.32.0 digest on host loopback `127.0.0.1:5002`; it recorded only
content-free RawDocument counts and provider version `1.10.0`. That result does not establish family
report quality or production approval.

## Alternatives and Trade-offs

- **Return Markdown only:** simpler, but loses table cells, row spans, normalized locations, and stable
  evidence references needed for business-schema tuning.
- **Expose DoclingDocument directly:** preserves detail but leaks provider-specific schema throughout
  the product and makes later provider replacement expensive.
- **Replace the Node backend with Python:** gives direct access to Docling but duplicates product,
  authorization, persistence, and deployment boundaries. The local sidecar keeps those authorities in
  TypeScript.
- **Refactor Qwen and current OCR immediately:** could make every path uniform sooner, but expands this
  foundation slice into behavior-changing product work. Migration is deferred.
- **Treat health-exam normalization as health-exam support:** rejected because no reviewed business
  schema, form, authorization, validation, lifecycle, or persistence command exists.
