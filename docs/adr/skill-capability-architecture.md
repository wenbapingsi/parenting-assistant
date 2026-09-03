# ADR 0003: Skill capabilities are manifest-pinned and policy-mediated

- Status: proposed
- Decision date: 2026-08-27
- Owner: repository maintainers and product owner
- Review trigger: first skill runtime implementation, any dynamically supplied artifact, any
  network/provider-capable skill, or any skill allowed to create an authoritative action

## Context

The repository already separates several important concerns:

- `AgentDecision` distinguishes an advisory answer from record, plan, and review proposals.
- Generated model output is schema-validated and cannot currently mint a mutation, citation, plan,
  reminder, or review item in the durable synthetic-generation slice.
- Household permissions, visibility boundaries, review policy, and review compare-and-swap
  transitions live in the domain layer rather than in prompts.
- The P1 durable conversation composition cannot call a provider or channel inside its database
  transaction. Its external calls use separate durable workflows, ID-only jobs, leases, fences,
  idempotency keys, and outcome-uncertain terminal states. The older in-memory Agent path may still
  call a provider directly and is not evidence for Skill effect isolation.
- Provider selections, safety rules, feature flags, and release gates fail closed.

There is no implemented product Skill runtime. In particular, there is no Skill manifest schema,
catalog, capability issuer/verifier, sandbox executor, dynamic artifact loader, Skill-specific audit
ledger, or lifecycle manager. Treating a prompt fragment, arbitrary npm package, model-selected tool,
or function name as a “Skill” would bypass the boundaries above and could silently turn planning into
authority.

Any future Skill host is a new trusted-computing boundary: catalog and canonical-schema resolution,
policy issuance and verification, executor confinement, result validation, commit/effect
reauthorization, audit, and kill-switch enforcement all join the product TCB. Skill output never joins
the semantic TCB. If the first code-owned pure/local implementation runs in-process, its code is
physically inside the host TCB and therefore requires exact import/composition evidence even though
its result remains an untrusted typed proposal.

The product needs a future extension model that can add bounded capabilities without turning the
Agent into a free-running tool loop or weakening the current real-data gates.

## Decision

### A Skill is a reviewed capability registration, not executable authority

A Skill is a versioned, signed, code-reviewed manifest registered in a trusted catalog. The catalog
is an allowlist of capabilities that the host knows how to execute and govern. It is not:

- a prompt or Markdown file;
- a function name supplied by a model;
- an arbitrary local path;
- a dynamically installed npm package;
- an environment-selected module;
- a provider-hosted tool definition; or
- permission to perform the operations declared by the manifest.

Every invocation pins the Skill ID, semantic version, manifest digest, artifact digest, and input and
output schema versions. Catalog resolution fails closed on an unknown, mutable, unsigned, revoked,
or digest-mismatched entry.

Every Skill output is untrusted, even when the Skill is code-owned, deterministic, signed, or has run
successfully before. The host parses it through the pinned output schema and applies independent
safety, authorization, visibility, approval, and commit policy. A Skill cannot grant itself a
capability by declaring one in its manifest or returning one in its output.

The authoring package keeps discovery cheap and content progressively disclosed. Catalog metadata is
short and discriminating; the manifest carries enforceable pins and requested upper bounds; detailed
domain references, schemas, fixtures, or output assets are separate reviewed resources loaded only
when the exact invocation needs them. Instruction text and references are untrusted input, not
authority. The first release has no runtime scripts; any later deterministic helper is separately
pinned, sandboxed, and tested rather than treated as an ambient command. Empty placeholder folders,
duplicated manuals, and catch-all Skills are rejected during review.

### Product behavior has three layers

1. **Consultation/advisory:** returns a typed answer or clarification. It has no database mutation,
   queue publication, provider call, network access, filesystem write, channel send, or other external
   effect.
2. **Record proposal:** returns a typed candidate record with classification, visibility,
   provenance, confirmation policy, and citations. It cannot directly write authoritative state.
   Deterministic domain policy decides whether the proposal may be auto-applied or must become a
   review item.
