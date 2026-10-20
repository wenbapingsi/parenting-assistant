## Purpose

定义本地 Alpha 中来源域驱动的最小持久审核收件箱，使待确认资料在刷新和服务重启后仍可发现，同时不
复制业务内容、不绕过来源域权限或触发外部服务。

## ADDED Requirements

### Requirement: Review inbox MUST persist only minimal source-domain task state

The local Alpha MUST maintain household-scoped review items for the initial `child_profile`,
`asq3_report`, `health_exam`, and `knowledge_source` subject kinds. Each item MUST contain only the
opaque task and subject reference, exact source version, controlled action and required-role values,
`open | closed` lifecycle, and the minimal metadata needed to maintain that lifecycle. Per-member read
presentation MUST be stored only as a minimal household/item/member/read-time marker. An item MUST be
reported unread for that member after the item is updated or reopened later than the marker.

The inbox MUST NOT copy or retain a nickname, title, report field, correction diff, note, source filename,
document body, original file, OCR/RawDocument evidence, provider request or response, credential, or
AnythingLLM/RAGFlow workspace/document coordinate. The source domain MUST remain authoritative for the
subject's content, current version, lifecycle, permissions, and business transition.

Only open items MUST appear in the ordinary inbox response. Reconciliation MUST be idempotent for the
same subject version and action. Resolving or superseding the authoritative source state MUST close or
replace its projected task without using the inbox as a source-content backup.

#### Scenario: Repeated refresh sees the same pending source

- **WHEN** an authorized member refreshes the inbox repeatedly while an exact ASQ-3 draft is unchanged
- **THEN** the same open review item is returned without creating duplicate tasks
- **AND** no ASQ field, source file, OCR evidence, or filename is copied into the inbox record

#### Scenario: Source task is resolved

- **WHEN** the authoritative source domain confirms, discards, publishes, cleans, repairs, or otherwise
  resolves the action represented by an open item
- **THEN** reconciliation closes that task so it no longer appears in ordinary GET results
- **AND** closing the task does not delete or rewrite the authoritative source object

#### Scenario: Source version creates a new review obligation

- **WHEN** a later exact source version requires review after an earlier item's lifecycle or read state
- **THEN** the inbox represents the new version as the applicable open task
- **AND** the prior read state cannot hide the new review obligation

### Requirement: Review actions and role hints MUST be closed and non-authorizing

The inbox MUST accept only these action and role combinations:

- `confirm_child_profile` with `family_steward`;
- `review_asq3_report` with `family_steward`;
- `review_health_exam` with `family_steward`;
- `publish_knowledge_source` with `system_admin`;
- `resume_knowledge_publication` with `system_admin`;
- `retry_knowledge_cleanup` with `system_admin`;
- `repair_knowledge_index` with `system_admin`.

The source mapping MUST be closed as follows: profile draft to `confirm_child_profile`; ASQ-3 draft to
`review_asq3_report`; health-exam draft to `review_health_exam`; knowledge `draft` to
`publish_knowledge_source`; knowledge `publish_pending` to `resume_knowledge_publication`; knowledge
`cleanup_pending | cleanup_failed` to `retry_knowledge_cleanup`; and published knowledge with
`remote_missing | ambiguous | unavailable` synchronization state to `repair_knowledge_index`.

An item MAY report whether the current member can act, but that result MUST be a presentation hint only.
Opening an item MUST navigate to the existing source workspace, where the source domain MUST re-read the
current object and enforce its existing session, role, CSRF, exact-version, review, confirmation, and
external-effect rules. The inbox MUST NOT expose a direct or bulk confirmation mutation.

#### Scenario: Family steward opens a report item

- **WHEN** the active family steward opens an ASQ-3 or health-exam review item
- **THEN** the Web UI navigates to the corresponding existing report workspace
- **AND** the report domain still requires its ordinary evidence review and exact-version confirmation

#### Scenario: Non-admin sees a knowledge task

- **WHEN** a member without `system_admin` authority can see a knowledge-source review item
- **THEN** the item is presented as view-only rather than granting a publish, cleanup, or repair action
- **AND** the knowledge-source API continues to reject unauthorized mutation

