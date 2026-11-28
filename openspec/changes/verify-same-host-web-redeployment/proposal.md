## Why

A family that first enters its reports and provider settings in the cloud needs to be able to replace the Web application without entering them again. A successful health check on an empty database cannot demonstrate this.

## What Changes

Verify a same-host application replacement against the original durable data using authenticated HTTPS requests. Check the durable bindings of an existing installation before admitting members to its replacement.

## Impact

This delivery covers the same-host scenarios from ADR-0007. The planned transfer to an independent host with a restored database, original files and knowledge workspace has its own acceptance criteria.
