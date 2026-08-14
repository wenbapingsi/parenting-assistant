# Family data retention policy

Status: draft — family and legal/privacy confirmation required before real data.

The system supports category-specific retention and immediate stop-use semantics, but no production duration is approved yet. The following values must be agreed and dated:

| Category                       | Active retention | Delete deadline | Backup rotation | Exported by default |
| ------------------------------ | ---------------- | --------------- | --------------- | ------------------- |
| Raw private conversation       | TBD              | TBD             | TBD             | no                  |
| Downloaded channel media       | TBD              | TBD             | TBD             | no                  |
| Immutable source documents     | TBD              | TBD             | TBD             | with authorization  |
| Parsed/OCR derivatives         | TBD              | TBD             | TBD             | with source         |
| Confirmed child facts/versions | TBD              | TBD             | TBD             | yes                 |
| Private member memory          | TBD              | TBD             | TBD             | owner only          |
| Knowledge and review history   | TBD              | TBD             | TBD             | yes                 |
| Safety/audit events            | TBD              | TBD             | TBD             | redacted            |
| Export bundles                 | short-lived, TBD | TBD             | not backed up   | n/a                 |

Deletion must immediately exclude affected data from normal reads, context assembly, retrieval, reminders, and provider calls. Physical removal and backup expiry must then complete within the agreed deadline. A restore must not reactivate revoked members, deleted memory, cancelled reminders, or outbound sending.
