## ADDED Requirements

### Requirement: Show private stream progress and recover a saved turn in the existing chat

The chat page SHALL preserve the member, conversation and idempotency key of each submission until it receives a saved turn or the member leaves that context.

#### Scenario: Preview and terminal replacement

- **WHEN** an eligible turn returns a checked conclusion while the provider is still generating
- **THEN** the page shows the provisional text in the current chat
- **AND** a final or replacement frame displays the saved answer and enables its ordinary feedback

#### Scenario: Interrupted stream

- **WHEN** a frame is invalid, the stream stops early or its time budget expires
- **THEN** the page clears the preview and checks for a saved turn using the original key
- **AND** if it cannot confirm a result, the original input remains available for a deliberate retry

#### Scenario: Account or conversation change

- **WHEN** the member logs out, changes the active conversation or leaves the chat
- **THEN** the page clears any provisional text and ignores late results from the previous context

#### Scenario: Deployment uses JSON

- **WHEN** the current Web deployment advertises no streaming capability
- **THEN** first questions and replies use JSON with the existing history and feedback controls

### Requirement: Verify a configured Qwen binding from the admin page

The provider settings SHALL allow an administrator to explicitly request one potentially billable synthetic compatibility test on a configured Qwen binding when streaming is enabled.

#### Scenario: Verify without a family question

- **WHEN** the administrator clicks the preview test on the Qwen settings card
- **THEN** the page reports the result from the compatibility endpoint for the current session

#### Scenario: Administrator confirmation arrives after the provider card

- **WHEN** an administrator starts verification on an authorized card and the initial membership response confirms the same access
- **THEN** the card displays that verification result without sending another probe
- **AND** an account or permission change invalidates the earlier result
