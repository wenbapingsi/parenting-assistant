## 1. Design review

- [x] Document the F5 protocol, preview eligibility, persistence, recovery, alternatives and acceptance in ADR-0009.
- [ ] Obtain approval for the design before changing runtime behavior.

## 2. Implementation after approval

- [ ] Add negotiated first and continuation streams, bounded execution and exact read-only receipt recovery.
- [ ] Verify one provider adapter with a controlled incremental response and exercise final safety checks and replacement.
- [ ] Connect the existing Web chat and verify timing, interrupted responses, history, privacy and JSON compatibility through HTTPS and a real browser.
