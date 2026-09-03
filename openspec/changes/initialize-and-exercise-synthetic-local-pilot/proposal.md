## Why

The synthetic HTTPS runtime and secret-free ingress images require a fixed external PostgreSQL
volume, runtime secret bundle, and one-time spouse proofs. A reviewed offline initializer and an
exact full-stack exercise are required before the three-service path can be treated as runnable even
for the one public synthetic fixture; absent that evidence, the runtime remains fail-closed.

## What Changes

- Add a distinct, pinned, network-disabled bootstrap image that initializes a new synthetic-only
  PostgreSQL volume over a private Unix socket.
- Create the exact migrator, issuer, and runtime roles, database/schema contract, migrations, fixed
  household/spouse authority, seven runtime secrets, and two short-lived one-time login proofs.
- Publish one exact owner-only output bundle atomically and write a completion marker only after
  migration, provisioning, proof registration, artifact persistence, and clean database shutdown.
- Add nonce-bound host orchestration that refuses every pre-existing volume and only cleans up
  resources created by the current invocation after exact re-attestation.
- Exercise the supported fixed-volume three-service/three-network Compose path and collect TLS,
  role, ciphertext, exact topology, runtime-plus-ingress image, secret, log, and network-boundary
  evidence without admitting non-fixture text.
- Keep real-text readiness false and leave all real-data release gates pending.

### Non-goals

- No family data, general text input, provider/model, channel, queue, worker, outbox, object storage,
  or executable Skill.
- No runtime migration, runtime proof issuance, bootstrap/admin secret mount, existing-volume repair,
  relabeling, adoption, backup, restore, or real-data physical deletion workflow.
- No claim that a successful synthetic E2E closes the real-data zero-egress or any other release
  gate; target-daemon probes can approve only this fixed synthetic boundary.

## Capabilities

### New Capabilities

- `synthetic-local-pilot-bootstrap`: Exact offline initialization and synthetic full-stack evidence.
