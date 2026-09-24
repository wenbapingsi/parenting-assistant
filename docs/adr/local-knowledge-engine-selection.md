# ADR: AnythingLLM default with RAGFlow optional

- Status: accepted for supervised local C2 preview and conversation retrieval
- Date: 2026-09-22; amended 2026-09-24 for C2
- Owner: repository maintainers
- Revisit when: C3 publishes governed sources, retrieval evaluation shows a material quality gap, or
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
- AnythingLLM calls only `POST /api/v1/workspace/{slug}/vector-search`; RAGFlow calls only
  `POST /api/v1/retrieval`. Both responses are normalized into bounded candidate chunks.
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
with prompt-injection handling, strict bounds and a deterministic source note. C3 must add the governed
source/version directory and structured citation回查 before this can be treated as a published knowledge
system.

Family-private reports, conversations, child profiles and notes must never be uploaded in C1/C2. The
current family deletion flow does not delete content stored by either external engine.

## Consequences

- Apple Silicon developers get a one-container default path with built-in vector storage.
- RAGFlow work is preserved for later higher-quality retrieval experiments.
- Switching engines replaces the active local credential; it does not copy documents or indexes.
- AnythingLLM first-run setup, Workspace creation, document upload and Developer API key generation
  still occur in its own local UI.
- The pinned digest must be deliberately reviewed and updated; a moving `latest` tag is never used at
  runtime.
- A remote endpoint, automatic engine fallback or family-private ingestion requires a separate
  decision covering consent, deletion, data residency, retention, TLS and SSRF.
