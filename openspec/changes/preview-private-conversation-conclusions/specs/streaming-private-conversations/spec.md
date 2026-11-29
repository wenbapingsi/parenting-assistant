## ADDED Requirements

### Requirement: Preview a checked conclusion from one verified generation

The server SHALL offer a provisional conclusion only for an eligible general first question on a verified Qwen binding.

#### Scenario: General question with a confirmed child profile

- **WHEN** a parent requests a general shared-reading method with no selected records
- **THEN** both JSON and SSE use a projection without the child's personal facts, resources or prior conversations
- **AND** a verified stream may display a complete checked conclusion before finalization when it uses no knowledge citations

#### Scenario: Sensitive question or incomplete capability evidence

- **WHEN** the question concerns health, uses private records or cited sources, or the current binding lacks compatibility evidence
- **THEN** the client receives the complete saved answer after the usual checks

#### Scenario: Invalid tail after a visible preview

- **WHEN** a valid conclusion has been displayed but the full provider response is rejected
- **THEN** the terminal replacement equals the saved fallback, and recovery and replay use that saved answer without generating again
