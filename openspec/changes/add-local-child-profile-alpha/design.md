## Context

The local real-text Alpha already has a fixed household, two authenticated adult principals, exact
PostgreSQL/RLS attestation, context-bound PAF2 encryption, household deletion, and a provider router.
It does not have durable product memory: stored turns are member-private records, and dynamic provider
mode deliberately excludes those turns from later provider context.

This slice adds one explicit shared-memory object without opening document ingestion or automatic
memory extraction. The family controls a structured draft, the wife confirms it, and conversation
orchestration consumes only the confirmed projection.

## Component Boundaries

- `packages/db` owns strict profile validation, version/CAS behavior, PAF2 protection, principal-scoped
  transactions, RLS-compatible SQL, migration attestation, and deletion/purge integration.
- `packages/local-alpha-core` depends on a narrow read-only `childProfiles.getConfirmed` port. It does
  not save or confirm profiles and never receives draft state during normal composition.
- `apps/pilot-api` owns authenticated HTTP schemas, the fixed-wife confirmation policy, capability
  projection, same-origin/CSRF enforcement, and runtime composition.
- The static Alpha Web UI owns only form state and explicit user actions. Server responses remain the
  authority for versions and capabilities.
- Generation providers remain unaware of the profile repository. They receive only the existing
  family-sensitive request envelope with a minimal `confirmedChildFacts` projection.

## Message Flow

### Save and confirm

1. An authenticated spouse loads `GET /pilot/v1/child-profile`.
2. The browser submits the exact four-field document plus the displayed `expectedVersion` to
   `PUT /pilot/v1/child-profile/draft` with the current CSRF proof.
3. The repository locks the household scope, checks the expected latest version, marks any previous
   draft superseded, protects the exact JSON payload, and inserts the next revision.
4. The wife reviews that returned draft and submits its exact version to
   `POST /pilot/v1/child-profile/confirm`.
5. The server derives wife/family-steward authority from the authenticated principal. The repository
   confirms that draft and supersedes the former confirmed revision in one transaction.

### Later conversation

1. The conversation service performs replay lookup and then verifies active authority.
2. Only after authority succeeds, it reads the confirmed profile through the narrow port.
3. It calculates completed age months from the birth date and current UTC calendar date.
4. It constructs `confirmedChildFacts` containing only `nickname`, `ageMonths`, `interests`, and
   `routineNotes`. Birth date and revision metadata are discarded before orchestration.
5. Local safety and provider orchestration continue unchanged. Dynamic provider composition still
   supplies no prior persisted turn text.

## Data Model

`local_pilot_child_profile_revisions` uses `(household_id, version)` as its primary key. Each revision
has a `draft`, `confirmed`, or `superseded` state, one context-bound encrypted payload, submitting
member/time metadata, and optional confirmation member/time metadata.

The protected payload is an exact canonical versioned JSON envelope:

```json
[
  1,
  {
    "birthDate": "2024-03-15",
    "interests": ["积木", "绘本"],
    "nickname": "豆豆",
    "routineNotes": "通常在午饭后午睡。"
  }
]
```

The PAF2 additional authenticated data binds at least the household and revision, preventing a
ciphertext from being moved to a different family or version. Save executes under a household row
lock, supersedes the prior draft, and inserts `latestVersion + 1`. Confirmation uses the same lock and
expected-version comparison, supersedes the old confirmed revision, and supports an exact lost-response
retry without creating another revision.

Keeping old revisions as ciphertext-backed superseded records makes confirmation races explainable.
They remain governed by the Alpha retention/deletion boundary and are all removed by household purge.

## APIs and Events

- `GET /pilot/v1/child-profile` has no request body.
- `PUT /pilot/v1/child-profile/draft` accepts exactly `{expectedVersion, profile}`.
- `POST /pilot/v1/child-profile/confirm` accepts exactly `{expectedVersion}`.
- Successful responses use `{version, canEdit, canConfirm, draft, confirmed}`. Each present public
  snapshot has `{version, status, profile, updatedAt, confirmedAt}`, where `confirmedAt` is an ISO
  instant or `null`.

