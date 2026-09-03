## Context

The current repository has useful primitives but no Skill runtime:

- Shared contracts expose strict `AgentDecision`, advisory generation output, record/plan/review
  proposals, visibility, confirmation policy, opaque IDs, and machine-readable errors.
- The Agent performs local intent/safety/authorization checks. Generated output is advisory-only;
  deterministic code owns the existing record/review proposal paths.
- Domain policy owns household permissions, member-private visibility, review requirements, and
  compare-and-swap review decisions with minimal audit records.
- The P1 durable transactional conversation worker accepts only IDs plus a scoped database
  transaction and is forbidden from calling providers or channels. Its provider and channel effects
  use separate durable state machines, exact configuration pins, budgets, leases, fences,
  idempotency, reauthorization, and outcome-uncertain handling. The older in-memory Agent path may
  still call a provider directly and is not Skill effect-isolation evidence.
- The API uses explicit typed compositions and fail-closed readiness; it does not have a generic tool
  or plugin route.

There is no `SkillManifest`, catalog, invocation schema, capability issuer/verifier, executor,
sandbox, Skill persistence, supply-chain verifier, or lifecycle manager. Existing prompts and
application functions are not Skills. This change defines future boundaries only and must not be
read as evidence that those components exist.

The future host control plane is a new trusted-computing boundary: catalog/schema verification,
policy issuance and verification, executor confinement, result validation, commit/effect
reauthorization, audit, and kill enforcement join the product TCB. Skill output is always semantically
untrusted. A first-slice in-process pure/local Skill is nevertheless physically within that TCB, so
its code ownership does not remove the need for exact import and composition evidence.

The related decision record is
[`ADR 0003`](../../../docs/adr/skill-capability-architecture.md).

## Goals / Non-Goals

**Goals:**

- Preserve the bounded state-machine architecture while allowing reviewed capabilities to be added
  incrementally.
- Make identity, version, schema, data, visibility, authority, budget, effect, and lifecycle scope
  explicit and cryptographically pinned.
- Keep planning, authorization, execution, approval, commit, and external effects as independently
  enforced stages.
- Reuse household authorization, review CAS, transactional outbox, provider pinning, safety, and
  privacy-minimized audit patterns.
- Define testable release gates before any runtime implementation.
- Keep the current real-text pilot free of dynamic or externally supplied Skills.

**Non-Goals:**

- Implement schemas, packages, tables, tokens, processes, routes, UI, or deployment artifacts.
- Select a sandbox technology or signing vendor before a threat-model spike.
- Approve arbitrary npm packages, prompt libraries, marketplace Skills, MCP servers, provider tools,
  or user-uploaded code.
- Allow a planner, model, or Skill to authorize itself or mutate product state directly.
- Close any existing family-data or production gate.

## Decisions

### 1. Use a reviewed catalog, not naming conventions or runtime discovery

`SkillCatalog` is a code/release-owned registry of reviewed manifest records. It is not a directory
scan, prompt collection, npm registry, package manager, model tool list, URL registry, or arbitrary
configuration map. Runtime discovery outside the catalog is prohibited.

The catalog resolves only an exact pin:

```ts
type SkillRefV1 = Readonly<{
  skillId: string;
  skillVersion: string;
  manifestDigest: `sha256:${string}`;
  artifactDigest: `sha256:${string}`;
}>;
```

`skillId` uses a reviewed, stable namespace. `skillVersion` is an immutable semantic version, not a
range, tag, channel, or “latest” alias. Digests cover canonical encodings. The catalog records
lifecycle state and trusted signer/provenance. Unknown, mutable, deprecated-for-new-work, revoked,
unsigned, incompatible, or digest-mismatched entries fail before input is loaded.

Production does not fetch or install Skill artifacts or dependencies at runtime. An activation is an
audited release artifact and cannot be supplied solely by an environment value.

### 2. Define one manifest as a requested upper bound

The first contract should encode the following logical shape. Names may be refined during
implementation, but no field category may be silently omitted:

