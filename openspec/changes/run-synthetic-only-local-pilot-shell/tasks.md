> Synthetic-only deployment change. Checked work proves one fixed public fixture; it does not make
> the real-text pilot runnable and does not permit family data.

## 1. Code-owned profile and secret custody

- [x] 1.1 Add the fixed synthetic HTTPS profile, two principal coordinates, fixture provenance and
      digest without adding an environment activation path
- [x] 1.2 Bootstrap an exact stable seven-file Docker-secret snapshot into app-owned tmpfs with
      no-follow creation, identity-bound cleanup, and partial-failure tests
- [x] 1.3 Remove app-owned copies before listening and document that Docker mounts/native TLS/DSN
      have different, non-zeroizable lifetimes

## 2. Exact HTTPS service

- [x] 2.1 Construct an exact TLS 1.3 Fastify host with reviewed certificate/SAN/key/lifetime policy
- [x] 2.2 Add the parameterless service entrypoint, fixed readiness route, bounded shutdown, and no
      runtime migration/provisioning/provider/channel/queue/Skill authority
- [x] 2.3 Reject non-fixture input before business capabilities and reject non-fixture principals or
      contaminated stored responses before issuing/returning data
- [x] 2.4 Prove Host/Origin/Fetch Metadata/CSRF/content-type/TLS/admission/lifecycle behavior with
      real loopback HTTPS tests

## 3. Isolated image and Compose boundary

- [x] 3.1 Build a pinned non-root/read-only runtime image containing only the exact pilot production
      dependency closure
- [x] 3.2 Add a standalone exact three-service Compose file: PostgreSQL only on data, API only on
      data plus app-ingress with no host port/default route, and a secret-free ingress only on
      app-ingress plus frontend as the sole `127.0.0.1:3443` publisher
- [x] 3.3 Add fail-closed non-provisioning control commands for acknowledgement, secret/volume/network
      attestation, startup, readiness, status, logs, shutdown, and network proof
- [x] 3.4 Prove separate runtime/ingress image policies, API-to-PostgreSQL reachability, API egress
      denial, protected internal-address denial, the exact foreign-bridge `401` boundary, and LAN
      non-loopback denial on the target daemon

## 4. Evidence and handoff

- [x] 4.1 Run the 26/26 infra checks and a fresh synthetic HTTPS-to-PostgreSQL E2E that emits
      `LOCAL_PILOT_E2E_OK` and exactly cleans its invocation-owned resources
- [x] 4.2 Complete independent P0/P1 review and scan image/config/container/database/log artifacts
      for fixed secret and plaintext canaries
- [x] 4.3 Update runbooks, release/security/traceability docs and OpenSpec evidence without changing
      any of the 14 real-data gates
- [ ] 4.4 Implement deletion receipt, physical purge, export, retention, backup/restore, consent,
      safety, and final real-data release review in later changes

> The fresh E2E completed its artifact scans and the final independent review found no open P0/P1.
> All 14 real-data gates remain pending.