3. **Approval-gated action:** returns a typed action proposal such as a plan, reminder, export,
   deletion, publication, or outbound request. Approval alone does not execute it. A separate trusted
   command handler rechecks policy, membership, versions, consent, kill switches, capability scope,
   and idempotency before committing. External effects occur later through a fenced durable worker.

The planner may select or recommend a catalog entry and construct a typed invocation plan. It cannot
issue a capability, widen manifest scope, approve a proposal, choose a provider outside policy, or
commit an effect.

### Authority is issued after planning and revalidated before effects

The authority flow is:

```text
authenticated principal + trusted context
  -> planner proposes an eligible Skill ID, purpose, and typed arguments
  -> host creates invocation/correlation IDs, resolves the exact pin, and fingerprints input
  -> policy service authorizes minimum scope and issues CapabilityGrant
  -> executor enforces sandbox, data projection, allowlists, and budgets
  -> output validator returns an untrusted typed proposal
  -> domain policy/review creates approval state when required
  -> command handler reauthorizes and commits with idempotency/CAS
  -> outbox worker independently reauthorizes any external effect
```

The signed `CapabilityGrant` is minted only by a trusted policy issuer. It binds at least:

- one invocation ID and exact Skill pin;
- authenticated actor/service actor, requesting member, household, and session/binding versions;
- each private datum owner, child/record subject, explicit-share grant/version/recipient, and
  approver plus authority version where applicable;
- allowed operation, resolved resource IDs, code-owned selector ID, field mask, maximum cardinality,
  resource versions, data classes, and allowed output visibility set;
- approved provider/adapter/model/region/retention and network destination set, normally empty;
- wall-clock, CPU, memory, input/output, context, provider-call, token, and cost ceilings;
- approval item/version and consent snapshots when required;
- issued/expiry time, use count, nonce, policy version, and revocation/kill epoch.

The raw grant is a host-held security object. It is never included in a prompt, Skill input/output,
Redis job, user response, provider request, ordinary log, metric, trace label, or audit payload. The
executor receives derived handles or host ports and the verifier checks the grant at every authority
boundary. A valid grant is necessary but not sufficient: current durable authority and kill switches
are rechecked before commit and again before an external effect.

Grant replay prevention is durable, not merely cryptographic. Before any sensitive projection or
first host-port call, PostgreSQL atomically redeems the invocation/use through CAS. A consumed grant
is never refunded or reissued after crash, timeout, or an uncertain outcome. Free-form selectors are
forbidden; policy resolves a code-owned tenant-scoped selector to bounded IDs before execution.

### Manifests declare schemas, data boundaries, effects, and budgets

`SkillManifestV1` declares, with versioned code-owned enums and digests:

- identity, version, runtime compatibility, signer, artifact and manifest provenance;
- product layer and side-effect class;
- input/output JSON Schema IDs, versions, and canonical SHA-256 digests;
- accepted and produced data classifications;
- allowed visibility inputs and maximum output visibility;
- requested host capabilities and resource selectors;
- sandbox profile, network mode, provider allowlist, and secret requirements;
- resource and cost budgets plus cancellation behavior;
- idempotency strategy, approval policy, audit profile, and kill-switch coordinates;
- lifecycle state and compatibility/migration rules; and
- field-level retention, export, purge, tombstone, and provider-snapshot handling references.

A declaration is an upper-bound request, not a grant. Policy may narrow it but cannot widen it.
Inputs are minimum authorized projections; Skills never receive a raw database client, unrestricted
repository, entire conversation history, another member's private context, secret manager, channel
adapter, provider SDK, or arbitrary filesystem handle.

Visibility is not an ordered scalar. Policy uses an allowed visibility set, private owner/share
provenance, and field-level information-flow rules. Private-to-shared output requires a separate
authorized declassification/share command; a Skill result cannot perform that transition.

