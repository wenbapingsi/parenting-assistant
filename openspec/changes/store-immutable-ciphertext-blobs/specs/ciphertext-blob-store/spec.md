## ADDED Requirements

### Requirement: Create an immutable scoped ciphertext object

The service SHALL allocate opaque object keys and bind operations to a configured backend and an opaque storage namespace assigned by the server. Adapters SHALL accept application-encrypted bytes and conditionally create objects without overwriting an existing object.

#### Scenario: Reconcile a repeated write

- **WHEN** the first write succeeds but the caller loses its response and retries with the same identity and ciphertext
- **THEN** the caller can establish which exact object was stored and verify its ciphertext length and SHA-256
- **AND** a conflicting write using that identity and different bytes leaves the original object intact

#### Scenario: Reject a misplaced reference

- **WHEN** the caller presents an object reference outside the configured backend or namespace, or supplies an invalid object key
- **THEN** the operation fails without accessing another scope's object

### Requirement: Read and remove the exact object

A read SHALL return only bytes matching the expected object's version, ciphertext length and SHA-256. Deletion SHALL target the exact object and SHALL be safe to retry.

#### Scenario: Missing or corrupted ciphertext

- **WHEN** the requested object is missing or the retrieved bytes differ from the registered ciphertext
- **THEN** the service reports failure without returning substitute or unverified bytes

#### Scenario: Retry a stale deletion

- **WHEN** an object has already been removed and its deletion is retried
- **THEN** the retry does not remove any different object version

### Requirement: Exercise the same contract across storage backends

The local adapter SHALL atomically publish complete files inside an application-owned private directory and reject unsafe filesystem paths and links. The S3 adapter SHALL use conditional creation and precise versioned operations through an injected client. Errors exposed to callers SHALL omit object contents, credentials and storage paths.

#### Scenario: Verify both adapters before migrating household data

- **WHEN** the storage suite runs with synthetic ciphertext, a private temporary directory and a simulated S3 service
- **THEN** both adapters satisfy the same write, read, integrity and deletion contract
- **AND** existing report, knowledge and credential operations continue to use their existing stores
