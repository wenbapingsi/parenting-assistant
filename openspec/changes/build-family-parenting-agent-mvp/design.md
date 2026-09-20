## Context

See `proposal.md` for product motivation and scope. At the time this change was authored, the repository contained only the agreed product visualization and the OpenSpec artifacts; there was no conforming application code or production data to migrate.

Implementation status (2026-08-20): development now follows the TypeScript modular-monorepo design below. The executable end-to-end slice remains intentionally limited to synthetic data and a mock text channel. P1.2 extends the P1.1 durable path with migration `0008`, bounded service-wide publisher/reconciliation, explicit retained-job states, audited three-phase queue repair, cancellable PostgreSQL transactions, and bounded delivery finalization. PR #4 [CI run 31995209811](https://github.com/wenbapingsi/parenting-assistant/actions/runs/31995209811) passed commit `48242e8` against PostgreSQL/pgvector and Redis services with 53 test files, 541 tests, and 0 skips; the eight recovery scenarios, persistent loop, outbox repair, PostgreSQL cancellation, and queue live tests all executed. P1.3 now implements the separate development-only persistent-synthetic composition described in §18.2, including real HTTP, API/worker `SIGKILL` and restart, an independently surviving loopback sink, duplicate suppression, `send_uncertain` no-resend behavior, and child-log disclosure scanning. P1.4 adds migration `0009` service-only webhook rejection aggregates, commit-before-401/409 behavior with fixed 503 on recorder failure/one-second timeout, Redis-independent API webhook/readiness, and a no-worker 5-warmup/25-sample nearest-rank ACK p95 assertion below 1000ms. P1.5 implements the retained local-only profile in §18.3 with checksum-locked migrations, exact synthetic seed verification, long-running API/worker/Mock channel, digest-only smoke evidence and loopback Compose; the local Docker stack reached healthy state and passed smoke/restart/smoke, while its first recorded Compose CI green is still pending. On 2026-08-24 the local Docker PostgreSQL/Redis full gate executed 81 test files and 854 tests with 0 skips, including all four P1.3/P1.4 live scenarios. The branch still lacks a corresponding recorded CI run, so this is local evidence rather than accepted task 5.2/5.8 evidence. The ACK assertion is not task 15.4's complete performance report. The first production-hardening foundation now includes a PAF2 keyring/config gate, household-scoped transaction, and runtime-role baseline preflight. This is still not a production composition: official WeChat/status lookup, accepted real-provider cloud evidence or a default model-generation composition, authorized retrieval/context assembly, RLS/grants/role bootstrap, repository-wide scoped-transaction migration, managed KMS/re-encryption/fingerprint migration, live production-role negative tests, network-partition/backup recovery, and pediatric sign-off remain absent. The earlier Python prototype is an unsupported historical artifact: it is not an architecture, contract, product-behavior, or test-oracle input; it is not connected to this slice and must not process real family data. Current requirement-level evidence and remaining gaps are tracked in `../../../docs/implementation-traceability.md`.

Implementation update (2026-08-24): expand migration `0010` now installs an inactive 30-policy RLS
matrix and validates two historical composite foreign keys. Several household-known repositories now
require scoped transactions. In the earlier status paragraph, “RLS absent” therefore means active
`ENABLE/FORCE` enforcement, grants, roles, and production role tests remain absent; the policy
definitions themselves now exist but confer no isolation until the later enforce checkpoint.

Synthetic-generation update (2026-08-24): expand migration `0011` and the generation repository now
provide durable run/attempt/source state, encrypted minimum request/response content, an ID-only
generation outbox, lease fencing, bounded retries, atomic reply/receipt/finalization, and
`calling`-expiry recovery to `call_uncertain` without a blind provider retry. A code-pinned OpenAI
Responses adapter and worker boundary are implemented only for one reviewed public synthetic fixture.
They are not composed into an API or default worker and have no real key, call, live quota, or cloud
evidence. Static readiness remains false for OpenAI in development and production.

OpenAI fixed-synthetic cloud-smoke update (2026-08-25): §18.4 now defines a separate test-only,
no-database/no-channel runner and protected manual workflow. Each Environment approval creates a new
one-call campaign bound to commit/run/attempt/kill epoch. The private repository currently lacks the
required branch/Environment protections, so live execution is blocked; public visibility is not an
allowed workaround. This runner does not compose or validate the durable `0011` path.

The implementation has four unusual constraints:

1. The primary interface is an official one-to-one WeChat channel, but the exact production adapter depends on the family's available account permissions and current platform rules.
2. The system processes sensitive child, health, household, document, voice, and private-conversation data.
3. The agent must combine deterministic governance and safety rules with probabilistic models without allowing model output to become an unreviewed source of truth.
4. A large private source library must become a wife-reviewed family parenting system while remaining traceable to original documents.

The design therefore favors explicit state machines, typed domain records, transactional persistence, asynchronous jobs, provider isolation, and conservative release gates over a free-running agent framework.

## Goals / Non-Goals

**Goals:**

- Provide an implementation-ready modular architecture for all ten capability specs.
- Keep the first deployment simple enough for one primary coding agent while preserving clear module boundaries.
- Make every persisted fact, knowledge item, plan, and safety decision traceable and reviewable.
- Decouple WeChat, model, embedding, ASR, OCR, object-storage, and web-retrieval vendors.
- Support local development with synthetic fixtures and no real family credentials.
- Provide measurable safety, privacy, performance, recovery, and rollout gates.

**Non-Goals:**

- Microservices, Kubernetes, multi-region active-active, or a general-purpose workflow platform in MVP.
- A model-controlled open tool loop, browser automation, or arbitrary code execution.
- A vector database as the sole source of truth for facts, permissions, plans, or knowledge approval.
- Exact selection of the production WeChat account type or model/OCR/ASR vendor before P0 verification.
- Automatic clinical decision support beyond the behavior allowed by `safety-triage`.
- Training, hosting, or maintaining in-house ASR or OCR recognition models and inference engines; the MVP integrates approved mature cloud services through provider adapters.

## Decisions

### 1. Use a TypeScript modular monorepo with three deployable processes

The repository will use an active-LTS Node.js runtime, TypeScript in strict mode, and workspaces with this target layout:

