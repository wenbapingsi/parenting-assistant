# ADR: AnythingLLM default with RAGFlow optional

- Status: accepted for supervised local C2 retrieval, C3.1 governed publication and C3.1B lifecycle maintenance
- Date: 2026-09-22; amended 2026-09-24 for C2, 2026-10-09 for C3.1 and 2026-10-16 for C3.1B
- Owner: repository maintainers
- Revisit when: C3.2 adds structured citations, retrieval evaluation shows a material quality gap, or
  the local runtime moves beyond a single attended ARM64 Mac

## Context

The first C1 adapter targeted RAGFlow because it has strong document parsing, chunk inspection,
hybrid retrieval and reranking. Its official deployment is comparatively heavy and does not provide
an official ARM64 image, so it is a poor default for this project's Apple Silicon test machine.

AnythingLLM is MIT-licensed, publishes an official `amd64`/`arm64` Docker image, includes LanceDB by
default, has a document UI and Developer API, and exposes a workspace `vector-search` endpoint. It
can provide the local ingestion and retrieval workbench without adding Elasticsearch, MySQL, Redis or
MinIO. The trade-off is a less specialized retrieval evaluation surface than RAGFlow.

Docling is not a knowledge store. It remains the local document-normalization option for structured
report intake; AnythingLLM/RAGFlow own knowledge-document ingestion, chunking, indexing and recall.

## Decision

Use AnythingLLM as the default C1/C2 knowledge engine on ARM64 Mac. Keep RAGFlow as an explicitly
selectable advanced engine behind the same `KnowledgeRetrievalProvider` contract.

- AnythingLLM is fixed to `http://127.0.0.1:3001` and one Workspace Slug.
- RAGFlow is fixed to `http://127.0.0.1:9380` and one 32-character Dataset ID.
- The owner-only local vault stores exactly one selected engine and credential. Existing C1 RAGFlow
  vault files are accepted and migrated on the next successful save.
- WebUI configuration, synthetic connection testing and retrieval preview are engine-neutral. API
  keys are never returned to the browser.
- AnythingLLM retrieval calls `POST /api/v1/workspace/{slug}/vector-search`; C3.1 publication calls
  `POST /api/v1/document/upload` with the configured Workspace in `addToWorkspaces`. C3.1B inspects the
  exact managed document, detaches it from its original Workspace with `update-embeddings`, and then uses
  `DELETE /api/v1/system/remove-documents` for verified permanent cleanup. RAGFlow calls only
  `POST /api/v1/retrieval`. Both retrieval responses are normalized into bounded candidate chunks.
- Preview retrieval remains transient. In C2, only a model-required turn that already passed local gates
  may inject up to four bounded candidates as untrusted reference context. Local code persists document
  names/similarities in the existing encrypted reply; candidate bodies are not product knowledge versions
  or approved citations and are not separately persisted.

The repository provides a dedicated AnythingLLM Compose profile and lifecycle commands. The official
multi-architecture image is pinned by manifest digest, the UI is bound only to loopback, telemetry is
disabled, and local storage survives normal `down`. `alpha:web` does not implicitly start or stop the
knowledge engine.

## Product ownership boundary

The external engine owns parsing, chunking, embedding/indexes and retrieval diagnostics. The product
must own source identity, immutable versions, publisher/jurisdiction/authority metadata, review state,
conflicts, family publication, citation locators, authorization and the final allowlist. C2 permits only
attended retrieval from a fixed loopback workspace containing public or explicitly authorized material,
with prompt-injection handling, strict bounds and a deterministic source note. C3.1 adds a local immutable
source/version catalog, admin-confirmed AnythingLLM publication, engine-document mapping, supersession and
a current-published-version retrieval allowlist. Before draft creation, a transient metadata helper uses
loopback Docling or local UTF-8 parsing plus optional evidence-grounded generation to fill only empty form
fields; it does not give the model write or publish authority. C3.2 must still add page/table citation 回查, claim-level
validation, deterministic standard calculations and retrieval evaluation before this can be treated as a
fully governed knowledge system.

C3.1B keeps the product catalog as the source of truth and atomically upgrades catalog v1 to v2. The v2
catalog stores exact record revisions, business and synchronization states, and a `governanceEnabled` flag
that becomes permanent after the first managed publish; an existing v1 published/superseded engine mapping
also upgrades with governance enabled. A zero-current state therefore yields zero managed candidates instead
of re-enabling C2 legacy retrieval of manual or unknown AnythingLLM documents. Draft
deletion is product-local and reclaims a content-addressed original only at zero references. Published or
superseded versions are first persisted as withdrawn, immediately excluded from new retrieval, and only
then detached and globally deleted through their exact engine binding. Incomplete or unverifiable cleanup
remains retryable as `cleanup_pending`/`cleanup_failed`; ambiguous, similarly named, manual and unrelated
documents fail closed. Only current published versions can be rebuilt, and only after the retained original
passes size and SHA-256 verification. Rebuild does not create a new product version or rewrite source facts.

Knowledge mutations remain admin-only and require CSRF, the exact revision and explicit confirmation. The
wife may read the catalog and download an available original but cannot publish, delete, withdraw, retry,
check or rebuild. Existing turn source notes are immutable and do not follow a successor or disappear when
a version is withdrawn.

Family-private reports, conversations, child profiles and notes must never be uploaded in C1/C2. The
current family deletion flow does not delete content stored by either external engine.

## Consequences

- Apple Silicon developers get a one-container default path with built-in vector storage.
- RAGFlow work is preserved for later higher-quality retrieval experiments.
- Switching engines replaces the active local credential; it does not copy documents or indexes.
- AnythingLLM first-run setup, Workspace creation and Developer API key generation still occur in its own
  local UI. Governed PDF/Markdown/text documents are drafted and explicitly published from the Alpha
  WebUI; manual engine uploads remain a legacy C2 path and are filtered after the first managed publish.
- C3.1 publication is AnythingLLM-only. Selecting RAGFlow preserves preview/retrieval but leaves product
  drafts unpublished until AnythingLLM is configured and selected.
- C3.1B lifecycle operations are also AnythingLLM-only. They never guess-delete ambiguous/manual documents,
  do not manage RAGFlow, and do not provide an automatic/background reconciliation queue.
- Verified engine cleanup is not a backup deletion attestation: product originals, engine copies, WAL,
  filesystem snapshots, backups and prior downloads have independent boundaries. Household deletion does
  not invoke the knowledge-source lifecycle.
- The fixed ARM64 image still requires the attended
  publish→retrieve→check→rebuild→withdraw→retry canary; automated contracts do not close that evidence gap.
- The pinned digest must be deliberately reviewed and updated; a moving `latest` tag is never used at
  runtime.
- A remote endpoint, automatic engine fallback or family-private ingestion requires a separate
  decision covering consent, deletion, data residency, retention, TLS and SSRF.
