# Release gates

The default and production compositions remain suitable only for synthetic development. The
repository also contains a separately gated, supervised local real-text Alpha for one household,
two adults and one loopback-only machine. That Alpha may process explicitly admitted family data
and call only operator-configured providers under its own disclosure, consent, retention,
stop-use, provider-vault and `productionReady=false` boundaries; it is not a production release and
does not close any production-family gate below. Its current scope and operating requirements are
defined in the [local real-text Alpha runbook](runbooks/local-real-text-alpha.md).

Outside that Alpha, the sole planned external-provider exception is a separately protected,
manual, one-request OpenAI cloud-smoke campaign using one public synthetic fixture; its required
GitHub protection controls are not yet available, so the live exception is currently closed.

## Executable checks

- `npm run check` is the development/CI gate. It validates repository safety, formatting, architecture boundaries, types, lint, tests, build output, and the OpenSpec change.
- `npm run golden:report --workspace @parenting-assistant/safety` produces the privacy-minimized synthetic safety report without opening a release gate.
- `npm run release:check` is the production-family release gate. It intentionally fails while the pediatric golden dataset is marked `pending` or any safety expectation fails.
- `npm run smoke:openai` is not a local or ordinary CI gate. It may run only inside the protected
  `openai-synthetic-smoke` manual workflow after Environment review; invoking the script elsewhere
  does not create authorization or evidence.
- `npm run pilot:preflight` is a read-only inventory, not a release gate. Exit zero means the fixed
  JSON was produced; the result remains not ready, not runnable, and unable to accept family data.

Passing the development gate never authorizes real family data by itself. Real family data is
admitted only by the supervised local Alpha's separate runtime and human prerequisites; production
family data and production outbound messaging remain prohibited.

`npm run demo` is an explicitly enabled M0 synthetic, in-memory walkthrough bound to
`127.0.0.1`. It clears state on reset/restart and has no official WeChat, cloud provider,
PostgreSQL, Redis, object-storage, production-worker, or ordinary-health-answer capability. Passing
its manual scenarios is not evidence for the management center, P1 durability, task 5.8, or any
real-family release gate. Production readiness fails with `LOCAL_DEMO_FORBIDDEN_IN_PRODUCTION` if
the local-demo flag is enabled.

P1.3/P1.4 has a separate `PA_PERSISTENT_SYNTHETIC` acceptance composition for a fixed synthetic family.
It is development-only, requires literal-loopback PostgreSQL/Redis plus an isolated marker/canary
schema, starts independent loopback API/worker/sink processes, and rejects the M0 demo, production,
real providers, external credentials and all high-risk flags. Its live harness covers signed HTTP,
persist-before-ack, API/worker `SIGKILL` and restart, duplicate suppression, accepted-without-ack
`send_uncertain` with no restart resend, body-free durable rejection aggregates, and a bounded
child-log disclosure scan. Its API-only ACK scenario starts no worker, runs 5 warmups plus 25
sequential unique callbacks, and applies nearest-rank p95 < 1000 ms to the complete 202 response while
all outboxes remain pending and the sink remains at zero. API webhook/readiness probes PostgreSQL and
field protection, not Redis; Redis remains a worker-side coordination dependency. The complete local
Docker PostgreSQL/Redis gate passed on 2026-08-24 with 81 test files, 854 tests and 0 skips, including
all four scenarios in this live file; a corresponding recorded CI run is still missing. See the
[P1.3/P1.4 acceptance runbook](runbooks/persistent-synthetic-http-restart.md). This
mode is not a production composition and is mutually exclusive with `npm run demo`. The ACK assertion
is a focused conformance regression, not the complete performance report required by task 15.4.

P1.5 adds a separate `PA_LOCAL_DURABLE` retained development stack. It uses only the fixed synthetic
family, forward checksummed migrations, an exact idempotent seed, long-running API/worker, a
digest-only Mock channel, and an internal Compose network. A credential-free fixed TCP gateway is
the only container with an ingress network and binds the five published ports to loopback.
The stack has reached healthy state on the current Docker host, and its fixed local smoke plus an
API/worker restart followed by another smoke passed. This is local synthetic evidence only: the new
`local-durable-compose` CI job still has no recorded first-green/0-skip result, so task 2.10 stays
open. Even a passing job would prove only a repeatable synthetic local stack; it would not approve
real data, production roles, an official channel, or a cloud deployment. See the
[local durable runbook](runbooks/local-durable-development.md).

