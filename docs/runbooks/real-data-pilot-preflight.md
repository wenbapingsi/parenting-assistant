# Local real-text pilot preflight

Status: preparation only — no real family data is permitted.

This runbook inventories work for a future one-household local pilot. It does not start an
application, open a listener, connect to Docker/PostgreSQL, inspect stored data, contact a provider,
or authorize real data. The existing local Docker stack remains synthetic-only.

## Frozen target boundary

- One household and exactly two initial members: husband (`system_admin`, `co_guardian`) and wife
  (`family_steward`, `co_guardian`).
- Text input only through a future local authenticated pull surface.
- Candidate topology is exactly a loopback-HTTPS `pilot-api` plus PostgreSQL. Redis, workers, object
  storage and network egress are outside the first pilot's trusted computing base.
- Replies are local deterministic pull results; the candidate cannot enqueue a job or call a model
  or channel.
- No official channel, external outbound, model generation, voice/ASR, OCR, web retrieval, proactive
  messages, or ordinary health answers.
- No executable Skill runtime capability (`0`); the separate Skill architecture ADR is future
  design only and is not composed into this pilot.
- The real-data mode remains `preflight_only`: its manifest has no runnable entrypoint and does not
  accept family data. A separate fixed-fixture synthetic HTTPS entrypoint described below is not an
  activation path for this profile.

## Synthetic-only HTTPS candidate

The repository now contains a separate `local-pilot-synthetic-https-v1` deployment candidate. It is
not the real-text pilot and accepts no operator-selected text. Audience, listener, database/schema/
role coordinates, one reviewed public corpus, one fixed local reply, and two synthetic principals
are code-owned. Any other parsed body is rejected before session authentication, request-ID
derivation, reply policy, field protection, or PostgreSQL access. Fastify necessarily receives and
parses bounded request bytes before that semantic check; rejected text is not persisted or admitted
to business capabilities, but the process must not be described as never receiving the bytes.

The parameterless service constructs a TLS 1.3-only Fastify host, validates the sole loopback IP SAN,
server-auth usage, key/signature strength and certificate lifetime, and retains exact Host/Origin/
Fetch Metadata, `__Host-` cookie, CSRF, idempotency and no-store controls. Auth accepts only the fixed
synthetic husband/wife principals. Stored request/reply plaintext is checked against the fixed pair
before a POST replay or GET can return it. `forceCloseConnections` plus an 8-second application
shutdown deadline leaves reserve inside the 15-second API container grace period.

The same fixed-synthetic host now exposes
`POST /pilot/v1/household/deletion-requests`. The database, not a caller-supplied role field, is the
authority for the husband-only decision. One successful transaction records an immutable body-free
minimal receipt, changes the household to `deleting` with `stop_use_epoch=1`, and revokes both spouse
members. That authority fence rejects unused login proofs and old sessions and makes prior turn
reads/writes unavailable. The same principal-bound request ID durably replays the committed receipt,
including after an API restart; a conflicting ID fails closed.

The standalone Compose candidate has exactly three services and three networks. PostgreSQL is
attached only to the internal `data` network. `pilot-api` is attached only to `data+app`, has the
external preinitialized volume through PostgreSQL and fixed HBA/runtime role, and publishes no host
port. The dedicated secret-free `pilot-ingress` is attached only to `app+frontend`; it is the sole
service publishing `127.0.0.1:3443`. No service adds provider/channel/queue/worker/outbox/model/Skill
capability. The only supported launcher is `scripts/local-pilot.mjs`; raw Compose cannot attest
external-volume labels and is not accepted as operational evidence. The minimal Node 24 runtime image
contains production JavaScript and the exact dependency closure only; its image proof rejects
tests/live harnesses, provider/channel/worker/queue packages, Redis/BullMQ/OCR/cloud SDK and
`pg-cloudflare`. A separate exact policy proves the ingress image contains only its fixed relay
closure and no runtime secrets.

