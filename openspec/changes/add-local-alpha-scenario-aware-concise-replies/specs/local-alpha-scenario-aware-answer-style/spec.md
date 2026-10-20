## Purpose

Make local Alpha answers concise by default according to the current question while allowing members to
ask for a fuller explanation in a later natural-language turn, without hiding or truncating required
health and safety information.

## ADDED Requirements

### Requirement: Alpha SHALL choose a deterministic answer policy for each generated turn

Before a generation-provider call, local Alpha SHALL select one of `direct`, `brief`, `guided`,
`safety`, or `detailed` from the normalized current request, admitted intent, and safety result. Direct
queries for saved lists, counts, statuses, dates, and other stored facts SHOULD target 30–80 visible
Chinese characters; child record or recent-observation recaps SHOULD target 80–160; ordinary parenting
guidance SHOULD target 120–240; non-emergency health guidance SHOULD target 180–320; and an explicitly
requested detailed answer SHOULD target 300–600. These are generation and quality targets, not substring
truncation rules.

The corresponding logical limits for the complete structured JSON SHALL be 1024, 1024, 1024, 1024,
and 1536 output tokens. The implementation SHALL NOT treat provider tokens as visible character counts
or relax the existing response schema because a budget is small. MiniMax and Kimi adapters SHALL keep a
4096-token floor for the API completion transport so model-side reasoning and protocol overhead do not
truncate the JSON envelope. That transport floor SHALL NOT increase the selected logical answer policy,
visible-character target, slot allowance, or local over-limit acceptance threshold.

Questions equivalent to “什么时候开始”, “是否可以”, or “有哪些活动适合” require judgment or advice and
SHALL use `guided`, even when their surface form is short or contains a date/list-style question word.
This stage SHALL identify its generation prompt family as versions `21` through `29`, covering base,
ASQ-3, health-exam, child-profile, knowledge, ordinary child-resource, and exact child-resource context
compositions. Answer policy SHALL alter instructions and output budget within that family, not bypass
the existing context or authorization route.

Safety classification SHALL take precedence over explicit detail wording. A current or safely inherited
health/risk topic SHALL remain in `safety` with a 1024-token logical JSON guard; detail wording MAY
request more explanation within that policy but SHALL NOT select `detailed` or weaken safety content.

#### Scenario: Member asks for a saved inventory

- **WHEN** a member asks which toys or books are saved
- **THEN** the turn uses the direct policy and gives the requested result without generic parenting advice
- **AND** the logical complete structured JSON guard for a generated direct answer is 1024 tokens

#### Scenario: MiniMax or Kimi needs transport headroom

- **WHEN** a direct, brief, guided, or safety turn with a 1024-token logical JSON budget uses MiniMax or Kimi
- **THEN** the adapter submits a 4096-token completion transport allowance to that API
- **AND** the answer remains subject to the original visible-character target, slot limits, structural
  compaction, and hard-limit handling

#### Scenario: Member asks about recent family observations

- **WHEN** a member asks how the child has recently played with a toy or read a book
- **THEN** the turn uses the brief policy unless the same message explicitly requests detailed analysis
- **AND** the answer prioritizes a conclusion, at most two key recorded facts, and at most one necessary
  observation suggestion

#### Scenario: Member asks an ordinary parenting question

- **WHEN** a non-health, non-direct question asks for ordinary parenting guidance
- **THEN** the turn uses the guided policy and prioritizes one conclusion and at most three concrete actions
- **AND** optional answer slots remain empty when they do not help answer the question

#### Scenario: Short advice wording is not a direct fact lookup

- **WHEN** a member asks when to start, whether something is suitable, or which activities are appropriate
- **THEN** the turn uses the guided policy rather than direct
- **AND** the answer provides the necessary judgment and at most three concrete actions

### Requirement: Detailed answers SHALL require an explicit natural-language request

Subject to the safety-priority rule, the current message SHALL enter the detailed policy only when it
explicitly asks for fuller treatment, including bounded combinations equivalent to “详细解释”,
“详细分析”, “展开讲讲”, “具体分析”, “逐项说明”, “多说一点”, or “给出依据”. A standalone
“为什么” SHALL remain in the ordinary scene policy. Whether a turn is a topic-free contextual
follow-up and whether it selects `detailed` SHALL be separate decisions: strict whole-message forms
equivalent to “为什么”, “为什么呢”, or “那为什么呢” MAY inherit a trusted topic but SHALL remain
`guided` for a non-health topic and `safety` for a health/risk topic. One detailed request SHALL NOT
become a sticky preference for later turns.

