## Context

`alpha:web` already performs the correct Node/npm, exact secret-bundle, database-contract, and fixed
port preflight before spawning the HTTPS service. It intentionally inherits the terminal, which is
useful for diagnostics but fragile for repeated browser testing. The exact secret bundle rejects
extra files, so PID and log state cannot be placed inside it.

The existing local machine uses a conventional private parent directory created for this Alpha.
Requiring the operator to export the same secret-root path in every new terminal adds no security
property once that private bundle already exists and remains fully validated before startup.

## Decisions

### Keep foreground and managed modes separate

`alpha:web` remains the foreground command. `alpha:web:up` starts the same exact service in a
detached process only after the same preflight. `status`, `logs`, `restart`, and `stop` operate only
on managed metadata; they do not change the application composition.

### Use a conventional default with an explicit override

When `PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT` is absent, the launcher uses
`~/.parenting-assistant-alpha-private/alpha-secrets`. If the variable is present but empty or
invalid, startup still fails. The secret loader continues to enforce canonical path, owner, mode,
exact filenames, and content contracts, so the default is a location hint rather than relaxed
secret validation.

### Keep runtime state beside, never inside, the secret bundle

The launcher uses `<secret-root>.runtime`, requires the directory to be canonical, same-user and
mode `0700`, and requires state/log files to be regular same-user `0600` files. The JSON state has
an exact schema containing only PID, start time, project root, Node executable and exact entrypoint.
It contains no DSN, key, provider credential, proof, document, conversation or family value.

### Fail closed around process identity

Before stopping a process, the launcher validates that the recorded PID is live and that its
command contains the recorded Node executable and exact Alpha entrypoint. An occupied port with no
managed state is reported as unmanaged. A mismatched live PID is reported as a conflict. Neither is
terminated. Normal stop sends `SIGTERM`, waits a bounded period for both process exit and port
closure, and refuses to escalate to `SIGKILL`.

### Keep logs bounded at read time

The service already runs with silent application logging. Managed logs are owner-only; the logs
command emits at most the last 64 KiB / 200 lines. The launcher never prints its child environment,
runtime DSN or loaded secret values.

## Non-goals

- macOS login-item or reboot-time automatic start
- LAN/Internet exposure, configurable listener or reverse proxy
- changing quick login, session, provider, OCR, database or document behavior
- force-killing ambiguous or unresponsive processes
- log shipping, production monitoring, backup, restore or purge
- fixing the separately recorded health-context classification/provenance defect