Secret delivery is fixed to the behavior actually measured on the target Docker 29.7.2 daemon; it
is not claimed to be portable Docker-secret behavior. `/run/secrets` must be exact root `0:0/0755`.
Each of the seven secret bind mounts must be app `10001:10001/0400`, `nlink=1`, readable and reported
by Docker as `Type=bind`, `RW=false`. Bootstrap snapshots all seven files before reading, rechecks
each open inode/metadata across the whole batch, creates exclusive no-follow app-owned copies in
`/run/parenting-pilot/secrets`, and removes those tmpfs copies before listen. The Docker source mounts
remain readable until container destruction; native TLS material and JavaScript DSN are not claimed
to be in-place zeroizable or atomically rotatable.

Completed local evidence remains narrower than a released real-data stack: the baseline shell
previously passed config 68/68, `pilot-api` 55 plus one expected PG-live skip, real loopback TLS
tests, target-daemon secret-mount audit, independent runtime/ingress image policies, and
`check:local-pilot` 26/26. On 2026-08-31, before the deletion enhancement, a fresh daemon E2E created a
new external synthetic volume and private bundle, exercised HTTPS→PostgreSQL, network,
ciphertext/RLS, container topology and disclosure scans, printed `LOCAL_PILOT_E2E_OK`, and removed
the resources it created. On 2026-09-01, the deletion-enhanced harness itself completed another fresh
Docker run and printed `LOCAL_PILOT_E2E_OK`: deletion was the final business-state transition, the
exact API container restarted, the same request ID durably replayed the unchanged receipt, post-stop-
use proof/session/turn negatives and receipt canaries passed, and exact stack/volume/bundle cleanup
completed. This is only a fixed-public-fixture synthetic checkpoint. All 14 real-data gates remain
`pending`, and preflight remains `ready/runnable/acceptsFamilyData=false/false/false`.

The loopback publication has a narrower meaning on Docker Desktop than a host-only trust boundary:
`127.0.0.1:3443` is not exposed to the LAN, but another container on a same-host bridge can reach it
through the host gateway. That path terminates only at the secret-free ingress and must still pass TLS
1.3 plus the fixed authentication/admission boundary; unauthenticated requests receive the fixed 401.
The API's internal `app`/`data` addresses and PostgreSQL remain unreachable from that foreign bridge.

The safe standalone checks are explicit and synthetic-only:

```sh
npm run pilot:synthetic:policy
npm run check:local-pilot
PA_LOCAL_PILOT_SYNTHETIC_ACK=SYNTHETIC_ONLY npm run pilot:synthetic:secret-mount-audit
PA_LOCAL_PILOT_SYNTHETIC_ACK=SYNTHETIC_ONLY npm run pilot:synthetic:image-proof
```

`pilot:synthetic:up` remains non-provisioning and must never be used as an initialization shortcut.
The supported `bootstrap` command is the only creator: before issuing short-lived proofs it builds
and audits the runtime image, then runs a separate network-none initializer, creates one fresh
external volume, and atomically publishes an exact private bundle. It refuses every pre-existing
fixed resource or target and never adopts one. The target's existing parent must be canonical,
owned by the effective user/group and mode `0700`; the harness removes only its recorded bundle root,
never that parent. The publication lock excludes a second supported bootstrap. A malicious process
running as the same UID, or an actor controlling Docker, is outside this local threat model.

The one-command E2E is deliberately destructive but synthetic-only. It refuses pre-existing fixed
pilot resources, builds and proves both images before proof issuance, exercises TLS 1.3 and rejects
TLS 1.2, consumes and replays both spouse proofs, verifies fixed-fixture idempotency and cross-spouse
404/RLS, checks PAF2 ciphertext and runtime role/catalog state, invokes the synthetic deletion route,
restarts exactly the API container, and checks durable same-ID receipt replay plus rejection of unused
proofs, old sessions and old turn access. It also treats deletion receipt fields as disclosure
canaries, proves same-host bridge access stops at the authenticated ingress while direct
API/PostgreSQL access remains denied, scans logs/config/inspect output, then attests `down` and
removes only the nonce/receipt-bound volume and bundle it recorded. A first proof-consumption failure
is never retried. On 2026-09-01, this exact deletion-enhanced harness completed a fresh Docker run and
printed `LOCAL_PILOT_E2E_OK`; that synthetic result does not authorize family data or close a
real-data gate.

