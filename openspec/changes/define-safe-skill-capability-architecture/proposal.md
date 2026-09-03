## Why

The current Agent has deliberately bounded decisions, deterministic proposal handling, household
authorization, review CAS, durable idempotency, and isolated provider/channel effects. It has no Skill
runtime. Introducing “Skills” without a product-owned definition could allow a prompt, model-selected
function, npm package, or provider tool to inherit authority that the planner never earned.

Before implementation, the repository needs one normative architecture for how future capabilities
are registered, pinned, authorized, executed, approved, audited, revoked, migrated, exported, and
deleted. The architecture must preserve the current fail-closed real-text pilot boundary.

## What Changes

- Define a reviewed Skill catalog whose entries are signed, digest-pinned manifests, not prompt files
  or dynamically installed packages.
- Separate product behavior into advisory output, record proposals, and approval-gated action
  proposals; every Skill result remains untrusted until host validation and policy processing.
- Define versioned manifest, invocation-plan, capability-grant, result, and commit-command boundaries.
- Require the trusted policy layer—not the planner, model, or Skill—to issue least-privilege,
  time/budget/subject/resource-bound capability grants.
- Define deny-by-default execution, sandbox, network/provider allowlists, budgets, cancellation,
  idempotency, approval/commit, audit, kill switches, and outcome-uncertain handling.
- Define supply-chain signing, provenance, SBOM/lockfile checks, lifecycle states, compatibility,
  revocation, migration, and rollback behavior.
- Bring Skill inputs, outputs, proposals, audits, grants, and provider snapshots into the future field
  inventory, visibility-aware export, immediate stop-use, purge, tombstone, and backup lifecycle.
- Freeze initial rollout to statically linked, code-owned, pure/local advisory Skills only. The
  current real-text pilot loads zero dynamic or externally supplied Skills.

### Non-goals

- No production contract, TypeScript source, database migration, API route, worker, package loader,
  sandbox, registry, token issuer, or UI is implemented by this change.
- No dynamic npm, marketplace, remote, prompt-defined, user-uploaded, or provider-hosted Skill is
  approved.
- No Skill may call a provider, network, database, queue, filesystem, secret store, or channel in the
  first implementation slice.
- No existing real-data, provider, health, RLS, deletion, key, consent, or release gate is closed.
- No current OpenSpec task is marked complete.

## Capabilities

### New Capabilities

- `skill-capability-runtime`: Versioned Skill registration, planning/authority separation,
  least-privilege capability grants, typed untrusted results, bounded execution, approval/commit,
  lifecycle, audit, supply-chain, and release requirements.

### Modified Capabilities

None. This architecture change does not activate or weaken an existing product/runtime capability.

## Impact

- Adds one proposed ADR and an implementation backlog/specification.
- Establishes future shared-contract, domain-policy, executor, persistence, and operations boundaries.
- Treats the future Skill host as a new trusted-computing boundary; Skill output remains untrusted,
  while any in-process Skill code is physically inside that boundary and needs exact composition
  evidence.
- Requires a later implementation change and security review before even a pure/local Skill runtime
  becomes runnable.
- Requires another threat-model and release change before any dynamic, external, effectful,
  network-capable, or provider-capable Skill can be considered.
- Leaves the local real-text pilot `preflight_only`, with no dynamic Skills and no permission to
  accept family data.
