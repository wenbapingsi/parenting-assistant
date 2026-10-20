## 1. Intent and bounded selection

- [x] 1.1 Add `toy_inventory`, `book_inventory`, and `mixed_inventory` read-only intents with
      `selector=inventory`
- [x] 1.2 Select at most five active records across both domains without requiring a play or reading
      event
- [x] 1.3 Exclude archived records, catalog candidates, write/recommendation requests, and unrelated
      consultation from the inventory path

## 2. Deterministic answer and provenance

- [x] 2.1 Return a deterministic `local_policy` list while keeping saved/owned facts distinct from
      played, read, understood, completed, or mastered claims
- [x] 2.2 Reuse encrypted `childResourceContext` provenance and permit retrieved inventory sources with
      empty event lists
- [x] 2.3 Fix `usedForGeneration=false` / `disclosure=not_disclosed` and preserve no-match, unavailable,
      replay, deletion, and prior-turn isolation semantics

## 3. API and WebUI

- [x] 3.1 Extend exact workspace response validation for the new intents and inventory selector without
      adding a mutation or catalog endpoint
- [x] 3.2 Render inventory sources as bounded saved-resource references without fake event counts or
      dates
- [x] 3.3 Preserve logout, expiry, account-switch, retry, and stale-response cleanup

## 4. Verification and documentation

- [x] 4.1 Cover toy-only, book-only, mixed, zero-event, archived, over-five, no-match, unavailable,
      zero-generation-provider calls, not-disclosed provenance, replay, and non-inventory negative cases
- [x] 4.2 Update requirements, architecture, traceability, runbook, README, and strict OpenSpec inventory
- [ ] 4.3 Complete attended verification with the family's existing active toy and book records under
      both accounts; the deterministic inventory path does not require a real generation provider
