# ADR: RawDocument v1 and a local Docling sidecar precede new business schemas

- Status: accepted for a default-off supervised local Alpha foundation
- Date: 2026-09-11
- Scope: provider contract and synthetic document-shape verification only

Follow-up status: [`enable-local-alpha-docling-document-flow`](../../openspec/changes/enable-local-alpha-docling-document-flow/)
supersedes this ADR's historical non-composition boundary for the exact local Alpha ASQ-3 preview
only. The neutral contract, transient processing, absence of a health-exam Business Schema, and
default/production restrictions below remain accepted. Its actual pinned non-PII sidecar canary passed
on 2026-09-11 with provider version `1.10.0`; no family report or recognized text was recorded.

## Context

The local Alpha's positioned OCR output is close to recognition primitives, while its Qwen document
parser returns ASQ-3-oriented business candidates. Neither is a stable intermediate representation for
adding a second document type. In particular, a later Business Schema needs table rows/cells, reading
order, page-qualified evidence, and explicit unknown confidence without depending on a provider's
native JSON.

Docling can provide local PDF/image layout and table parsing, but it is a Python runtime. ADR 0001 keeps
the product implementation in TypeScript while explicitly allowing reconsideration when local
document/ML tooling needs a typed boundary. The current product architecture also permits a later
Python worker behind a provider/job contract. The decision here uses that extension point without
reviving the historical Python application or moving product authority out of TypeScript.

## Decision

Introduce `RawDocument v1` and `RawDocumentProvider` in `packages/providers`. RawDocument is
provider-neutral and request-local. It preserves source MIME/size, contiguous pages, canonical ordered
text/table elements, text roles, table cells/spans/header flags, request-local evidence IDs, normalized
page locations, and nullable recognition confidence. It contains no document kind, ASQ/health field,
form, route, command, destination, original filename, product identity, or arbitrary provider object.

Add one local Docling Serve adapter behind that port. It is default-off, credential-free, sends inline
admitted bytes only to an exact literal-loopback coordinate, validates the complete response, and
returns content-free failures. The existing WebUI parser dropdown and provider vault do not expose it;
normal `alpha:web`, current local/Aliyun OCR, Qwen, semantic matching, and ASQ-3 persistence do not call
it. There is no database or product API change.

Docling OCR/layout execution is an explicit supervised-local exception. It does not change the rule
that production OCR must use a mature service approved for region, retention, data handling, failure,
cost, and synthetic quality. The sidecar and model artifacts are installed and started manually before
an attended exercise; a document request does not install packages, download models, fetch a remote
document, discover plugins, or silently fall back to a cloud provider.

This slice validates two repository-owned synthetic document shapes through one app-internal,
transient, currently uncomposed compatibility bridge. The bridge projects ordered RawDocument
text/table evidence into the existing deterministic ASQ mapper and no-model understanding pass while
retaining source element/cell IDs; it calls neither a provider nor a repository and is not imported by
a route, Web UI, startup composition, or save path. The ASQ-3 fixture must preserve five table rows
despite duplicate scores. The child health-exam fixture must preserve its date/metric/value/unit
relationships and remain `unknown` with zero ASQ candidates. Health-exam type, fields, prefill, form,
lifecycle, storage, and answer context remain unsupported.

RawDocument, source bytes, and Docling responses are transient. They do not enter PostgreSQL, browser
storage, caches, logs, metrics, traces, public errors, or test snapshots containing document content.
Only fixed provider/version/outcome/latency and document-shape counts may be observed.

## Consequences

- Business schema work can later depend on one stable document model instead of each provider's JSON.
- Docling can be replaced or complemented without leaking its model through application and database
  layers.
- This change does not improve the existing WebUI's ASQ recognition yet. That requires a later
  separately reviewed composition and projection.
- The compatibility bridge demonstrates loss-aware evidence projection into the current deterministic
  ASQ mapper, but is neither a generic Business Schema layer nor a product entrypoint.
- Parsing a health-exam fixture proves layout normalization only; it does not close the P2 product gap.
- A second local runtime adds installation, version pinning, model-artifact, startup, memory, and
  failure-operability work. It remains optional and cannot block the current Alpha.
- Contract/injected tests alone do not prove real Docling Serve interoperability. The follow-up change
  later supplied that minimum evidence with an attended non-PII synthetic canary; it still does not
  prove family-report quality.

## Rejected alternatives

- Expose `DoclingDocument` directly: this would make application logic provider-specific.
- Return only Markdown: this discards table-cell identity, spans, normalized locations, and strong
  field evidence.
- Move the product backend to Python: this duplicates authorization, persistence, and deployment
  boundaries and conflicts with the TypeScript baseline.
- Refactor Qwen/OCR/ASQ immediately: this expands a neutral-contract slice into user-visible behavior
  changes and obscures whether the foundation itself works.
- Treat a normalized health-exam document as a supported record: no reviewed Business Schema, form,
  validation, authorization, lifecycle, or persistence contract exists yet.

## Follow-up

After the recorded real non-PII local sidecar canary, the reviewed product-flow change projected
RawDocument evidence into the existing ASQ-3 preview without defining a generic schema. A later
health-exam product change must independently define fields, units, evidence, validation, conflicts,
review, retention, lifecycle, and typed persistence before any family report can be prefilled or used.

## References

- [Docling](https://github.com/docling-project/docling)
- [Docling Serve](https://github.com/docling-project/docling-serve)
- [ADR 0001](0001-typescript-monorepo-and-prototype-status.md)
- [Local Alpha Qwen document parser](local-alpha-qwen-document-parser.md)
