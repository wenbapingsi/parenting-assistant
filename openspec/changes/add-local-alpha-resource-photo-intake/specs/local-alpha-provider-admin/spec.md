## ADDED Requirements

### Requirement: Provider administration SHALL expose an independently bound resource-photo capability

The local provider administration SHALL report whether resource-photo understanding is available from the
configured and family-data-approved Qwen credential. The capability SHALL use a code-fixed visual model and
SHALL NOT follow the selected chat model or selected ASQ/health document parser. Public state SHALL disclose
only provider, model, region, retention, execution boundary, MIME types, and bounded image limits.

#### Scenario: Qwen is configured and approved

- **WHEN** an authenticated active member reads resource-photo status
- **THEN** the state reports the fixed Qwen visual provider as available
- **AND** it does not return the API key, workspace identifier, or any previous photo information

#### Scenario: Chat or document-parser selection changes

- **WHEN** the administrator selects a different chat provider or local document parser
- **THEN** resource-photo binding continues to use the approved Qwen credential and fixed visual model
- **AND** no request silently falls through to the selected chat provider