The first production-hardening foundation now includes a strict `PAF2` field-protection keyring and
production static configuration gate. New envelopes carry an authenticated key ID, decryption
selects exactly that key, legacy `PAF1` reads require one explicitly designated key, and the
fingerprint key is kept separately stable. Production readiness now requires
`FIELD_ENCRYPTION_KEYRING` and rejects both legacy-single-key-only and ambiguous dual configuration.
The database package also has a household-scoped transaction boundary that establishes
transaction-local `app.household_id` before caller SQL, plus a fail-closed baseline preflight for a
declared runtime duty. Expand migration `0010` validates two historical message/member foreign keys
and installs 30 fixed-duty policies over 22 tenant and three service/global tables. It intentionally
does not enable or force row security, create roles, or grant privileges. These are implementation
prerequisites, not proof that production key custody, active RLS, database roles, or grants exist.

The next synthetic-only checkpoint adds migration `0011`, a durable generation repository, an
ID-only generation queue contract, and an uncomposed scheduler/handler. Requests and successful
responses are context-bound ciphertext; a payload-free source manifest and allowlisted attempt
metadata are durable. Scheduling plus outbox creation and reply plus consumer receipt/finalization
are atomic PostgreSQL operations, while the provider call occurs outside a database transaction.
Leases, attempt budgets, and fixed error codes fence retries. An expired `calling` state becomes
`call_uncertain` and receives the fixed fallback; it is never blindly called again. The three new RLS
policies are inactive like those in `0010`: no role, grant, `ENABLE`, or `FORCE` is added.

The candidate OpenAI Responses adapter is pinned in code to
`gpt-5.4-mini-2026-03-17` under the synthetic-only policy. It sends `store: false`, uses no tools or
streaming, requires a strict JSON-schema response, bounds request/response sizes, and supports
cancellation and a deadline. Both scheduling and execution accept exactly one code-reviewed public
synthetic fixture, not arbitrary text; the worker then parses `AdvisoryGenerationOutput`, reruns local
`evaluateSafety` with `healthAnswersEnabled: false`, and applies the post-generation validator before
committing output. `openai-default` and `provider_default` are code-owned attestations only; they do
not establish endpoint location, data residency, retention approval, or sensitive-data approval.

This durable-generation checkpoint has no API/worker entrypoint or default composition. Configuration
static readiness keeps OpenAI model readiness false in development and production, so filling an
environment variable cannot activate the adapter. It rejects family-sensitive data and cannot be
enabled for arbitrary text. Passing its injected provider, SQL, worker, or migration tests does not
complete tasks 7.2, 7.7, 14.1, or 14.3 and does not change any existing 14.x task state.

## Local real-text pilot preflight gate

The future target is frozen to one household, the husband and wife, text only, and a future local
authenticated pull surface. The current manifest publishes no entrypoint and explicitly disables
official channels, external outbound, generation, voice/ASR, OCR, web retrieval, proactive messages,
and ordinary health answers.

`PA_LOCAL_REAL_TEXT_PILOT` is a planning marker, not activation. It defaults false; setting it true
makes normal application readiness fail with `LOCAL_REAL_TEXT_PILOT_NOT_RELEASED` and cannot be
combined with any runnable synthetic profile. The preflight result remains
`ready: false`, `runnable: false`, and `acceptsFamilyData: false` under every configuration.

The fixed release gates are `field_inventory`, `retention_approval`, `deletion_stop_use`,
`physical_purge`, `backup_restore`, `active_rls_roles`, `keyring_secret_files`,
`negative_isolation`, `full_log_scan`, `provider_data_handling`, `family_consent`,
`pediatric_safety_review`, `zero_egress_composition`, and `pilot_release_review`. All remain pending.
In particular, selecting zero providers does not waive `provider_data_handling`; the later exact
composition needs a reviewed zero-provider scope attestation and proof of no indirect egress path.