#### Scenario: User tries to process several items together

- **WHEN** multiple inbox items are open
- **THEN** the inbox provides no bulk confirm, publish, cleanup, repair, or close operation
- **AND** each source object must be processed through its own existing workflow

### Requirement: Authoritative inbox reads MUST preserve partial-source uncertainty

`GET /pilot/v1/review-inbox?limit=50` MUST require an authenticated local Alpha session, apply a bounded
limit no greater than 50, reconcile sources under the current household authority, and return only open
items visible to that member. The response MUST expose the per-member `read` presentation and identify
sources whose reconciliation did not complete as `incompleteSources`.

Every GET, including a cursor page, MUST atomically claim a monotonically increasing household generation
lease in the database before reading any source. Reconciliation MUST check that lease is still current
in the same transaction that applies projection changes. A superseded generation MUST NOT create,
refresh, reopen, or close items and MUST NOT overwrite a newer projection. Its response MUST mark all
four sources as `incompleteSources`, even when its source reads succeeded or the returned open set is
empty; it MUST NOT report an authoritative zero. This database fence MUST apply across concurrent
requests and service processes independently of the browser's session/request-generation fence.

When more open items remain after the bounded page, the response MUST expose an opaque `nextCursor`.
The overview MUST offer an explicit “加载更多” action that requests that cursor, preserves already
rendered items, rejects duplicate item IDs, and does not describe the loaded-page count as the total.
A later-page failure MUST retain the pages already rendered and permit retry. Refreshing or returning to
the overview MUST restart from the newest first page rather than reusing an old cursor.
The overview MUST accumulate `incompleteSources` across the loaded pagination chain. A successful later
page MUST NOT clear earlier uncertainty; only an explicit refresh from the first page may rebuild that
state. New tasks may sort before an old cursor, so later-page success MUST NOT imply a complete total.

A failed, cancelled, unauthorized, corrupt, or unavailable source MUST NOT be interpreted as zero pending
items and MUST NOT cause that source's existing items to be closed merely because they were not observed.
Only subject kinds explicitly completed during that reconciliation MAY have disappeared tasks closed.
Items from sources that completed successfully MAY remain available. The response/UI MAY state that there
are no pending items only when every source applicable to the current member completed successfully and
the resulting open collection is empty.

GET and reconciliation MUST NOT call a generation provider, OCR, Docling, catalog lookup, AnythingLLM,
or RAGFlow, and MUST NOT start a background processing job.

#### Scenario: Every source completes with no open item

- **WHEN** all applicable profile, ASQ-3, health-exam, and knowledge-source reconciliations succeed and
  the authorized open set is empty
- **THEN** the inbox may display an authoritative zero/complete state

#### Scenario: Knowledge reconciliation fails

- **WHEN** the other applicable sources reconcile successfully but the knowledge-source catalog cannot
  be read
- **THEN** successful-source items remain usable and knowledge is reported as incomplete
- **AND** the response and dashboard do not claim that all review work is complete or has zero items

#### Scenario: Older source snapshot finishes after a newer request

- **WHEN** GET A claims a household generation before reading sources, GET B claims a newer generation
  and reconciles newer source state, and GET A then attempts reconciliation
- **THEN** GET A applies no projection changes and cannot overwrite the state reconciled by GET B
- **AND** GET A reports all four sources as incomplete and cannot claim authoritative zero, even if
  its source reads succeeded and its returned open set is empty

#### Scenario: Inbox is refreshed

- **WHEN** an authenticated member enters or returns to `#/overview`, or explicitly refreshes the inbox
- **THEN** the browser performs one bounded same-origin GET and renders only the strict response
- **AND** the read does not invoke any provider, parser, OCR service, or knowledge engine

#### Scenario: More than one bounded page is open

- **WHEN** the first inbox page returns a `nextCursor` and the member chooses “加载更多”
- **THEN** the browser requests the next bounded page with that opaque cursor and appends unique items
- **AND** a failed later-page request leaves the already rendered items available instead of replacing
  them with an error or an incorrect total

### Requirement: Marking one item read MUST NOT resolve its business action

