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
the sink remains at zero. Implementation is complete, but these live scenarios have no recorded
PostgreSQL/Redis CI run at 0 skips yet. Tasks 5.2 and 5.8 therefore remain unchecked; this focused ACK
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

The current first-stage hardening checkpoint also implements a strict PAF2 keyring and production
static configuration gate, a transaction boundary that establishes household scope before caller
SQL, and a fail-closed runtime-role baseline preflight. These are foundations, not completion of the
privacy or deployment tasks. PostgreSQL RLS/grants, external role bootstrap, role-separated pools,
repository migration, managed KMS/secret custody, re-encryption/old-key removal, fingerprint
migration, critical-health-field coverage, and live cross-household negative tests under real
non-owner production roles are still absent. No 14.x or 15.x task is completed by this checkpoint,
and real family data remains prohibited.

An explicitly enabled M0 browser walkthrough may compose the existing synthetic in-memory path for
local product acceptance. It binds only to loopback and has no official WeChat, cloud-provider,
database, Redis, object-storage, or production-worker capability. Restarting it clears all state. This
walkthrough is not the management center, does not complete task 5.8, and is never evidence that P1
durability or a real-family release gate has passed.
