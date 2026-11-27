## Why

The family needs both guardians to confirm, correct and deactivate ASQ-3 and health examination reports. Caregivers need to record observations from files they have on hand. The current report lifecycle checks a spouse identity and uses a single capability for confirmation and deletion.

## What Changes

- Evaluate each report operation using the current household membership and family role.
- Enforce separate access to the saved original, correction creation, shared draft disposal, confirmation, deactivation and permanent deletion.
- Apply the same authorization to both API prefixes, report library controls and confirmation work items.
- Extend the PostgreSQL ledger from 0019 to 0020 and update offline tools for the new ledger.

## Capabilities

### New Capabilities

- `report-authority` governs access to structured reports and their original files in the family library.

## Impact

The change applies to both report types. Existing IDs, content, revisions and confirmation records are preserved. Member invitation and new login methods are covered by ADR-0005.
