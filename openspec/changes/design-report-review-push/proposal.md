## Why

A parent can currently return to their submitted report to see whether background prefill is ready. A private opt-in reminder can prompt the uploader to open that existing review while it is still actionable.

## What Changes

Extend ADR-0008 with a proposed report-ready event, account-owned installation subscriptions, a fixed alert, and delivery through the existing leased queue. Start with an offline APNs test double and synthetic enrollments.

## Impact

Approval authorizes the proposed append-only migration after 0033 and the two implementation slices in ADR-0008. This change documents requirements and acceptance criteria. The deployed Web and worker retain their current contracts.
