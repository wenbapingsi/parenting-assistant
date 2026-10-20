## MODIFIED Requirements

### Requirement: Child-resource provenance SHALL preserve exact target semantics

Each child-resource turn SHALL persist an encrypted nullable exact target in addition to its intent,
status, disclosure state, selected source versions, and event coordinates. An untargeted D2.1 turn SHALL
persist a null target. A successful exact-target turn SHALL persist a target matching its sole selected
source. Exact replay SHALL compare the requested target and SHALL reject an idempotency-key reuse whose
target differs, including a targeted-versus-untargeted mismatch. A locally handled safety, write, or
unrelated request SHALL ignore the submitted target and retain null child-resource context; replay SHALL
not treat a changed ignored target as semantically different.

#### Scenario: Exact targeted turn is replayed

- **WHEN** the same principal repeats the same normalized text, idempotency key, and target
- **THEN** the workspace returns the stored reply and identical target/source provenance
- **AND** it does not reread the resource or call the provider

#### Scenario: Idempotency key from an effective exact-target turn is reused for another target

- **WHEN** a stored exact-target turn's idempotency key is submitted with a different effective target ID, kind, version, or no target
- **THEN** the workspace returns a replay conflict
- **AND** it does not return the prior target's private answer

#### Scenario: Untargeted retrieval and an ignored conflicting target do not alias

- **WHEN** the same resource-reading text would create untargeted D2.1 context without a target but no context with a kind-conflicting submitted target
- **THEN** reusing an idempotency key across those two selection modes returns a replay conflict in either direction
- **AND** two ignored target coordinates remain semantically equivalent when neither can activate resource context