```ts
type SkillManifestV1 = Readonly<{
  schemaVersion: '1';
  ref: SkillRefV1;
  display: { purposeCode: string; owner: string };
  runtime: {
    entrypointKind: 'pure_local' | 'isolated_artifact';
    compatibleHostBuildDigests: readonly `sha256:${string}`[];
    sandboxProfileId: string;
  };
  product: {
    layer: 'advisory' | 'record_proposal' | 'approval_gated_action';
    effectClass: 'none' | 'proposal_only' | 'commit_command' | 'external_effect';
  };
  schemas: {
    input: { id: string; version: string; digest: `sha256:${string}` };
    output: { id: string; version: string; digest: `sha256:${string}` };
  };
  data: {
    acceptedClassifications: readonly string[];
    producedClassification: string;
    acceptedVisibilities: readonly string[];
    allowedOutputVisibilities: readonly SkillVisibilityV1[];
    minimumProjectionId: string;
    lifecycleProfileId: string;
  };
  requestedCapabilities: readonly SkillCapabilityRequestV1[];
  execution: SkillExecutionBudgetV1;
  network: { mode: 'deny' | 'exact_allowlist'; allowlistId?: string };
  providers: readonly SkillProviderPinV1[];
  approval: { policyId: string; commitType?: string };
  idempotency: { strategyId: string; maxAttempts: number };
  audit: { profileId: string };
  lifecycle: {
    state: 'draft' | 'reviewed' | 'active' | 'deprecated' | 'revoked';
    replacement?: SkillRefV1;
  };
  supplyChain: SkillSupplyChainV1;
}>;
```

The manifest does not carry a credential, arbitrary URL, SQL fragment, filesystem path, executable
command, prompt-provided capability name, free-form provider name, or unbounded schema. Its declared
capabilities and budgets are requests and maxima. Policy can narrow them and may deny invocation; it
cannot widen them.

The lifecycle profile links every input/output/result/proposal/audit/grant/provider-snapshot field to
the future data inventory for retention, visibility-aware export, stop-use, active purge, tombstone,
backup expiry, and provider-side deletion evidence. A manifest cannot choose its own retention
duration.

### 3. Preserve three product layers

#### Advisory

An advisory Skill returns only a bounded answer/clarification structure. It cannot propose or perform
a persistent or external effect. Local safety and post-output validation still run. Health answers
remain controlled by the independent safety gate.

#### Record proposal

A record Skill returns a typed candidate with data classification, visibility, provenance,
confirmation policy, citations, and a keyed proposal fingerprint. The result is not authoritative state.
Host/domain policy may reject it, ask for clarification, create a review item, or allow a narrowly
defined deterministic auto-apply path. The Skill cannot choose an approver or downgrade a required
review.

#### Approval-gated action

An action Skill returns a typed proposal only. A trusted service creates immutable approval state
bound to the exact keyed proposal fingerprint, resource versions, approver identity and authority
version, required quorum, self-approval/separation-of-duty rule, consent snapshot, expiry, and
revocation state. After approval, a separate command handler reauthorizes, checks
CAS/idempotency/consent/kill epochs, and commits. External effects are created as durable outbox work
and are independently authorized again by the effect worker.

Deletion, export, permission change, knowledge publication, important plan/reminder, proactive
message, channel send, provider call, filesystem/object mutation, and any operation that can affect
another member are never advisory auto-effects.

Every Skill output is untrusted typed data. Schema validity, code ownership, a valid signature, and a
successful previous run do not make the output an authorization decision or trusted fact.

### 4. Let the planner propose work, never authority

The planner may emit:

```ts
type SkillInvocationPlanV1 = Readonly<{
  schemaVersion: '1';
  requestedSkillId: string;
  purposeCode: string;
  proposedArguments: unknown;
}>;
```

The plan is untrusted. It cannot contain an invocation/correlation/idempotency ID, digest, version or
schema pin, normalized input, grant, signature, credential, SQL, raw authorization claim, provider
override, URL, expanded data selector, approval decision, or commit instruction. The host generates
all IDs, resolves the exact pin and schema from the catalog, canonicalizes input, computes a
purpose-separated keyed fingerprint, derives the minimum authorized data projection, and decides
whether an invocation may proceed.

Prompts can mention only public catalog identifiers appropriate to the current planning context.
They never receive raw capability grants or a hidden list of disabled/high-risk tools that could be
selected through prompt injection.

### 5. Issue host-held least-privilege capabilities after policy authorization

The trusted policy service issues a signed or MAC-protected `CapabilityGrantV1` only after resolving
the authenticated principal and current durable authority. It binds:

- grant ID, invocation ID, correlation ID, exact Skill and schema pins;
- authenticated actor/service actor, requesting member, household, session/binding version, and purpose;
- private datum owner members, child/record subjects, explicit-share grant/version/recipients, and
  approver plus authority version where applicable;
- allowed operations, resolved resource IDs, code-owned tenant-scoped selector ID, field mask,
  maximum cardinality, resource versions, classification, and allowed output visibility set;
