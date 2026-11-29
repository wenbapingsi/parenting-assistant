## ADDED Requirements

### Requirement: Bind reminder consent to the receiving account and installation

The system SHALL derive the household and member from the authenticated account, bind a subscription to one installation and channel, and require its owner's explicit consent. The first implementation exposes enrollment only to a trusted synthetic fixture.

#### Scenario: Register, rotate or withdraw

- **WHEN** the owner repeats the same registration, rotates the address, or withdraws consent
- **THEN** identical registration reuses the binding, while rotation or withdrawal invalidates the previous generation
- **AND** a stale registration cannot reactivate a withdrawn generation; re-enrollment requires fresh consent and the expected inactive generation
- **AND** another member cannot subscribe that installation on the owner's behalf or discover the token's owner

#### Scenario: End the account's authority

- **WHEN** the account is disabled, the member is revoked or the account is recovered with new credentials
- **THEN** former subscriptions cannot receive new dispatches
- **AND** household purge removes associated routing material and delivery evidence

### Requirement: Enqueue only actionable report reviews

The system SHALL record a delivery for each then-active subscription of the uploader in the transaction that completes the reviewable result for that exact intake and review version.

#### Scenario: Report becomes ready

- **WHEN** an ASQ-3 or health exam intake completes with matching fields, no prefillable fields or a mismatched type
- **THEN** the uploader may receive a reminder to review or enter fields manually
- **AND** repeated completion, transaction rollback, later enrollment and other members' consent produce no extra deliveries

#### Scenario: Review or destination becomes stale

- **WHEN** the intake is filed, cancelled, expired, or the subscription or member loses authority before dispatch intent
- **THEN** the worker makes zero sends for that delivery
- **AND** an old delivery cannot follow a replacement address

### Requirement: Send a fixed private reminder and account for uncertain delivery

The system SHALL record an external intent before sending and send only the fixed generic alert through a controlled APNs adapter. A notification provides no authority to read a report.

#### Scenario: Inspect delivery and open the application

- **WHEN** a reminder is accepted
- **THEN** its payload equals the fixed alert with no child details, report type, identifiers or deep link
- **AND** diagnostics omit routing tokens and family content, and opening the application reads the current member's authorized intake lists

#### Scenario: Concurrent workers, a lost response or a stale rejection

- **WHEN** workers contend, a response is lost after acceptance, or an old address is rejected after rotation
- **THEN** duplicate concurrent calls at the sending boundary with the same lease and operation invoke the mock at most once
- **AND** ambiguous attempts stay pending reconciliation and a rejection for an older generation cannot disable the new one

#### Scenario: Stop one host and restore another

- **WHEN** the destination restores a verified cutoff with subscriptions, invalidations, queue records and attempt evidence
- **THEN** only eligible outstanding work can resume after the source stops
- **AND** old backups without a verified cutoff cannot send, and disabling reminders leaves report review available