SHA-256 is reserved for public/non-sensitive manifests, artifacts, schemas, and build evidence.
Sensitive input, result, proposal, and idempotency fingerprints use purpose-separated keyed HMAC/PRF
bound to household/member and schema/version. Their key material and fingerprints are purged with the
data (or made irrecoverable by scoped key destruction); a retained deletion tombstone never carries
a content fingerprint.

### Execution is deny-by-default

Future effectful or externally supplied Skills run in an isolated execution boundary with:

- no ambient network, filesystem, environment, subprocess, database, queue, channel, provider, or
  secret access;
- host-mediated typed ports only;
- exact endpoint and provider-adapter allowlists when separately approved;
- bounded time, CPU, memory, input/output bytes, context records, calls, tokens, and cost;
- `AbortSignal` propagation and fail-closed cleanup; and
- no fallback that silently gains more data, authority, budget, or network access.

Network is denied by default. A manifest cannot contain a free-form URL or credential. Provider use,
if ever allowed, is resolved by the host to an exact reviewed adapter/model/version/region/retention
snapshot and remains subject to the existing provider-data-handling and family-data gates.

The first implementation is narrower: only statically linked, code-owned, pure/local advisory Skills
may be active. They have no network/provider, storage, queue, channel, filesystem, secret, proposal,
or action capability. They still use the catalog, exact manifest pin, schema validation, budgets,
kill switch, and audit envelope so the initial shortcut cannot become an ungoverned extension path.
Its result uses a dedicated strict `PureLocalAdvisorySkillResultV1`; it does not reuse the wider
`AgentDecision` union and therefore has no proposal or effect fields to smuggle.

### Reliability follows existing durable boundaries

Every invocation has a host-generated stable idempotency identity bound to source event, purpose,
actor scope, Skill pin, and normalized keyed input fingerprint. The planner cannot supply IDs,
digests, schema/version pins, or canonicalized input. Durable jobs carry IDs only. Invocation state, attempt budgets,
leases, fences, and terminal results are authoritative in PostgreSQL.

Pure computation may be retried only within its immutable attempt budget. A proposal commit uses a
separate business idempotency key and optimistic version or review CAS. External effects are never
assumed exactly once: timeout, cancellation, lease expiry, or acknowledgement loss becomes an
explicit outcome-uncertain state and is not blindly retried. A Skill cannot invoke an effect directly
to evade the outbox and authorization worker.

Provider, external-effect, cost, and concurrency budgets are atomically reserved in durable state
before capability exposure, with fences and fixed consume/refund/timeout rules. Parallel invocations
cannot each spend the same remaining budget. Every effect adapter declares status-lookup,
manual-resolution, or permanently-uncertain convergence; reissue requires authoritative proof that
the prior effect did not occur.

### Approval, audit, and kill switches are independent control planes

Approval binds the exact keyed proposal fingerprint, Skill pin, policy version, actor, resource versions, and
expiry. Editing creates a new proposal/version; it does not preserve approval for changed content.
The commit handler independently authorizes the approver and subject, validates CAS/idempotency, and
writes the authoritative state, audit, and outbox atomically where required.

Approval policy also binds approver identity and authority version, self-approval prohibition or
separation-of-duty rule, required quorum, consent snapshot, expiry, and revocation. Skill or model
text claiming that approval occurred has no effect.

Audit is structured and content-minimized. It records invocation/result IDs, exact Skill and schema
pins, signer/provenance, policy and kill epochs, subject and resource coordinates, declared and
granted capability codes, classification/visibility codes, byte counts and retention-approved keyed
fingerprint references, budget
usage, fixed outcome/error codes, approval/commit/outbox coordinates, and timestamps. It does not
store prompts, raw input/output, capability tokens, secrets, hidden reasoning, private text, arbitrary
exceptions, or provider response bodies.

Kill switches exist at global Skill runtime, Skill ID/version, capability class, provider/network,
and high-risk product-feature levels. Household-level disablement may narrow authority but cannot
override a global denial. Switch and revocation epochs are checked before grant issue, execution,
commit, and every external effect. Disabling a Skill blocks new work immediately and gives in-flight
work an explicit cancel, finish-local-only, or quarantine policy; it never silently commits after
authority is revoked.

