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

The P1 repositories and adapters do not close these blockers. Before production composition is allowed, the project also needs:

- an actual green live PostgreSQL/Redis CI run plus restart/recovery evidence;
- a production conversation processor that writes response, outbound message, and delivery outbox state transactionally, followed by an independent authorized delivery worker;
- an onboarding dispatcher that cannot disclose household data to unbound identities;
- PostgreSQL RLS/production role separation and an approved encryption keyring/rotation path (the current field protector is single-key only);
- a reviewed migration path for non-empty databases, because governance migration `0003` is bootstrap-only.

## Default-off capabilities

- Real WeChat outbound messaging
- Health answers beyond deterministic triage and boundary text
- Proactive messages and reminders
- Voice/ASR
- OCR
- Authoritative web retrieval

No developer may bypass a failed gate by changing an environment default or using an unofficial channel.
