## Why

The supervised local Alpha can now maintain child records, import reports, manage learning
resources, publish reference knowledge and ask a configured model. When a real-data exercise gives
an unexpected answer, however, the operator still has to infer whether the failure came from the
selected provider, document parser, schema mapping, context selection, knowledge retrieval or
response validation. The existing `#/lab` page reports service readiness, but it does not provide a
bounded record of one operation or a privacy-safe view of the context used by one conversation.

This change establishes the first UI-C quality-lab slice so Alpha testing can diagnose an observed
run without copying family content into logs or turning diagnostics into another write path.

## What Changes

- Add a read-only quality-lab snapshot for fixed local dependencies and the active generation,
  document-parser and knowledge-engine selections. Knowledge readiness is explicitly limited to the
  fixed-loopback connection and reports downstream disclosure as not observed.
- Add exact conversation-run inspection by the existing request coordinate and current member,
  using already encrypted turn provenance instead of a new diagnostic event store. Provider/model
  identity comes from the immutable conversation binding; optional turn metadata contributes only
  model version and metrics.
- Add in-page, session-ephemeral single-run records for supported Web operations, including bounded
  provider/model/schema/version, external-disclosure scope, outcome, duration and error-stage
  metadata when each value is actually available.
- Add a context inspector that exposes only category status, bounded counts and version/coordinate
  metadata; it never exposes prompts, replies, record labels, document text, OCR evidence, retrieved
  chunks or provider raw responses.
- Define an attended real-data acceptance matrix whose evidence contains pass/fail metadata rather
  than family content.
- Keep parser availability distinct from runtime readiness: local is not applicable, Docling uses
  the fixed loopback probe, and Qwen cloud runtime remains unobserved.
- Stage browser E2E coverage and a versioned quality evaluation set as later work. Neither is
  claimed by the first slice.

## Capabilities

### New Capabilities

- `local-alpha-quality-lab`: Privacy-safe, read-only inspection of one supervised Alpha operation
  and the bounded conversation context selected for it.

### Modified Capabilities

- `local-alpha-management-console`: The existing testing workspace gains a single-run record and
  context-inspection surface without changing management, settings or source-domain authority.

## Dependencies and rollout assumptions

- The exact loopback Alpha, current session/member authorization and existing encrypted turn
  provenance remain authoritative.
- The first slice reuses existing conversation metadata and browser memory; it adds no database
  migration, durable diagnostic log or background worker. The snapshot may issue credential-free
  GET readiness probes only to the fixed loopback AnythingLLM and Docling health endpoints; it does
  not run generation, OCR/parsing, retrieval, catalog lookup or any mutation.
- An AnythingLLM configured/ready result does not observe whether that component later uses a remote
  embedding or LLM provider. The snapshot must not convert loopback reachability into a no-disclosure
  claim.
- A run is inspectable only when the current member already owns the corresponding private turn and
  the stored provenance supports the requested projection.
- Real-data acceptance remains attended. Evidence must be recorded outside source control without
  prompts, replies, report text, filenames, child facts, resource labels, credentials or provider
  payloads.
- Browser E2E and quantitative evaluation require separate fixtures, tooling and review before
  their tasks may be marked complete.

## Breaking-change impact

None. Existing business APIs, hashes, persistence models, provider selection, source-domain
permissions and saved records are unchanged. Unknown or legacy provenance remains inspectable only
as an explicit unavailable/unknown state; the implementation must not synthesize missing fields.

## Non-goals

- Persisting a universal OCR, parsing, catalog, RAG or model trace store
- Saving prompts, replies, documents, OCR text, knowledge chunks or provider raw responses for
  diagnostics
- Replaying a request, retrying a provider, applying a candidate or writing any formal child,
  report, resource, event or knowledge record from the lab
- Granting cross-member conversation access or allowing request-ID enumeration
- Claiming that service readiness, an automated test or a diagnostic view completes attended
  real-data acceptance
- Delivering browser E2E, a representative golden dataset, dashboards, alerts, production
  observability or `productionReady=true` in this first slice