`POST /pilot/v1/review-inbox/:itemId/read` MUST require the current authenticated member, same-origin
CSRF, an open visible item, and an empty JSON body. It MUST persist only that member's read presentation
state. It MUST NOT change the item's open lifecycle, confirm or modify a source, call a source mutation,
or cause any provider/OCR/AnythingLLM effect.

The operation MUST NOT reveal whether a missing, closed, other-household, or otherwise unauthorized item
exists. A timeout, conflict, or storage failure MUST leave the browser item visibly unread until an
authoritative retry succeeds.

#### Scenario: Member marks an item read

- **WHEN** an authorized member posts an empty JSON body for one visible open item's read endpoint
- **THEN** that member's later inbox response presents the item as read
- **AND** the item remains open until its source-domain action is actually resolved

#### Scenario: Another member views the same open item

- **WHEN** one member marked an item read and another authorized member loads the inbox
- **THEN** the second member's read presentation is not inferred from the first member
- **AND** both views still derive business-open state from the same authoritative source action

#### Scenario: Read target is not accessible

- **WHEN** a client submits a missing, closed, stale, other-household, or unauthorized item ID
- **THEN** the server returns a fixed non-disclosing failure and changes no review or source record

### Requirement: Management overview MUST render the server-authoritative review inbox safely

The `#/overview` workspace MUST replace the E1.4 browser-derived pending summary with the server inbox.
It MUST distinguish unauthenticated, loading, ready-empty, ready-list, error, and partial-source states.
It MUST expose an explicit refresh action and per-item navigation, and MUST label navigation as “去处理”
only when the current member can act; otherwise it MUST be view-only.

When the bounded response has another page, the workspace MUST expose “加载更多”, prevent concurrent
refresh/read/page mutations for that request, and keep the displayed count explicitly scoped to loaded
items. An absent `nextCursor` MUST NOT clear uncertainty retained from an earlier loaded page.

Subject/action mappings MUST navigate only to `#/child/basic`, `#/child/asq` (with any supported legacy
alias normalized by the router), `#/child/health`, or `#/knowledge`. The hash MUST NOT contain item IDs,
subject IDs, filenames, or content. Only an unread item MAY offer a single-item mark-read control. The UI
MUST NOT offer bulk confirmation or imply that read means confirmed/resolved.
Inbox navigation MUST force the target source module to re-read authoritative state rather than reuse
a prior ready cache. Unsaved child-profile input MUST still pass the existing overwrite confirmation
before that reload.

#### Scenario: A later page succeeds after an incomplete page

- **WHEN** any loaded page reports incomplete sources and a later cursor page reports all sources complete
- **THEN** the overview retains the earlier uncertainty even if no further cursor is returned
- **AND** only an explicit refresh from the first page may rebuild the completeness state

#### Scenario: Inbox navigation encounters unsaved profile input

- **WHEN** a member chooses an inbox profile action while the target module has unsaved input
- **THEN** the existing overwrite confirmation is required before reloading authoritative profile state
- **AND** declining preserves the unsaved input

Leaving overview, logout, session loss, and account switch MUST abort/detach in-flight inbox operations
and advance the existing request/session generation fence. A late prior-member response MUST NOT populate
the next member's items, counts, read state, empty state, or errors.

#### Scenario: Inbox has open items after service restart

- **WHEN** the Alpha service restarts and the same authorized member returns to `#/overview`
- **THEN** the Web UI restores open items and read presentation from the server rather than browser memory

#### Scenario: One source is incomplete

- **WHEN** GET returns usable open items together with a non-empty incomplete-source set
- **THEN** the overview displays the usable items, may retain prior open projections from that incomplete
  source, and states “当前列表不是完整最新状态，缺失来源不按 0 计算”
- **AND** it does not render a global zero or all-complete conclusion

#### Scenario: Account switches while GET is in flight

- **WHEN** a previous member's inbox response arrives after logout or account switch
- **THEN** the response is discarded by the session/request fence
- **AND** none of its task or read presentation appears for the new member

#### Scenario: User opens a task

- **WHEN** the user chooses an inbox item's “去处理” or “查看” action
- **THEN** the browser navigates to the mapped existing workspace without putting private IDs in the hash
- **AND** navigation itself performs no source mutation or external-service call
