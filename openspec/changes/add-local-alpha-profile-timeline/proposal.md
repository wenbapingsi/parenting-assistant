## Why

The local Alpha stores interests and routine notes as one current profile snapshot. Revision history
proves who confirmed which version, but it does not say when those time-varying facts were observed.
As a child grows, an old preference or sleep schedule can therefore look current, and families cannot
review these facts by age.

## What Changes

- Add a required `observedAt` calendar date to every new basic-profile draft. It applies to interests
  and routine notes, must fall between birth date and today, and is protected with the profile payload.
- Upgrade the protected profile envelope to v2 while reading legacy v1 four-field envelopes without a
  database rewrite. A legacy observation date is derived from its persisted confirmation/update date.
- Present recent profile revisions as an observation timeline with derived age in completed calendar
  months, while preserving lifecycle status and confirmation evidence.
- Add a Web action that keeps nickname/birth date and starts a blank observation for today.
- After initial profile creation, separate stable identity correction from dated observation creation:
  each action has its own strict mutation contract and cannot change the other field group.
- Present stable identity and dated observations as separate Web modules: “基础资料” and “成长日志”. Each
  module defaults to querying saved content and requires an explicit action before showing its add/edit form.
- Keep first-profile entry visually separated by staging identity only in page memory until the first
  growth-journal entry can be saved as one complete draft; warn before explicit reload discards that state.
- Restrict the complete-profile endpoint to empty-active-state bootstrap/recreation at the current history
  high-water mark; active profiles must use the narrow identity or observation contracts.
- Show the complete pending draft for confirmation and collapse only consecutive identical observation
  revisions in the journal presentation without deleting history.
- Recalculate every displayed historical journal age from the current confirmed birth date, falling back
  to the current draft or newest history only when no confirmed identity exists.
- Preserve dirty/conflicted profile state from automatic route reloads, and warn before browser unload or
  explicit logout discards unsaved/page-only input while still clearing it on natural session expiry.
- Project the confirmed observation date and observation age to the generation provider so old
  interests/routines are not represented as current facts.
- Update architecture, requirements, test guidance, and traceability.

## Capabilities

### New Capabilities

- `local-alpha-profile-timeline`: Age-aware manual interest and routine observations inside the
  existing confirmed child-profile lifecycle.

## Non-goals

- A separate database row/table per preference, arbitrary timeline paging, multiple children, or
  automatic inference from chat and documents
- Persisting the pre-bootstrap identity in browser storage or creating an identity-only server revision
- Sending birth date, lifecycle metadata, drafts, or all historical observations to a provider
- Editing a retired revision in place or claiming a clinical developmental trend
- Allowing a stage-record edit to silently rename the child or change the child's birth date
- Allowing a complete-profile write to replace an active draft/confirmed snapshot or reset version history
- Treating the “成长日志” label as support for free-text diaries, photos, inferred milestones, or automatic
  developmental conclusions

## Rollout Assumptions

- No SQL migration is required because profile contents are already protected opaque payloads.
- The newest ten revision presentation bound and existing household purge policy are unchanged.
- This remains an attended, loopback-only Alpha capability.
