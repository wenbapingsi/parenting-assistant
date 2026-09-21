## Why

The repository has enough synthetic foundations to stop making infrastructure completion the product
roadmap. The next useful milestone is a supervised local Alpha in which the husband and wife can try
the smallest real product loop: authenticate, write a private parenting question or reflection,
receive a private advisory reply, and delete the data.

This Alpha needs meaningful privacy and safety boundaries, but it does not need a production release
authority, signed evidence capsule, offline verifier, or every future operations control. A short,
code-versioned local readiness record is sufficient for a two-person, single-machine experiment as
long as the product keeps provider disclosure explicit and production readiness unambiguously false.

## What Changes

- Add a separate `local-real-text-alpha-v1` profile for one household and exactly two adult members,
  served only over authenticated loopback HTTPS.
- Accept arbitrary non-empty text within code-owned limits rather than a fixed synthetic fixture.
- Generate one bounded member-private advisory reply through exactly one provider/model explicitly
  approved to process the Alpha's `family_sensitive` fields.
- Send only the current request plus a small same-member context projection. Exclude spouse-private
  text, unrestricted history, raw database rows, credentials, tools, web access, streaming, and
  fallback providers.
- Add a local-Alpha-only experimental ordinary-health-answer switch, while retaining local input
  safety, strict output parsing, post-generation validation, and fixed high-risk escalation.
- Store member-private turns with field protection and FORCE-RLS isolation for a short approved
  period no longer than seven days. Default to no family-data backup and disclose that local data may
  be lost.
- Require deletion or consent withdrawal to stop login, reads, context construction, provider calls,
  and writes before returning success, then purge active proof/turn payloads within the approved
  local Alpha deadline.
- Add a private `LocalAlphaReadinessRecordV1` tied to the code-owned Alpha version. It records the two
  spouses' consent, provider approval reference, health-off state, loopback/auth check, private
  encrypted-storage check, retention/no-backup choice, and deletion drill. It is an operator checklist
  for this local Alpha, not a signed release artifact or production approval.
- Keep WeChat, outbound channels, proactive messages, voice/ASR, OCR, images/files, web retrieval,
  executable Skills, queues/workers, object storage, multiple/fallback providers,
  LAN/Internet exposure, and multi-household operation absent.

### Non-goals

- No production, public, LAN, mobile, cloud-hosted, multi-household, unattended, or highly available
  deployment.
- No signed release capsule, release-signing key, offline evidence verifier, twelve-gate governance
  framework, compliance certification, production KMS/HSM, off-host disaster recovery, SLO, or
  on-call system.
- No official WeChat, channel send, proactive reminder, family-shared timeline, child account,
  multimodal input, web retrieval, provider tools, dynamic Skill, or external action.
- No diagnosis, prescription, dosage recommendation, emergency substitution, or claim of medical
  authority. The loopback Alpha may experimentally answer routine development/health questions.
- No activation from this specification alone. Real family text remains prohibited until the small
  Alpha implementation and its local readiness checklist are complete.

## Capabilities

### New Capabilities

- `local-real-text-alpha`: A supervised one-household, two-member, loopback-HTTPS Alpha that accepts
  bounded family text, calls one explicitly approved family-sensitive generation provider, stores
  member-private protected turns briefly, and supports consent withdrawal and deletion.

### Modified Capabilities

None. `prepare-local-real-text-pilot` remains the historical permanently fail-closed preparation
profile. The Alpha gets a separate manifest, readiness record, and launcher.

## Dependencies

- Exact local HTTPS authentication, direct-role PostgreSQL, FORCE-RLS, field protection, deletion
  stop-use, and active payload purge foundations from the preceding synthetic work.
- Explicit husband-and-wife consent for this Alpha's scope, provider disclosure, no-backup risk,
  short retention, deletion behavior, and health limitations.
- One dated provider approval that explicitly covers the exact `family_sensitive` request/context/
  response fields. Existing credentials, `store: false`, documentation, or synthetic calls are not
  that approval.

## Impact

- Introduces the first intended family-text-accepting profile after the small local readiness record
  is complete.
- Allows one narrow provider egress path and denies every other destination or external capability.
- Keeps ordinary applications and all synthetic profiles unable to accept family data.
- Always reports `productionReady=false`; success applies only to the supervised local Alpha.