The product SHALL support elaboration as a normal later conversation turn. A fully anchored, topic-free
explicit follow-up such as “详细解释一下”, “详细解释刚才的判断”, “展开讲讲”, or a strict why-only form
MAY inherit a server-trusted root request. The most recent saved turn SHALL be a successful `provider`
turn for the same member, conversation, provider, and model. When that saved turn is itself a topic-free
contextual follow-up, the system MAY inspect a bounded window of at most eight consecutive successful
`provider` turns with those exact bindings to find the first non-follow-up request. It SHALL fail closed
if no root exists within the bound, and SHALL NOT cross a saved local-policy, local-safety, fallback, or
differently bound turn. It SHALL NOT add a detail button, verbosity selector, hidden long answer, or
pre-generated expanded answer in this stage.

The Web client SHALL distinguish saved lineage from a failed request that is only visible locally. If
the immediately visible request failed before a turn was persisted, the client SHALL block a new
topic-free detail/why request and ask the member to retry the original request or state the topic. An
exact retry MAY proceed. Neither client nor server SHALL claim that the unsaved failed request is part of
the server lineage.

The system SHALL NOT inherit the previous assistant reply or any prior child-profile, report,
health-exam, toy, book, or knowledge snapshot. It SHALL run the inherited request through current
safety, intent, authorization, and read gates and create provenance only from data re-read or retrieved
for the new turn. Deleted, archived, version-changed, unavailable, or no-longer-exact family records
SHALL NOT be substituted with an old snapshot. If a required exact family record or the same
provider/model boundary cannot be satisfied, the system SHALL disclose no stale family data and SHALL
require the member to restate the topic or reselect the current object. Knowledge SHALL instead be
freshly queried on every new turn; current `no_match` or `unavailable` SHALL retain the existing C2
non-blocking generation and deterministic appendix behavior and SHALL NOT be treated as exact-record
drift.

An explicitly submitted toy or book target SHALL take precedence over contextual inheritance. A strict
topic-free follow-up with a target SHALL be treated as a read-only question about that exact active
`kind + resourceId + version`, and SHALL NOT elaborate on a different resource from the previous turn.
Only a request without an explicit target MAY inherit the preceding resource topic. An idempotent replay
with an explicit target SHALL match the stored target exactly; changing it SHALL conflict. A replay with
no explicit target MAY reuse the already stored result without comparing server-derived inherited
resource context.

Encrypted child-resource turn provenance SHALL use non-breaking envelope version 6 to store an internal
selection origin of `explicit_target`, `inherited_context`, or `text_selection`. Readers SHALL continue
to accept v4 and v5 envelopes. A legacy missing origin MAY be treated as compatible only for a
target-free contextual idempotent replay and SHALL NOT be guessed or exposed in public history.

An immediate POST response MAY include a server-authoritative
`childResourceTargetDisposition` of `none`, `applied`, or `ignored`. The server's core classifier SHALL
compute it; the browser SHALL NOT duplicate safety or intent classification. When a target was submitted,
the browser SHALL accept `applied` only with the matching exact resource context and `ignored` only with
a null resource context. Historical GET responses MAY omit this instantaneous field. Public history
SHALL NOT expose internal `selectionOrigin`.

#### Scenario: Member asks for elaboration in the next turn

- **WHEN** a concise answer is followed by “请展开讲讲，并给出依据” in the same conversation
- **THEN** the new turn inherits only the most recent saved successful provider turn's request and
  uses the detailed policy
- **AND** it remains subject to the same safety, provider binding, data minimization, and provenance rules

#### Scenario: Repeated topic-free follow-ups preserve the bounded root

- **WHEN** a successful provider answer is followed by “详细解释刚才的判断” and then “为什么呢” under
  the same member, conversation, provider, and model
- **THEN** the later turn resolves the original non-follow-up request through the consecutive provider
  lineage and does not treat the intervening follow-up text as the topic
- **AND** the search fails closed if the root is not found within eight turns

#### Scenario: Detailed follow-up inherits a health topic safely

- **WHEN** the most recent saved successful provider request is a health/risk question and the member follows with
  “请详细解释一下” without restating the topic
- **THEN** the follow-up inherits only that request but remains in the safety policy with its 1024-token logical guard
- **AND** required safety actions and escalation signs take precedence over the visible-length target

#### Scenario: A saved local answer breaks the trusted lineage

- **WHEN** a successful provider answer is followed by a local-policy turn and then “展开讲讲”
- **THEN** the system does not search past the local-policy turn for the older provider request
- **AND** no old reply or source snapshot is disclosed

#### Scenario: A visible unsaved failure blocks ambiguous follow-up

- **WHEN** the WebUI shows that the immediately preceding request failed before a turn was persisted and
  the member enters “为什么呢” as a new request
- **THEN** the browser asks the member to retry the failed request or state the topic and does not submit
  the ambiguous follow-up
- **AND** an exact retry remains available without representing the failed request as saved lineage

