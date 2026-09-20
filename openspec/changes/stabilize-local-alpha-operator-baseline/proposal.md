## Why

The supervised local Alpha now contains the product paths needed for real-family testing, but the
operator experience still depends on a foreground terminal and an explicitly exported secret-root
path. Closing that terminal makes the Web UI unavailable, while a second launcher cannot safely
distinguish its own process from an unrelated listener on port 3444. The accumulated product work
also needs one reproducible, documented repository baseline before more features are added.

This change makes local operation repeatable without widening the Alpha's data or network boundary.

## What Changes

- Restore the safe, credential-free `.env.example` template.
- Use the conventional private bundle at
  `~/.parenting-assistant-alpha-private/alpha-secrets` when no explicit secret-root override is
  present; an explicit override remains supported and is still validated.
- Preserve `alpha:web` as the foreground diagnostic command and add managed
  `alpha:web:up/status/restart/stop/logs` commands.
- Store only PID/start metadata and silent service logs in a private sibling runtime directory;
  never add files to the exact secret bundle.
- Refuse to stop an unmanaged port occupant or a PID whose process identity no longer matches the
  recorded Alpha entrypoint. Stop uses bounded `SIGTERM` only and never escalates to force kill.
- Reconcile status documentation and retain the observed health-context routing defect as an open
  next-stage blocker rather than claiming the Alpha is product-complete.

## Capabilities

### New Capabilities

- `local-alpha-operator-baseline`: Reproducible foreground/background lifecycle and truthful local
  service status for the exact loopback Alpha.

### Modified Capabilities

- `local-real-text-alpha`: The existing supervised browser product loop gains a conventional local
  secret-root default and bounded process-management commands; its listener, data, provider, and
  production-readiness boundaries do not change.

## Impact

- A normal developer terminal can start and manage the Web UI without re-exporting the previously
  bootstrapped conventional secret-root path.
- Closing the launching terminal no longer stops a process started with `alpha:web:up`.
- Existing foreground sessions remain visible as unmanaged and are never terminated automatically.
- `productionReady=false`; this change adds no LAN listener, daemon-at-login behavior, provider
  approval, backup, purge, health-answer enablement, or production deployment.
