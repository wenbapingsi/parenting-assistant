## ADDED Requirements

### Requirement: Send a review reminder through its authorized attempt

The isolated test deployment SHALL use the APNs mock only after authenticating the exact job, lease, operation and subscription generation. A committed dispatch start SHALL be single use even when the caller disconnects.

#### Scenario: Eligibility changes before dispatch

- **WHEN** review access, the review deadline or the original subscription ceases to be valid before sending
- **THEN** the mock receives zero requests for that attempt

#### Scenario: Competing calls and uncertain responses

- **WHEN** two requests present the same attempt, or the mock accepts a request but its response is lost
- **THEN** the sender receives at most one call with the fixed generic alert, and an unresolved attempt remains available for reconciliation
- **AND** a late invalid-address response applies only to its original subscription generation

#### Scenario: Transfer the stopped service to another host

- **WHEN** the destination verifies the final cutoff with the source stopped
- **THEN** surviving subscriptions decrypt with the retained keys, withdrawn addresses stay unusable, and previously accepted or uncertain attempts are not dispatched again
- **AND** an earlier backup cannot authorize consumption