Use a fresh private parent and absent child target. On macOS, do not create the parent directly under
`/private/tmp`: a new directory there can inherit `gid=wheel` instead of the process's effective GID,
so the fail-closed target check correctly reports `TARGET_INVALID`. Create it under the current
user's private `TMPDIR`, canonicalize it with `realpath`, and set mode `0700`. The explicit checks
below confirm an absolute/canonical real path, effective UID/GID ownership, mode `0700`, no parent
symlink, and an absent child bundle. A first invalid target remains a pre-resource failure; this
preparation does not relax the safety check. The E2E leaves the parent in place so the operator can
inspect it; remove that empty parent separately only after verifying the result:

```sh
set -eu
pilot_tmp_root="${TMPDIR:?TMPDIR must name the current user's private temp directory}"
pilot_parent="$(mktemp -d "${pilot_tmp_root%/}/parenting-pilot-e2e.XXXXXX")"
pilot_parent="$(realpath "$pilot_parent")"
chmod 0700 "$pilot_parent"
test "${pilot_parent#/}" != "$pilot_parent"
test "$pilot_parent" = "$(realpath "$pilot_parent")"
test -d "$pilot_parent" && test ! -L "$pilot_parent"
test "$(stat -f '%u' "$pilot_parent")" = "$(id -u)"
test "$(stat -f '%g' "$pilot_parent")" = "$(id -g)"
test "$(stat -f '%Lp' "$pilot_parent")" = "700"
test ! -e "$pilot_parent/bundle" && test ! -L "$pilot_parent/bundle"
export PA_LOCAL_PILOT_SYNTHETIC_ACK=SYNTHETIC_ONLY
export PA_LOCAL_PILOT_BOOTSTRAP_ACK=CREATE_FRESH_SYNTHETIC_PILOT
export PA_LOCAL_PILOT_E2E_ACK=CREATE_RUN_AND_DESTROY_SYNTHETIC_PILOT
export PA_LOCAL_PILOT_BUNDLE_TARGET="$pilot_parent/bundle"
export PA_LOCAL_REAL_TEXT_PILOT=false
npm run pilot:synthetic:e2e
test -d "$pilot_parent" && test -z "$(find "$pilot_parent" -mindepth 1 -maxdepth 1 -print -quit)"
```

Success is exactly `LOCAL_PILOT_E2E_OK` from the E2E process. Failure or cleanup mismatch is
fail-closed and may intentionally leave evidence for manual review; do not force-delete an
unattested fixed resource. Raw Compose remains unsupported.

## Run the inventory

Keep `PA_LOCAL_REAL_TEXT_PILOT=false`, then run:

```sh
npm run pilot:preflight
```

The command builds the repository and prints one JSON line. A successful command exits zero, but the
expected payload still includes:

```json
{
  "operation": "pilot-preflight",
  "profile": "local-real-text-pilot-v1",
  "ready": false,
  "runnable": false,
  "acceptsFamilyData": false,
  "code": "LOCAL_REAL_TEXT_PILOT_GATES_INCOMPLETE"
}
```

Exit zero means only that the inventory was generated. It is not a pilot approval. Setting
`PA_LOCAL_REAL_TEXT_PILOT=true` makes normal application readiness fail with
`LOCAL_REAL_TEXT_PILOT_NOT_RELEASED`; it still cannot start a pilot.

## Fixed release gates