#### Scenario: Referenced family record changed before elaboration

- **WHEN** the preceding provider turn used a toy, book, or exact health/report record that is now
  archived, deleted, version-changed, unavailable, or no longer an exact authorized match
- **THEN** the detailed follow-up does not reuse the preceding turn's data or display snapshot
- **AND** the exact-record path fails closed and asks the member to restate or reselect without disclosing
  stale data or silently substituting a newer record

#### Scenario: Knowledge is freshly queried and degrades non-blockingly

- **WHEN** a topic-free follow-up causes the current knowledge query to return no match or unavailable
- **THEN** no prior knowledge snippet or source snapshot is reused
- **AND** generation continues under the existing C2 non-blocking behavior with the current deterministic
  no-match or unavailable appendix state

#### Scenario: Member asks only why

- **WHEN** a member asks exactly “为什么”, “为什么呢”, or “那为什么呢” after an eligible provider answer
- **THEN** the system inherits the trusted root request and gives a focused explanation under `guided`,
  or remains under `safety` when the inherited topic is health/risk
- **AND** it keeps the 1024-token guided logical budget and does not raise it to 1536 solely because of
  the why-only wording

#### Scenario: Explicit resource target wins over a previous resource topic

- **WHEN** a member previously discussed toy A but submits “详细解释一下” or “为什么呢” with an exact
  active target for toy B
- **THEN** the turn analyzes toy B through the exact-target toy path and does not inherit toy A
- **AND** changing the explicit target while replaying the same request ID is rejected as a conflict

#### Scenario: Immediate target disposition is server authoritative

- **WHEN** a POST submits a toy target with a request that the core classifier admits for exact analysis
- **THEN** the immediate response reports `applied` and its public resource context matches that exact target
- **AND** a core-classified ignored target reports `ignored` with null resource context, while historical
  GET MAY omit the disposition entirely

#### Scenario: Legacy child-resource provenance replays without guessing origin

- **WHEN** a target-free contextual idempotent replay resolves a v4 or v5 encrypted turn whose selection
  origin is absent
- **THEN** the existing result may replay under the legacy compatibility rule without re-reading resources
  or calling the provider
- **AND** public history omits the internal origin, while a newly written v6 turn preserves its validated
  origin internally and an explicit changed target still conflicts

#### Scenario: Later unrelated question follows a detailed answer

- **WHEN** the member next asks an unrelated direct lookup question
- **THEN** the new turn is classified as direct
- **AND** the prior detailed request does not persist as an answer-style preference

### Requirement: Concision SHALL be structural and SHALL NOT truncate completed answers

Generation instructions SHALL require the provider to answer only the question asked, avoid repeating
the question and generic disclaimers, and leave unnecessary explanation, action, observation, or
escalation fields empty. The system SHALL strictly validate a complete structured response before
disclosure. It SHALL NOT substring-truncate, byte-truncate, visually hide, or append an ellipsis to make
an answer fit a target. When a non-safety answer initially exceeds twice that policy's target maximum—
160 characters for `direct`, 320 for `brief`, 480 for `guided`, or 1200 for `detailed`—post-generation
compaction SHALL be limited to a per-policy allowlist: `brief` MAY remove the complete `observe` section
and then the complete `actions` section; `guided` MAY remove only the complete `observe` section;
`direct` and `detailed` SHALL NOT perform additional whole-section deletion in response to the hard
limit beyond their ordinary slot-count policy. No policy SHALL remove a returned `explanation`, because
it may negate, qualify, limit, or express uncertainty about the `conclusion`.
A provider-returned explanation in `direct` SHALL remain intact even though the direct prompt requested
null, and the combined retained answer SHALL remain subject to the 160-character hard maximum.

The system SHALL NOT substring, merge, or rewrite any retained section. If the answer still exceeds its
hard maximum after the policy's permitted whole-section removals—including whenever the retained
`conclusion` plus `explanation` already exceeds that maximum—the whole provider result SHALL be rejected
through the existing invalid-output fallback without disclosing partial text. `safety` SHALL have no
character rejection threshold. Incomplete or otherwise invalid structured output SHALL follow the
existing same-provider repair or fallback path.

#### Scenario: A compliant direct answer needs no advice

- **WHEN** the requested list or status is fully answered by the conclusion and the provider follows the
  direct slot instruction
- **THEN** explanation is null and action and observation arrays are empty
- **AND** the system does not add a generic next step merely to fill the schema

#### Scenario: Provider reaches its structured-output guard mid-response

- **WHEN** a provider returns incomplete JSON under the selected logical token guard
- **THEN** the partial text is not persisted or disclosed
- **AND** the existing validated repair or fallback behavior applies

#### Scenario: Brief can remove only observation and actions without cutting prose

