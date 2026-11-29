## 1. PostgreSQL receipt lifecycle

- [x] Restrict receipt access and bind idempotent confirmation to the writer-verified original and one job.
- [x] Enforce deadlines, retain object cleanup coordinates across purge, and verify migration, rollback and permissions.
- [x] Reconcile unfiled originals during supported backup and planned transfer operations.
