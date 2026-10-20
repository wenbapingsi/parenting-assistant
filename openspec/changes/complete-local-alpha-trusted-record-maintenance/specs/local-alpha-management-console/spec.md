## ADDED Requirements

### Requirement: Structured-record workspaces MUST open on authoritative saved collections

The `#/child/asq`, `#/child/health`, and `#/knowledge` workspaces MUST default to their authorized saved
collection after direct navigation, refresh, login restoration, or browser history restoration. Each
workspace MUST distinguish idle, loading, ready-empty, ready-nonempty, and failed collection states. A
failed or not-yet-completed read MUST NOT be presented as an authoritative empty collection.

Each workspace MUST require an explicit add/import action before showing its creation form. Cancel MUST
return to the collection without a write. A successful create MUST refresh from the authoritative source
before updating saved-list and dashboard state. Validation, conflict, parser, provider, or availability
failure MUST retain the current editor input and MUST NOT replace the last successful collection.

Entering a route or switching between list and create views MUST NOT select/read a local file, start OCR,
Docling or model analysis, call a knowledge engine, upload, persist, confirm, publish, or deactivate a
record. Existing server-side authority, source review, confirmation, publication, external-disclosure,
retention, and lifecycle rules MUST remain authoritative.

#### Scenario: User opens ASQ-3 directly

- **WHEN** an authenticated member opens or refreshes `#/child/asq`
- **THEN** the workspace loads and displays the authorized saved reports or a confirmed empty state
- **AND** the report-import form remains hidden until the member explicitly starts an import

#### Scenario: User opens health exams directly

- **WHEN** an authenticated member opens or refreshes `#/child/health`
- **THEN** the workspace loads and displays the authorized saved exams or a confirmed empty state
- **AND** no source file is selected and no recognition process starts

#### Scenario: Authorized administrator opens knowledge materials

- **WHEN** a member authorized to manage knowledge sources opens or refreshes `#/knowledge`
- **THEN** the workspace first displays the product-managed draft, published, and superseded source list
- **AND** the upload form and knowledge-engine settings are not presented as the default list state

#### Scenario: Collection load fails

- **WHEN** a structured-record collection request fails or is cancelled before an authoritative response
- **THEN** that workspace shows a retryable unavailable state rather than “暂无资料”
- **AND** it does not automatically enter create mode

#### Scenario: Create attempt fails

- **WHEN** an ASQ-3, health-exam, or knowledge-source create attempt fails after the user entered data
- **THEN** the create view retains the reviewable input and original according to its existing memory rules
- **AND** the last successful saved collection remains unchanged

#### Scenario: Account changes while a collection is loading

- **WHEN** a late collection response belongs to the previous authenticated member
- **THEN** it cannot populate the new member's list, editor, empty state, or dashboard summary

### Requirement: Dashboard MUST present an in-memory authoritative pending snapshot

After authentication, the management dashboard MUST derive a bounded pending snapshot from the current
member's existing authoritative profile state, ASQ-3 collection, health-exam collection, and—only when
already authorized—knowledge-source collection responses. It MUST identify pending profile, ASQ-3,
health-exam, and knowledge drafts by category and link each visible category to its canonical workspace.

Each source MUST retain its own `idle`, `loading`, `ready`, or `error` status. The dashboard MUST report
zero for a category only after that source has returned a successful authoritative response. A failed,
cancelled, unauthorized, or not-yet-loaded source MUST be shown as unavailable/not loaded or omitted as
appropriate; it MUST NOT be folded into a misleading all-clear total. Successful sources MAY remain useful
when another source fails.

The snapshot MUST be presentation-only browser memory. It MUST NOT create a task row, queue item, read/
complete marker, assignee, notification, background poll, or new aggregate API. It MUST NOT contain or
persist report IDs, source version IDs, filenames, record content, credentials, or stable family/member
coordinates. Dashboard loading MUST NOT call a model, OCR/parser, catalog lookup, or knowledge engine.

Login, logout, session loss, and account switch MUST invalidate all source states and counts. A successful
mutation affecting a category MUST invalidate and recompute that category from its next authoritative
response. Request-generation fencing MUST prevent an old member's late response from changing the new
member's snapshot.

#### Scenario: All authoritative collections are ready and have no drafts

- **WHEN** every source visible to the current member has loaded successfully and contains no active draft
- **THEN** the dashboard may state that there are currently no pending review items
- **AND** that statement is not made while any visible source is idle, loading, or failed

#### Scenario: Pending drafts exist in several categories

- **WHEN** successful authoritative responses contain a profile draft, two ASQ-3 drafts, one health-exam
  draft, and an authorized knowledge-source draft
- **THEN** the dashboard displays the bounded category counts and links to the corresponding workspaces
- **AND** it does not expose their internal IDs or content

#### Scenario: One source fails while others succeed

- **WHEN** profile, ASQ-3, and health responses are ready but knowledge-source loading fails
- **THEN** the dashboard retains the successful category results and marks knowledge status unavailable
- **AND** it does not report a global zero-pending conclusion

#### Scenario: Member lacks knowledge-catalog authority

- **WHEN** the current authenticated member is not authorized to list managed knowledge sources
- **THEN** the dashboard does not request or reveal knowledge draft counts for that member
- **AND** the remaining authorized categories continue to load normally

#### Scenario: Draft is resolved from its workspace

- **WHEN** a draft is confirmed, discarded, published, or otherwise successfully leaves pending state
- **THEN** the corresponding dashboard category is invalidated and recomputed from the authoritative
  profile/list response before showing the reduced count

#### Scenario: Account switches during dashboard loading

- **WHEN** the browser switches member while one or more prior snapshot reads are in flight
- **THEN** all visible counts return to non-authoritative initial state for the new member
- **AND** late prior-member responses cannot populate the dashboard
