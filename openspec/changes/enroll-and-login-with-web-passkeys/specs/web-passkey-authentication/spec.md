## ADDED Requirements

### Requirement: Enroll an existing account in the browser

The application SHALL issue a short-lived WebAuthn challenge at the trusted localhost origin and require user verification before redeeming a valid member claim.

#### Scenario: Member completes enrollment

- **WHEN** a member submits a current claim and completes the device prompt
- **THEN** the database atomically consumes the claim, binds the verified credential to the original account, saves the recovery digest and opens a device session
- **AND** the browser presents the recovery code once for private offline storage and opens the member workspace

#### Scenario: Member cancels and retries

- **WHEN** the member cancels the device prompt before verification
- **THEN** the claim remains redeemable until expiry, replacement or withdrawal

### Requirement: Return to the same member workspace

The application SHALL authenticate a returning member through a verified discoverable credential and enforce the existing household and private conversation permissions.

#### Scenario: Two members share household records

- **WHEN** each member signs in on their own device after enrollment
- **THEN** both retain access to the family profile and each can retrieve only their own ordinary conversation history

#### Scenario: End one device session

- **WHEN** a member signs out
- **THEN** the server invalidates that session and allows a new verified sign-in with the same credential

#### Scenario: Family members use the same network

- **WHEN** signed-in members access business APIs from a shared IP
- **THEN** the server counts requests separately for each verified member, keeps authentication and anonymous requests limited by IP, and answers with HTTP 429 when a quota is exhausted
