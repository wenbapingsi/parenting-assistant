# Release gates

The repository is currently suitable only for synthetic local development.

## Executable checks

- `npm run check` is the development/CI gate. It validates repository safety, formatting, architecture boundaries, types, lint, tests, build output, and the OpenSpec change.
- `npm run golden:report --workspace @parenting-assistant/safety` produces the privacy-minimized synthetic safety report without opening a release gate.
- `npm run release:check` is the production-family release gate. It intentionally fails while the pediatric golden dataset is marked `pending` or any safety expectation fails.

Passing the development gate never implies that real family data or production outbound messaging is allowed.

## Hard blockers for real family data

- Official WeChat account capabilities and adapter are verified with dated evidence.
- Every external provider used with sensitive data has an approved region and retention configuration.
- The family approves retention, export, deletion, and backup durations.
- A qualified pediatric reviewer owns the safety policy and golden set; every emergency and medication-prohibition case passes.
- Negative authorization, private-member isolation, webhook replay, idempotency, deletion, log scanning, backup/restore, and signed-object access tests pass.

The P1 repositories, deterministic processor, authorized mock sender, and onboarding dispatcher do not close these blockers. Before production composition is allowed, the project also needs:

- a green CI run for the new `0007` PostgreSQL migration and full PostgreSQL→Redis→processor→delivery Mock loop, followed by process/Redis restart, network-partition, and recovery evidence;
- a reviewed default production composition; the implemented deterministic processor and independent sender are available only as explicit components while the default worker remains fail-closed;
- an operator runbook and approved repair path for `send_uncertain`; unknown channel outcomes are intentionally not retried automatically;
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
