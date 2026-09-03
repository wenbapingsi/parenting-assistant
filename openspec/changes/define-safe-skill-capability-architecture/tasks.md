> Architecture-only change (2026-08-27): the repository has no Skill runtime, manifest catalog,
> capability issuer/verifier, sandbox, dynamic loader, or Skill persistence. Every item below remains
> intentionally incomplete. The current real-text pilot loads zero dynamic Skills and still cannot
> accept family data.

## 1. Decision and shared contracts

- [ ] 1.1 Independently review and accept ADR 0003, including the threat model for planning,
      capability issuance, sandboxing, supply chain, deletion, and provider disclosure
- [ ] 1.2 Define strict versioned `SkillRef`, `SkillManifest`, `SkillInvocationPlan`,
      `CapabilityGrant`, `SkillResult`, `SkillProposal`, and `SkillCommitCommand` schemas in shared
      contracts without `any` or free-form executable fields
- [ ] 1.3 Define code-owned enums for product/effect class, capability, data classification,
      visibility, lifecycle, fixed outcomes, in-flight revocation policy, and budget units
- [ ] 1.4 Define canonical SHA-256 only for public manifests/artifacts/schemas and purpose-separated
      keyed HMAC/PRF fingerprints for sensitive inputs/results/proposals/idempotency, including purge
      and scoped-key-destruction rules plus cross-runtime conformance fixtures
- [ ] 1.5 Define compatibility and version-pin rules that reject ranges, aliases, mutable tags,
      unknown fields, digest drift, and silent old-result reinterpretation

## 2. Reviewed catalog and supply chain

- [ ] 2.1 Implement a code/release-owned Skill catalog that resolves only exact reviewed pins and
      cannot discover prompt files, arbitrary paths, npm packages, URLs, provider tools, or
      environment-selected modules
- [ ] 2.2 Implement lifecycle transitions `draft -> reviewed -> active -> deprecated -> revoked` with
      authorization, audit, monotonic revocation epochs, and explicit in-flight disposition
- [ ] 2.3 Verify trusted signature/provenance, canonical manifest/artifact digests, source commit,
      dependency lockfile, SBOM, license/vulnerability/secret/native-code scans, and build identity
      before activation
- [ ] 2.4 Prove production startup never downloads/installs a Skill or dependency and fails closed on
      unknown signer, missing evidence, digest mismatch, incompatible host, or revoked version
- [ ] 2.5 Define signer/root-of-trust rotation and compromise revocation without making old invocation
      records unverifiable or reactivating revoked work
- [ ] 2.6 Define a concise discoverable authoring package with manifest, strict schemas, focused
      references/fixtures and no placeholder or ambient script authority; load supporting resources
      only for the exact invocation and include every selected byte in reviewed artifact provenance

## 3. Planner, policy, and capability grants

- [ ] 3.1 Limit planners to eligible catalog IDs, purpose and typed arguments; host-generate every
      invocation/correlation/idempotency ID, resolve exact pins/schemas, and canonicalize/fingerprint
      input; reject planner-supplied IDs/digests/versions/grants or scope/provider/approval widening
- [ ] 3.2 Implement deterministic policy authorization from authenticated durable identity,
      household/member authority, purpose, resource/version, classification, visibility, consent,
      approval, feature state, and deletion stop-use
- [ ] 3.3 Issue signed/MAC-protected, audience-bound, least-privilege grants tied to one invocation,
      exact pins, actor/requesting member/private owners/share recipients/approver, resolved resources,
      field mask/cardinality/versions, allowed visibility set, budgets, approval, expiry, nonce and epochs
- [ ] 3.4 Keep raw grants out of prompts, Skill input/output/memory, provider requests, queues, API
      responses, logs, traces, metrics, and ordinary audits; expose only derived typed host handles
- [ ] 3.5 Verify tamper, expiry, audience, pin, cross-household/member/owner/share, selector widening,
      stale approval/consent and epochs, then atomically redeem nonce/use count in PostgreSQL before
      sensitive projection or first host call without crash/timeout refunds
- [ ] 3.6 Re-read current authority before commit and every external disclosure/effect so a valid but
      stale token cannot override revocation, deletion, version, consent, or kill-switch state

## 4. Deny-by-default execution and budgets

- [ ] 4.1 Select and threat-model an isolation mechanism for non-pure Skills, including filesystem,
      process, native-code, environment, secret, network/DNS, clock/random, resource-exhaustion, and
      side-channel boundaries
- [ ] 4.2 Implement typed host ports with no raw database, unrestricted repository, queue, channel,
      provider SDK, filesystem, subprocess, environment, dynamic import, or secret-manager access
- [ ] 4.3 Enforce network deny by default and, for any future reviewed exception, exact
      scheme/host/port/route/method/TLS/DNS/redirect plus provider-adapter/model/region/retention
      allowlists outside Skill control
- [ ] 4.4 Enforce effective minimum budgets for wall/CPU/memory/temp storage, input/output/context,
      host/network/provider calls, tokens/cost, attempts, concurrency, and finalization reserve; use
      fenced durable CAS reservation so concurrent invocations cannot spend one remainder twice
- [ ] 4.5 Propagate cancellation through executor and every host port; return fixed content-free
      timeout/cancel/budget errors and prove cleanup cannot commit or call after cancellation
- [ ] 4.6 Prevent autonomous loops, recursive Skill calls, planner-to-Skill chaining, and persistent
      Skill memory by default; any future bounded graph requires a separate spec and aggregate budget

## 5. Product-layer validation, approval, commit, and effects

