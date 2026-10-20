## ADDED Requirements

### Requirement: WebUI SHALL show deterministic child-resource source status per answer

For every non-null child-resource context, the WebUI SHALL render a deterministic family-record badge
and an expandable source/status panel from the API projection rather than model-authored claims. A
retrieved panel SHALL show resource kind, bounded label, resource version, selected event count, and
date or date range. It SHALL NOT display resource IDs or event IDs. No-match and unavailable outcomes
SHALL be visibly distinct, while a null context SHALL render no child-resource indicator.

#### Scenario: One book source was used for generation

- **WHEN** a restored turn has one book source and `disclosure=provider_context`
- **THEN** the answer shows a family-record badge and a panel with the book label, version, event count, and date range
- **AND** no internal resource or event ID appears in visible text

#### Scenario: Provider failed after receiving context

- **WHEN** a provider-fallback turn has `disclosure=provider_context`
- **THEN** the panel says the context reached the generation adapter but the local fallback did not use it
- **AND** it does not claim that the remote provider successfully received or cited the data

#### Scenario: Matching records are unavailable

- **WHEN** the turn context status is unavailable
- **THEN** the panel shows that family-record reading was unavailable
- **AND** it does not render an authoritative empty-history message

### Requirement: Source rendering SHALL remain private and injection-safe

Dynamic resource labels and dates SHALL be rendered as text, SHALL NOT create links or image requests,
and SHALL be cleared on retry, logout, expiry, or identity change. The UI SHALL describe these records
as family observations rather than diagnosis, age-standard proof, or automatic mastery.

#### Scenario: Saved title contains markup-like text

- **WHEN** a stored resource label contains HTML-like characters
- **THEN** the panel displays those characters as inert text
- **AND** it does not create executable markup, a network request, or a navigation target