| Gate ID                   | Current state | Evidence required before a later release review                                                                                      |
| ------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `field_inventory`         | pending       | Field-by-field collection, storage, logs, backup, export, and disclosure inventory for the exact text flow                           |
| `retention_approval`      | pending       | Dated family/privacy approval replacing applicable retention, purge, backup, and export TBDs                                         |
| `deletion_stop_use`       | pending       | Composition-wide proof that deletion atomically blocks sessions, reads, context, claims, provider calls, and outbound before success |
| `physical_purge`          | pending       | Bounded active-store purge and backup-expiry workflow with failure recovery and non-sensitive progress                               |
| `backup_restore`          | pending       | Restore drill proving deleted/revoked state and outbound remain disabled                                                             |
| `active_rls_roles`        | pending       | Bind the isolated contract/repository/provisioner to exact deployed role bootstrap, durable authentication and runtime composition   |
| `keyring_secret_files`    | pending       | Bind the strict seven-file reader to reviewed secret provisioning/custody, lifecycle and complete field-coverage evidence            |
| `negative_isolation`      | pending       | Extend the five-table database negatives through the exact authenticated API, runtime pool, deletion state and candidate composition |
| `full_log_scan`           | pending       | Whole process/container/CI artifact scan using representative sensitive canaries without retaining them                              |
| `provider_data_handling`  | pending       | Exact zero-provider scope attestation and proof of no direct/indirect adapter, credential, prompt, or egress path                    |
| `family_consent`          | pending       | Dated husband-and-wife consent for the exact scope, retention, deletion, backup, and emergency limitations                           |
| `pediatric_safety_review` | pending       | Qualified review/sign-off; ordinary health answers remain disabled regardless                                                        |
| `zero_egress_composition` | pending       | Network-deny evidence for the exact Docker composition, not merely absence of configured credentials                                 |
| `pilot_release_review`    | pending       | Independent review of all bound evidence and a later OpenSpec release change                                                         |

`provider_data_handling` is mandatory even with zero providers. “No provider configured” does not
prove that an imported adapter, fallback, telemetry exporter, DNS path, or accidental egress is
absent.

## Isolated pilot database checkpoint

The earlier generic enforcement checkpoint proves the PostgreSQL mechanism on one canonical
direct-tenant table. The candidate-specific contract under `packages/db/pilot-migrations` is now
exactly six business relations: `local_pilot_households`, `local_pilot_members`,
`local_pilot_login_proofs`, `local_pilot_turns`, `local_pilot_deletion_requests`, and
`local_pilot_purge_receipts`, plus the migration ledger. Its exact ordered history is
`0001_local_pilot_rls_contract`, `0002_local_pilot_deletion_stop_use`, then
`0003_local_pilot_purge_restore`. This directory is a
sibling of ordinary `packages/db/migrations`, so the default API/worker/local-durable migration
runner does not discover or execute it. It does not enable the inactive `0010`/`0011`
application-wide policies.

The boundary uses four externally bootstrapped, role-separated direct `LOGIN` credentials. The
migrator owns and installs the exact database/schema/routines; issuer, runtime, and maintenance are non-owner
roles with no memberships, superuser, `BYPASSRLS`, create, replication, inherited-role, temporary
table, ownership, role settings, or explicit `pg_parameter_acl` authority. All six business tables use
`ENABLE` plus `FORCE RLS`; exact attestation fixes 35 policies and nine routines. The issuer has no table ACL
and can execute only the issue function. Runtime has no proof/receipt-table ACL and can execute only
the consume and household stop-use functions, while otherwise retaining the reviewed
household/member reads, non-mutating authority locks, encrypted turn insert, and own-turn read
surface. Maintenance exists only in private recovery custody and can execute only the exact purge
routine, with no table DML. PUBLIC has no table or routine authority.

The fixed-synthetic source slice also includes rollback-independent authenticated watermarks,
same-receipt crash recovery, AEAD archive publication mechanics, and a network-none/no-listener
recovery image that fails closed while its quarantine runner is absent. It does not yet provide the
supported clean-volume cold backup, receipt-bound quarantine replay/promotion, evidence-bound archive
expiry, or full destructive E2E. None of this changes the 14 pending gates or the fixed
`ready/runnable/acceptsFamilyData=false/false/false` preflight result.