There is no queue event or provider call for profile mutations. Optimistic conflicts use a fixed,
content-free application error; browser data is refreshed before another explicit attempt.

## Provider Abstractions

No generation-provider adapter is extended. `LocalRealTextAlphaConversation` gains a required
read-only child-profile port, and the legacy OpenAI factory and dynamic provider composition bind the
same runtime repository. This prevents a composition from silently omitting the dependency.

Interests are rendered into one bounded human-readable string because the current `AgentContext`
confirmed-fact value contract permits only scalar values. Age is derived locally using this stable UTC
rule:

```text
(current UTC year - birth year) * 12
+ (current UTC month - birth month)
- 1 when current UTC day < birth day
```

The raw birth date, draft, revision state, and confirmation metadata are never included in a provider
request. The existing provider approval still must cover the expanded confirmed-profile projection.

## Security and Privacy

- Every route requires the existing short authenticated session and active household authority.
- PUT and POST require exact same-origin and current CSRF proof.
- Both spouses can save because either may contribute ordinary profile context. Only the fixed wife
  principal can confirm; client-supplied roles or member IDs are ignored.
- Strict schemas reject extra fields, file material, unsafe dates, and oversized text before storage.
- Profile JSON is protected before SQL and decrypted only inside an authorized principal transaction.
- Provider disclosure is confirmed-only and happens only after a fresh authority check.
- Connection tests remain synthetic and do not load the child profile.
- Logs, metrics, and errors exclude the profile, ciphertext, birth date, identifiers, and upstream body.

## Observability

The slice may emit only bounded content-free outcome labels such as operation (`read`, `save_draft`,
`confirm`), result category, and latency. It does not add profile values, request bodies, ciphertext,
raw household/member IDs, or stable unkeyed content digests to logs or metrics. Version conflicts,
authorization denial, decryption failure, and schema failure use fixed categories.

## Failure Handling

- Missing/draft-only profiles map to an empty context and are not errors.
- A stale save or confirmation returns conflict; the server never selects a winner from browser data.
- Unauthorized confirmation returns forbidden without mutation.
- Repository, decryption, corrupted-date, or authority failures occur before provider disclosure and
  fail the turn closed.
- A newer draft does not disable the prior confirmed snapshot, so editing cannot accidentally remove
  already reviewed context.
- Provider failure keeps the existing one-provider local fallback behavior; it never changes profile
  state or retries against a second vendor.

## Deployment and Migration Strategy

The ordered local-pilot migration adds the revision table, constraints, indexes, RLS policies, grants,
and updated purge function. Exact runtime attestation includes the new migration and catalog objects,
so partially migrated databases fail before use. Existing Alpha households begin with no rows and need
no data backfill.

The feature ships only in the literal-loopback `alpha:web` profile. Rollback first stops the updated
runtime. Reverting code without reverting the migration is not supported by exact attestation; a
reviewed down migration may remove the empty profile table only when no retained profile is needed.
Household teardown uses the existing purge path rather than ad hoc file or SQL deletion.

## Alternatives and Trade-offs

### Parse a profile from every chat turn

Rejected. It would mix member-private conversation with shared memory, create ambiguous provenance,
and make accidental model text become trusted family context.

### Send birth date to the provider

Rejected. Month age is sufficient for this non-medical personalization slice and reduces unnecessary
identifier precision outside the local process.

### Let either spouse confirm

Rejected for this slice. The existing product governance names the wife as family steward. Both adults
can still save a draft, which keeps contribution convenient while retaining an explicit review step.

### Overwrite a single profile row

Rejected. Separate revisions make stale edits detectable and preserve the last confirmed context while
a newer draft is reviewed, at the cost of retaining a small bounded history until purge.

### Add PDF/image/OCR now

Deferred. File custody, object storage, malware/size handling, extraction provenance, page-level review,
and OCR provider disclosure form a materially larger trust boundary. The manual four-field loop tests
the core product value first.
