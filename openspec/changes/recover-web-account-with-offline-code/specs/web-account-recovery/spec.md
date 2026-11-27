## ADDED Requirements

### Requirement: Recover an existing member using the saved recovery code

The Web application SHALL allow the holder of an eligible member’s current recovery code to register a new passkey at the trusted localhost origin. The short-lived registration challenge SHALL be single-use and bound to the requesting browser. The code alone SHALL NOT establish a session.

#### Scenario: Replace a lost passkey

- **WHEN** a member supplies the recovery code from initial enrollment or a previous recovery and verifies a new credential with the device prompt
- **THEN** the server atomically installs that credential, consumes the code, replaces all prior passkey sessions for that account, stores the new recovery digest and opens a session for the same account, household and member
- **AND** the member can access the original shared family records and their own conversation history, and the replacement recovery code is shown once for offline storage

#### Scenario: Cancellation, expiry or invalid proof

- **WHEN** the device prompt is cancelled, the challenge expires, or registration verification fails
- **THEN** no recovery is committed, and the still-current recovery code can start another attempt
- **AND** the original credential and existing sessions continue to work

#### Scenario: Conflicting and stale attempts

- **WHEN** two valid registrations race with one recovery code or an old challenge is completed after successful recovery
- **THEN** at most one replacement commits and the superseded code, old passkey and previous sessions cannot regain access
- **AND** another member’s credentials and sessions continue to work

#### Scenario: Ineligible account or unavailable code

- **WHEN** a code is unknown, superseded or associated with a disabled member or inactive household
- **THEN** the request is denied without exposing family identity and without issuing a session
- **AND** registration and recovery secrets are excluded from application logs, URL parameters and browser storage

### Requirement: Obtain a replacement recovery code after fresh passkey verification

The Web application SHALL allow the owner of a current passkey-authenticated session to replace their recovery code after completing a new, purpose-bound passkey assertion. The application SHALL preserve the registered passkey and all current sessions when replacing only the recovery code.

#### Scenario: New recovery code was lost before it could be saved

- **WHEN** the member signs in with their registered passkey, explicitly requests another code and passes a fresh passkey check in that session
- **THEN** the application presents a replacement code once and invalidates both the superseded code and outstanding recovery attempts based on it
- **AND** a cancelled check, stale challenge, different session or ordinary login cannot rotate a code