The two proof functions are owner-controlled `SECURITY DEFINER` functions with fixed
`search_path=pg_catalog` and exact `session_user` checks. Both lock household then exact active member
and version. The issue function inserts only a new fingerprint/public-claim row; the consume function
atomically changes one matching pending row to consumed. PostgreSQL `statement_timestamp()` is the
authority for issuance-window checks and consumption time. Non-empty down fails with `55000` and
preserves all rows/FORCE flags; only an explicitly emptied boundary may be removed, while the
externally bootstrapped roles remain.

The owner-controlled stop-use function is also `SECURITY DEFINER`, fixes
`search_path=pg_catalog`, requires the exact runtime `session_user` with no active `SET ROLE`, and
derives household/member solely from the transaction-local principal installed by the sealed runtime
bundle. It locks the household and then the exact two active spouse members in stable order.
PostgreSQL relationship data authorizes only the husband; there is no role claim in the HTTP body. A
commit atomically writes one body-free receipt, advances the household only from `active/0` to
`deleting/1`, and revokes both members at the same database timestamp. Receipt update/delete and a
reverse household transition are rejected. Same-request replay returns the committed row without
re-opening authority; another request ID for the household conflicts.

`withPrincipalTransaction({ householdId, memberId }, ...)` only validates two UUIDv7-shaped values
and propagates them as transaction-local `app.household_id`/`app.member_id` settings before callback
SQL. Those settings remain caller-asserted and forgeable; they are not authentication or
authorization. `LocalPilotPrincipalTransactionPort` narrows the candidate boundary further: it only
accepts a one-shot physical-connection transaction port, checks the same direct runtime identity,
exact `search_path`, and transaction-local principal on that connection, and destroys the connection
after commit or rollback. The uncomposed API now derives both values from a durably redeemed proof;
a future runnable composition must still prove it uses the exact reviewed implementation and
credentials rather than a structural substitute.

The candidate now also has a dedicated migration/issuer/runtime database primitive. Its one-shot
migrator binds coordinates and exact `search_path` on the same physical client before advisory-lock
or ledger SQL, and preflights the direct migrator plus safe non-owner issuer/runtime roles,
database/schema ACLs, and one of three exact schema states: empty, ledger-only, or fully installed.
Startup attestation verifies issuer and runtime identities plus the complete fixed relation/column/
default/constraint/index/policy/function/rule/ACL inventory. It fails closed on catalog drift. This
code is imported only by the fixed-synthetic local-pilot root; it remains absent from the default
API, worker, local-durable composition, and default migration runner.

The direct-credential PostgreSQL 17 live files use random passwords and separate databases to prove
wrong-password/role/path rejection, no-ledger failure before installation, idempotent full-state
rerun, exact downgrade/reinstall, one-shot connection destruction, cross-member RLS, and fail-closed
catalog/ACL drift. The six direct database files plus the exact route file now pass 20/20 across
seven files, including proof ACL/time/binding negatives, concurrent single-winner consumption,
deletion lock-order/replay/conflict, post-restart denial, provisioning, private-turn persistence,
teardown, and the synthetic same-bundle HTTP path. This is
local credentialed composition evidence, not deployed credential custody or a runnable listener.

The synthetic stop-use transaction closes the former member-self-row gap inside this exact narrow
contract by revoking both members in the same commit as `deleting/1`. Unused proofs, previously
issued sessions, and prior turn reads/writes are consequently fenced by database authority. This
checkpoint still does **not** close `active_rls_roles`, `negative_isolation`, or
`deletion_stop_use`: the 2026-09-01 deletion-enhanced fresh Docker result uses only the fixed public
fixture and synthetic credentials, while real candidate identity/custody evidence and omitted
provider/channel/queue claims remain unproven. All 14 real-data gates remain `pending`, and preflight
remains false/false/false.

The SQL and primitive still prove only a dedicated empty **schema** when embedded into a test-created
database, not a released separate database or volume. A future composition must prohibit reuse of
the current `parenting` database/volume, inject different migrator/issuer/runtime secrets from checked files,
and bind the existing one-shot migration and startup-attestation APIs to that exact deployment.