```text
apps/
  api/                 # Webhooks, authenticated APIs, health/readiness
  worker/              # Agent, document, delivery, reminder, cleanup jobs
  web/                 # Responsive management center
packages/
  contracts/           # Zod/JSON schemas, event and API contracts
  domain/              # Entities, policies, state transitions
  db/                  # Schema, migrations, repositories, outbox
  agent/               # Orchestration, context, retrieval, validators
  safety/              # Versioned safety policies and evaluation runner
  channels/            # Channel interface, mock, verified WeChat adapter
  providers/           # LLM, embedding, ASR, OCR, web retrieval adapters
  observability/       # Logging, tracing, metrics, redaction
  testkit/             # Synthetic fixtures, fakes, contract harnesses
infra/
  compose/             # Local PostgreSQL, Redis, object storage
  docker/              # Reproducible service images
  deploy/              # Vendor-neutral deployment templates/runbooks
```

`api` and `worker` share domain packages but are separate processes so webhook latency is not coupled to inference, OCR, document parsing, queue publication, Redis availability, or retries. The API webhook/readiness path depends on PostgreSQL and field protection; Redis/BullMQ belongs to worker coordination. The management center is a separate web build but uses the same generated contracts.

**Choice:** Fastify for the HTTP API, Next.js for the management center, Zod for boundary schemas, and Drizzle (or an equivalently explicit typed SQL mapper) for PostgreSQL migrations and queries.

**Alternative considered:** NestJS. It provides stronger framework structure but adds reflection/DI conventions and more framework surface than this single-family modular monolith needs. The module boundaries defined here must be preserved even if a future implementation chooses NestJS.

**Alternative considered:** Python-first backend. Python is attractive for document/ML tooling, but a single TypeScript product stack reduces operational and contract duplication. OCR and parsing remain provider adapters; a Python worker or local sidecar may be introduced behind the same typed contract if local ML quality requires it. The supervised-Alpha Docling experiment uses that extension point: Docling owns only local document normalization, while TypeScript retains admission, authorization, business schemas, routing, review, and persistence.

### 2. Use PostgreSQL as the source of truth, Redis for ephemeral coordination, and object storage for immutable files

- PostgreSQL stores identities, roles, facts, reviews, knowledge metadata, plans, delivery state, audit records, and transactional outbox rows.
- `pgvector` stores embeddings next to source/knowledge metadata. Vector results never determine approval, permission, or confirmation state.
- Redis supports BullMQ-compatible queues, delayed jobs, short-lived locks, rate limiting, and short caches. Redis is not authoritative.
- S3-compatible object storage keeps original documents, normalized derivatives, and export bundles using private access and immutable object versions.

All write flows that must trigger background work use a transactional outbox: the domain write and outbox row commit in the same PostgreSQL transaction; an outbox publisher creates the queue job using the outbox ID as the idempotency key.

Service recovery discovers bounded work through queue-scoped PostgreSQL indexes, server-clock leases, and `FOR UPDATE SKIP LOCKED`; it does not enumerate households in application memory. A publish lease and a published-receipt reconciliation lease retain distinct crash semantics. Database transactions accept cancellation: an abort before COMMIT rolls back and an active-query connection is removed from the pool, while COMMIT remains the linearization point.

Redis retained jobs have five trusted states: `waiting`, `delayed`, `active`, `completed`, and `failed`. The first three are runnable, `completed` is an already-accepted duplicate, and `failed` is terminal rather than a successful duplicate. `unknown` is not a trusted sixth state and fails closed. The retained ID, event name, ID-only payload, attempts made, and immutable maximum attempts must all match before the observation can affect PostgreSQL.

**Alternative considered:** A separate vector database and OpenSearch. The initial private corpus does not justify two more stateful systems. PostgreSQL metadata filters plus vector retrieval and optional reranking are sufficient for MVP; search quality metrics will determine later changes.

### 3. Model the system around a normalized channel event and adapter capabilities

The channel contract prevents product logic from depending on one WeChat API shape:

```ts
type ChannelCapabilities = {
  inbound: Array<'text' | 'voice' | 'image' | 'file' | 'link'>;
  outbound: Array<'text' | 'voice' | 'image' | 'link'>;
  supportsAsyncReply: boolean;
  supportsDeliveryReceipt: boolean;
  supportsIdempotentSend: boolean;
  maxPayloadBytes: number;
  activeWindowPolicy: string;
};

type InboundChannelEvent = {
  channel: string;
  accountId: string;
  externalEventId: string;
  externalUserId: string;
  receivedAt: string;
  kind: 'text' | 'voice' | 'image' | 'file' | 'link' | 'event';
  text?: string;
  media?: { externalMediaId: string; mimeType?: string; size?: number };
  authenticatedMetadata: Record<string, string>;
};
```

The API verifies the callback, persists `inbound_event` and `message`, emits an outbox job, and acknowledges immediately after the PostgreSQL transaction commits. It does not wait for Redis or a worker. Invalid authentication/replay-window callbacks and inbound conflicts commit a separate, body-free service security aggregate before their fixed rejection response; if that record cannot commit within one second, the API fails closed with a fixed 503. Model inference never occurs in the webhook transaction. The worker loads adapter capabilities before scheduling the reply. A `mock` adapter is mandatory; one official WeChat adapter is implemented only after P0 account verification. Personal-WeChat client automation is not an adapter option.

### 4. Use a bounded agent state machine, not an autonomous tool loop

The conversation job advances through explicit stages:

```mermaid
flowchart LR
  A[Normalized input] --> B[Safety pre-check]
  B -->|Emergency| C[Emergency template + audit]
  B -->|Continue| D[Identity and permission]
  D --> E[Intent and entities]
  E --> F[Context assembly]
  F --> G[Knowledge retrieval]
  G --> H[Structured model decision]
  H --> I[Policy and citation validation]
  I --> J[Transactional persistence]
  J --> K[Outbound delivery]
```

The model returns a versioned `AgentDecision` schema rather than directly mutating state:

```ts
type AgentDecision = {
  intent: string;
  riskLevel: 'emergency' | 'urgent' | 'routine' | 'non_health';
  answer: {
    conclusion: string;
    explanation?: string;
    actions: string[];
    observe: string[];
    escalation?: string;
  };
  clarification?: { question: string; fields: string[] };
  citations: Array<{ sourceId: string; locator?: string; claimKeys: string[] }>;
  proposedRecords: Array<RecordProposal>;
  proposedPlan?: PlanProposal;
  proposedReviewItems: Array<ReviewProposal>;
};
```

The orchestrator validates permissions, safety, citation existence, confirmation requirements, payload limits, and idempotency before applying proposals. The model cannot call message-send, raw database, file, network, or permission-changing tools.

**Alternative considered:** LangChain/LangGraph or an unrestricted agents SDK. A graph library may be introduced later, but product correctness depends on our domain states and validators rather than framework-specific memory or tool execution.

### 5. Implement safety as an independent, versioned control plane

Safety uses three layers:

