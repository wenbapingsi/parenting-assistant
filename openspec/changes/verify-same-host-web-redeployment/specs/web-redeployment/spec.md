## ADDED Requirements

### Requirement: Keep family data usable when replacing the Web application

The service SHALL support replacing a Web process on the same host while retaining its durable stores and deployment identity.

#### Scenario: Sign in again after replacing the process

- **WHEN** a member has uploaded a report and the administrator has configured a provider, and a new Web process starts against the same installation
- **THEN** the member can sign in to the existing account, reopen the report, download the same original bytes and save and reopen a new record
- **AND** the administrator can use the previously configured provider through the application without entering its credential again

### Requirement: Check the existing installation before serving members

A replacement configured to use an existing installation SHALL check its required bindings before opening the member listener. The logical sign-in origin and RP ID SHALL remain bound to the original Web deployment. A missing or inconsistent binding SHALL result in an actionable diagnostic that excludes secrets and personal data.

#### Scenario: A replacement is pointed at the wrong data

- **WHEN** a required database, original-file store or decryption key no longer matches the recorded installation
- **THEN** startup fails before member traffic is accepted or an empty household is created
- **AND** correcting the binding allows the process to start with its existing data

#### Scenario: An existing file catalog is inconsistent with its originals

- **WHEN** a protected replacement opens a file knowledge catalog whose original files disagree with the index
- **THEN** the replacement withholds member access and preserves those files for recovery
