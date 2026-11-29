## ADDED Requirements

### Requirement: Send a review reminder through its authorized attempt

The isolated test deployment SHALL use the APNs mock only after authenticating the exact job, lease, operation and subscription generation. A committed dispatch start SHALL be single use even when the caller disconnects.

#### Scenario: Eligibility changes before dispatch

- **WHEN** review access, the review deadline or the original subscription ceases to be valid before sending
- **THEN** the mock receives zero requests for that attempt

#### Scenario: Competing calls and uncertain responses

- **WHEN** two requests present the same attempt, or the mock accepts a request but its response is lost
- **THEN** the sender receives at most one call with the fixed generic alert, and an unresolved attempt remains available for reconciliation
- **AND** if the caller disconnects, the private writer records an unknown outcome and reconciles a later definitive receipt from that same send against its original attempt
- **AND** a late invalid-address response applies only to its original subscription generation

#### Scenario: Transfer the stopped service to another host

- **WHEN** the destination verifies the final cutoff with the source stopped
- **THEN** surviving subscriptions decrypt with the retained keys, withdrawn addresses stay unusable, and previously accepted or uncertain attempts are not dispatched again
- **AND** an earlier backup cannot authorize consumption

#### Scenario: Enable the isolated mock

- **WHEN** the writer and supervisor explicitly enable the test mock and independently verify the same final cutoff
- **THEN** the writer binds its database, household, report storage, keyring and configured channel before enabling its private socket, and the supervisor authorizes the restricted worker on the verified database
- **AND** each dispatch matches the verified cutoff fingerprint, and the worker leaves reminders for other households, environments and topics queued without consuming an attempt
- **AND** report review remains available with mock dispatch disabled

#### Scenario: Downgrade after a reminder was claimed

- **WHEN** at least one retained reminder job has a recorded attempt
- **THEN** the 0035 downgrade refuses to discard the attempt and its evidence
