## Context

The existing preparation profile deliberately has no real-data entrypoint. Subsequent synthetic work
has established an exact local HTTPS, authentication, member-private PostgreSQL, field-protection,
stop-use, purge, and recovery foundation, but the product still cannot learn from real use.

`local-real-text-alpha-v1` is a supervised, single-machine, one-household experiment. Its purpose is
to learn whether the husband and wife find private parenting advisory turns useful and trustworthy.
The design minimizes features and retained data instead of importing a production governance system.

## Goals / Non-Goals

**Goals:**

- Deliver one coherent spouse-private question-and-reply journey over authenticated loopback HTTPS.
- Accept free-form family text under fixed request, context, output, rate, cost, and storage bounds.
- Use one provider that is explicitly approved for the exact family-sensitive projection.
- Keep health answers behind a local-only experiment switch and make high-risk refusal deterministic.
- Retain encrypted turns briefly, default to no backup, and make consent withdrawal/deletion usable.
- Use a small code-versioned readiness record that a trusted local operator can understand and
  complete without release-signing infrastructure.

**Non-Goals:**

- Production assurance, general availability, remote access, multiple households, official channels,
  multimodal features, Skills, proactive behavior, or ordinary health advice.
- Preservation through machine or volume loss. The default Alpha intentionally has no family-data
  backup.
- Cryptographically proving the local operator's decisions. The Alpha trusts its two participants
  and local operator; production must introduce a separate release authority.

## Decisions

### 1. Build the smallest useful private product loop

The Alpha supports offline-issued proof login, submission of one member-private text turn, retrieval
of the exact private turn, a minimized retention/deletion status, consent withdrawal, and household
deletion. Husband and wife have separate private histories. Neither can infer the other's prompt,
reply, identifiers, counts, timing, presence, or conflict state through the product API.

Input is arbitrary valid text rather than a fixture allowlist, with a maximum of 16,000 characters
and a 64 KiB encoded request body. Code also fixes smaller context/output limits, one provider attempt,
a deadline, daily request limits, retained turn count, and total encrypted bytes. Configuration may
lower but never raise these bounds.

### 2. Approve one provider for one exact projection

The Alpha chooses one exact adapter/provider/model/region snapshot. Its dated approval must explicitly
cover the `family_sensitive` request, selected same-member context, and response fields, along with
training/storage/retention/deletion terms, subprocessors, credentials, incident contact, and cost/
token limits. An API key or synthetic test does not constitute approval.

The provider receives the current normalized request and at most a small code-owned number of the
same member's active, unexpired turns. It never receives spouse-private content, unrestricted history,
raw rows, credentials, operational records, or deletion metadata. The adapter has a fixed destination,
no tools, streaming, browsing, file access, redirects, or fallback provider. Failure returns a fixed
local fallback reply or error and is not blindly retried; a persisted fallback contains no provider
body or provider-specific detail.

### 3. Keep ordinary health answers locally gated

Local safety checks run before provider disclosure. Health-critical, self-harm, violence, abuse, and
emergency input follows fixed reviewed refusal/escalation copy rather than ordinary generation. A
provider reply must pass strict schema, size, visibility, and safety validation before encrypted
persistence.

The supervised loopback Alpha may answer routine development, growth, and health questions only when
its dedicated experiment switch is enabled. It cannot diagnose, prescribe, recommend dosage, replace
emergency care, or imply medical authority. The input and provider output both pass the code-owned
safety boundary; this experiment is not clinical approval.

### 4. Prefer short retention and no backup

Every Alpha field has a documented purpose, visibility, encryption, provider disclosure, retention,
and purge rule. Prompt/reply retention is code-owned and no longer than seven calendar days. Login
proofs and sessions expire sooner. Logs, errors, metrics, and readiness records exclude prompt/reply
content, ciphertext, bearer material, secrets, raw identifiers, and stable unkeyed content digests.

The default composition creates no family-data archive, dump, snapshot, replica, or object copy. The
operator checks that the local data directory is not covered by automatic host backup and explicitly
accepts recoverable data loss. If backup is later desired or discovered, Alpha startup stops until a
new OpenSpec change defines expiry and restore-without-reactivation for that copy. There is no N/A
workflow or backup gate engine in this Alpha.