`PgLocalPilotTurnRepository` now proves the narrow data path over those columns. After locking active
household then active self-member, it invokes only a frozen code-owned local reply policy, with
`healthAnswersEnabled=false`, inside that same transaction. Only then does it derive an internal
UUIDv7 from a purpose-separated keyed PRF, store a separately keyed request fingerprint, and protect
the canonical request plus authoritative local reply with PAF2 AAD. Replay returns the stored reply
even if policy output later changes; conflict is fixed. Direct-credential tests cover both directions
of deletion/revocation lock races and prove zero policy, protector, or turn SQL after authority
becomes inactive. This remains repository evidence, not key custody, purge, or a released data flow.

The original preparation-only exact reader accepted an app-owned POSIX directory containing exactly
seven files: runtime DB URL, PAF2-only keyring, proof, request-ID and session 32-byte keys, plus a
matching TLS certificate/private key. The request-ID key remains byte-distinct from proof/session and
every PAF2 master key. That historical reader is now consumed by the synthetic-only bootstrap above:
the target-daemon source mounts are snapshotted into an app-owned tmpfs directory, the branded loader
is constructed there, and the tmpfs copies are removed before listen. This closes a synthetic mount/
copy lifecycle checkpoint only. Source binds remain readable for the container lifetime, rotation is
full-container replacement, managed KMS and complete field coverage are absent, and
`keyring_secret_files` plus every other real-data gate remain pending.

## Offline provisioner and durable-auth kernel checkpoint

`provisionLocalPilotHousehold` is an offline migrator-only primitive. It accepts only three distinct
canonical UUIDv7 coordinates and fixes them to one household, husband and wife. On one direct,
one-shot migrator connection it re-attests the exact migration checksum/catalog and independent
database boundary, starts a serializable transaction, takes a stable advisory lock plus exclusive
locks over all five pilot business tables, and refuses every non-empty or contaminated target. Under those
locks it uses the two migrator-only INSERT policies and a temporary `NO FORCE`/restore-to-`FORCE`
window only for exact owner-visible emptiness/final-state checks, inserts exactly `1/2/0`, re-attests
before commit, and destroys the connection. A repeat is a fixed failure, never adoption or replay.
The runtime role retains no provisioning authority.

The network-none offline initializer and its published marker pin both migration filenames and
checksums in exact order: `0001` then `0002`. Bootstrap refuses an older single-migration marker,
reordering, checksum drift, or an unrecorded relation; it never silently upgrades or adopts an
existing volume.

`apps/pilot-api` is a dependency-injected Fastify route kernel, not an application. It defines exact
login, private-turn POST, exact private-turn GET, and household deletion-request POST routes; one
exact loopback HTTPS audience and
same-origin Fetch Metadata; POST Origin checks; a `__Host-`, Secure, HttpOnly, SameSite=Strict cookie;
short audience-bound HMAC sessions; constant-time CSRF matching; strict body/header bounds; fixed
errors; and `no-store` responses. Principal comes only from the exact concrete DB-backed proof
consumer and the session codec. The purpose-separated `palp1` HMAC codec binds version, audience,
purpose, principal, member version, 32-byte JTI and time. Offline issuance returns the bearer only
after the keyed JTI fingerprint/public claims are registered through the issuer credential. Runtime
verifies the canonical bearer locally, then uses the direct runtime credential to consume the exact
row atomically; malformed, expired, replayed, revoked, deleting, or mismatched input shares one
denial boundary.

The exact concrete request-ID deriver binds the authenticated household/member and canonical 32-byte
Idempotency-Key with a dedicated HMAC key, emits a UUIDv7 whose timestamp field is opaque PRF output,
and clears owned key material on disposal. API tests now prove husband/wife reuse of the same key
produces different coordinates. The turn route never selects the reply; it passes the request to the
repository-owned authority-atomic policy described above. The deletion route likewise accepts no
household/member/role coordinate from its body: HTTPS validates one fixed confirmation, while
PostgreSQL decides authorization from the authenticated principal.