- exact provider/network allowlist, normally empty;
- input/output/context/call/token/cost/time/CPU/memory ceilings;
- review item/version, keyed proposal fingerprint, consent/version, and idempotency coordinates when relevant;
- issued-at, not-before, expiry, maximum uses, nonce, policy version, and kill/revocation epochs.

The token is audience-bound to one executor/host port. It is not a reusable user bearer credential.
It is kept outside prompts, Skill memory, provider requests, queue payloads, responses, logs, traces,
metrics, and ordinary audits. The executor passes derived typed handles rather than the raw token to
Skill code.

Verification checks signature/MAC, canonical encoding, issuer, audience, expiry, use count, nonce,
Skill/schema digests, subject/resource scope, and current kill/revocation epochs. A replay,
cross-household/member substitution, widened selector, changed manifest, stale approval, or budget
increase fails closed. Current membership, resource versions, consent, and stop-use state are re-read
at commit and external-effect boundaries; the token alone never makes stale authority current.

Before any sensitive projection or first host call, PostgreSQL atomically redeems the permitted use
with CAS. Redemption state is durable and a consumed use is never refunded after crash, timeout, or
uncertain outcome. A selector is a code-owned ID resolved by policy to bounded tenant-scoped resource
IDs; neither planner nor Skill supplies a free-form query or widening predicate.

### 6. Make data classification and visibility enforceable at every edge

The manifest uses code-owned classifications linked to the field inventory, including at minimum
synthetic/public, household-sensitive, member-private, child/health-critical, credential/secret, and
system-internal classes. The existing visibility vocabulary (`household_shared`, `member_private`,
`explicitly_shared`, `system_internal`) remains authoritative where applicable.

Policy computes a minimum projection before execution. Inputs carry field-level classification and
visibility metadata outside user/model-controlled values. Visibility is not a scalar ceiling: policy
uses an allowed set plus owner/share provenance and a field-level information-flow rule. A
member-private input cannot become household-shared or explicitly shared except through a separate
declassification/share command with current authorization. Cross-member joins and mixed
private/shared text require an explicit domain policy and negative tests.

Credentials, capability tokens, encryption keys, full database rows, unrestricted conversation
history, and unrelated retrieved content are prohibited inputs. Provider disclosure is separately
declared per field and denied unless the exact provider snapshot is approved for that classification.

### 7. Use a deny-by-default executor and typed host ports

An isolated executor has no ambient authority:

- no raw database or repository client;
- no queue/outbox producer;
- no channel adapter or outbound sender;
- no provider SDK or credential;
- no network socket/DNS;
- no filesystem path, environment, subprocess, dynamic import, native addon, or secret manager;
- no clock/random source except bounded host ports where determinism/idempotency requires them.

The host offers only typed ports authorized by the grant. Each port validates the request schema,
resource scope, classification, visibility, budget, idempotency, cancellation, and current kill epoch.
Network is `deny` by default. A future network grant resolves an allowlist ID to exact scheme, host,
port, route/method, redirect/TLS/DNS policy, adapter version, and data-handling profile. Free-form URLs
and redirects are rejected.

Provider access is a host-mediated adapter operation pinned to provider, model/version, region,
retention, approval policy, tools/streaming behavior, payload limits, and call budget. A Skill cannot
select or import a provider directly. Provider failure never activates an unapproved fallback.

The implementation threat model must select an isolation mechanism and prove escape resistance. A
signature alone is not a sandbox. In-process execution is permitted only for the first code-owned
pure/local advisory class with zero ambient and host-port capability, static architecture-boundary
checks, exact imports, and the same manifest/policy/result controls.

### 8. Bound resources and propagate cancellation

`SkillExecutionBudgetV1` includes finite maxima for:

- wall-clock and CPU duration;
- memory and temporary storage (normally zero);
- input/output bytes and item counts;
- context records/chunks and sensitive-field count;
- host-port calls;
- network/provider requests (normally zero);
- provider input/output tokens and cached tokens;
- cost in a pinned price-book currency; and
- attempts and concurrent invocations.

The effective budget is the minimum of manifest, policy, deployment, household/feature, and remaining
workflow budgets. Before provider, external, cost, or concurrency capacity is exposed, PostgreSQL
atomically reserves the aggregate budget with a fence and records its consume/refund/timeout rules;
parallel invocations cannot each spend the same remainder. The planner or Skill cannot increase it. `AbortSignal` reaches executor and every
host port. Timeout, cancellation, malformed accounting, or overrun stops further calls and produces a
fixed, content-free outcome code. Finalization time is reserved inside leases/deadlines before an
external call begins.

### 9. Separate invocation idempotency, proposal approval, commit, and effects

