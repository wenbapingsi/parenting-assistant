# build-family-parenting-agent-mvp

Build the private family parenting agent MVP agreed in product discovery

OpenSpec requirements and this change's design/tasks remain authoritative. Current implementation
evidence and production blockers are tracked conservatively in
[`docs/implementation-traceability.md`](../../../docs/implementation-traceability.md); a P1 component
or mock test does not complete a task whose wording requires live dependencies, production
composition, an approved provider/channel, recovery evidence, or expert review.

The P1.2 slice adds bounded service-wide outbox recovery, retained-job semantics, audited
PostgreSQL→Redis→PostgreSQL queue repair, cancellable database transactions, and bounded delivery
finalization to the P1.1 deterministic Mock path. PR #4 CI
[run 31995209811](https://github.com/wenbapingsi/parenting-assistant/actions/runs/31995209811)
passed commit `48242e8` with PostgreSQL/Redis services, 53 test files, 541 tests, and 0
skips. It intentionally does not enable model generation or real outbound traffic; the default
production worker remains fail-closed, and `send_uncertain` is never blindly retried.

The P1.3 implementation adds a separate development-only persistent-synthetic API/worker
composition and a live harness for signed HTTP webhook → PostgreSQL → Redis/BullMQ → workers →
loopback sink. The harness persists before acknowledgement, `SIGKILL`s and restarts the whole API/
worker boundary, verifies duplicate suppression, turns an accepted-without-ack transport outcome into
`send_uncertain`, restarts the worker again without resending, and scans bounded child-process logs for
configured URLs, credentials, identities, and message bodies.

P1.4 adds migration `0009` and a service-only recorder that minute-aggregates only trusted route,
allowlisted rejection reason, count and database timestamps. Invalid signature, replay-window and
same-ID/different-content conflict responses wait for that independent commit; recorder failure or a
one-second timeout returns a fixed 503, while an exact duplicate remains a body-free-event-neutral
202. The API webhook/readiness path probes PostgreSQL and field protection rather than Redis. A new
API-only live scenario starts no worker, performs 5 warmups plus 25 sequential unique callbacks, and
uses nearest-rank p95 < 1000 ms for the complete 202 response while every outbox remains pending and
the sink remains at zero. The 2026-08-24 local Docker PostgreSQL/Redis full gate executed 81 test
files and 854 tests with 0 skips, including all four scenarios in this live file. A corresponding
recorded GitHub CI run is still missing, so tasks 5.2 and 5.8 remain unchecked; this focused ACK
assertion is not the complete task 15.4 performance report. See the
[persistent synthetic acceptance runbook](../../../docs/runbooks/persistent-synthetic-http-restart.md).

P1.5 adds a third, retained local-development profile for repeated synthetic testing: a checksummed
forward-migration ledger, versioned idempotent family seed, long-running API/worker, digest-only Mock
channel, fixed smoke/replay command, non-root Node 24 image, and loopback-only Compose overlay with
retained PostgreSQL/Redis volumes. The current Docker host reached healthy state and passed the fixed
smoke, an API/worker restart, and a second smoke. The new Compose CI job still has no recorded
first-green/0-skip result, so task 2.10 remains unchecked. This profile is not the M0 browser
walkthrough, the disposable P1.3/P1.4 acceptance harness, or a production deployment. See the
[retained local development runbook](../../../docs/runbooks/local-durable-development.md).

The production-hardening checkpoints implement a strict PAF2 keyring and production static
configuration gate, a transaction boundary that establishes household scope before caller SQL, a
fail-closed runtime-role baseline preflight, and expand migration `0010`. The migration validates two
historical message/member foreign keys and installs 30 duty-bound policies over 22 tenant and three
service/global tables; household-known consumer/failure/reply/delivery paths now require the scoped
transaction port. These are foundations, not completion of the privacy or deployment tasks. `0010`
does not enable/force RLS, create roles, or grant privileges. External role bootstrap,
role-separated pools, minimum-projection service locators/procedures, remaining repository
migration, final RLS enforcement, managed KMS/secret custody, re-encryption/old-key removal,
fingerprint migration, critical-health-field coverage, and live cross-household negative tests under
real non-owner production roles are still absent. No 14.x or 15.x task is completed by this
checkpoint, and real family data remains prohibited.

The current synthetic-generation checkpoint adds expand migration `0011`, a household-scoped
generation run/attempt/source state machine, an ID-only generation queue contract, and uncomposed
scheduler/handler components. Request and successful-response content is context-bound ciphertext;
the source manifest and attempt metadata carry no payload text. Provider work runs outside database
transactions, while scheduling/outbox creation and reply/receipt/finalization are atomic. Leased calls
use random fencing and bounded attempt/timing budgets. An expired `calling` state is recovered as
`call_uncertain` with the fixed fallback and is not blindly called again. The three `0011` RLS
policies remain inactive and add no roles or grants.

The OpenAI Responses candidate adapter is code-pinned to `gpt-5.4-mini-2026-03-17`, strict structured
output, `store: false`, no tools/streaming, bounded bodies, cancellation, and sanitized errors. Both
the scheduler and caller accept only one code-reviewed public synthetic fixture, not arbitrary text.
The rendered structured answer must pass local `evaluateSafety` with health answers disabled and the
post-generation validator before commit. The code-owned `openai-default/provider_default` attestation
does not approve endpoint location, data residency, retention, or sensitive data. Static readiness
keeps OpenAI model readiness false in development and production. There is no API/worker entrypoint
or default composition; adding a key cannot activate the product path.

A separate test-only cloud-smoke profile now defines the only live-key boundary. It has no database,
queue, API/default worker, channel, object store, or free-input source. Each protected GitHub
Environment approval of a new `workflow_dispatch` is a new campaign with at most one network call;
the campaign binds protected-main commit, run ID, `GITHUB_RUN_ATTEMPT=1`, and kill epoch. Actions
reruns are rejected before fetch. A failed, cancelled, timed-out, or uncertain campaign is not retried
in place; another request needs another dispatch and human approval and is explicitly a new campaign.
Evidence is body-free and binds those coordinates to fixture/request-contract digests, usage/cost/
latency, one call, zero skips, strict output, and local safety. The private repository currently
lacks the required branch/Environment approval controls, so live execution is fail-closed and no
accepted run exists; the repository must not be made public as a workaround.

This profile proves at most fixed-synthetic OpenAI provider conformance. It does not exercise `0011`,
approve region/retention or real family data, create production credential custody, enable RLS, or
provide a default composition. Tasks 6.8, 7.2, 7.7, 14.1, 14.3, and all incomplete 15.x tasks remain
open; this checkpoint changes no existing checkbox. See the
[cloud-smoke runbook](../../../docs/runbooks/openai-synthetic-cloud-smoke.md).

An explicitly enabled M0 browser walkthrough may compose the existing synthetic in-memory path for
local product acceptance. It binds only to loopback and has no official WeChat, cloud-provider,
database, Redis, object-storage, or production-worker capability. Restarting it clears all state. This
walkthrough is not the management center, does not complete task 5.8, and is never evidence that P1
durability or a real-family release gate has passed.