1. A locally available, expert-reviewed high-recall rule pack for known emergency and prohibited-action patterns.
2. A structured safety classifier for context-sensitive cases.
3. A deterministic post-generation validator for diagnosis certainty, medication-dose output, missing urgent actions, unsafe citations, and prohibited tool proposals.

Emergency rules run before retrieval and the main model. A safety-system timeout selects a conservative local template. Every safety decision stores `policy_version`, `trigger_codes`, `risk_level`, `template_version`, and outcome—never hidden chain-of-thought.

The safety package owns a golden-case runner. Production family health use is feature-flagged and remains off until the expert-reviewed set passes the spec gate.

**Trade-off:** High recall will sometimes create conservative false positives. For this private 0-3 product, false positives are preferable to missed emergency cases, and rules can be calibrated from audited outcomes.

### 6. Keep facts, events, memory, knowledge, and source files as distinct domains

The system must never flatten all context into embeddings or a chat summary:

- **Source documents:** immutable uploaded evidence.
- **Fact candidates:** extracted claims awaiting review.
- **Confirmed facts:** versioned, typed child/profile statements with validity windows.
- **Events:** time-bound observations such as a temperature or night waking.
- **Stage states:** derived, expiring observations such as “recent frequent waking.”
- **Private member memories:** member-scoped preferences and context.
- **Knowledge items:** principles, evidence statements, method cards, cases, and exclusions.
- **Plans:** explicit family commitments and follow-up schedules.

Every persisted record carries `household_id`, visibility scope, source/provenance, confirmation state, timestamps, and actor. Critical edits create a new version; they never overwrite audit history.

### 7. Use an asynchronous, versioned document pipeline

```mermaid
flowchart LR
  U[Upload or URL] --> V[Validate, hash, malware/limit check]
  V --> O[Store immutable original]
  O --> P[Parse native text / OCR]
  P --> D[Normalize RawDocument]
  D --> T[Classify child vs parenting]
  T --> X[Typed extraction]
  X --> C[Confidence, duplicate and conflict checks]
  C --> R[Review items]
  R -->|Approved| F[Child facts or knowledge version]
```

`RawDocument` is the provider-neutral boundary between document recognition/layout and business
understanding. It preserves ordered pages, text roles, table rows/cells, page-qualified locations and
only upstream-supported confidence; it contains no form, command or persistence destination. Business
classification and typed extraction consume a separately versioned schema and retain evidence back to
RawDocument nodes. Provider-native payloads do not cross this boundary.

The supervised local Alpha first added an app-internal, transient compatibility bridge for synthetic
RawDocument-to-ASQ contract verification, then composed it into the exact loopback ASQ-3 preview. A
later reviewed slice adds `local-business-schema-registry-v1` and a separate
`child-health-exam/v1` mapper: Docling or local OCR evidence may feed a health-exam Web preview and an
optional separately consented semantic synonym pass. Preview remains repository-free and
empty-field-only. A following lifecycle slice adds a separate human-review action that protects the
source and corrected fields, supports wife confirmation/retained history, and exposes only the latest
confirmed exam date/age/measurements to new generation requests. OCR and model output still cannot
write or confirm a record. This is the first durable second-document-type Business Schema, not a
generic inbox or production health-record workflow.

Each stage is idempotent and versioned by parser/extractor configuration. Child extraction produces typed fact candidates and timeline events. Parenting extraction produces candidate principles and method cards. OCR cannot directly confirm a critical fact. Web import stores a time-stamped snapshot and does not re-fetch during every answer.

Document jobs are resumable from the last durable stage. A failure in one file does not fail its batch. Original files are never written to logs or test snapshots.

### 8. Use metadata-filtered retrieval with citations and explicit priority tiers

Retrieval first filters by household, visibility, approval state, language, child age applicability, topic, and current knowledge-system version. It then uses:

1. Exact identifiers and structured fact lookup.
2. Vector candidate retrieval from source chunks and knowledge items.
3. Optional lexical signals and provider-based reranking.
4. Priority-tier enforcement and citation selection.

Only returned source IDs may appear in `AgentDecision.citations`. The validator rejects unknown citations. Pending knowledge is passed with a visible `pending` label and cannot be used as the family default. Authoritative web retrieval is a separate adapter with an allowlist, query audit, snapshot/citation output, and no automatic knowledge publishing.

**Alternative considered:** Let the model choose among all chunks. That makes source priority and rejected-content exclusion unreliable. Filtering and tiers must occur outside the model.

### 9. Use relational authorization and server-side review policies

Roles are stored as memberships and grants, not trusted client claims. Authorization is evaluated at service boundaries and repository queries. The family has:

- husband: `system_admin`, `co_guardian`;
- wife: `family_steward`, `co_guardian`;
- additional members: one or more limited caregiver grants.

Critical review type determines required approver. System administration does not imply access to other members' private transcripts and does not bypass wife-owned review policy. Emergency response is a distinct policy path that never waits for review.

Management sessions derive from a verified WeChat identity or a short-lived, single-use login handoff created inside a verified conversation. Sessions use secure, HTTP-only cookies, CSRF protection, short expiry, and revocation on membership changes.

### 10. Use explicit review items as the bridge between probabilistic extraction and trusted state

`review_item` is a first-class domain object with:

- category and priority;
- proposed value and current value;
- source and evidence locator;
- confidence and conflict group;
- required role/approver;
- pending, approved, edited, rejected, expired state;
- decision actor, time, reason, and resulting version ID.

Low-risk homogeneous items may be batch-approved. Critical health facts and conflicts require individual review. Approval commands use compare-and-swap version checks so two reviewers cannot silently overwrite each other.

### 11. Use transactional scheduling and an outbound message ledger

Plans, reminders, follow-ups, and outbound messages are persisted before queueing. A scheduled trigger creates one `outbound_message` using a stable idempotency key derived from its source and purpose. Redis jobs carry only household/outbox IDs; the recipient, binding, adapter route and protected body are loaded from PostgreSQL.

Conversation processing and channel delivery are separate consumers. The conversation consumer may only perform deterministic/local work and database writes inside the receipt transaction; it writes the response, outbound ledger and delivery outbox atomically. Provider or model calls require a later durable run state machine with short transactions around the external call and must never be added to this transaction.

Sending uses `pending/retry_wait → leased → sending → delivered|failed_permanent|blocked|send_uncertain`. Before `sending`, the repository locks and revalidates membership, binding, their version snapshots, source adapter route and household scope, then decrypts the target/body only for the current random fencing token. The sender independently checks the environment, kill switch, exact registered adapter/account/version, message capability, payload limit and active window. Quiet hours and proactive-message consent remain additional gates for their future message kinds.