- [ ] 5.1 Implement a dedicated strict `PureLocalAdvisorySkillResultV1` (not broad `AgentDecision`) so
      output remains untrusted, bounded and safety-checked and the schema has no proposal/effect fields
- [ ] 5.2 Implement record proposals with provenance, classification, visibility, confirmation policy,
      citations, exact pin/schema/resource versions, and keyed proposal fingerprint; forbid direct authoritative
      writes or review-policy downgrade
- [ ] 5.3 Implement action proposals and immutable approval binding to exact keyed proposal fingerprint,
      Skill pin, actor, approver identity/authority version, self-approval or duty separation, quorum,
      resource versions, consent, revocation, and expiry
- [ ] 5.4 Implement independent commit handlers that reauthorize, check CAS/idempotency/kill/deletion,
      and atomically persist authoritative state, audit, and outbox where required
- [ ] 5.5 Route every external effect through a separately authorized durable worker with ID-only job,
      immutable budget, lease/fence, adapter/provider pin, and adapter-declared status-lookup,
      manual-resolution or permanently-uncertain convergence without blind retry
- [ ] 5.6 Prove an edited/replayed/expired/revoked proposal or approval cannot commit and a Skill cannot
      invoke its own commit/effect port

## 6. Durability, audit, export, deletion, and migration

- [ ] 6.1 Define durable invocation/attempt/result/proposal/grant/audit schemas with stable invocation,
      proposal, commit, and effect idempotency identities and no sensitive queue payloads
- [ ] 6.2 Implement bounded leases/fences, immutable attempt budgets, crash recovery, terminal states,
      and explicit uncertain external outcomes without exactly-once assumptions
- [ ] 6.3 Implement content-minimized allowlisted Skill audit fields and whole-process/container/CI
      disclosure scans; reject prompts, raw content/tokens/secrets/provider bodies/free URLs/plain IDs,
      and purge keyed fingerprints/key material rather than retaining reidentifying content digests
- [ ] 6.4 Add every invocation/result/proposal/approval/grant/audit/cache/index/derived artifact and
      provider snapshot field to the approved data inventory with purpose, classification,
      visibility, encryption, disclosure, retention, export, purge, backup, and tombstone rules
- [ ] 6.5 Implement visibility-aware household/member export with exact manifest/schema interpretation
      metadata and no cross-member private content, secret, raw grant, or prohibited audit field
- [ ] 6.6 Integrate deletion immediate stop-use before grant, projection, execution, commit, or external
      effect; purge all Skill payload/derived state and backups while keeping only independently
      approved non-reidentifying tombstones
- [ ] 6.7 Maintain a rollback-independent monotonic deletion/revocation/consent/approval/kill/uncertain
      ledger and require offline replay, purge and epoch attestation before restored services start
- [ ] 6.8 Bind provider retention/deletion evidence separately; prove a local purge/tombstone cannot be
      misreported as provider-side deletion
- [ ] 6.9 Implement schema/Skill-version compatibility readers and forward migrations that preserve
      provenance, visibility, approval, idempotency, and deletion semantics; rollback must not
      reactivate revoked or deleted state

## 7. Kill switches, testing, and release gates

- [ ] 7.1 Implement monotonic global, Skill-version, capability/effect-class, network/provider,
      high-risk-feature, and optional household kill switches checked before grant, execution, host
      call, commit, and external effect
- [ ] 7.2 Test manifest/schema canonicalization, catalog exact pins, signature/provenance/SBOM,
      dependency boundary, compatibility, lifecycle, deprecation, revocation, and rollback
- [ ] 7.3 Test token tamper/durable redemption/replay/expiry/audience/use-count, cross-household/member/
      private-owner/share/resource/budget, stale authority/approval/consent/epochs, and planner-supplied
      security coordinate/self-authorization negatives
- [ ] 7.4 Test sandbox escape, filesystem/process/environment/secret/network/DNS/redirect/provider
      denial, resource exhaustion, cancellation, cleanup, and zero calls after failure
- [ ] 7.5 Test output fuzzing, classification/allowed visibility and declassification, mixed private/shared input, safety,
      proposal policy, approval CAS, commit authorization, idempotency, crash recovery, uncertain
      effects, audit minimization, member/household/share deletion races, monotonic-ledger backup/restore,
      and provider snapshots
- [ ] 7.6 Run exact-composition synthetic end-to-end and independent security/privacy review; bind
      evidence to exact catalog/runtime/build/sandbox/policy/schema/Skill pins before activation

## 8. First rollout and pilot boundary

- [ ] 8.1 Implement one statically linked, code-owned, deterministic pure/local advisory fixture with
      effect `none`, network/provider/cost zero, no persistence, no chaining/memory, and strict budgets
- [ ] 8.2 Prove the first runtime composition cannot load dynamic, remote, prompt-defined,
      npm-installed, provider-hosted, or user-supplied Skills and has no database/queue/channel/file/
      secret/provider/network/effect authority
- [ ] 8.3 Add a separately reviewed synthetic-only activation profile and kill-switch drill; do not
      add it to the current real-text pilot or production defaults
- [ ] 8.4 Keep the current local real-text pilot at zero dynamic Skills and
      `ready/runnable/acceptsFamilyData: false`; do not change any real-data gate based on this
      architecture or future pure/local implementation alone
- [ ] 8.5 Require a new ADR, OpenSpec change, threat model, sandbox evidence, provider/data review, and
      release decision before any dynamic artifact, record/action Skill, chaining/memory,
      network/provider access, or external effect