An invocation key is generated by the host and binds source event/request, purpose, actor scope,
exact Skill pin, schema pins, and a household/member/purpose/version-separated keyed input
fingerprint. Duplicate pure work returns the authoritative stored terminal result. Jobs
carry invocation/outbox IDs only.

Skill invocation, proposal, approval, commit, and effect each have separate state and idempotency
keys. A keyed proposal fingerprint covers typed content, classification, visibility, provenance,
Skill/schema pins, and relevant resource versions. An edit creates a new proposal/version and
invalidates prior approval. Review uses CAS.

The commit handler independently checks:

- authenticated actor and current membership/roles;
- household/member/resource scope and versions;
- approval/consent state and keyed proposal fingerprint;
- policy, safety, feature and kill epochs;
- Skill/catalog state and exact pin;
- idempotency/CAS and command-specific invariants; and
- deletion stop-use.

The authoritative write, minimal audit, and outbox row commit atomically where required. External
effects run later under a lease/fence and reauthorize immediately before disclosure or effect. An
unknown provider/channel outcome becomes an explicit uncertain state and is never blindly retried.
Each adapter declares one convergence mode: authoritative status lookup, manual resolution, or
permanently uncertain. Reissue is allowed only with authoritative evidence that the prior effect did
not occur and a still-current approval/authority fence.

### 10. Keep audit useful and content-minimized

The durable audit envelope records only allowlisted fields:

- invocation/result/proposal/review/commit/effect IDs;
- exact Skill, manifest, artifact, schema, signer, and provenance pins;
- actor/service, household/member/resource coordinates where permitted;
- policy, approval, consent, kill, and revocation versions;
- requested/granted capability codes, classifications, visibilities, and allowlist IDs;
- byte/item counts, budget ceilings/usage, attempt/fence metadata, and only retention-approved
  purpose-separated keyed fingerprint references;
- fixed outcome/error code and timestamps; and
- provider/model/region/retention snapshot IDs without prompt/response content.

It excludes raw input/output, prompts, hidden reasoning, capability tokens, secrets, private text,
provider bodies/exception text, unrestricted URLs, and unhashed upstream IDs. Logs, metrics, traces,
CI artifacts, and operator errors use the same allowlist and undergo canary disclosure scans.
Sensitive fingerprints and their key material are purged with their content (or made irrecoverable
by scoped key destruction); a retained tombstone contains no content fingerprint or provider ID.

### 11. Apply layered kill switches and revocation epochs

Kill switches exist for:

- the entire Skill runtime;
- exact Skill ID/version;
- product/effect/capability class;
- network and each provider/adapter snapshot;
- high-risk features such as health answers, record writes, plans/reminders, proactive messaging,
  export, deletion, and outbound; and
- optional household narrowing, which cannot override a broader denial.

Checks occur before catalog resolution/grant issue, before executor start, before every host call,
before proposal/commit, and before any external disclosure/effect. Switches carry monotonic epochs
bound into grants and leases. Disabling or revoking blocks new work immediately and applies an
explicit per-class in-flight policy: cancel, finish pure computation without publish, or quarantine.
Rollback never lowers an epoch or reactivates revoked work.

### 12. Require signed supply-chain evidence and explicit lifecycle

Before catalog activation, the build/release process verifies:

- canonical manifest and artifact digests;
- trusted signer and provenance/attestation;
- source commit and reviewed build identity;
- dependency lockfile and SBOM;
- vulnerability, license, secret, malware/native-code, and boundary scans;
- schema compatibility and conformance results; and
- sandbox/network/budget/authorization negative evidence appropriate to the class.

Lifecycle is `draft -> reviewed -> active -> deprecated -> revoked`. Only `active` receives new
grants. `deprecated` permits only explicitly bounded existing/in-flight references during its
migration window. `revoked` blocks new work and follows its reviewed in-flight disposition.

Invocations and results remain pinned to their originating Skill/schema. A replacement does not
reinterpret old payloads. Compatible readers or explicit forward migrations preserve provenance,
approval binding, visibility, and deletion semantics. Destructive cleanup occurs only after the
retention/rollback window and must not reactivate revoked Skills, approvals, members, consents, or
deleted data.

Restore cannot trust the authority epochs contained in a rollback-prone backup. A monotonic
deletion/revocation/consent/approval/kill/uncertain-effect ledger or external watermark survives
business backup rollback. Restore runs with listeners and all workers/providers/channels disabled,
replays that authority ledger, purges restored forbidden state, and passes an epoch attestation before
any serving component starts.