Each login, submit, and exact pull creates one fixed 10-second operation scope. Deadline, request
abort, and response/socket close produce one host-owned cancellation reason. The signal propagates
through proof redemption and turn persistence/pull, with checks around request-ID derivation. A proof
connect/query/COMMIT interrupted mid-I/O destroys the physical connection; a connect that resolves
late is destroyed without use. The authority-locked policy remains cooperative and is not detached
with a `Promise.race`.

`buildExactUnlistenedLocalPilotApp` now closes the preceding structural construction gap. It admits
only the active exact seven-file bundle, exact HMAC proof/session/request-ID implementations, exact
code-owned health-disabled reply policy and exact PAF2 protector. Its sealed runtime DB bundle binds
the canonical URL username/host/explicit-port/database to separately supplied coordinates before
pool construction, fixes bounded pool/session settings including `ssl:false`, rejects poisoned
PostgreSQL SSL environment defaults, re-attests the direct runtime identity/catalog/path/ACLs and
destroys every checkout one-shot. It exposes no Pool, `{ connect }`, transaction or migration port.
The proof consumer, private-turn repository, and deletion repository must come from that same exact
bundle; cross-bundle composition is rejected. Close synchronously invalidates new work, clears
derived keys and awaits pool shutdown.

This factory calls `Fastify()`, which creates Fastify's internal unbound Node server object, and then
returns the application for caller-controlled `inject()` testing. That structural limitation is now
superseded only for the separate fixed-fixture synthetic HTTPS root: it supplies code-owned
coordinates, TLS, a listener and standalone Compose, but no family-text input, provider, channel,
Agent, executable Skill runtime, Redis, queue, worker or outbox. Caller-supplied coordinates remain
preparation-test inputs; the synthetic listener is not a released real-data profile.

The exact catalog snapshot targets PostgreSQL 17 and requires renewed review before a major-version
upgrade. It is also a startup point-in-time proof: the future composition must keep the migrator
credential offline, use the same fixed issuer/runtime DSNs/pools after attestation, directly construct the
one-shot transaction implementation, and treat later privilege/catalog drift as an operational stop.

The application-wide stop-use foundation is still partial. Durable publishers, reconciliation, repair,
receipt-gap marking and expired-delivery recovery now lock and revalidate the active household, and
deletion refuses known active database leases. A BullMQ command can still have an unknown late
ID-only outcome after its PostgreSQL lease expires; consumers must continue to reject non-active
households. The first candidate avoids that uncertainty by containing no Redis or worker at all. Its
exact synthetic HTTP/receipt flow now exists, and its deletion-enhanced fresh Docker E2E passed on
2026-09-01. This narrower topology still cannot prove stop-use for omitted provider/channel/queue/
outbound capabilities or a real candidate identity/custody path, so it does not close
`deletion_stop_use`.

## Current local preparation evidence

On 2026-08-26 the loopback Docker PostgreSQL/Redis full repository gate executed 89 test files and
905 tests with zero skips. That run included the non-owner single-table FORCE-RLS checkpoint and the
two-connection deletion/publisher/repair linearization scenarios. It is local implementation
evidence, not a released candidate composition or approval to collect family data.

On 2026-08-27 the initial three-table pilot checkpoint and private-turn repository established the
earlier role/RLS/PAF2 baseline. That historical count is superseded by the current five-table exact
catalog; it must not be used as current attestation.

On 2026-08-28 the six fixed-loopback direct-credential PostgreSQL 17 pilot files passed 18/18 with
zero skips. They retain the prior four-table/ledger, 15-policy, exact function/ACL, three-role,
`1/2/0`, PAF2, authority-race, proof lifecycle, catalog-drift and teardown evidence. The new exact
route live file passes 2/2: its URL guard and full Fastify-injection login/session/private-turn route
use random disposable database/schema/roles and fixed synthetic text, and prove proof replay denial,
same-idempotency spouse separation, cross-member 404, revocation, deleting-household denial, and one
same-bundle runtime credential. The first run exposed a secure-getter-to-plain-object bridge gap; the
bridge was removed and the exact 2/2 file passed again.

