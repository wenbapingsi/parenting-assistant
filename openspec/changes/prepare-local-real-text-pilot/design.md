## Context

The repository has an in-memory walkthrough, isolated persistent-synthetic acceptance paths, and a
retained local Docker stack. All three are synthetic-only. Several foundations exist, but important
real-data controls are absent or incomplete: household deletion has no complete immediate stop-use
composition plus purge lifecycle; application-wide RLS policies are not active under
least-privilege runtime roles;
retention durations and family consent are unapproved; backup/restore and whole-log disclosure scans
are incomplete; and provider/safety review is not complete.

The first safe step is therefore a control-plane slice, not a real-data runtime slice.

## Goals / Non-Goals

**Goals:**

- Freeze the target boundary so later work cannot silently expand people, input types, channels,
  providers, or high-risk features.
- Give operators a deterministic inventory of every release gate.
- Ensure no environment value, credential, or local Docker state can turn preparation into runtime
  authority.
- Keep the preflight implementation incapable of reading or writing the database, opening a
  listener, accessing the network, or writing files.
- Prove a minimum, isolated candidate-database RLS/ACL contract without making it discoverable by the
  default application migration runner or composing a family-data entrypoint.

**Non-Goals:**

- Implement or activate a family-data ingestion path.
- Treat unit tests or existing synthetic Docker evidence as a real-data approval.
- Resolve any gate from environment attestations.
- Complete physical deletion, restore, production-role isolation, provider approval, consent, or
  pediatric sign-off in this change.
- Activate `0010`/`0011`, create infrastructure roles, or treat a three-table database proof as the
  exact authenticated runtime, role-separated pool, repository, or composition.

## Decisions

### Decision: separate planning marker from every runnable profile

`PA_LOCAL_REAL_TEXT_PILOT` defaults to false. When true it makes static application readiness fail
with a fixed unreleased code, and schema validation rejects combining it with local demo, local
durable, persistent synthetic, or OpenAI synthetic-smoke profiles. It is intentionally not an
activation flag.

### Decision: code-owned manifest with no entrypoint

The manifest fixes the future target to one household, husband and wife, text only, and local
authenticated pull. Its current mode is `preflight_only`; it advertises no entrypoints and always
states that it is not runnable and accepts no family data. All external/high-risk capabilities are
false.

The first candidate topology is also fixed: one loopback-HTTPS `pilot-api` and PostgreSQL only, with
local deterministic replies retrieved through the authenticated pull surface. Redis, workers,
object storage and every network-egress path are excluded. This keeps asynchronous queue uncertainty
outside the first real-data trusted computing base; a later change that adds any of them must reopen
the threat model and release evidence.

### Decision: isolate the candidate database contract from the application schema

The candidate DDL lives in sibling directory `packages/db/pilot-migrations`, not the ordinary
`packages/db/migrations` path. The default API, worker, and retained-local runner therefore cannot
discover it, and the DDL does not enable the inactive application-wide `0010`/`0011` policies. The
contract contains exactly a household authority table, a two-member authority table, and encrypted
member-private request/reply turns.

An owner/migrator installs the contract only into an explicitly selected empty pilot boundary. The
runtime identity must be an externally bootstrapped direct `LOGIN` which owns no database, schema,
table, or function; belongs to no role; has no superuser, `BYPASSRLS`, inherited-role, create,
temporary-table, or replication authority; and has no explicit parameter ACL. Exact grants permit
only reads, column-level `UPDATE(id)` needed for non-mutating authority locks, and column-level turn
inserts. Command-specific policies make actual updates fail `WITH CHECK (false)`. All three tables
use `ENABLE` plus `FORCE ROW LEVEL SECURITY`. Six static contract tests pass. A repository live test
also passes 1/1 on Docker PostgreSQL 17: it creates a random independent database and uses direct
session authorization as the external non-owner role to prove three FORCE tables, eight policies
(six runtime plus two migrator-only provisioning INSERT policies), exact ACLs, no/wrong context
denial, household/spouse-private isolation, own insert/select and
`FOR SHARE`, forbidden `UPDATE`/`DELETE`/`TRUNCATE`, inactive-authority denial, and safe teardown.
That DDL test uses direct session authorization. A separate credentialed primitive live test uses
random direct-password migrator/runtime `LOGIN`s: migration coordinates and role/schema state are
verified on the same one-shot client before ledger SQL; runtime startup checks the exact fixed
relation/column/constraint/index/policy/helper/rule/ACL inventory; and each principal transaction
checks the same identity/path/context before destroying its physical connection. Wrong credentials,
roles, paths, non-empty/partial schemas and structural drift fail closed. Neither test authenticates a
product user or composes an application listener/repository.

`withPrincipalTransaction` sets transaction-local household/member context before callback SQL, but
the two values are caller-asserted and forgeable. It is context propagation only. Authentication
must derive them server-side. The fixed pilot repository now performs the required household then
self-member `FOR SHARE` sequence before any keyed fingerprint, PAF2 operation or turn SQL. It derives
the internal turn UUID from a principal-scoped PRF so the same host-minted request ID cannot collide
across spouses or households. No current application entrypoint, authenticator, provisioner or
composition consumes the repository or DDL.

