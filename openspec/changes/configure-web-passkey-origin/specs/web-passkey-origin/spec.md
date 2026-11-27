## ADDED Requirements

### Requirement: Bind the browser origin and WebAuthn relying party at startup

The Web application SHALL obtain its HTTPS origin and exact relying-party DNS hostname from paired deployment settings. In configured mode the server SHALL use that origin for WebAuthn, browser requests and session validation, while continuing to listen on the local TLS interface. Request forwarding metadata SHALL NOT select the trusted origin.

#### Scenario: Configured domain through a reverse proxy

- **WHEN** the browser visits the configured origin through a proxy that verifies upstream TLS and preserves Host and Origin
- **THEN** the member can use the Web console and both API prefixes with same-origin, CSRF and Passkey verification
- **AND** development quick login, proof redemption and legacy development session cookies cannot authorize access on this domain

#### Scenario: Open the configured public landing page from a sibling site

- **WHEN** a browser navigates to the configured root from another site under the same parent domain with no Origin header and a top-level document destination
- **THEN** the application serves the public sign-in document
- **AND** same-site subresource fetches and cross-origin API calls still require the established same-origin checks

#### Scenario: Incorrect origin or incomplete configuration

- **WHEN** only one setting is given, an origin is not canonical HTTPS, or the RP ID differs from the origin hostname
- **THEN** startup rejects the invalid configuration
- **AND** a request with an unconfigured Host or a state-changing request with an unconfigured Origin is refused even if it carries forwarding headers naming the configured domain

#### Scenario: Existing local installation

- **WHEN** both settings are absent
- **THEN** the original loopback IP and localhost entry retain their respective login methods and existing passkey sessions remain compatible

### Requirement: Retain account ownership when enrolling on a different domain

An existing member SHALL be able to bind a new passkey for the selected domain using their current recovery code. Successful recovery SHALL retain the account, household, role, shared child information and private conversation owner.

#### Scenario: Two members use the new origin

- **WHEN** one member registered at localhost recovers on the configured domain and the second member enrolls with their first claim code
- **THEN** each can sign out, sign in and access shared household records and their own private history
- **AND** recovery invalidates the first member’s superseded passkey, old recovery code and old sessions; replacing a recovery code after a fresh passkey assertion preserves current sessions
