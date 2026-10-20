## 1. Generation constraint and local fallback

- [x] 1.1 Instruct generation providers to use Chinese family-facing concepts and never echo internal
      context keys or raw enum values in answer text
- [x] 1.2 Apply deterministic local localization to every user-facing `AgentDecision` answer text slot
      after schema validation and before persistence/API projection
- [x] 1.3 Keep intent, risk, reply source, provenance, dates, counts, and evidence semantics unchanged

## 2. Vocabulary and protected business values

- [x] 2.1 Register Chinese labels for every currently model-visible internal context field and controlled
      enum value
- [x] 2.2 Protect child nicknames, toy names, book titles, authors, custom challenges/goals/notes, and
      other displayed business values from localization
- [x] 2.3 Make localization deterministic, idempotent, provider-free, and free of arbitrary English
      translation

## 3. Verification and documentation

- [x] 3.1 Cover prompt constraints, field-name and enum replacement, all answer text slots, protected
      Chinese/English custom names, idempotency, and unchanged provenance/decision metadata
- [x] 3.2 Add a coverage contract that fails when a model-visible key or enum lacks a family-facing label
- [x] 3.3 Update requirements, architecture, traceability, runbook, and strict OpenSpec documentation
- [ ] 3.4 Complete attended verification with at least one configured real provider and the existing
      child/book/toy records; confirm no internal token is visible and custom titles remain exact
