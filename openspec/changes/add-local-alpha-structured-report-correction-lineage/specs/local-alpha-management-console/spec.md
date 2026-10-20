## ADDED Requirements

### Requirement: Structured-report workspaces MUST expose correction as an explicit child workflow

The ASQ-3 and health-exam saved-list workspaces MUST offer “创建修正版” only for a report that the
authoritative response marks current confirmed and correctable. Starting the action MUST open a local
correction editor initialized from that authoritative projection without yet saving a child. Saving MUST
submit the exact parent version, the complete changed business payload, and any explicit replacement
source; an unchanged form/source MUST NOT create a correction draft. It MUST NOT unlock, mutate, or
optimistically hide the parent. A draft, non-current predecessor, deactivated report, unauthorized role,
or report with an active correction draft MUST NOT present an effective correction action.

The editor MUST identify the child as a pending correction and retain navigation to its labelled parent
without exposing raw report or lineage IDs. Cancel without a saved mutation returns to the list; discard
uses the existing draft lifecycle and leaves the parent current. Parser/OCR/model actions remain separate
explicit operations and MUST NOT start merely because a correction editor opened.

ASQ-3 and health-exam saves MUST use one browser-side end-to-end deadline covering optional local
source reading, Base64 preparation, and the same-origin mutation request; the request timeout MUST NOT
start a second full deadline after file preparation. Timeout MUST abort the owned operation, restore the
form controls, retain the input/source and retry identity, and visibly explain that saving timed out and
can be retried. Logout, session loss, or account switch MUST detach and abort the prior member's save;
its late completion MUST NOT clear or populate a newer member's operation. After a correction is saved,
the optional source reload is a distinct operation and MUST be labelled as such rather than extending the
“正在保存” state.

#### Scenario: Member starts an ASQ-3 correction

- **WHEN** an active spouse chooses “创建修正版” on a current confirmed ASQ-3 card
- **THEN** the page opens a correction editor with the existing values and source available under the
  normal authorized preview rules, without persisting a child until a non-empty correction is saved
- **AND** the original card remains read-only and labelled current

#### Scenario: Member opens a historical predecessor

- **WHEN** a member expands a non-current predecessor in ASQ-3 or health history
- **THEN** the page shows history and lineage labels but no action that edits or corrects that predecessor

#### Scenario: Correction creation conflicts

- **WHEN** another account creates a correction draft or changes the parent before the request commits
- **THEN** the page keeps the authoritative list, reports a reloadable conflict, and creates no local
  synthetic editor state

#### Scenario: Retained-source correction save times out

- **WHEN** a member saves a correction while retaining the existing source and file preparation or the
  mutation does not complete within the single save deadline
- **THEN** the page aborts that owned operation, restores the save control, and keeps the entered fields,
  retained source, and idempotent retry coordinates
- **AND** it displays “保存超时，输入和原件仍保留，可重试。”

#### Scenario: Account switches during report save

- **WHEN** the active account changes before an ASQ-3 or health-exam save completes
- **THEN** the old save is aborted and detached, and neither its response nor cleanup can overwrite or
  clear the new account's report operation

### Requirement: Wife confirmation MUST require a freshly loaded typed difference

Before a correction can be confirmed, the Web UI MUST load the server-authoritative schema-specific
difference for the exact child version and its immutable predecessor edge. It MUST render each changed business field with
Chinese labels and before/after values, separately show whether the original changed, and identify an
non-empty correction as the review subject. It MUST NOT compute the authoritative difference from form JSON or
OCR text in browser code.

The confirmation control MUST remain disabled until the active wife explicitly acknowledges the current
difference. The request MUST send literal `reviewedCorrectionDiff: true` with the exact child version;
the server resolves and locks the parent from the child's immutable predecessor edge. Any
field edit, source replacement, reload, conflict, route departure, logout, session loss, or account
switch MUST clear that acknowledgement. Husband UI MAY read the difference but MUST NOT gain a working
confirmation action.

#### Scenario: Wife reviews and confirms a health correction

- **WHEN** the current wife loads the exact health correction difference, reviews every displayed change,
  acknowledges it, and confirms before the child changes or its predecessor stops being current
- **THEN** the UI sends the strict review acknowledgement and reloads the authoritative collection after
  the atomic transition

#### Scenario: Form changes after acknowledgement

- **WHEN** any correction field or source changes after the wife checked the difference acknowledgement
- **THEN** the checkbox clears, confirmation is disabled, and a fresh server difference is required

#### Scenario: Husband views a pending correction

- **WHEN** the husband opens an authorized correction draft
- **THEN** he may review and edit it under existing draft authority but cannot submit wife confirmation

### Requirement: Report history MUST distinguish current, predecessor, and pending correction states

ASQ-3 and health-exam lists MUST group or link revisions without exposing raw lineage coordinates and MUST
show deterministic Chinese labels for current version, numbered revision, pending correction, discarded
attempt, deactivated history, and corrected predecessor. A current badge MUST be based only on the
server's current flag, not on list order, assessment/exam date, or the largest client-visible version.

Active trend/measurement panels MUST render only current confirmed rows while the retained history can
show the entire authorized chain. Independent same-stage reports remain separate roots and MUST NOT be
visually merged as revisions. A linked confirmed-chain delete attempt MUST explain that a single revision
cannot be permanently deleted in this phase; it MUST NOT offer to resurrect a predecessor.

An active correction draft MUST count in the existing in-memory ASQ-3 or health pending category. This
MUST NOT create a durable task, assignee, completion marker, notification, poller, or aggregate endpoint.

#### Scenario: Confirmed correction is reloaded

- **WHEN** an atomic correction confirmation succeeds and the authoritative list reloads
- **THEN** the child is labelled current and appears in active comparison while the parent is labelled
  corrected history and is excluded from active comparison

#### Scenario: Same-stage reassessment is unrelated

- **WHEN** two current ASQ-3 reports have the same questionnaire interval but different roots
- **THEN** the page presents two independent reports rather than a fabricated version chain

#### Scenario: Account switches while a difference is loading

- **WHEN** the browser switches member before a lineage or difference response returns
- **THEN** all editor, difference, acknowledgement, and lineage-detail state is reset
- **AND** the prior member's late response cannot populate the new member's workspace