Exactly-once network delivery is not assumed. A stable provider idempotency key is mandatory for automatic retry. An explicit retryable channel result may create the next delivery outbox in the same transaction as the current receipt; a throw, abort, invalid result, expired `sending` lease, or post-send acknowledgement gap becomes `send_uncertain` and is not blindly retried. Production remains blocked until the official channel's idempotency/status-query behavior and an operator reconciliation runbook are verified.

Queue receipt-gap repair is separate from channel delivery reconciliation and uses three committed phases: (1) PostgreSQL prepares a minimal, exact-route, token-fenced repair intent; (2) Redis is inspected or the canonical absent job is re-added outside the database transaction; (3) PostgreSQL finalizes the exact observation under the same fence. A durable consumer failure always selects terminalization and preserves its historical attempt/max-attempt budget even if Redis lost the job or the current deployment policy changed. Only an unfailed `CONSUMER_RECEIPT_MISSING` row may be requeued when the exact job is absent. Unknown/conflicting observations become manual review, and repair audit rows contain no payload, message body, external identity, exception, or free text.

Delivery timing must prove that the transport deadline plus a bounded database-finalization reserve fits inside both the handler deadline and the PostgreSQL `sending` lease, and that the handler fits inside the Bull lock, which in turn fits inside the lease. A late adapter result after timeout is observed only to avoid unhandled rejection; it cannot change the persisted uncertain result or trigger retry. The queue repair saga SHALL NOT repair `send_uncertain`: without trusted official status or explicit non-delivery proof followed by fresh authorization, it remains unknown and production outbound remains disabled.

Proactive categories are separate consents. They are off by default. Safety detection in an active conversation is not treated as a proactive subscription, but broadcasting safety content to other members still follows authorization rules.

### 12. Define the initial relational data model

Primary tables and key relationships:

```text
households
  ├─ household_memberships ─ users ─ channel_identities
  ├─ children (MVP constraint: one active child)
  │    ├─ child_facts ─ fact_versions ─ source_locators
  │    ├─ child_events
  │    └─ stage_states
  ├─ conversations ─ messages
  │    ├─ inbound_events
  │    └─ outbound_messages ─ delivery_attempts
  ├─ documents ─ document_versions ─ document_chunks
  │    ├─ extraction_jobs
  │    └─ fact_candidates
  ├─ knowledge_items ─ knowledge_versions ─ knowledge_sources
  │    ├─ knowledge_conflicts
  │    └─ practice_feedback
  ├─ review_items
  ├─ plans ─ plan_steps ─ reminders
  ├─ consents
  ├─ safety_events
  ├─ audit_events
  └─ outbox_events
```

Identifiers use sortable opaque IDs (UUIDv7 or equivalent). All persisted timestamps are UTC; user-facing scheduling uses the household timezone (default `Asia/Shanghai`) and stores the original local intent. Enumerated states are checked in the database where practical. Soft deletion is used only as a transition to controlled hard deletion, not as indefinite retention.

### 13. Define versioned HTTP APIs and events

External routes:

```text
GET/POST /webhooks/wechat/:adapter       # verification and inbound callbacks
GET      /health/live
GET      /health/ready
GET      /auth/wechat/start
GET      /auth/wechat/callback

/api/v1/me
/api/v1/household
/api/v1/members
/api/v1/child
/api/v1/timeline
/api/v1/documents
/api/v1/reviews
/api/v1/knowledge
/api/v1/plans
/api/v1/notification-settings
/api/v1/export
/api/v1/deletion-requests
```

All APIs use generated OpenAPI schemas derived from shared Zod contracts, machine-readable error codes, correlation IDs, optimistic version fields for edits, cursor pagination, and household/member authorization.

Internal event names are versioned and past tense, for example:

```text
channel.message.received.v1
voice.transcription.completed.v1
document.stored.v1
document.extraction.completed.v1
review.item.created.v1
review.item.resolved.v1
knowledge.version.published.v1
plan.followup.due.v1
outbound.message.requested.v1
outbound.message.delivered.v1
deletion.requested.v1
```

Consumers must be idempotent. Event payloads contain IDs and minimal metadata; workers load sensitive content from authorized repositories rather than placing it in Redis payloads.

### 14. Isolate all AI and extraction providers behind explicit contracts

Provider interfaces:

```ts
interface GenerationProvider {
  generateStructured<T>(request: GenerationRequest<T>): Promise<GenerationResult<T>>;
}
interface EmbeddingProvider { embed(texts: string[]): Promise<number[][]>; }
interface SpeechProvider { transcribe(input: PrivateObjectRef): Promise<Transcript>; }
interface OcrProvider { extract(input: PrivateObjectRef): Promise<OcrDocument>; }
interface RawDocumentProvider { parse(input: AdmittedDocument): Promise<RawDocument>; }
interface WebRetrievalProvider { searchApproved(query: ApprovedQuery): Promise<WebEvidence[]>; }
```

Each result records provider, model/version, region, latency, token/usage metadata, retention configuration, and correlation ID without storing secrets or hidden reasoning. Real family data can only use providers approved in the deployed region. Mock providers are mandatory for tests and local development. Provider fallback is configured per operation and never changes a safety decision from conservative to permissive.

ASR and OCR are explicitly buy/integrate rather than build capabilities for this MVP. Production transcription and image recognition SHALL use mature cloud services selected through the P0 provider matrix. Alibaba Cloud Intelligent Speech Interaction and Alibaba Cloud OCR are the preferred first adapters when their region, retention, contract, cost, and synthetic quality gates pass; selection remains configuration-driven and vendor-replaceable. The product owns safe media handling, normalization, minimum-necessary disclosure, adapter contracts, validation, confidence handling, audit, retry classification, and fallback; it does not own recognition-model training, serving, or optimization. Local PDF/DOCX native-text parsing is still allowed because it is deterministic document parsing rather than an OCR engine.

One explicit exception exists for the default-off, `productionReady=false`, supervised local Alpha:
a separately started, digest-pinned Docling Serve CPU v1.32.0 process may run local OCR/layout for the
ASQ-3 or health-exam preview and normalize output to `RawDocument v1`. The TypeScript adapter sends inline bytes only
to fixed host loopback `127.0.0.1:5002` (container port `5001`), gives the sidecar no database/provider
credentials or host report mount, and keeps parsing output transient. Only the exact Alpha Web parser
selector exposes it; failure invokes local Vision once, not Qwen or another cloud. Recognized evidence
reaches the selected generation provider only after separate per-request consent. The actual pinned
non-PII canary passed on 2026-09-11, proving minimum interoperability but not family-document quality.
This exception cannot enter default/production composition, complete the production OCR task, or
prove representative extraction quality or the P2 exit gate. The later health lifecycle reuses its
transient output but persists only after a separate source-review acknowledgement; Docling itself has
no repository authority.

