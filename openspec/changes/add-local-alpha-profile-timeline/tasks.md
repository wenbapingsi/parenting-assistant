## 1. Profile contract and compatibility

- [x] 1.1 Add bounded `observedAt` validation and canonical protected envelope v2
- [x] 1.2 Read legacy v1 envelopes using persisted confirmation/update date without rewriting them
- [x] 1.3 Keep existing lifecycle, authority, encryption, history, and purge boundaries unchanged
- [x] 1.4 Split post-creation identity correction and observation maintenance into strict API contracts

## 2. Web timeline and provider semantics

- [x] 2.1 Add stage-date maintenance, a new-stage action, age labels, and chronological recent history
- [x] 2.2 Project observation date/month age from only the latest confirmed snapshot
- [x] 2.3 Instruct providers not to present an older observation as a current preference or routine
- [x] 2.4 Keep stable identity read-only during stage editing and expose a separate correction action

## 3. Documentation and verification

- [x] 3.1 Update product architecture, requirements/specification, traceability, and local runbook
- [x] 3.2 Run focused tests and complete repository gates
- [ ] 3.3 Restart the local Alpha and complete one attended two-stage real-data walkthrough

## 4. Explicit next change

- [ ] 4.1 Add provenance-safe multi-observation retrieval to model context if real testing shows that
      cross-stage comparison is useful
