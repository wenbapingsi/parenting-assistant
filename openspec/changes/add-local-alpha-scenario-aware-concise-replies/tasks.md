## 1. Scenario-aware answer policy

- [x] 1.1 Define deterministic `direct`, `brief`, `guided`, `safety`, and `detailed` policies from the
      normalized current request, intent, and safety result
- [x] 1.2 Recognize only explicit detailed-language combinations; let strict why-only follow-ups inherit
      a trusted topic while keeping them in `guided` or health `safety`, never `detailed`
- [x] 1.3 Apply 1024/1024/1024/1024/1536 logical complete-JSON token guards without treating tokens as
      visible Chinese characters; keep the MiniMax/Kimi API completion transport at a 4096-token floor
      for reasoning/protocol overhead without relaxing visible-answer policy
- [x] 1.4 Keep an explicitly stated current health/risk topic in `safety`; a detailed phrase MUST NOT
      raise its logical JSON guard to 1536 or weaken required safety content

## 2. Structured concise generation

- [x] 2.1 Give each policy an answer-slot budget and visible-text target; keep unnecessary explanation,
      action, observation, and escalation slots empty
- [x] 2.2 Avoid repeating the question, generic disclaimers, or provenance detail already rendered by
      toy/book source panels or the deterministic knowledge-source appendix
- [x] 2.3 Preserve complete health escalation and emergency content; never substring-truncate a generated
      answer or disclose incomplete structured JSON
- [x] 2.4 Preserve every returned explanation because it may negate or qualify the conclusion; for an
      over-limit non-health answer, let brief remove only whole observe then actions and guided remove
      only whole observe, perform no post-generation section deletion for direct/detailed, fallback when
      retained content remains over the hard maximum, and give `safety` no character rejection gate

## 3. Conversation-only elaboration

- [x] 3.1 Let an anchored, topic-free detail/why turn start from the most recent saved successful provider
      turn and find the root within at most eight continuous same-bound provider turns; block a new
      ambiguous Web follow-up after a visible unsaved failure while preserving exact retry
- [x] 3.2 Add no detail button, answer-length setting, hidden long answer, or sticky verbosity preference
- [x] 3.3 Re-authorize and re-read current active/exact family records, rejecting their lifecycle or
      provider/model drift; fresh-query knowledge every turn and preserve C2 non-blocking
      `no_match`/`unavailable` behavior without inheriting old replies or source snapshots
- [x] 3.4 Give an explicitly submitted toy/book target priority over contextual inheritance; require exact
      target equality on replay while allowing target-free replay of server-derived inherited context;
      return an optional server-authoritative `none|applied|ignored` disposition on immediate POST responses
- [x] 3.5 Persist usage for child facts, ASQ-3, health, and child-resource data actually projected into the
      generation adapter, including an attempted generation that later falls back; keep knowledge on its
      deterministic per-turn retrieval trace rather than claiming a persisted usage marker
- [x] 3.6 Upgrade encrypted child-resource provenance non-destructively to v6 with internal selection
      origin, read v4/v5 compatibly, allow missing legacy origin only for contextual idempotent replay,
      and keep origin absent from public history

## 4. Verification and documentation

- [x] 4.1 Cover policy routing, explicit/deictic detail phrases, guided/safety why-only inheritance,
      eight-turn saved-lineage/visible-failure boundaries, explicit-target priority/replay/disposition,
      v4/v5/v6 provenance compatibility, scoped generation-context usage, fresh knowledge degradation,
      per-policy logical token guards, MiniMax/Kimi 4096-token transport floors, explanation-preserving
      per-policy whole-section compaction, retained-content fallback, source non-repetition, and
      safety-complete exceptions
- [x] 4.2 Update product requirements, architecture, traceability, runbook, and strict OpenSpec validation
- [ ] 4.3 With a configured real provider, verify all five answer policies plus detailed/why follow-up
      lineage, visible-failure fencing, explicit-target priority, safety completeness, and the supported
      child/profile/report context-usage badges in the WebUI
