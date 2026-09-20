## Purpose

Define a source-backed ASQ-3 report workspace in which an authenticated family can retain multiple
age-stage results, explicitly confirm their transcription, and compare domain status over time without
automatic scoring or diagnostic claims.

## ADDED Requirements

### Requirement: ASQ-3 reports MUST be independent child records

The local Alpha MUST store each ASQ-3 report under a stable household-scoped report coordinate that is
independent from the basic child-profile revision. It MUST support the ASQ-3 questionnaire intervals
2, 4, 6, 8, 9, 10, 12, 14, 16, 18, 20, 22, 24, 27, 30, 33, 36, 42, 48, 54, and 60 months. It MUST
allow multiple reports with the same interval and MUST NOT silently overwrite, merge, average, or
deduplicate a reassessment. The local Alpha MUST cap each household at 256 retained reports, counting
discarded drafts and deactivated reports, and MUST reject a new report explicitly at capacity without
blocking an exact replay of an existing report coordinate.

#### Scenario: Child is reassessed at the same stage

- **WHEN** the family saves two valid reports with the same questionnaire interval and different
  report coordinates
- **THEN** both reports remain independently visible with their own source, assessment date, result,
  provenance, and lifecycle

#### Scenario: Basic profile changes

- **WHEN** the family edits, confirms, or deactivates the basic child profile
- **THEN** no ASQ-3 report identity, source, score, zone, or lifecycle is replaced or rewritten

### Requirement: Every report MUST retain a reviewed structured ASQ-3 result

Each report MUST contain one questionnaire interval, one valid assessment date, and exactly the five
domains communication, gross motor, fine motor, problem solving, and personal-social. Each domain MUST
contain a finite score from 0 through 60 and exactly one source-reported zone: on schedule, monitoring,
or below cutoff. The system MAY retain bounded notes but MUST NOT retain questionnaire item text,
calculate a proprietary cutoff, or infer a zone from the score. Notes MUST admit ordinary Unicode and
line feeds but reject other control characters consistently at API, persistence, and browser boundaries.

The Web UI MUST require the user to acknowledge comparison with the source before creating a draft.
It MUST label the values as manually entered report results and MUST NOT present them as OCR output,
diagnosis, or application-generated scoring.

#### Scenario: Family transcribes a complete result

- **WHEN** an authenticated spouse selects a valid source, enters all five valid scores and zones, and
  acknowledges source review
- **THEN** the system creates one source-backed ASQ-3 draft containing exactly those structured values

#### Scenario: Result is incomplete or unsupported

- **WHEN** input omits a domain, uses an unsupported interval or zone, contains a non-finite or
  out-of-range score, includes extra fields, or lacks review acknowledgement
- **THEN** the system rejects it without storing a partial report or source

### Requirement: Every report MUST keep one protected source

A report draft MUST be created with exactly one non-empty PDF, JPEG, or PNG source within the code-owned
file limit. The system MUST verify canonical transport encoding, decoded byte count, and media signature
before storage. Structured results and source content MUST be protected before PostgreSQL persistence,
and protection context MUST bind household, report, payload type, and source chunk order.

An authenticated active spouse MAY download the exact retained source as an attachment. The service
MUST NOT render it inline, parse it, execute it, send it to OCR or generation providers, expose it to
the other household, or put its content or file name in logs or browser storage.

#### Scenario: Authorized member downloads a source

- **WHEN** an active spouse requests a report belonging to the same household
- **THEN** the service verifies the protected container and returns the original bytes with its admitted
  media type, attachment disposition, no-store behavior, and content sniffing disabled

#### Scenario: Claimed type does not match bytes

- **WHEN** an upload declares PDF, JPEG, or PNG but the decoded bytes lack that type's required signature
- **THEN** the system rejects the request before creating a report or retaining any source bytes

### Requirement: Report lifecycle MUST require explicit family review

Either authenticated active spouse MUST be able to create and discard a draft. Only the authenticated
wife/family steward MUST be able to confirm a draft or deactivate a confirmed report. Confirmation MUST
preserve the exact structured payload and source; deactivation MUST remove the report from active trend
views without rewriting or deleting its retained history. Exact retries MAY return the already completed
state, while a different, stale, absent, or wrong-state target MUST fail without mutation.

#### Scenario: Husband uploads and wife confirms

- **WHEN** the husband creates an ASQ-3 draft and the authenticated wife confirms that exact draft
- **THEN** the same report and source become confirmed with wife confirmation provenance

#### Scenario: Husband attempts confirmation

- **WHEN** the authenticated husband submits a confirmation or deactivation request
- **THEN** the system rejects it without changing the report, source, timestamps, or trend

#### Scenario: Wife deactivates a report

- **WHEN** the wife deactivates one confirmed report
- **THEN** that report remains in retained history but no longer contributes to the active trend matrix

### Requirement: Growth comparison MUST preserve stage meaning

The Web UI MUST show active confirmed reports ordered deterministically by assessment date and stable
report coordinate. It MUST present each report as a distinct stage row and each domain as a score plus
its source-reported zone. Same-stage reassessments MUST stay separate. The first release MUST NOT draw a
raw-score growth-rate line, normalize against undistributed cutoff tables, diagnose delay, or claim that
a larger raw score on a later questionnaire proves faster development.

#### Scenario: Multiple stages are confirmed

- **WHEN** the family has confirmed reports from multiple assessment dates or questionnaire intervals
- **THEN** the trend view displays every active report and all five score/zone pairs in deterministic
  order, making zone changes visible without fabricating a cross-form growth rate

#### Scenario: Only a draft exists

- **WHEN** a report has not been confirmed or has been deactivated
- **THEN** it remains labelled in report history but is excluded from the active trend matrix

### Requirement: ASQ-3 persistence MUST respect local authority and purge boundaries

Every report operation MUST require the existing authenticated loopback session and a fresh active
household/member authority check. PostgreSQL rows MUST use household-scoped FORCE RLS and narrow runtime
grants. Household stop-use MUST block all normal ASQ-3 operations, and successful active-payload purge
MUST remove every report payload and source before reporting completion.

Public errors, logs, metrics, migration evidence, and browser persistence MUST NOT contain report
content, scores, zones, dates, file names, source bytes, ciphertext, or stable raw family coordinates.

#### Scenario: Spouse requests another household's report

- **WHEN** a session submits a report coordinate outside its active household
- **THEN** the request returns the same non-enumerating result as an absent coordinate and reveals no
  content, source, provenance, size, timing, or existence signal

#### Scenario: Household purge completes

- **WHEN** the maintenance purge reports successful active-payload removal
- **THEN** no ASQ-3 structured payload, protected source, lifecycle metadata, or keyed source fingerprint
  for that household remains in active storage
