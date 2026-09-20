## 1. Repository baseline

- [x] 1.1 Restore the credential-free `.env.example` template and remove the unreferenced one-off
      Qwen fuzzy canary artifact from the pending baseline
- [x] 1.2 Record the managed lifecycle requirements, decisions, non-goals and exact privacy boundary

## 2. Managed local service

- [x] 2.1 Keep foreground `alpha:web` and add build-gated `up/restart` plus read-only
      `status/logs` and bounded `stop` commands
- [x] 2.2 Add conventional secret-root discovery while retaining exact bundle validation and explicit
      override behavior
- [x] 2.3 Persist exact PID metadata and bounded silent logs in a private sibling runtime directory
- [x] 2.4 Refuse unmanaged/conflicting processes, use validated bounded SIGTERM only, and keep database,
      bundle and logs intact on stop
- [x] 2.5 Add command, preflight, idempotency, unmanaged-process and no-force-kill regression tests

## 3. Documentation and verification

- [x] 3.1 Update README, architecture roadmap, implementation traceability and local Alpha runbook
- [x] 3.2 Run formatting, typecheck, lint, focused/full tests, strict OpenSpec validation and repository
      secret/safety checks
- [x] 3.3 Exercise managed status/up/logs/restart/stop against the real loopback listener, then leave the
      managed Web UI running
- [x] 3.4 Commit the complete local Alpha baseline, push the feature branch and open a PR without claiming
      that the separate health-context routing/provenance blocker is fixed
