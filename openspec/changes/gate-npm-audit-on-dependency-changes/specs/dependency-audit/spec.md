## ADDED Requirements

### Requirement: Classify committed dependency inputs before audit

CI and independent QA SHALL use the same offline classifier over two exact Git commits. The classifier SHALL compare npm dependency inputs and fail closed if the comparison cannot be established.

#### Scenario: An npm dependency input changes

- **WHEN** an npm resolution field, workspace inventory, lockfile semantics or resolution configuration changes
- **THEN** the gate reports `TRIGGERED_DEPENDENCY_CHANGE`
- **AND** CI runs a separate `npm audit --audit-level=high` on the same exact checkout used by verify, which fails if the audit fails
- **AND** independent QA requires applicable authorization for the exact candidate before any online audit

#### Scenario: Dependency inputs are unchanged

- **WHEN** the changes only affect source, documentation, ordinary manifest text, lockfile license or funding metadata, or JSON formatting
- **THEN** the gate reports `NOT_TRIGGERED_DEPENDENCY_UNCHANGED`
- **AND** the receipt records the dependency decision without an audit result

#### Scenario: Required evidence is unavailable or invalid

- **WHEN** an exact commit or input is missing, a workspace is unsupported or inconsistent, or the classifier cannot be verified
- **THEN** the gate reports `INDETERMINATE_BLOCKED` and fails without contacting the registry

### Requirement: Verify CI candidate identity before audit

CI SHALL apply the decision within verify on the exact tested checkout. Control-file changes SHALL require an independently approved digest before classification.

#### Scenario: PR is behind its event base

- **WHEN** the event test merge has exactly the event base and PR head as its ordered parents
- **THEN** CI compares the event base with that checked-out merge commit
- **AND** changes inherited unchanged from the base do not trigger audit

#### Scenario: CI receives a push

- **WHEN** both event endpoints exist and the checkout equals the event after SHA
- **THEN** CI compares before and after even if they are not in an ancestor relationship
- **AND** missing, zero or deleted event endpoints block verify

### Requirement: Disable implicit npm audit in automated dependency operations

Automated npm dependency installation, updates, removal, deduplication and pruning SHALL explicitly disable implicit audit. Application image build contexts SHALL continue to exclude `.npmrc`.

#### Scenario: CI installs or an image build prunes dependencies

- **WHEN** the automation installs or prunes dependencies
- **THEN** the npm command includes `--no-audit`
