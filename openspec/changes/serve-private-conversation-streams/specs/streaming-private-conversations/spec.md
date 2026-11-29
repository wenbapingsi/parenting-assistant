## ADDED Requirements

### Requirement: Serve the first F5 private-turn protocol

When the deployment enables SSE and an authenticated member requests it, the server SHALL acknowledge a private first turn or continuation after admission and deliver its committed result. During this delivery the supported opened modes are final_only and replay.

#### Scenario: Existing and negotiated clients

- **WHEN** the member sends a valid first turn or continuation
- **THEN** a JSON client keeps its original create or replay response, and an explicitly negotiated SSE response identifies the turn before completion
- **AND** a disabled stream is rejected before generation while receipt lookup remains available

#### Scenario: Durable answer and read-only recovery

- **WHEN** the committed final answer, including a post-check replacement, is ready for an authorized connection
- **THEN** the successful terminal event contains the stored workspace turn
- **AND** checking the original key with its first-turn or continuation coordinates only reads the caller's saved result, without generating or recreating a deleted turn

#### Scenario: Competing, interrupted or revoked execution

- **WHEN** live submissions compete, or a generation loses its socket, passkey session or database lock before commit
- **THEN** generation uses bounded admission, with conflicting operations excluded and the final transaction executed on the lock-owning connection
- **AND** an obsolete execution cannot save a late turn or disclose it to a revoked session
