## ADDED Requirements

### Requirement: Managed Alpha lifecycle SHALL preserve the exact foreground composition

The system SHALL retain `alpha:web` as a foreground diagnostic command and SHALL provide explicit
`alpha:web:up`, `alpha:web:status`, `alpha:web:restart`, `alpha:web:stop`, and `alpha:web:logs`
commands for the same exact loopback HTTPS composition. `up` and `restart` SHALL complete the same
toolchain, secret-bundle, configuration, database-contract and fixed-port preflight before starting
the service. Managed mode SHALL NOT change host, port, quick-login, provider, OCR, database, safety
or production-readiness behavior.

#### Scenario: Operator starts the managed Web UI

- **WHEN** no Alpha process owns the fixed port and the existing foreground preflight succeeds
- **THEN** `alpha:web:up` starts the exact HTTPS entrypoint detached from the terminal
- **AND** reports its PID and fixed `https://127.0.0.1:3444` URL without printing secrets

#### Scenario: Operator keeps foreground diagnostics

- **WHEN** the operator runs `alpha:web`
- **THEN** the service remains attached to that terminal with the existing signal forwarding and
  exit behavior

### Requirement: Managed lifecycle SHALL distinguish managed, stopped and unmanaged service state

Status SHALL report whether the managed process is running, starting, stopped, stale, conflicting,
or whether port 3444 is occupied by an unmanaged process. `up`, `restart`, and `stop` SHALL refuse
to terminate or replace an unmanaged port occupant. A repeated `up` for the same running managed
process SHALL be idempotent.

#### Scenario: A foreground Alpha already owns port 3444

- **WHEN** no valid managed state exists and the fixed port accepts connections
- **THEN** status reports an unmanaged service
- **AND** managed stop/restart refuses to signal it and tells the operator to use the original
  foreground terminal

#### Scenario: Managed state refers to another process

- **WHEN** the recorded PID is live but its command no longer matches the recorded Node executable
  and exact Alpha entrypoint
- **THEN** the launcher reports a conflict and sends no signal

### Requirement: Runtime metadata SHALL remain outside the exact secret bundle

The managed launcher SHALL store runtime metadata in `<secret-root>.runtime`, never in the exact
secret bundle. The runtime directory SHALL be canonical, same-user and mode `0700`; state and log
files SHALL be regular same-user files with mode `0600`. The exact-version state SHALL contain only
process identity metadata and SHALL contain no credential, DSN, proof, provider payload, family
content or document value.

#### Scenario: Runtime directory or state is unsafe

- **WHEN** the directory is a symlink, has wider permissions, belongs to another user, or the state
  file has an unexpected type, mode, shape or size
- **THEN** every managed mutation fails closed without starting or signalling a process

### Requirement: Managed stop SHALL be bounded and non-destructive

The launcher SHALL validate the live process identity before sending `SIGTERM`, wait a bounded time
for process exit and fixed-port closure, and remove only the exact validated state file after normal
exit. It SHALL NOT automatically send `SIGKILL`, delete logs, delete databases, or modify the secret
bundle.

#### Scenario: Managed process does not stop in time

- **WHEN** the validated managed process remains live after the bounded normal-stop interval
- **THEN** the command fails with an actionable fixed error
- **AND** does not escalate to a stronger signal or broader cleanup

### Requirement: Conventional secret-root discovery SHALL not weaken secret validation

When `PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT` is absent, the launcher SHALL use
`~/.parenting-assistant-alpha-private/alpha-secrets`. An explicitly supplied value SHALL override
that convention and SHALL remain mandatory-nonempty and canonical. In both cases the existing exact
secret loader SHALL validate the directory, ownership, permissions, fixed file inventory and file
contents before `up`, `restart`, `doctor`, or foreground `web` may start the service.

#### Scenario: Conventional private bundle exists

- **WHEN** the operator runs a launcher command in a new terminal without exporting the secret root
- **THEN** the launcher resolves the conventional path and still applies the full exact bundle
  validation before startup

### Requirement: Managed log reads SHALL be bounded and secret-free by construction

The managed process SHALL inherit the exact Alpha's silent log configuration. `alpha:web:logs`
SHALL read at most the final 64 KiB and 200 lines from the private regular log file and SHALL NOT
open the secret bundle or database merely to show logs.

#### Scenario: Operator inspects logs while the service is stopped

- **WHEN** a private managed log exists
- **THEN** the command returns only the bounded tail and leaves the log, database and secret bundle
  unchanged
