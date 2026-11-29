## ADDED Requirements

### Requirement: Stream the caller's private turn

The system SHALL offer SSE to a member explicitly requesting it on the existing private first-turn and continuation endpoints, with the same authentication, request body, provider bindings and idempotency rules as JSON.

#### Scenario: Open an eligible turn

- **WHEN** an authorized caller requests SSE and all input checks pass
- **THEN** the server returns an opened event identifying the private conversation and request
- **AND** the ordinary JSON client retains its original status codes and response shape

#### Scenario: Show a preview before upstream completion

- **WHEN** an eligible adapter completes a permitted answer field for a low-risk question and the checked text is independently suitable for display
- **THEN** the member can see that preview while the upstream response is still in progress
- **AND** a health or report question, or a provider without the capability, displays progress until the final answer is ready

#### Scenario: A general question in a family with a confirmed child profile

- **WHEN** a first turn clearly requests general advice without a selected record, personalization or sources
- **THEN** the shared JSON and SSE projection omits child-specific facts and the preview decision uses the actual outbound context
- **AND** a question that needs personal records retains its normal context and shows progress until completion

#### Scenario: Replace or complete a reply

- **WHEN** the complete decision has passed the existing final processing or has been replaced by the safe fallback
- **THEN** a committed turn produces one terminal success event containing the stored reply while the connection remains writable and authorized
- **AND** a post-check rejection produces a replacement event that removes the entire preview
- **AND** only the committed turn is available to history, feedback and subsequent turns

### Requirement: Recover an interrupted turn without generating again

The system SHALL limit streams by route, discard provisional content on interruption, and support exact read-only lookup within the member's authority.

#### Scenario: Acknowledgement lost

- **WHEN** the connection is lost around commit, even before the first event reaches the member
- **THEN** a lookup using the original key can return the member's stored turn without contacting a provider
- **AND** a missing receipt does not automatically resend the request or recreate a deleted conversation

#### Scenario: Concurrent submissions and revoked access

- **WHEN** concurrent requests use the same key, or authority is lost during an open stream
- **THEN** a live execution is serialized before any competing generation and a completed identical request replays the stored result
- **AND** revocation cancels remaining work and prevents further display of private content
- **AND** a different member or an administrator searching other members' history cannot subscribe to or replay that stream

#### Scenario: Slow reader or account switch

- **WHEN** the client cannot consume events within the route budget, switches accounts or receives an incomplete stream
- **THEN** the client discards the preview and late events and only the authorized member can recover the stored result
- **AND** heartbeats do not extend the absolute generation deadline