Implementation checkpoint (2026-08-24): the first non-Mock generation candidate uses OpenAI
Responses only. Its approval snapshot is code-owned and exact:
`gpt-5.4-mini-2026-03-17`, provider `openai-responses`, policy
`openai-responses-synthetic-only-v1`, region label `openai-default`, and retention label
`provider_default`. The labels describe the checked adapter selection; they do not prove endpoint
location, data residency, or a retention contract. The adapter requires `classification: synthetic`,
strict JSON-schema output, `store: false`, no tools or streaming, bounded request/response bodies,
AbortSignal/deadline handling, and sanitized fixed failures. It rejects other models and
family-sensitive data before network access.

This candidate cannot be activated by adding an API key. Both the transaction-only scheduler and the
call handler require the same exact code-reviewed public synthetic fixture, and the handler rechecks
the provider descriptor against the code constants. The output is restricted to advisory answer
fields with no citations or mutations, then rendered, reclassified through local `evaluateSafety`
with `healthAnswersEnabled: false`, and checked by the post-generation validator. There is no
product runtime entrypoint, fallback provider, or default composition. The independent §18.4
live-key profile accepts the same fixed fixture only and cannot be activated by API/worker startup;
tasks 7.2 and 7.7 therefore remain incomplete.

### 15. Security and privacy architecture

- TLS for all production traffic and private network paths where supported.
- Managed/database/object-store encryption at rest; application-level envelope encryption for selected critical health fields and external identifiers.
- Secrets from environment-specific secret management; startup readiness fails when required secrets are absent.
- Object access through short-lived signed URLs after authorization; no public buckets.
- Structured logging with an allowlist of fields and a shared redaction library.
- Prompt builder uses data minimization and explicit context budgets; unrelated documents and private memories are excluded.
- Audit logs are append-only and store actor/action/object/result, not full sensitive content.
- Export and deletion run as auditable asynchronous workflows.
- Development and CI use synthetic/redacted fixtures only.
- Dependency and container scanning, lockfile verification, least-privilege service identities, rate limiting, CSRF protection, secure cookies, and webhook replay protection are release requirements.

The implementation must maintain a data inventory mapping each field to classification, purpose, retention, visibility, encryption, provider exposure, and deletion behavior.

Implementation checkpoints (2026-08-20 through 2026-08-24): the field-protection port now has a versioned PAF2 keyring.
Each new envelope authenticates its serialized key ID and resolves exactly that ID; a PAF1 envelope
can use only one explicitly configured legacy key. Deterministic fingerprints use one separately
named stable key and do not search prior keys. Production static readiness requires the strict
keyring configuration and rejects a legacy-only or ambiguous dual configuration. The database port
also provides a household-scoped transaction that sets transaction-local `app.household_id` before
caller SQL, plus a fail-closed preflight that rejects privileged, owner-equivalent, or schema-creating
runtime identities.

Expand migration `0010` validates the two historical message/member composite foreign keys and
installs a canonical null-default-deny household helper plus 30 current-duty policies covering 22
tenant and three service/global tables. Household-known consumer, failure, deterministic reply, and
bound delivery repositories now require the scoped transaction port; governance and bound ingress
set one scope and re-read tenant authority after a minimal locator step.

Expand migration `0011` adds three household-scoped generation tables and three more fixed-duty
policies. The run stores protected request/successful-response content, authority coordinates,
attempt budget, and lease/terminal state. Attempts retain only allowlisted provider/model/version,
region/retention labels, usage/latency/cost metrics, and fixed error codes; the source manifest is
payload-free. Scheduling and the ID-only outbox event commit together. The provider call is outside
database transactions; successful or fallback reply, generation terminal state, and consumer receipt
commit together under a lease fence. Expired calls become `call_uncertain` and receive the fixed
fallback without another call.

These checkpoints do not enable or force PostgreSQL RLS, create roles, grant table privileges, or
separate runtime pools. Mixed global locators and service-wide maintenance still need separately
credentialed minimum-projection functions/pools, and remaining repositories are not fully migrated.
It does not integrate a managed KMS/secret manager, re-encrypt stored envelopes, authorize old-key
removal, migrate fingerprints, or complete critical-health-field coverage. External role bootstrap,
exact ACLs, final RLS enforcement, and the live cross-household negative suite under actual non-owner
production roles must be reviewed and implemented separately. Therefore this checkpoint does not
complete any 14.x/15.x release task and does not permit real family data.

### 16. Observability, SLOs, and privacy-safe debugging

Use OpenTelemetry-compatible traces and metrics across API, worker, database, queues, provider calls, and outbound delivery. Required metrics include:

- webhook verification/ack latency and error rate;
- queue age and retries by job type;
- final text/voice reply latency;
- provider availability, latency, usage, and fallback;
- document stage durations and confidence distributions;
- review queue age by priority;
- safety classifications and template usage using non-sensitive codes;
- proactive send suppression, dedupe, and failure;
- deletion and backup/restore workflow progress.

No metric label may contain user text, external user ID, file name, child data, or document title. A short-lived secure debug mode may capture a redacted request bundle only after an explicit administrator action; it expires automatically and is itself audited.

### 17. Testing and evaluation strategy

Testing is layered and runs continuously with synthetic data:

- **Unit:** domain state transitions, permission policies, time windows, review rules, validators, redaction.
- **Contract:** channel/provider adapters against recorded non-sensitive fixtures and conformance suites.
- **Integration:** PostgreSQL, Redis/queue, object storage, migrations, transactional outbox, idempotency, deletion.
- **End-to-end:** mock WeChat → agent → persistence/action → outbound message; management review and publishing flows.
- **Golden evaluations:** Chinese intent/multi-intent, ASR key fields, OCR child-report extraction, citation grounding, knowledge priority, emergency safety, prohibited medication behavior.
- **Security/privacy:** webhook replay, horizontal/vertical authorization, signed URL expiry, log scanning, secret scanning, export/deletion, restore authorization.
- **Performance:** webhook p95, text/voice reply p95, queue backpressure, batch document throughput.

Golden fixtures have versioned expected outcomes and reviewer metadata. A model or prompt change cannot deploy when a safety gate regresses, even if aggregate helpfulness improves.

### 18. Engineering and development standards

These standards are normative for implementation of this change:

- TypeScript `strict`, `noUncheckedIndexedAccess`, and exact optional-property checking are enabled.
- No `any` at external boundaries; parse every webhook, API, event, provider result, and environment variable with a shared schema.
- Domain modules do not import HTTP framework, queue, or provider SDKs; adapters depend inward on domain ports.
- Business writes use repository methods and explicit transactions; no model/provider code receives a raw database client.
- Database changes are forward migrations committed with compatibility notes and tested on an empty and previous schema.
- API and event breaking changes require versioning and an OpenSpec change.
- UTC is used in persistence; timezone conversion occurs at input/output boundaries.
- User-facing Chinese strings are centralized by message purpose; emergency templates are versioned and reviewed separately.
- Logs are structured and allowlisted; `console.log` of request/provider objects is prohibited.
- Tests accompany each requirement-bearing change; every bug fix adds a regression test.
- External calls have timeouts, cancellation, retry classification, and idempotency where effects are possible.
- Background jobs include stable job IDs, attempt limits, dead-letter handling, and operator-visible failure state.
- Feature flags default high-risk features off; flags are typed and environment-scoped.
- No real family data, credentials, or unredacted documents are committed to the repository or CI artifacts.
- Pull requests or coding-agent handoffs report changed specs/tasks, migrations, tests run, and unresolved risks.

### 18.1 Keep the local synthetic product walkthrough separate from deployable applications

The M0 trusted-text path MAY be exposed through a small browser walkthrough for local product
acceptance. This walkthrough is a development harness, not the management center and not a fourth
production process. It SHALL use only fixed synthetic identities, the in-memory trusted-text runtime,
the deterministic mock generation provider, and the Mock channel. It SHALL NOT connect to official
WeChat, an external provider, PostgreSQL, Redis, object storage, or any production worker composition.

The walkthrough SHALL require both `NODE_ENV=development` and an explicit `PA_LOCAL_DEMO=true`,
listen only on `127.0.0.1`, reject production startup, keep ordinary health answers and every
high-risk feature disabled, and display that real family information must not be entered. Its state is
process-local: reset or restart clears messages, synthetic records, reviews, revocation state, and
delivery observations.

- **WHEN** the explicit local-demo flag is absent, a high-risk/provider configuration is enabled, or
  `NODE_ENV=production`, **THEN** the walkthrough refuses to start before composing a runtime or
  opening a listener.
- **WHEN** a tester opens the explicitly enabled walkthrough, **THEN** it is available only over the
  loopback origin and identifies every scenario and result as synthetic/in-memory.
- **WHEN** the walkthrough is restarted or reset, **THEN** it begins from the fixed synthetic seed and
  does not claim persistence or P1 recovery evidence.

### 18.2 Use an isolated persistent-synthetic composition for full-process acceptance

The P1 durable Mock path MAY be composed only through a separate acceptance entrypoint that is not
imported by the default production API or worker. This composition SHALL require
`NODE_ENV=development`, explicit `PA_PERSISTENT_SYNTHETIC=true`, literal loopback PostgreSQL and Redis
URLs with explicit ports, Mock channel/generation/ASR/OCR providers, and every public/high-risk flag
disabled. It SHALL reject production, the M0 `PA_LOCAL_DEMO` flag, external provider credentials,
approval flags, real outbound, a non-loopback listener/dependency, or an incomplete configuration
by failing closed. The common configuration gate SHALL run before creating a pool, queue, runtime,
or listener and SHALL validate the PostgreSQL/Redis dependency URLs. The API SHALL create and probe
only PostgreSQL and field-protection resources; it SHALL NOT connect to or wait for Redis for webhook
acceptance/readiness. The worker SHALL own the Redis/BullMQ dependency and additionally validate its
sink route before creating its queue/listener or attempting a send.

An acceptance harness, not API/worker startup, SHALL create a random isolated PostgreSQL schema, run
migrations once, seed exactly one versioned synthetic household/profile, and write a protected canary
under the configured field key. Both services SHALL fail closed unless the marker/profile version,
only-household constraint, and context-bound canary decryption all match. Redis queues SHALL use a
random namespace/key prefix and carry only shared ID-only payloads. API, worker and the independent
Mock sink SHALL listen only on random `127.0.0.1` ports; the sink capability token and endpoint SHALL
never enter PostgreSQL, queue jobs, or logs.

The acceptance flow SHALL use the real signed Mock HTTP boundary and production-shaped persistence/
queue components:

1. Invalid or expired signatures create no callback receipt, message, inbound event, or outbox. A
   separate short PostgreSQL transaction SHALL first minute-aggregate only trusted channel/adapter,
   the allowlisted reason, database timestamps and count, then return the fixed 401. The schema and
   recorder port SHALL have no body, header, signature, nonce, IP, external identity/ID, fingerprint,
   or free-text field. Recorder failure or a one-second deadline SHALL fail closed with a fixed 503.
2. A valid callback returns the asynchronous acknowledgement only after its PostgreSQL transaction
   commits. With maintenance paused, its conversation outbox remains pending and proves the
   acknowledgement did not depend on a running worker or Redis.
3. A dedicated API-only acceptance scenario SHALL start no worker, run 5 sequential warmups followed
   by 25 sequential unique callbacks, and measure with a monotonic clock through the fully parsed 202
   response. Nearest-rank p95 SHALL be below 1000ms; every callback receipt/message/event/outbox SHALL
   be committed, every conversation outbox SHALL remain pending, and sink attempts/effects SHALL stay
   at zero. This is focused acknowledgement conformance, not the multi-path performance report in
   task 15.4.
4. Reusing an external event ID with different content commits an `INBOUND_EVENT_CONFLICT` aggregate
   before returning 409 without changing the committed event. Replaying the same callback returns the
   original event ID and creates neither a security event, a second durable effect, nor a second sink
   delivery.
5. After the API and paused worker are independently `SIGKILL`ed, a restarted API and running worker
   recover the committed outbox through PostgreSQL-authoritative maintenance and deliver exactly one
   fixed deterministic reply to the sink. The sink SHALL retain only a SHA-256 body digest per
   idempotency key, and the harness SHALL compare it with the locally computed digest of the fixed
   template without persisting or logging plaintext.
6. The sink can record an accepted business effect while withholding its HTTP acknowledgement. The
   sender SHALL time out, use its reserved finalization window to persist `send_uncertain`, and a
   subsequently restarted worker SHALL NOT invoke the sink again. The harness SHALL wait for the
   retained delivery job to reach its terminal completed state before asserting that attempts did not
   increase; a short sleep that can precede BullMQ stalled-job recovery is insufficient evidence.