Deletion first atomically blocks login, normal reads, context construction, provider calls, and new
writes. It then purges active proof and turn payloads within the locally approved deadline. Filesystem
or volume removal is cleanup, not proof of business deletion.

### 5. Use a code-versioned local readiness record

`LocalAlphaReadinessRecordV1` is a small private record created by an explicit local command after the
operator completes the checklist. It contains:

- schema version and exact code-owned Alpha version;
- one-household/two-member scope and literal-loopback HTTPS mode;
- husband and wife consent receipt references and dates;
- provider approval reference plus exact adapter/provider/model/region identifiers;
- the local experimental health-answer state and the safety-policy version;
- authentication, member-isolation, encrypted-storage, and minimal-context check results;
- prompt/reply retention duration and `backupMode=none`;
- deletion stop-use/purge drill date and result;
- record creation time, optional short expiry, and `productionReady=false`.

The record contains no family text, credentials, keys, bearer, provider body, or raw stable member
identifier. It is not signed and has no release key or offline verifier. The local operator is trusted
to create it; schema validation prevents accidents, not malicious operator forgery.

Startup requires one exact canonical V1 record whose Alpha version, provider selection, safety policy,
retention, backup mode, and runtime scope match current code. A missing, malformed, expired, or
different-version record keeps the Alpha off. Environment values can choose the record path and lower
limits but cannot fill missing checks or widen the recorded scope.

### 6. Keep readiness checks small and product-facing

The record has eight named checks rather than a general release-gate framework:

1. both spouses explicitly consented;
2. the exact provider is approved for the exact family-sensitive projection;
3. the experimental health state is explicit and fixed high-risk behavior passed focused tests;
4. HTTPS is literal-loopback and authentication is active;
5. spouse isolation and encrypted private storage passed the exact local test;
6. retention is at most seven days and host/local backup mode is none;
7. minimal provider context and output validation passed;
8. deletion stop-use and active payload purge passed the local drill.

All eight must be true for startup. They are a transparent readiness checklist, not independent
governance approvals or a claim that every production control exists.

### 7. Defer production capabilities explicitly

The following stay outside the Alpha: multi-household scale; Internet/LAN/mobile access; official
WeChat and outbound delivery; high availability, replicas, off-host backup and disaster recovery;
production KMS/HSM and centralized secret operations; voice/ASR, OCR, images/files, web retrieval,
proactive messages, queues/workers, object storage, executable Skills, multiple/fallback providers,
production health answers, compliance certification, production SLO/on-call, billing, and support.

These are described as production work not implemented by the Alpha. They are not checklist failures,
passes, or N/A decisions. Adding any of them requires a later OpenSpec change and a new readiness
model appropriate to the expanded product.

### 8. Fail closed while preserving deletion

Normal requests recheck current household/member authority, consent, deletion state, Alpha/provider
kill state, and the matching V1 readiness record before context selection, provider disclosure, and
commit. If consent is withdrawn, provider approval is withdrawn, the record expires, or the runtime
no longer matches it, the Alpha denies new normal use.

The local control path retains only consent withdrawal, deletion initiation, minimized purge status,
and diagnostics needed to reduce data. An old record or restored database cannot reactivate stopped
authority.

## Risks / Trade-offs

- The provider receives real family-sensitive text. The narrow projection, explicit approval,
  participant consent, fixed destination, safety checks, and kill path reduce but do not remove that
  risk.
- No backup means a machine or volume failure can lose history. This is intentional and visible in
  both consent and readiness.
- Trusting the local operator is unsuitable for production. It is acceptable for this supervised
  two-person Alpha and keeps release infrastructure from dominating product learning.
- Short retention limits longitudinal value; the Alpha first tests usefulness and trust before asking
  for longer retention.

## Migration and Rollback

The Alpha starts from an exact empty boundary provisioned for the two consenting adults. It never
imports synthetic fixtures, existing application data, archives, or another household.

Rollback disables admission and provider disclosure, stops household authority, and finishes active
payload purge before removing the Alpha. An older code version or readiness record cannot restart a
deleted household. At the planned Alpha end, the operator either deletes all Alpha data or starts a
new reviewed change for a clearly bounded continuation.

## Open Questions

- Which exact provider/model/region will receive the family-sensitive approval?
- What smaller context, output, daily request, cost, retained-turn, and encrypted-byte limits provide
  enough product value?
- What exact retention under seven days and active-purge deadline will both spouses approve?
