## Why

A report can become ready while its uploader is away. Recording that transition and its intended recipients together lets a later sender act on the exact review version and each installation’s consent at that time.

## What Changes

Append database migration 0034. Add a private installation subscription service and an opt-in handoff from report processing to the existing job queue. Use synthetic enrollments to exercise the service.

## Impact

The private report writer reads one new setting. The Web report and worker dispatch interfaces retain their existing contracts. Mock delivery and mobile enrollment are scheduled separately.