### Supply chain and lifecycle are explicit

Only artifacts produced by the reviewed build pipeline may enter the catalog. Activation requires a
canonical manifest digest, artifact digest, dependency lock, SBOM, provenance attestation, trusted
signer verification, vulnerability/license policy, static boundary checks, and conformance evidence.
Production does not install dependencies or fetch Skill code at runtime.

Lifecycle states are `draft -> reviewed -> active -> deprecated -> revoked`. Activation is an
audited code/config release, not an environment string. Invocations remain pinned to the version that
created them. Schema changes require compatibility evidence or an explicit data migration; silent
reinterpretation is forbidden. Revocation prevents new grants and follows the declared in-flight
policy. Rollback cannot reactivate a revoked Skill, approval, member, consent, or deleted datum.

### Skill data participates in export, deletion, and retention

Skill invocation inputs, outputs, result/proposal records, audit metadata, capability-grant records,
and provider-selection snapshots belong in the field-level data inventory. The manifest references
approved retention classes; it cannot invent durations.

Export respects household and member-private visibility and includes only the caller-authorized
projection with manifest/schema interpretation metadata. Household or member deletion first blocks
new grants, execution, context assembly, commit, and external effects. Purge then covers invocation
payloads, results, proposals, caches, indexes, derived artifacts, provider request snapshots, and
backups according to the approved lifecycle. A required audit tombstone is content-free, cannot
reidentify or restore deleted content, and is retained only under an approved policy. Provider-side
retention remains a separate attested obligation; a local tombstone is not proof of provider purge.

Backup restore is fail-closed. A monotonic deletion/revocation/consent/approval/kill/uncertain-effect
ledger or equivalent external watermark is stored outside rollback-prone business backups. A restore
environment has no listener, worker, provider, or channel access until it replays that ledger, purges
restored forbidden state, and attests that no older epoch or authority became active.

### The current real-text pilot loads no dynamic Skill

The current local real-text pilot remains `preflight_only`, non-runnable, and unable to accept family
data. Its target composition loads zero dynamic or externally supplied Skills. Adding this ADR and
OpenSpec change does not add an entrypoint, package loader, provider path, database table, queue,
worker, network capability, or real-data permission.

Even after a code-owned pure/local advisory Skill runtime is implemented, it does not close active
RLS, negative isolation, deletion, purge, backup/restore, key custody, data inventory, retention,
consent, pediatric safety, log scan, zero-egress, provider-data-handling, or release-review gates.

## Consequences

- Extension flexibility is lower than a generic tool framework, but authorization and data flow stay
  reviewable and testable.
- A planner can improve task selection without becoming a confused-deputy authorization service.
- Record and action Skills incur proposal/review/commit latency by design.
- Manifest, token, sandbox, lifecycle, and audit infrastructure must exist before non-pure Skills are
  considered.
- Dynamic third-party or marketplace Skills, runtime npm installation, and arbitrary MCP/tool
  passthrough are outside the accepted boundary and require a new ADR and threat model.

## Alternatives rejected

- **Let the model call registered functions directly:** function registration does not prove current
  membership, visibility, consent, approval, budget, or kill-switch state.
- **Treat prompts as Skills:** prompts have no enforceable artifact, schema, capability, data, or
  lifecycle boundary.
- **Load arbitrary signed npm packages in-process:** a signature establishes origin, not least
  privilege or sandboxing; in-process code would inherit database, network, and secret authority.
- **Let approval execute the proposal immediately:** approval and execution observe different state;
  commit must reauthorize, fence, and apply idempotency/CAS.
- **Store complete invocation bodies for debugging:** it conflicts with data minimization, private
  visibility, deletion, and provider-retention controls.

## Implementation status

This ADR defines a proposed future architecture only. No Skill contract or runtime is implemented,
and no existing production or pilot composition is changed.
