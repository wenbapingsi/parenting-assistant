## ADDED Requirements

### Requirement: Reuse named business schemas across operations

The offline generator SHALL publish shared ASQ-3, health report and child profile response schemas under meaningful component names and reference them from the operations that use each schema.

#### Scenario: A developer follows a report response

- **WHEN** two report operations return the same business structure
- **THEN** their shared schema is available from a single named component
- **AND** the corresponding TypeScript type is accessible through the operation and the component

### Requirement: Preserve the expanded contract

For each published path and method, expanding the generated component references SHALL reproduce the contract derived from the registered routes.

#### Scenario: A field varies by operation

- **WHEN** related operations have different request or response fields or constraints
- **THEN** their expanded schemas preserve those differences, including required fields, nullable values and alternatives
