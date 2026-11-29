## 1. Design

- [x] Specify the recipient, consent, event, message contents, subscription and delivery lifecycles, recovery and acceptance in ADR-0008.
- [ ] Obtain approval for the event and proposed 0034 migration.

## 2. Implementation after approval

- [ ] Implement the internal subscription lifecycle, scoped encrypted routing and atomic fan-out on an actionable report review. Check upgrade, revocation, concurrency and household purge in PostgreSQL 17.
- [ ] Connect the independently enabled mock sender, verify accepted, rejected and uncertain attempts, and rehearse same-host restart and a stopped two-host transfer with synthetic records.
