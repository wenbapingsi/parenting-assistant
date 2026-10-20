## ADDED Requirements

### Requirement: Workspace turns SHALL retain bounded child-resource provenance

Every workspace turn response SHALL contain `childResourceContext` as either null or a strictly
validated object. The object SHALL disclose the explicit intent, retrieved/no-match/unavailable status,
a public `provider_context | not_disclosed` value, and no more than five source snapshots with no more
than five events in total. The public projection SHALL derive disclosure from the encrypted persisted
generation-use value and SHALL NOT expose that internal boolean.

#### Scenario: Provider-backed resource answer is restored

- **WHEN** a member creates, exactly replays, refreshes, or restarts into a provider-backed resource answer
- **THEN** each response returns the same bounded source labels, kinds, versions, event versions, and dates
- **AND** disclosure is `provider_context` without an internal `usedForGeneration` property

#### Scenario: Older turn has no resource provenance

- **WHEN** a workspace loads a turn written before child-resource provenance existed
- **THEN** the API returns `childResourceContext=null`
- **AND** it does not infer a historical source from current toys, books, or events

### Requirement: Resource-backed history SHALL not become implicit later context

A provider turn with non-null child-resource provenance SHALL remain visible to its owning member but
SHALL NOT enter a later generation request as recent conversation context. This conservative boundary
SHALL apply after archive, rename, or permanent deletion and SHALL prevent a historical private
resource snapshot from bypassing current selection and lifecycle rules.

#### Scenario: Member continues a resource conversation

- **WHEN** an eligible prior provider turn contains child-resource provenance
- **THEN** the continuation may display the prior turn locally
- **AND** the generation request excludes that prior request and reply from recent member turns
