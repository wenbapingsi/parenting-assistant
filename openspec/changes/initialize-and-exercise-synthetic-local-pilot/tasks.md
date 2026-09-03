> Synthetic-only initialization and evidence. Checked work never authorizes family data.

## 1. Offline bootstrap image and database

- [x] 1.1 Add a distinct pinned bootstrap target with no network, no host port, a private Unix socket,
      and runtime/ingress image exclusion proofs
- [x] 1.2 Create the exact direct roles/database/schema, apply pilot migrations, provision fixed
      `1/2/0` authority, and leave the bootstrap superuser `NOLOGIN`
- [x] 1.3 Register two short-lived one-time proofs and generate an exact seven-secret runtime bundle
      without exposing credentials or bearers through process/Docker/log surfaces
- [x] 1.4 Cleanly stop PostgreSQL, publish/fsync the host bundle, then use a separate network-disabled
      writer to attest sealed fail-closed PGDATA defaults and atomically sync the
      nonce-and-receipt-bound completion marker as the final step

## 2. Host custody and resource ownership

- [x] 2.1 Add a strong-ack host command that refuses existing fixed resources and creates one exact
      nonce-labelled volume after inspecting Docker create semantics
- [x] 2.2 Publish `runtime-secrets`, `one-time-proofs`, and body-free receipt with one owner-only atomic
      directory rename; reject links, drift, extra files, and partial state
- [x] 2.3 Restrict failure cleanup to the current nonce and recorded staging/container/network/volume
      identities, with crash residue left fail-closed for explicit recovery
- [x] 2.4 Make supported startup cross-check the exact volume label set, PGDATA marker, published
      receipt, both deployed image IDs, and exact three-network state before readiness

## 3. Full synthetic path and evidence

- [x] 3.1 Run the supported fixed-volume Compose path and prove the exact three-service/three-network
      topology, mounts, routes, roles, HBA, both image policies, secrets, and catalog state
- [x] 3.2 Prove TLS 1.3 readiness, one-time proof consumption/replay denial, spouse isolation, fixed
      fixture 201/200 replay/pull, cross-member 404, and non-fixture early rejection
- [x] 3.3 Scan container/database/log/config artifacts for secret canaries, proof bearers, plaintext
      fixture leakage outside approved responses, and prohibited runtime capabilities
- [x] 3.4 Run public IPv4/IPv6, DNS, provider, metadata, LAN and host-gateway probes with a working
      positive control; require protected API/data TCP denial and, for any foreign-bridge-reachable
      ingress, only the exact unauthenticated TLS 1.3 `401` response

## 4. Review and handoff

- [x] 4.1 Complete independent P0/P1 review, focused/live tests and root repository gates
- [x] 4.2 Update runbook, release/security/traceability docs and evidence counts without changing any
      real-data gate or preflight result
- [ ] 4.3 Implement deletion/export/purge/retention/backup/restore/consent and the final real-data
      release review in later changes

> The 26/26 infra suite, fresh `LOCAL_PILOT_E2E_OK`, exact cleanup, root repository gates and final
> independent P0/P1 review are complete. All 14 real-data gates remain pending.