### 13. Integrate export, deletion, retention, tombstones, and provider snapshots

The future field inventory covers Skill invocation inputs, normalized projections, outputs, terminal
results, proposals, approvals, grant records, audit metadata, caches/indexes, derived artifacts, and
provider-selection/request snapshots. Each field maps to purpose, classification, visibility,
encryption, provider exposure, retention class, export behavior, active purge, backup expiry, and
tombstone policy.

Export is authorized per household/member/resource and visibility. It includes enough manifest/schema
metadata to interpret an exported typed result but excludes another member's private content, raw
capability tokens, secrets, and prohibited audit fields.

Deletion first establishes stop-use across planning, grant issuance, context projection, execution,
commit, and external effects. Purge covers primary payloads, results, proposals, caches, embeddings or
indexes, derived artifacts, grant material, provider snapshots, and backups on approved schedules.
Content-free audit tombstones may remain only when approved; they cannot contain a reversible digest,
locator, provider ID, or combination that reidentifies or reconstructs deleted content. A local purge
or tombstone does not prove provider-side deletion; provider retention/deletion evidence is tracked
separately.

### 14. Freeze the first rollout and the current pilot

The current local real-text pilot loads exactly zero dynamic, external, prompt-defined, npm-installed,
provider-hosted, or user-supplied Skills. This architecture does not add a runtime entrypoint or
family-data permission.

The first implementation slice, in a later change, may register only code-owned, statically linked,
pure/local advisory Skills. Their manifest must declare:

- product layer `advisory` and effect class `none`;
- network deny and zero providers/calls/cost;
- no storage, repository, queue, channel, filesystem, secret, record-proposal, action, or approval
  capability;
- bounded deterministic input/output and execution budgets; and
- exact schemas, digests, kill switch, audit, and lifecycle profile.

Even that slice requires implementation tests and a separate release review. It does not close any
real-family pilot gate. Any dynamic artifact, record proposal, approved action, network, provider, or
external effect requires a later OpenSpec change and updated threat model.

## Risks / Trade-offs

- **Manifest sprawl:** use a small versioned vocabulary and schema conformance tests; do not encode
  business policy as arbitrary strings.
- **Capability confused deputy:** bind grants to subject, purpose, audience, exact pin, resources,
  visibility, budget, approval, and epochs; reauthorize at commit/effect.
- **Prompt injection selects a dangerous Skill:** expose only eligible catalog IDs to planning and
  treat the plan as untrusted; policy is authoritative.
- **Signed artifact escapes sandbox:** signatures prove provenance, not confinement; require isolation
  and escape/network tests before non-pure code.
- **Approval races or replay:** bind approval to keyed proposal fingerprint/version and use CAS plus commit
  idempotency.
- **Retries duplicate effects:** separate invocation/commit/effect identities and preserve uncertain
  outcomes without blind retry.
- **Audit defeats deletion:** minimize content, inventory every field, and use approved non-reversible
  tombstones only.
- **Version upgrade changes meaning:** pin every invocation/result and require compatibility/migration
  evidence rather than “latest”.
- **Pure/local exception becomes a backdoor:** enforce zero-capability imports/composition, manifest
  checks, and global kill switch from the first slice.

## Migration Plan

This change has no runtime or data migration. Future rollout is staged:

1. Add shared schemas and static manifest/catalog conformance for one synthetic pure/local advisory
   fixture, with no application composition.
2. Add policy/grant verification and a zero-capability local executor behind an explicit
   development-only flag.
3. Add durable invocation/audit lifecycle and synthetic restart/idempotency/deletion tests.
4. Compose only code-owned pure/local advisory Skills after independent security/privacy review.
5. Consider proposal Skills only after review/commit repositories and exact visibility/deletion tests.
6. Consider any dynamic/network/provider/effectful class only through a new threat model, ADR/OpenSpec
   change, sandbox evidence, and release gates.

Rollback disables the global Skill runtime and exact Skill versions before deploying compatible prior
code. It preserves provenance and pending state, does not execute orphan proposals, and cannot
reactivate revoked grants or deleted data.

## Open Questions

- Which isolation technology can prove the required filesystem/network/process boundary on the
  supported deployment platforms?
- Which signing/provenance system and root-of-trust rotation process will be used?
- Which code-owned classification and capability enum is minimal yet sufficient for the first slice?
- Which invocation/result/audit fields, if any, require approved content-free tombstones after purge?
- How will provider-side deletion/retention evidence bind to an invocation without retaining sensitive
  provider identifiers?
- What exact development and production catalog activation workflow supplies independent review?
