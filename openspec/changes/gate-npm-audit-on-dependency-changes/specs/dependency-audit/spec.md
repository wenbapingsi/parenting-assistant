## ADDED Requirements

### Requirement: Classify committed dependency inputs before audit

CI and independent QA SHALL use the same offline classifier over two exact Git commits. The classifier SHALL compare npm dependency inputs and fail closed if the comparison cannot be established.

#### Scenario: An npm dependency input changes

- **WHEN** an npm resolution field, workspace inventory, lockfile semantics or resolution configuration changes
- **THEN** the gate reports `TRIGGERED_DEPENDENCY_CHANGE`
- **AND** CI runs a separate `npm audit --audit-level=high` on the event head
- **AND** independent QA requires applicable authorization for the exact candidate before any online audit

#### Scenario: Dependency inputs are unchanged

- **WHEN** the changes only affect source, documentation, ordinary manifest text or JSON formatting
- **THEN** the gate reports `NOT_TRIGGERED_DEPENDENCY_UNCHANGED`
- **AND** the receipt records the dependency decision without an audit result

#### Scenario: Required evidence is unavailable or invalid

- **WHEN** an exact commit or input is missing, a workspace is unsupported or inconsistent, or the classifier cannot be verified
- **THEN** the gate reports `INDETERMINATE_BLOCKED` and fails without contacting the registry

### Requirement: Disable implicit npm audit in automated dependency operations

Automated npm dependency installation, updates, removal, deduplication and pruning SHALL explicitly disable implicit audit. Application image build contexts SHALL continue to exclude `.npmrc`.

#### Scenario: CI installs or an image build prunes dependencies

- **WHEN** the automation installs or prunes dependencies
- **THEN** the npm command includes `--no-audit`