At the preceding exact-unlistened checkpoint, package gates without a live URL passed config 59/59,
DB 376 with 28 expected live skips, and `pilot-api` 46 with one expected PG-live skip across eight
files. The full repository passed 92 files
with 16 expected-skipped files and 1,040 tests with 41 expected skips. Typecheck, repository safety,
target lint/format, strict OpenSpec, and scoped diff checks pass. These remain local preparation
results from the preceding exact-unlistened checkpoint.

The baseline synthetic HTTPS checkpoint historically passed config 68/68 and `pilot-api` 55 with one
expected PG-live skip across 11 files. Its two real loopback TLS tests covered TLS
1.3/SAN/admission/principal/contamination/shutdown behavior. Infra static checks passed 26/26; the
target-daemon secret-mount audit printed `LOCAL_PILOT_SECRET_MOUNT_OK`, and independent image policies
passed. The pre-deletion fresh Compose E2E printed `LOCAL_PILOT_E2E_OK` after HTTPS→PG,
network-boundary and canary/log scans and exact cleanup.

The new `0002`/HTTPS stop-use implementation adds immutable receipt, husband authorization, spouse
revocation, old-authority fencing, and same-ID durable replay tests. On 2026-09-01, a fresh Docker run
made the husband's committed deletion the final business-state transition, restarted exactly the API
container, and proved the unchanged same-ID receipt replay. It then rejected the unused proof and old
spouse sessions, denied old turn reads/writes, scanned the receipt request ID and timestamp with the
other disclosure canaries before and after `down`, attested exact stack absence, and removed only the
recorded nonce/receipt-bound synthetic volume and bundle. The process printed
`LOCAL_PILOT_E2E_OK`. This remains a fixed-public-fixture synthetic checkpoint: physical purge,
backup expiry/restore, consent, export, and approved retention are absent; all 14 gates stay `pending`
and the real-data preflight stays false/false/false.

## Operator rules

- Do not enter, import, paste, seed, or migrate real family text into the demo, persistent-synthetic,
  local-durable, tests, fixtures, logs, or databases.
- Do not add approval environment variables or edit the JSON result to simulate a green gate. Gate
  closure requires reviewed code and bound evidence in a later change.
- Do not start the current Docker stack for real data. Its public local fixture passwords/keys and
  Mock channel are synthetic development assets.
- Do not wrap the unbound factory in another listener or treat a signed token alone as authorization.
  The only reviewed listener is the fixed-fixture synthetic root, and it must not receive real text.
  Its passing synthetic full-stack evidence closes no real-data requirement; a real-data pilot still
  requires all 14 release gates.
- A deletion repository method or unit test alone does not close `deletion_stop_use`; the exact
  candidate composition must prove immediate blocking under concurrent work. The new synthetic route
  and its 2026-09-01 deletion-enhanced fresh Docker success are still only fixed-public-fixture
  checkpoint evidence. Likewise, stop-use does not close `physical_purge`, `backup_restore`, consent,
  export, or any of the 14 pending real-data gates.

OpenSpec sources:
[`prepare-local-real-text-pilot`](../../openspec/changes/prepare-local-real-text-pilot/) and
[`build-local-pilot-auth-kernel`](../../openspec/changes/build-local-pilot-auth-kernel/), with their
historical fake-port limits superseded by
[`implement-local-pilot-durable-auth`](../../openspec/changes/implement-local-pilot-durable-auth/),
whose structural composition limit is now superseded by
[`compose-exact-unlistened-local-pilot`](../../openspec/changes/compose-exact-unlistened-local-pilot/),
whose no-listener limit is superseded only for fixed public synthetic data by
[`run-synthetic-only-local-pilot-shell`](../../openspec/changes/run-synthetic-only-local-pilot-shell/).
The current narrow deletion checkpoint is specified separately by
[`implement-local-pilot-deletion-stop-use`](../../openspec/changes/implement-local-pilot-deletion-stop-use/).
