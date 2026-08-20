# Release gates

The repository is currently suitable only for synthetic local development.

## Executable checks

- `npm run check` is the development/CI gate. It validates repository safety, formatting, architecture boundaries, types, lint, tests, build output, and the OpenSpec change.
- `npm run golden:report --workspace @parenting-assistant/safety` produces the privacy-minimized synthetic safety report without opening a release gate.
- `npm run release:check` is the production-family release gate. It intentionally fails while the pediatric golden dataset is marked `pending` or any safety expectation fails.

Passing the development gate never implies that real family data or production outbound messaging is allowed.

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
field protection, not Redis; Redis remains a worker-side coordination dependency. Implementation is
complete, but the new live scenarios have not yet executed in a recorded PostgreSQL/Redis CI run with
0 skips. See the [P1.3/P1.4 acceptance runbook](runbooks/persistent-synthetic-http-restart.md). This
mode is not a production composition and is mutually exclusive with `npm run demo`. The ACK assertion
is a focused conformance regression, not the complete performance report required by task 15.4.

## Hard blockers for real family data

- Official WeChat account capabilities and adapter are verified with dated evidence.
- Every external provider used with sensitive data has an approved region and retention configuration.
- The family approves retention, export, deletion, and backup durations.
- A qualified pediatric reviewer owns the safety policy and golden set; every emergency and medication-prohibition case passes.
- Negative authorization, private-member isolation, webhook replay, idempotency, deletion, log scanning, backup/restore, and signed-object access tests pass.

The P1 repositories, deterministic processor, authorized mock sender, onboarding dispatcher, `0008` service recovery indexes, `0009` service-only webhook rejection aggregates, audited queue repair, cancellable PostgreSQL transaction, bounded delivery finalization, and P1.3/P1.4 acceptance composition do not close these blockers. Before production composition is allowed, the project also needs:

- recorded 0-skip evidence for the new P1.3/P1.4 HTTP webhook/whole API-worker restart, durable rejection aggregate and API-only ACK p95 scenarios; PR #4 [run 31995209811](https://github.com/wenbapingsi/parenting-assistant/actions/runs/31995209811) at commit `48242e8` passed the earlier synthetic PostgreSQL/Redis recovery slice with 53 test files, 541 tests, and 0 skips, but predates this larger live file;
- CI log redaction for service endpoints and expected database failures: P1.3 adds a scoped scan for its child processes, but has no live result yet and does not cover the whole pipeline. Run 31995209811 contains runner-local Redis/PostgreSQL endpoint fragments and PostgreSQL `ERROR/DETAIL/STATEMENT` diagnostics with synthetic UUIDs/fixed test hashes. No message body or real external user ID was found, but this is not a passed log-scanning gate and is not evidence of a real-secret leak;
- separate network-partition, production-role, backup/restore, and operational-alert evidence;
- a reviewed default production composition; the implemented deterministic processor and independent sender are available only as explicit components while the default worker remains fail-closed;
- an approved official-channel status lookup or explicit non-delivery repair path for `send_uncertain`; the current [async recovery runbook](runbooks/async-recovery-and-uncertain-delivery.md) deliberately permits only preserving unknown state and forbids blind retry or direct database edits;
- PostgreSQL RLS/production role separation and an approved encryption keyring/rotation path (the current field protector is single-key only);
- a reviewed migration path for non-empty databases, because governance migration `0003` and durable-delivery migration `0007` are bootstrap/empty-boundary only.

## Default-off capabilities

- Real WeChat outbound messaging
- Health answers beyond deterministic triage and boundary text
- Proactive messages and reminders
- Voice/ASR
- OCR
- Authoritative web retrieval

No developer may bypass a failed gate by changing an environment default or using an unofficial channel.