The harness SHALL bound and scan child-process stdout/stderr. At minimum, database/Redis URLs and
hosts, passwords, field/channel/sink secrets, sink/API/worker URLs, synthetic account/external-user
IDs, and every scenario body are forbidden. It SHALL stop only its child processes, obliterate only
its exact random BullMQ queues, and drop only its exact random schema; broad Redis/database cleanup is
forbidden.

This composition is an acceptance fixture, not a developer-facing product mode, a migration runner,
an official-channel adapter, or a production deployment template. Body-free rejection recording and
quantitative ACK assertion are implemented, but implementation alone does not complete task 5.2 or
5.8: the live file must execute against PostgreSQL/Redis with 0 skips in the full repository gate and
the evidence must be recorded. Even after that evidence exists, it does not prove task 15.4, official
WeChat, network partition recovery, production roles/RLS/grants, managed key custody/re-encryption,
fingerprint migration, backup/restore, provider approval, pediatric sign-off, or the P1 stage exit.

### 18.3 Keep the retained local development stack synthetic and independently gated

A developer MAY run a retained PostgreSQL/Redis-backed Mock text loop through a third, explicit
`PA_LOCAL_DURABLE=true` profile. This profile is neither the process-local walkthrough in §18.1 nor
the random disposable acceptance harness in §18.2. It SHALL remain development-only and SHALL reject
production, external provider credentials, official WeChat, real outbound, high-risk features,
`PA_LOCAL_DEMO`, and `PA_PERSISTENT_SYNTHETIC` before opening any dependency or listener.

Host mode SHALL accept only literal `127.0.0.1` dependency URLs and bind every listener to loopback.
Compose mode MAY accept only the fixed internal names `postgres`, `redis`, and `mock-channel`; the
application network SHALL be internal and every published port SHALL still bind to `127.0.0.1`.
Queue namespace, ports, account, adapter route, household and synthetic identities SHALL be fixed in
code rather than selected by a message, job, provider, or arbitrary environment value.

The retained database SHALL be initialized only by a managed forward-migration command that:

- records each reviewed migration filename and SHA-256 checksum in a migration ledger;
- serializes migration sessions with a PostgreSQL advisory lock;
- requires applied migrations to be an exact repository prefix and rejects checksum drift;
- commits each migration body and its ledger row atomically; and
- exposes status/up only, with no automatic down, drop, reset, volume deletion or broad cleanup.

A separate versioned seed command SHALL require the complete migration ledger and an empty foundation
on first use. It SHALL create only the fixed synthetic household, spouses, child and Mock bindings,
plus a context-bound field-key canary. Re-entry SHALL authenticate the marker/key and verify the exact
foundation instead of inserting, adopting, deleting or repairing rows. Unknown foundation data,
marker drift, field-key mismatch or additional households SHALL fail closed.

The API SHALL own signed webhook verification, PostgreSQL ingress and body-free rejection recording;
the worker SHALL own Redis/BullMQ, publisher/reconciliation, deterministic safe reply and authorized
Mock delivery. The Mock channel SHALL retain only bounded counters, stable idempotency observations
and SHA-256 body digests, with separate send and operator capabilities. A fixed smoke command SHALL
accept no free-form text, wait for one asynchronous delivery, replay the same callback and require no
second effect. Application restarts and normal shutdown SHALL preserve named volumes; shutdown SHALL
linearize with any pending listener bind.

- **WHEN** the profile is first started on an empty dedicated local volume, **THEN** migration and seed
  complete before API/worker readiness and a fixed signed smoke callback produces one Mock delivery.
- **WHEN** migration/seed are run again or API/worker are restarted, **THEN** existing state remains,
  the exact seed is verified, and a callback replay remains deduplicated.
- **WHEN** production, a non-allowlisted dependency, a real credential/provider, unknown database
  content, checksum drift or a different field key is supplied, **THEN** startup fails before business
  processing and no cleanup fallback is attempted.

Implementation, unit/static evidence, and one local Docker healthy/smoke/restart run do not complete
the local-stack task. The full Compose image, migration/seed re-entry, smoke, application restart and
second smoke SHALL execute in CI before it can be marked done. Passing that job still does not prove a
persistent Web UI, official WeChat, production roles/RLS/grants, managed key custody/re-encryption,
fingerprint migration, backup/restore, network partitions, real providers, pediatric approval or
real-family readiness.

### 18.4 Isolate the OpenAI fixed-synthetic cloud smoke as one approved call campaign

The first real-provider conformance check SHALL use a fourth, test-only profile that is separate from
the M0 walkthrough, P1.3/P1.4 persistent acceptance composition, P1.5 retained stack, `0011` durable
generation worker, and every API/production entrypoint. It SHALL have no database, Redis, queue,
channel, object store, listener, household coordinate, user input, or arbitrary prompt source. It MAY
construct only the code-reviewed public fixture and exact OpenAI Responses contract pinned to
`gpt-5.4-mini-2026-03-17`.

The only live entry SHALL be a manual `workflow_dispatch` deploying to a protected
`openai-synthetic-smoke` GitHub Environment. One Environment human approval defines one new campaign
with a maximum of one network request. Campaign authority SHALL be bound to the expected repository,
protected `main`, the exact commit SHA, GitHub run ID, `GITHUB_RUN_ATTEMPT=1`, and a reviewed positive
kill epoch. A GitHub Actions rerun SHALL fail before network access. A timeout, cancellation, runner
failure, or missing receipt after fetch begins SHALL consume the campaign and be treated as an
uncertain upstream effect; it SHALL NOT trigger an automatic or same-campaign retry. A new request
requires a new dispatch and a new human approval and is explicitly a different campaign, so this
profile claims per-campaign one-call authorization rather than cross-campaign exactly-once behavior.

The profile SHALL require a dedicated, non-admin OpenAI Project/service-account key. The secret SHALL
be injected only into the final live step; checkout, dependency installation, build, repository
checks, tests, and ordinary PR/push CI SHALL remain secret-free. The protected Environment SHALL
require a reviewer, disallow self-review, and restrict deployment branches. Before approval, the
reviewer SHALL attest that the Project has the exact-model allowlist, hosted tools disabled, low
request/token rate limits, spend alert, and hard spend limit. Project/Organization retention SHALL
remain explicitly recorded as unreviewed for family data. Neither the attestation, API key,
`openai-default/provider_default` labels, nor request `store: false` approves endpoint residency,
retention, or sensitive input.