An isolated candidate-database checkpoint lives in `packages/db/pilot-migrations`, outside the
default application migration directory. The ordinary migration runner cannot discover it. Its
owner-installed contract now fixes six business tables—households, members, login proofs, encrypted
member-private turns, immutable minimal deletion receipts, and immutable minimal purge receipts—plus
the migration ledger. The exact ordered standalone history is `0001_local_pilot_rls_contract`,
`0002_local_pilot_deletion_stop_use`, then `0003_local_pilot_purge_restore`; all six relations use
`ENABLE` plus `FORCE` RLS, and exact startup attestation fixes 35 policies and nine routines. The DDL neither activates the
inactive application-wide `0010`/`0011` policies nor grants ordinary API/worker roles.

Four role-separated direct credentials are externally bootstrapped. The migrator owns/installs the
boundary; non-owner issuer/runtime/maintenance roles have no memberships or escalation attributes. Issuer can
only execute the owner-controlled issue function. Runtime can execute the consume and stop-use
functions plus the previously reviewed authority/turn surface; it has neither proof- nor
receipt-table DML authority. Both proof
functions fix `search_path=pg_catalog`, require the exact `session_user`, lock household then active
exact member/version, and use PostgreSQL `statement_timestamp()` for authoritative issuance/
consumption time. Proof rows contain only a keyed JTI fingerprint and public claims; bearer, raw JTI,
signature, key, and body are forbidden.

The fourth maintenance login is recovery-only: it has database/schema access plus exact purge-routine
execution and no table DML. The implemented fixed-synthetic source slice adds authenticated external
watermarks with private five-root binding context, crash-safe same-receipt replay, strict AEAD archive
publication/verification, and a network-none/no-listener recovery-image boundary. Filesystem-level
cold-backup and quarantine-restore cores are present, but the recovery bridge remains intentionally
fail-closed. The supported Docker runner, real socket/volume-bound replay and promotion, archive
expiry tied to exact restore evidence, and the full destructive E2E remain incomplete; none of these
source components closes a real-data release gate.

`withPrincipalTransaction` is only a transaction-local propagation primitive for caller-supplied
household/member settings. The settings are forgeable and do not authenticate or authorize a
principal. One-shot migrator/issuer/runtime primitives attest the exact catalog, identity, path, ACL,
and connection lifecycle. The PostgreSQL 17 live matrix passes 20/20 across seven files with zero
skips, covering structural drift, cross-member RLS, idempotent install/downgrade/reinstall, exact
`1/2/0` bootstrap, authority-locked PAF2 turns, proof ACL/binding/time negatives, concurrent
one-winner redemption, deletion lock-order/replay/conflict, post-restart denial, fail-closed teardown,
and an exact synthetic route-to-PG file. The
preparation-only exact seven-file reader adds a byte-distinct request-ID key to the prior DB/PAF2/
proof/session/TLS inventory, uses an active private brand, and disposes its source before the first
asynchronous database operation. Config package tests pass 59/59.

The concrete `palp1` HMAC codec registers a bearer's public record before release, and the exact
DB-backed proof consumer verifies all canonical bindings before atomic PostgreSQL redemption. The
concrete HMAC request-ID deriver binds household/member plus the 32-byte Idempotency-Key and now has
HTTP husband/wife same-key separation evidence. The private-turn repository invokes the code-owned,
health-disabled local reply policy only after household→member authority locks, and persists its
encrypted result in that transaction. Every login/submit/pull has one fixed 10-second deadline and
also cancels on request abort or response close; proof cancellation during connect/query/COMMIT
destroys the one-shot physical connection. The exact root additionally brands the session codec,
reply policy and field protector, admits only one sealed runtime DB bundle for both proof and turns,
and binds canonical URL username/host/explicit-port/database plus fixed `ssl:false` pool/session
settings before direct role/catalog startup attestation. The runtime exposes no structural connect,
transaction, migration or generic query capability. At that exact-unlistened checkpoint,
`pilot-api` passed 46 tests with one expected PG-live skip when no live URL was present; the live
file passed 2/2 when explicitly enabled. The later synthetic-shell count is recorded below.

