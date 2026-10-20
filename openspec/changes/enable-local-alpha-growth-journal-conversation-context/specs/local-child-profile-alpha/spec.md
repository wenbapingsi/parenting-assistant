## MODIFIED Requirements

### Requirement: Confirmed profile projection SHALL not compete with native journal observations

The system SHALL continue to provide the confirmed nickname and derived current age when a native
growth-journal context is selected. It SHALL omit the legacy profile observation date, observation age,
interests, and routine notes from that turn's provider projection. This omission SHALL NOT mutate or
delete the encrypted profile revision or its read-only compatibility timeline.

#### Scenario: Native journal question also has a legacy profile observation

- **WHEN** an explicit interest or routine question retrieves at least one native journal
- **THEN** the provider receives profile identity facts plus the separate bounded native journal context
- **AND** it does not receive the legacy-profile interest, routine, or observation date as peer facts

#### Scenario: Ordinary question does not request native journals

- **WHEN** no growth-journal intent is classified
- **THEN** the existing confirmed-profile projection remains available under its prior rules
- **AND** the growth-journal repository is not queried merely because a compatibility observation exists