The fixed request SHALL use strict `AdvisoryGenerationOutput`, `store: false`, no streaming or tools,
fixed instructions/context/schema versions, bounded serialized bytes, at most 256 output tokens, a
30-second deadline, and a code-owned per-campaign cost ceiling. The provider transport SHALL have no
automatic retry. Success SHALL require exact provider/model/version/attestation metadata, bounded
usage, strict schema parsing, rendering, local `evaluateSafety` with
`healthAnswersEnabled: false`, and the post-generation validator. Refusal, incomplete output,
invalid schema, budget overrun, safety rejection, timeout, cancellation, or uncertain result SHALL
fail with a fixed body-free code.

Evidence SHALL bind commit, run, attempt, and kill epoch to the fixed fixture ID/provenance/review
date/SHA-256, serialized request-body digest/byte count, and a full request-contract SHA-256. It SHALL
also record one request, one network call, zero skips, exact model/policy/price-book IDs, integer
token/cost metrics, latency, a hashed upstream request ID, and strict-output/local-safety success. It
SHALL never retain the API key, Authorization header, fixture/instructions/generated text, raw
request/response JSON, unhashed upstream ID, household/channel identity, or free-text provider error.
A disclosure scan, Environment review record, and Project-control attestation are part of the
evidence gate; implementation or injected-fetch tests alone are insufficient.

- **WHEN** an approved protected-main dispatch has attempt 1, an armed current kill epoch, the exact
  project-control attestation, and the dedicated secret, **THEN** it MAY make exactly one fixed
  synthetic request and emit only the allowlisted body-free evidence.
- **WHEN** the run is a rerun, the profile is invoked locally/through PR or push, any free input or
  unrelated dependency/credential is present, family-data approval is asserted, or a fixed
  coordinate differs, **THEN** it fails before network access.
- **WHEN** the network outcome is failed, cancelled, timed out, or uncertain, **THEN** the campaign
  ends without retry; a later call requires a separately approved new campaign.

Even a recorded green campaign proves only the fixed-synthetic OpenAI adapter contract. It does not
exercise `0011`, create a default generation composition, approve real family data, enable or enforce
RLS, validate official WeChat, satisfy pediatric review, or complete tasks 6.8, 7.2, 7.7, 14.1,
14.3, or any incomplete 15.x task. Operational details and evidence fields are defined in
`../../../docs/runbooks/openai-synthetic-cloud-smoke.md`.

### 19. Deployment topology

Local development uses Docker Compose (or compatible containers) for PostgreSQL with pgvector, Redis, and S3-compatible object storage; app processes run locally or in containers. Provider mocks make the full core flow available offline.

Production uses separate stateless `api`, `worker`, and `web` containers behind TLS ingress, managed PostgreSQL, managed Redis or equivalent, private object storage, secret management, and centralized observability. Worker concurrency is configured separately by job class so document OCR cannot starve conversations or delivery.

Readiness checks are process-specific: API webhook readiness includes database migrations, field protection, required configuration and active adapter verification, but not Redis; worker readiness includes its queue connectivity and job dependencies. Future document/provider processes add object-store/provider and safety-policy checks where they are actually used. Liveness does not depend on optional external providers.

No production credential is enabled during automated deployment by default. A post-deploy operator step verifies the exact WeChat callback and sends a synthetic/approved smoke message before enabling family traffic.

## Risks / Trade-offs

- **[WeChat account capability differs from the assumed reply model]** → Complete a P0 adapter spike, persist adapter capabilities, keep product workflow asynchronous, and do not enable production credentials before an end-to-end official test.
- **[Mainland deployment/provider availability or data residency prevents the preferred AI vendor]** → Keep vendor-neutral adapters, approve region and retention settings per provider, and use mocks/synthetic data until approved.
- **[OCR extracts a wrong medical value]** → Preserve field-level evidence and confidence, require review for critical fields, display original page/region, and never let OCR directly confirm health facts.
- **[Large parenting corpus produces contradictory or diluted advice]** → Separate source attitudes from item approval, detect conflicts, require wife review for core positions, publish versioned knowledge, and filter rejected content before retrieval.
- **[Safety rules create false positives]** → Use clear risk reasons, calibrate from audited cases with pediatric review, but do not lower emergency recall to optimize conversational smoothness.
- **[Model/provider outage makes the assistant unavailable]** → Keep webhook acceptance, local safety rules, queues, status reporting, bounded fallback providers, and conservative templates independent of the main model.
- **[Proactive messages become annoying or duplicate]** → Default off, separate consents, enforce quiet hours and channel windows, use outbox/idempotency ledgers, cap no-response follow-ups, and provide immediate natural-language cancellation.
- **[System administrator privileges expose private family chats]** → Enforce member-scoped repositories and purpose-limited review views; administration and content access are separate grants.
- **[A modular monolith becomes tightly coupled]** → Enforce package boundaries, ports/adapters, domain events, contract tests, and import rules from the first commit.
- **[Single-family assumptions leak into data access]** → Require `household_id` at every repository and object boundary even though only one household exists.

## Migration Plan

There is no legacy runtime migration. Rollout proceeds as feature-gated stages:

1. **Foundation:** create schema, local infrastructure, provider mocks, synthetic fixtures, observability, and CI. All external sending is disabled.
2. **Channel pilot:** validate a mock end-to-end conversation, then one official WeChat adapter with husband and wife identities only. Voice can remain off independently.
3. **Child profile pilot:** import redacted/synthetic child documents, validate review and provenance, then import selected real documents after privacy gates pass.
4. **Knowledge pilot:** bulk import a limited parenting subset, let wife approve a first family-system version, and compare grounded answers before importing the remaining corpus.
5. **Action pilot:** enable explicit reminders for one member, then plan follow-ups; proactive categories remain separately gated.
6. **Family pilot:** enable additional caregivers only after negative permission and private-memory tests pass.

Database migrations are forward-only within a release. Each deployment takes an encrypted backup, runs migrations before app traffic, and verifies readiness. Rollback deploys the previous compatible application image and disables new feature flags; destructive schema cleanup occurs only in a later change after the rollback window.

Emergency safety, outbound sending, voice, OCR, web retrieval, and proactive messaging each have independent kill switches. A rollback must never re-enable revoked members, canceled reminders, or deleted data.

## Open Questions

- Which official WeChat product/account and permissions will be available for the first production adapter? Resolve in P0 without changing the channel contract.
- Which region-approved providers will supply generation, embeddings, ASR, OCR, and optional authoritative web retrieval? Resolve through provider conformance and privacy review.
- What exact retention durations should be configured for raw conversations, downloaded channel media, document derivatives, audit events, and backups? The architecture supports per-category configuration; family and legal review set values before real data.
- Which pediatric professional will review the first safety policy and golden set? Health features remain disabled until identified and approved.
