## ADDED Requirements

### Requirement: Management-console overview SHALL use the authoritative review inbox

The authenticated `#/overview` workspace SHALL render review work from the server-side review inbox
rather than deriving a count from whichever source panels the current browser happened to load. It
SHALL distinguish unauthenticated, loading, ready-empty, ready-list, error, and partial-source states.
It SHALL NOT present a failed or incomplete read as zero work.
An inbox response superseded by a newer household database generation SHALL mark every source
incomplete; the overview SHALL preserve that uncertainty even when the returned open collection is empty.

If the bounded response has a `nextCursor`, the workspace SHALL expose “加载更多”, append only unique
items, describe the count as loaded rather than total, and retain prior pages if the next-page request
fails.
The workspace SHALL retain the union of `incompleteSources` from every loaded page until an explicit
refresh from the first page. Later-page success or an absent `nextCursor` SHALL NOT clear uncertainty
or imply a complete total, since new tasks may sort before an old cursor.

Entering or returning to `#/overview` SHALL perform one bounded inbox read. The workspace SHALL also
offer an explicit refresh and a per-item mark-read action. Marking an item read SHALL be described as a
member-local presentation state, not confirmation or resolution of the source record.

Each item SHALL use code-owned Chinese labels and SHALL navigate only to the existing canonical source
workspace. The overview SHALL NOT display or place in the hash a subject ID, filename, source body,
provider coordinate, or other private object coordinate. It SHALL NOT provide bulk confirmation,
publication, cleanup, or another inline source-domain mutation.
Inbox navigation SHALL force the target module to re-read source authority rather than reuse a ready
cache. Reloading a child profile with unsaved input SHALL retain the existing overwrite confirmation.

Leaving the overview, logging out, expiring the session, or switching accounts SHALL cancel its pending
list and mark-read requests and advance the existing session/request-generation fence. A late response
from a previous route or member SHALL NOT change the current member's list, count, read state, empty
state, or error state.

#### Scenario: Member returns after resolving a source item

- **WHEN** an authenticated member leaves `#/overview`, resolves an item in its existing source
  workspace, and returns to `#/overview`
- **THEN** the client performs a fresh bounded inbox read instead of reusing the prior ready snapshot
- **AND** the source domain remains responsible for authorization and the actual business mutation

#### Scenario: One source cannot be reconciled

- **WHEN** the inbox response identifies one or more incomplete sources
- **THEN** the overview keeps available items visible and states that the list is not completely current
- **AND** it does not present the missing source or global work count as authoritative zero

#### Scenario: Previous-account response arrives late

- **WHEN** an inbox list or mark-read response for the previous member arrives after logout or account
  switch
- **THEN** the client discards that response through the route/session/request-generation fence
- **AND** no previous-member item, count, read state, or error is rendered for the current member
