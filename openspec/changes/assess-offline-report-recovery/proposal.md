## Why

A deletion checkpoint proves what the household retained at one earlier observation. A restored report can still be missing, out of date, or paired with a superseded external provider key.

## What Changes

Add a separate offline assessment that performs a fresh restore, compares its reports to the current authoritative primary, and checks the proposed provider configuration against an empty or independently controlled current vault.

## Impact

This uses schema 0029, the existing vault formats, and the existing private backup command. The result covers report recovery and local credential selection at the time of observation. Deployment and application-wide reopening remain separate operations.