The exact-unlistened checkpoint itself remains an injected route factory: Fastify creates one
internal unbound server object for controlled `inject()` tests and opens only the attested
PostgreSQL client connection. Its former no-listener limit is now superseded only by a separate
`local-pilot-synthetic-https-v1` shell. That parameterless root fixes the loopback audience,
container listener, database/schema/role coordinates, two synthetic principals and one reviewed
public fixture in code. It constructs TLS 1.3 only, enforces exact SAN/Host/Origin/Fetch Metadata/
session/CSRF/idempotency/no-store boundaries, rejects non-fixture parsed bodies before business
capabilities, and refuses contaminated stored request/reply plaintext before response.

The fixed HTTPS surface now also exposes
`POST /pilot/v1/household/deletion-requests`. PostgreSQL derives authority from the authenticated
principal and exact spouse relationship and permits only the husband. One commit advances the
household from `active/0` to `deleting/1`, revokes both members, and stores an immutable body-free
minimal receipt. That fence denies unused proofs, old sessions, and prior turn reads/writes. The same
principal-bound request ID durably replays the receipt after API restart; another request ID
conflicts. The network-none offline marker pins exact ordered `0001` + `0002` + `0003` filenames
and checksums, so an older initialized volume is rejected rather than adopted.

The synthetic shell has its own exact three-service/three-network Compose candidate. PostgreSQL is
attached only to `data`; `pilot-api` is attached only to `data+app` and publishes no host port; the
secret-free `pilot-ingress` is attached only to `app+frontend` and is the sole service publishing
`127.0.0.1:3443`. The target Docker 29.7.2 secret-mount contract is exact root `0:0/0755` plus seven app
`10001:10001/0400`, `nlink=1`, readable, read-only bind files. It is explicitly daemon-specific, not
portable Docker-secret evidence. Bootstrap takes a stable seven-file snapshot into app-owned tmpfs
and clears those copies before listen; source binds remain readable until container destruction and
native TLS/JavaScript DSN are not claimed to be in-place zeroizable. Fixed HBA admits only runtime
from the API address; issuer/migrator credentials are absent, and the image excludes provider/
channel/worker/queue/Redis/OCR/cloud SDK, test/live artifacts and `pg-cloudflare`.

Local focused evidence is config 68/68, `pilot-api` 55 passed plus one expected PG-live skip, real
loopback TLS, target-daemon secret-mount audit, independent runtime/ingress image-policy proofs, and
infra static contracts passing 26/26. The runtime inventory remains 74 external transitive packages,
5 direct dependencies, 5 internal workspaces and 1,960 regular files; the full `/workspace` scan
reports `artifactPaths=0`, `nonruntimeSuffixes=0`, `childProcessArtifactPaths=0` and
`childProcessAny=0`. The dedicated ingress image is separately attested as a secret-free fixed relay.

On 2026-08-31, before the deletion enhancement, a fresh full synthetic E2E completed bootstrap, TLS 1.3/auth replay,
HTTPS→PostgreSQL, RLS/ciphertext, network-boundary checks, image/container/database/log disclosure
scans, and exact cleanup. It printed `LOCAL_PILOT_E2E_OK` and removed its three containers, three
networks, synthetic volume, and bundle. On Docker Desktop, publishing `127.0.0.1:3443` prevents LAN
exposure but does not prevent another same-host bridge container from reaching that port through the
host gateway. Such traffic reaches only the secret-free ingress and remains subject to TLS 1.3 and
the fixed authentication/admission boundary (unauthenticated requests return fixed 401); the API's
internal addresses and PostgreSQL remain directly unreachable from that foreign bridge.

On 2026-09-01, the enhanced harness completed its own fresh Docker run and printed
`LOCAL_PILOT_E2E_OK`. It made deletion the final business action, restarted only the exact API
container, replayed the same durable receipt ID after replacement, rejected old session/proof/turn
authority, scanned database/log/container artifacts and receipt canaries, and removed the fixed
three containers, three networks, synthetic volume, bundle, and dedicated temporary directory. This
still remains a fixed-public-fixture synthetic checkpoint; it closes neither `active_rls_roles`,
`negative_isolation`, `deletion_stop_use`, physical purge, backup/restore, consent, export, nor any
other real-data gate. All 14 remain pending, and preflight continues to report `ready: false`,
`runnable: false`, and `acceptsFamilyData: false`.