The policy dependency direction is turns → households → members and turns → members. A member policy
must not query households and create recursive RLS. The current member self policy also means that
changing only a household to `deleting` hides household/turn rows but not the member's own metadata;
future deletion initiation must revoke members in the same stop-use transaction. This known gap
keeps deletion and isolation gates pending.

The down path is intentionally not a purge command. The live matrix proves that non-empty teardown
fails with SQLSTATE `55000` and atomically retains rows and FORCE flags. Only after explicit purge may
an empty teardown remove the contract; the separately managed migrator/runtime roles remain.

### Decision: fixed gates can close only through reviewed code

The evaluator returns one activation-marker check plus a fixed list of release gates. Every release
gate is hard-coded pending. Environment variables cannot supply approval IDs or mark a gate ready.
A later change must implement evidence verification, update tests and documentation, and receive a
separate release review before any status changes.

The provider-data-handling gate remains mandatory when the manifest selects zero providers. Closing
it will require an attestation of the exact zero-provider scope and evidence that the eventual
composition has no credential, provider adapter, prompt, network egress, or indirect provider path.

### Decision: preflight is computation and JSON output only

The command parses typed configuration and evaluates the fixed manifest. The preflight module has no
database, channel, testkit, HTTP, network, filesystem-write, or listener dependency. Other local-ops
commands are loaded dynamically, so selecting preflight does not load their database or network
capabilities. Exit code zero means only that the inventory was produced; the JSON remains not ready.

### Decision: immediate stop-use precedes asynchronous purge

A future deletion initiation must atomically make the household non-active and prevent normal access,
context assembly, work claiming, provider calls, and outbound dispatch before returning success.
Physical deletion and backup expiry may continue asynchronously, with non-sensitive progress and
auditable failure handling. A partial repository method or synthetic unit test cannot close either
gate without composition-wide negative evidence.

## Risks / Trade-offs

- An operator may misread a successful command exit as approval. The stable JSON fields, runbook, and
  tests explicitly separate command execution from readiness.
- The manifest can become stale as implementation evolves. Its exact shape and gate order are tested;
  expansion requires reviewed source changes.
- A boolean field named like a pilot could be mistaken for enablement. Its default, static readiness,
  profile-contamination checks, and preflight activation check all fail closed.
- An operator could manually point the isolated DDL at the wrong boundary. It requires explicit safe
  coordinates, a dedicated empty boundary, an externally prepared role, exact ownership/ACL checks,
  and transaction-bounded failure. The default runner cannot find it.
- Principal GUCs can look authoritative even though the login can assert custom settings. API and
  repository design must treat them only as propagated context and revalidate durable authority.
- Repository-level PAF2 and keyed fingerprints can be mistaken for key custody approval. The fixed
  repository proves its AAD/PRF/replay boundary, and the strict six-file reader proves only parsing,
  file metadata and buffer disposal. Neither provisions secrets, rotates keys, proves an isolated
  mount, completes field coverage or activates a composition.

## Migration Plan

There is no deployed family-data migration. The default migration runner sees no new migration. The
standalone pilot DDL is an owner-invoked preparation artifact for an explicitly empty isolated
boundary; its down path takes exclusive locks, temporarily removes owner FORCE behavior, refuses a
non-empty boundary with SQLSTATE `55000` inside the same transaction, and drops only an empty
three-table contract. It preserves the external role, database/schema, and migration ledger.

## Open Questions

- Approved retention, purge, backup-rotation, and export durations remain a family/privacy decision.
- The authenticated local pull surface and exact authentication/session mechanism remain unselected.
- Offline two-member provisioning, deployed migrator/runtime secret custody, authenticated principal
  derivation, isolated Docker database/volume and runnable startup wiring remain unimplemented. The
  repository authority-lock sequence and standalone startup identity/ACL primitive now exist only as
  uncomposed preparation code.
- The DDL proves only an empty schema boundary. The later composition must reject reuse of the current
  `parenting` database/volume. A one-shot runner must set both coordinate GUCs and the exact
  `search_path` on the same acquired migrator session before it creates/checks the ledger or takes its
  migration lock; a separate pooled `SET` followed by runner connection acquisition is unsafe.
- The deletion transaction must make household and both members non-active together; physical purge,
  backup expiry, and restore-without-reactivation remain separate work.
- The later release evidence format and reviewer identities remain to be specified.

## Superseded implementation note (2026-08-28)

The three-table, fake-proof/fake-request-ID, and safety-before-lock descriptions above record this
change's historical boundary. Current HEAD supersedes those implementation limits with the reviewed
four-business-table-plus-ledger catalog, 15 policies, split migrator/issuer/runtime credentials,
durable proof issue/redemption, concrete principal-bound HMAC request IDs, and authority-atomic local
reply policy. It does not supersede the fail-closed release decision: session/turn/provider exact
composition, secret bootstrap, HTTPS/Compose, deletion lifecycle, all 14 gates, and a runnable entry
remain absent.
