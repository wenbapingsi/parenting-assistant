## ADDED Requirements

### Requirement: Enqueue versioned work under the original principal

The service SHALL enqueue a task in the same transaction as its business write. Idempotency SHALL be scoped to the household, member and kind. Access to a job SHALL require current authority over its exact report version.

#### Scenario: A caller repeats or rolls back an operation

- **WHEN** the caller repeats the same key with identical input
- **THEN** it receives the original job and conflicting input is rejected
- **AND** rolling back the enclosing transaction leaves no new job

### Requirement: Process a leased task within bounded attempts

The worker SHALL claim only registered kinds with an exclusive expiring lease and revalidate authority for a result. An expired attempt SHALL lose its right to extend or complete its job.

#### Scenario: A local attempt is interrupted

- **WHEN** a worker exits before completion
- **THEN** eligible work can be retried with bounded backoff and an old attempt cannot publish a result

### Requirement: Preserve evidence before external dispatch

The worker SHALL commit an operation identifier and target before dispatch. An interrupted attempt with recorded intent SHALL remain pending reconciliation until evidence identifies the outcome.

#### Scenario: The external receipt is lost

- **WHEN** an external recipient may have accepted an operation
- **THEN** recovery cannot issue a second call and a unique matching receipt can finalize the original job
- **AND** retry requires final evidence of non-execution and exclusion of a late send

### Requirement: Resume only from the verified transfer cutoff

During planned transfer the operator SHALL stop the source and bind the destination worker to the verified database and schema before admitting consumption.

#### Scenario: An older backup predates an external intent

- **WHEN** the restored data predates the independently retained final cutoff or that cutoff is unavailable
- **THEN** the destination worker remains disabled and the recipient receives no new call
