# build-family-parenting-agent-mvp

Build the private family parenting agent MVP agreed in product discovery

OpenSpec requirements and this change's design/tasks remain authoritative. Current implementation
evidence and production blockers are tracked conservatively in
[`docs/implementation-traceability.md`](../../../docs/implementation-traceability.md); a P1 component
or mock test does not complete a task whose wording requires live dependencies, production
composition, an approved provider/channel, recovery evidence, or expert review.

The current P1.2 slice adds bounded service-wide outbox recovery, retained-job semantics,
audited PostgreSQL→Redis→PostgreSQL queue repair, cancellable database transactions, and
bounded delivery finalization to the P1.1 deterministic Mock path. PR #4 CI
[run 31995209811](https://github.com/wenbapingsi/parenting-assistant/actions/runs/31995209811)
passed commit `48242e8` with PostgreSQL/Redis services, 53 test files, 541 tests, and 0
skips. It intentionally does not enable model generation or real outbound traffic; the default
production worker remains fail-closed, and `send_uncertain` is never blindly retried.
