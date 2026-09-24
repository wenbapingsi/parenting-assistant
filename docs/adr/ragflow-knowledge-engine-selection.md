# ADR: RAGFlow as the first evaluated replaceable knowledge retrieval engine

- Status: superseded for the default local runtime; RAGFlow remains an accepted optional adapter
- Date: 2026-09-22
- Owner: repository maintainers
- Revisit when: C2 source/version governance is ready for synchronization, a remote deployment is
  proposed, or the engine cannot meet Chinese standards-document evaluation targets

This ADR records the initial C1 evaluation and RAGFlow adapter boundary. The default ARM64 local
runtime decision is now [AnythingLLM default with RAGFlow optional](local-knowledge-engine-selection.md).
The product/retrieval boundary below remains in force.

## Context

The assistant needs persistent access to child-development standards and parenting-method material.
The product value is in source curation, age/applicability schema, family review, conflicts, versions,
citations and feedback—not in rebuilding PDF parsing, chunking, embedding, hybrid retrieval and
reranking.

The candidates were reviewed against their official repositories and documentation on 2026-09-22:

| Candidate                                                                                             | Result                      | Reason                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [RAGFlow](https://github.com/infiniflow/ragflow)                                                      | selected as external engine | Apache-2.0; focused document/RAG product; chunk inspection, hybrid retrieval, reranking, citations and an official HTTP retrieval API                           |
| [Dify](https://github.com/langgenius/dify)                                                            | not selected                | broad Agent/workflow platform overlaps the existing orchestrator; its additional license terms and product surface are unnecessary for this boundary            |
| [Haystack](https://github.com/deepset-ai/haystack) + [pgvector](https://github.com/pgvector/pgvector) | retained fallback           | mature components and metadata filtering, but using them now would still require building ingestion, dataset administration and retrieval diagnostics ourselves |
| [FastGPT](https://github.com/labring/FastGPT)                                                         | not selected                | useful Chinese RAG product, but the custom license and bundled application stack add future distribution constraints                                            |
| [LlamaIndexTS](https://github.com/run-llama/LlamaIndexTS)                                             | rejected                    | the TypeScript repository was archived in April 2026 and is not an appropriate new runtime dependency                                                           |

RAGFlow is not lightweight: its [official self-hosted quickstart](https://github.com/infiniflow/ragflow#-quick-start)
currently calls for Docker, at least 4 CPU cores, 16 GiB RAM and 50 GiB disk, and states that official
Docker images are built for x86 and are not currently offered for ARM64; ARM64 operators must build a
compatible image using the official guide. It also brings its own persistence/search services. Bundling
that stack into the current Alpha would make the normal baby-profile and chat flow depend on a large
optional subsystem.

## Decision

Use RAGFlow as an independently operated, replaceable indexing and retrieval engine. Do not use its
chat assistant as the product Agent and do not treat its database as the source of truth for product
governance.

The product owns:

- source identity, publisher, jurisdiction, authority tier and applicability;
- immutable content/version records and review state;
- family-steward approval, conflicts, deprecation and published system versions;
- the mapping from an external document/chunk to a product citation locator;
- authorization and the final allowlist check before knowledge enters a model request.

RAGFlow owns:

- document parsing and chunking;
- embedding/search indexes, hybrid retrieval and optional reranking;
- operator-facing retrieval diagnostics.

C1 integrates the official [`POST /api/v1/retrieval`](https://github.com/infiniflow/ragflow/blob/main/docs/references/http_api_reference.md#retrieve-chunks)
endpoint behind `KnowledgeRetrievalProvider`. The supervised local Alpha can store one API Key and
Dataset ID, run a synthetic connection test, and display bounded read-only retrieval results. It does
not ingest those results into a chat request.

The endpoint is fixed to `http://127.0.0.1:9380` in C1. RAGFlow is not auto-installed, not started by
`alpha:web`, and not added to the default Compose profile. An operator may run it separately on the
same machine, or use an explicitly managed port forward from another host.

## Consequences

- C1 can evaluate real standards documents and retrieval quality without recreating a RAG stack.
- Existing Alpha startup and core features remain independent of RAGFlow availability.
- RAGFlow credentials stay in the existing owner-only local vault and are never returned to the UI.
- Successful retrieval is only an untrusted candidate result until C2 implements local source,
  version, review and citation records.
- Before model injection is enabled, synchronization must be limited to locally published versions;
  returned IDs must resolve back to those versions and citations must pass the local allowlist.
- A future remote endpoint requires a new decision covering TLS, SSRF, residency, retention, network
  authorization and whether family-sensitive queries may leave the device.
- A future engine replacement remains possible without changing the product knowledge model or Agent
  contract.