The command parses configuration and prints a disclosure-safe fixed inventory only. It opens no
listener, database, channel, network, or filesystem-write capability. The retained local Docker stack
remains synthetic-only. No gate may become green from an environment value; any closure requires
reviewed implementation, bound evidence, and a later OpenSpec release change. See the
[preflight runbook](runbooks/real-data-pilot-preflight.md).

## OpenAI fixed-synthetic cloud-smoke gate

The repository now defines a separate test-only provider-conformance profile with no database,
Redis, API, default worker, channel, object store, or user-input port. It can send only the one
code-reviewed public fixture to the fixed Responses endpoint and snapshot. The response must satisfy
strict structured output, then pass local `evaluateSafety` with ordinary health answers disabled and
the post-generation validator; the answer body is not logged or retained as evidence.

The live gate is currently externally blocked. A 2026-08-25 read-only GitHub audit found the
repository private, no `openai-synthetic-smoke` Environment (404), and no usable `main` branch
protection because the protection API returns 403 under the current plan. The repository must remain
private; making it public is prohibited as a workaround. Before any secret or dispatch is allowed,
the owner must move the private-repository Environment path to a GitHub Enterprise Cloud organization,
protect `main`, create the Environment with required reviewer, disallow self-review, restrict it to
protected branches only, and retain dated read-only evidence. A Pro/Team upgrade alone is not evidence
that private required-reviewer/prevent-self-review protections exist. Alternatively, a separate
external auditable approval mechanism must first be designed, implemented, and reviewed to bind the
same campaign coordinates before network access; the current workflow has no such alternative. The
workflow's protected-ref condition keeps the current code fail-closed.

Every `workflow_dispatch` that receives a protected `openai-synthetic-smoke` GitHub Environment
approval is a new one-call campaign. Its authority is bound to the protected-main commit,
`GITHUB_RUN_ID`, `GITHUB_RUN_ATTEMPT=1`, and a reviewed kill epoch. Actions rerun attempts are rejected
before fetch. A failure, timeout, cancellation, or uncertain outcome consumes that campaign's
possible call and cannot be retried in place; another call requires a new dispatch and a new human
approval, and is explicitly a new campaign rather than cross-run at-most-once recovery.

Accepted evidence must contain commit/run/attempt/kill epoch, fixture ID/provenance/review date and
SHA-256, serialized request-body digest/byte count and full request-contract SHA-256, one request/one
network call/zero skips, exact model/policy/price-book identifiers, token/cost/latency metrics, a
hashed upstream request ID, strict-output and local-safety success, the Environment review record,
project-control attestation, and a disclosure scan. It must not contain a credential, Authorization
header, fixture/instructions/answer text, raw request/response JSON, unhashed upstream ID,
family/channel identifiers, or free-text provider errors. The dedicated secret is scoped to the
final live step; normal checkout/install/build/check steps and ordinary PR/push CI remain secret-free.

The first accepted live campaign is not merely pending: it is forbidden until those external
controls are established and verified. Profile/workflow code, injected-fetch tests, a green run with
`skipped > 0`, a local command, or a GitHub rerun is not live evidence. Even a future passing campaign
proves only one fixed-synthetic provider contract. It does not validate `0011` durability, fallback
provider behavior, provider region/retention approval, production composition, active RLS, official
WeChat, pediatric sign-off, or any real-family release gate. It closes no new OpenSpec task. See the
[cloud-smoke runbook](runbooks/openai-synthetic-cloud-smoke.md).

## Hard blockers for production or unsupervised real-family use

These blockers govern the default/production composition and any use outside the exact supervised
local Alpha boundary. They do not retroactively prohibit the separately documented loopback Alpha,
and passing Alpha checks does not satisfy them.

