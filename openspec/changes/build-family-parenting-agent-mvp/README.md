# build-family-parenting-agent-mvp

Build the private family parenting agent MVP agreed in product discovery

OpenSpec requirements and this change's design/tasks remain authoritative. Current implementation
evidence and production blockers are tracked conservatively in
[`docs/implementation-traceability.md`](../../../docs/implementation-traceability.md); a P1 component
or mock test does not complete a task whose wording requires live dependencies, production
composition, an approved provider/channel, recovery evidence, or expert review.

The current P1.1 slice adds a deterministic PostgreSQL/Redis mock-text path with durable
reply/delivery fencing and service-only onboarding. It intentionally does not enable model
generation or real outbound traffic; the default production worker remains fail-closed.