- **WHEN** a brief answer initially exceeds 320 visible characters but its retained conclusion and
  explanation fit after the complete observation and then action sections are removed
- **THEN** the compacted complete answer is accepted without invoking fallback
- **AND** the explanation is preserved and no retained string is truncated or rewritten

#### Scenario: Qualifying explanation remains above the hard maximum

- **WHEN** a brief answer still exceeds 320 visible characters after observation and actions are removed
  because its retained conclusion and explanation remain too long
- **THEN** the whole provider result is rejected as invalid and the existing fallback is used
- **AND** the potentially qualifying explanation is not deleted and no prefix or shortened fragment is
  persisted or disclosed

#### Scenario: Guided preserves explanation and actions

- **WHEN** a guided answer exceeds 480 visible characters
- **THEN** the system may remove only its complete observation section
- **AND** if the retained conclusion, explanation, and actions still exceed 480 characters, the whole
  result falls back without deleting the explanation or actions

#### Scenario: Direct preserves an unexpected explanation

- **WHEN** a provider returns a non-null explanation for a direct answer despite the prompt contract
- **THEN** the system retains that explanation because it may qualify the conclusion
- **AND** the complete retained direct answer falls back when it exceeds 160 visible characters rather
  than deleting or truncating the explanation

#### Scenario: Detailed does not receive post-generation section deletion

- **WHEN** a detailed answer exceeds 1200 visible characters after its normal slot-count limits apply
- **THEN** the whole result falls back without deleting explanation, actions, or observations
- **AND** no shortened detailed answer is persisted or disclosed

### Requirement: Safety-required content SHALL take precedence over brevity

Visible character targets and answer-slot maxima SHALL NOT remove an immediate action, material
uncertainty, prohibited diagnosis/prescription boundary, red-flag symptom, escalation condition, or
emergency instruction required by the safety policy. Existing deterministic local-safety responses
SHALL NOT be passed through an ordinary generative compactor. When a safe complete answer exceeds its
target, completeness SHALL take precedence and the result SHALL NOT be hard-truncated.

#### Scenario: Health answer needs several escalation signs

- **WHEN** a non-emergency health answer requires multiple distinct red flags
- **THEN** all required red flags and the corresponding escalation action remain visible
- **AND** background explanation may be shortened but the answer is not cut at the target boundary

#### Scenario: Emergency safety path answers locally

- **WHEN** the safety precheck selects the existing emergency response
- **THEN** the complete ordered local-safety response is returned without a generation-provider call
- **AND** no answer-style policy delays or removes its required actions

### Requirement: Answer bodies SHALL not duplicate deterministic source details

Toy and book provenance SHALL continue to be rendered from saved local metadata in the existing badges
and collapsible family-record source panel. Knowledge retrieval currently has no collapsible source
panel; local code SHALL append a compact deterministic source appendix after the answer, listing adopted
documents and similarity or the unavailable/no-match state from the current retrieval trace. The
knowledge appendix SHALL NOT be presented as model-authored prose. Child-profile, report, and health-exam
usage SHALL remain represented by saved provenance and existing badges.

A generated body MAY summarize a source fact necessary to answer the question but SHALL NOT repeat full
source versions, every selected date, internal coordinates, or generic claims that it consulted the
data. If the member explicitly asks for sources or evidence, the body MAY summarize the key basis while
the toy/book panel or deterministic knowledge appendix remains the authoritative exact provenance for
its respective source type.

Saved usage provenance for child facts, an ASQ-3 report, a health exam, and child-resource context SHALL
reflect whether that data class was actually projected into the generation adapter input, not whether
the final response source was `provider` or fallback. A subsequent provider failure SHALL NOT reset an
applicable usage marker. A deterministic local response that never invokes the generation adapter SHALL
keep those markers unused. Such a marker SHALL NOT claim that an upstream provider successfully received
or cited the data. Knowledge SHALL use the current turn's deterministic retrieval trace appendix rather
than this persisted usage-marker contract.

#### Scenario: Recent toy answer has event provenance

- **WHEN** a brief answer uses a recent play event whose toy and date appear in the family-record panel
- **THEN** the body states the conclusion and only the facts needed for that conclusion
- **AND** it does not reproduce the complete source panel or internal identifiers

#### Scenario: Provider failure preserves actual context projection

- **WHEN** authorized current family context enters the generation adapter and the selected provider then
  fails, causing the fixed local fallback
- **THEN** saved usage provenance records that the projected context was included in the generation request
- **AND** the UI does not present that marker as proof of upstream receipt or citation

#### Scenario: Local answer does not claim generation context usage

- **WHEN** a safety, policy, or deterministic inventory path completes without calling the generation adapter
- **THEN** available but unprojected child records remain marked as not used for generation