- Official WeChat account capabilities and adapter are verified with dated evidence.
- Every external provider used with sensitive data has an approved region and retention configuration.
- The family approves retention, export, deletion, and backup durations.
- A qualified pediatric reviewer owns the safety policy and golden set; every emergency and medication-prohibition case passes.
- Negative authorization, private-member isolation, webhook replay, idempotency, deletion, log scanning, backup/restore, and signed-object access tests pass.

The P1 repositories, deterministic processor, authorized mock sender, onboarding dispatcher, `0008` service recovery indexes, `0009` service-only webhook rejection aggregates, `0011` synthetic durable-generation boundary, audited queue repair, cancellable PostgreSQL transaction, bounded delivery finalization, P1.3/P1.4 acceptance composition, and P1.5 retained local stack do not close these blockers. Before production composition is allowed, the project also needs:

- recorded CI evidence for the new P1.3/P1.4 HTTP webhook/whole API-worker restart, durable rejection aggregate and API-only ACK p95 scenarios; the local 2026-08-24 full gate passed 854/854 with 0 skips, while PR #4 [run 31995209811](https://github.com/wenbapingsi/parenting-assistant/actions/runs/31995209811) predates this larger live file;
- CI log redaction for service endpoints and expected database failures: P1.3's scoped child-process scan passed in the local live gate but does not cover the whole pipeline. Run 31995209811 contains runner-local Redis/PostgreSQL endpoint fragments and PostgreSQL `ERROR/DETAIL/STATEMENT` diagnostics with synthetic UUIDs/fixed test hashes. No message body or real external user ID was found, but this is not a passed log-scanning gate and is not evidence of a real-secret leak;
- separate network-partition, production-role, backup/restore, and operational-alert evidence;
- a reviewed default production composition; the implemented deterministic processor and independent sender are available only as explicit components while the default worker remains fail-closed;
- either a GitHub Enterprise Cloud organization path for the private repository with protected
  `main` and a protected `openai-synthetic-smoke` Environment, plus dated evidence for required
  reviewer, disabled self-review and protected-branch-only deployment, or a separately designed,
  implemented and reviewed external auditable approval mechanism; Pro/Team alone is insufficient
  evidence, and publishing the repository is not an allowed workaround;
- the first accepted protected OpenAI fixed-synthetic cloud-smoke campaign, followed separately by an
  approved field-level disclosure inventory, endpoint/data-residency and retention evidence,
  production credential custody, cost/usage limits, upstream cancellation handling, and default
  composition; the isolated one-call profile and code-owned snapshot/attestation do not satisfy those
  family-data or production gates;
- an approved official-channel status lookup or explicit non-delivery repair path for `send_uncertain`; the current [async recovery runbook](runbooks/async-recovery-and-uncertain-delivery.md) deliberately permits only preserving unknown state and forbids blind retry or direct database edits;
- Promotion of the isolated six-business-table `ENABLE` + `FORCE` pilot contract and fixed-synthetic
  route into a real-data candidate: externally managed migrator/issuer/runtime bootstrap and tmpfs
  secrets, code-owned deployment coordinates, HTTPS/Compose/dedicated-volume/zero-egress evidence,
  composition-wide deletion enforcement, physical purge/backup/restore, and end-to-end
  cross-household/cross-member negatives. The exact synthetic route and immutable receipt prove only
  a narrow local checkpoint, not deployed custody or an application-wide
  gate; inactive `0010`/`0011` policies and transaction-local principal GUCs do not satisfy it;
- managed KMS/secret custody, audited re-encryption and old-key removal, a coordinated fingerprint
  migration, and complete field coverage including critical health data. The implemented PAF2 keyring
  and production configuration gate do not provide those operations or approvals;
- a reviewed migration path for non-empty databases, because governance migration `0003` and durable-delivery migration `0007` are bootstrap/empty-boundary only.

## Default/production-off capabilities

The list below describes the default and production compositions. A capability available in the
separately gated local Alpha remains confined to that Alpha and does not change these defaults.

- Real WeChat outbound messaging
- Model generation for arbitrary input or any real family data
- Health answers beyond deterministic triage and boundary text
- Proactive messages and reminders
- Voice/ASR
- OCR
- Authoritative web retrieval

No developer may bypass a failed gate by changing an environment default or using an unofficial channel.
