## Why

The family needs a private parenting agent that can be used naturally through one-to-one WeChat conversations while maintaining an accurate, source-aware understanding of one child aged 0-3. Generic chatbots do not provide the required family governance, document-backed child history, wife-approved parenting system, privacy separation, medical safety boundaries, or reliable follow-up needed for long-term household use.

## What Changes

- Add a one-to-one WeChat conversation entry point for invited family members, including Chinese text, voice, images, and documents.
- Add a single-child family space with distinct system-administrator, family-steward, co-guardian, and caregiver permissions.
- Add source-aware child profile, timeline, lightweight records, shared memory, and private member memory.
- Add asynchronous ingestion for PDF, Word, images/photos, and web links, with OCR, extraction confidence, provenance, conflict handling, and review states.
- Add a private parenting knowledge system that turns uploaded sources into wife-reviewed principles and method cards without treating all imported content as approved advice.
- Add a controlled conversational agent that performs intent routing, safety triage, context assembly, retrieval, structured response generation, and bounded tool execution.
- Add medical and child-safety escalation behavior that takes priority over ordinary parenting advice.
- Add lightweight care plans, assigned reminders, quiet hours, and context-aware proactive follow-up.
- Add a responsive management center for bulk upload, review queues, child records, knowledge governance, household membership, and proactive-message settings.
- Add privacy, audit, deletion, backup, observability, provider isolation, and failure-degradation requirements suitable for a private family pilot.

### Non-goals

- Unofficial personal-WeChat protocol automation, account hooking, or any integration that depends on fragile or prohibited client behavior.
- Public multi-tenant SaaS, community features, commerce, advertising, or product recommendations.
- Multiple children, group chat as the primary interface, or a full milk/sleep/diaper tracking application.
- Independent diagnosis, prescription, medication start/stop decisions, medication-dose calculation, or replacement of a clinician.
- Autonomous adoption of unreviewed parenting material or unsupervised changes to critical child facts.
- Guaranteed 24/7 clinician or human-support coverage.

## Capabilities

### New Capabilities

- `wechat-conversation`: Official, adapter-based one-to-one WeChat message ingestion and reply behavior for text, voice, images, files, links, identities, retries, and delivery limits.
- `household-governance`: Single-family membership, roles, invitations, permission checks, confirmation ownership, shared/private boundaries, and conflict routing.
- `child-profile-memory`: Single-child profile, longitudinal timeline, source provenance, lightweight records, temporal memory, correction, expiry, and confirmation states.
- `document-ingestion`: Batch and conversational ingestion of PDF, Word, images/photos, and web links with classification, OCR/parsing, confidence, provenance, conflict detection, and retry behavior.
- `parenting-knowledge`: Private source library, principle and method-card extraction, review workflow, conflict resolution, versioning, retrieval priority, citations, and controlled authoritative web supplementation.
- `parenting-agent`: Multi-turn intent understanding, context assembly, retrieval, response policy, source transparency, bounded tools, corrections, and graceful degradation.
- `safety-triage`: Pre-answer medical and child-safety risk assessment, emergency-first responses, health-question constraints, medication boundaries, and expert-reviewed safety evaluation.
- `care-plans-follow-up`: Lightweight plans, responsible family members, reminders, quiet hours, explicit opt-in, context-aware follow-up, pausing, completion, and feedback loops.
- `management-center`: Responsive private web interface for uploads, review queues, child timeline, parenting-system management, household controls, plans, settings, and status visibility.
- `privacy-operations`: Data classification, encryption, secret handling, minimized logs, retention/deletion, audit trails, backup/restore, observability, provider isolation, and incident-safe operations.

### Modified Capabilities

None. This is the first product change and there are no archived baseline capabilities yet.

## Impact

- Introduces a new application codebase with API, asynchronous worker, responsive management web application, shared domain packages, tests, and deployment assets.
- Introduces PostgreSQL/pgvector, Redis-backed queues and scheduling, S3-compatible object storage, and provider adapters for LLM, embeddings, ASR, OCR, and controlled web retrieval.
- Introduces official WeChat account/application configuration, webhook verification, message/media handling, and outbound delivery rules. Exact production adapter selection remains a P0 deployment decision and MUST be verified against the available account permissions before credentials are enabled.
- Introduces sensitive child, health, household, document, and conversation data; production use requires explicit privacy configuration, region/provider review, and tested delete/restore procedures.
- Introduces model-generated health-related content; a wife-reviewed knowledge workflow and an expert-reviewed medical-safety golden set are release gates.
- No existing runtime API is broken. The only setup-side impact is new environment configuration, databases, object storage, and external provider credentials.

### Dependencies

- An official WeChat integration that supports the required one-to-one inbound and outbound interaction for the family accounts.
- Model, embedding, ASR, OCR, and optional web-retrieval providers available and contractually usable in the deployment region.
- Representative private fixtures for child records and parenting sources, with synthetic or redacted versions for automated testing.
- Wife availability to review critical child facts, knowledge conflicts, and parenting-system drafts during the pilot.
- A qualified pediatric reviewer for the safety rule set and golden evaluation cases before relying on the agent for real family health questions.

### Rollout assumptions

- The first release serves one household and one child aged 0-3.
- The husband and wife are the first two users; additional caregivers join only after invitations and permission behavior pass acceptance tests.
- Text conversation and mocked providers are validated before real WeChat credentials; voice follows in the same MVP but can be feature-flagged during early testing.
- Child-document ingestion is released before bulk parenting-system activation so that answers become child-aware before method curation is complete.
- Proactive messages remain disabled by default until delivery-window, quiet-hour, opt-in, and duplicate-prevention tests pass.
