## Context

The previous stage proved an exact unlistened route-to-PostgreSQL composition with disposable
synthetic data. A listening service adds new trust boundaries: TLS key custody, socket lifecycle,
accidental input, image contents, host-port exposure, persistent-volume reuse, DNS, and container
egress. Those boundaries must be proven without turning the preparation flag into an activation
switch.

## Goals / Non-Goals

**Goals:**

- Provide one code-owned, parameterless synthetic HTTPS service root.
- Admit only one digest-pinned public fixture and two fixed synthetic principals.
- Minimize secret-copy lifetime and keep source-mount limitations explicit.
- Build separately minimized runtime and secret-free ingress images and an exact three-service,
  three-network deployment candidate with one loopback-only published port.
- Empirically prove TLS and network behavior in addition to static configuration.

**Non-Goals:**

- General text input or any real family data.
- Reusing the durable synthetic Compose project, database, volume, credentials, or mocks.
- Creating runtime migration/provisioning/issuer authority.
- Closing any real-data release gate.

## Decisions

### The listened profile is code-owned and synthetic-specific

The service owns its HTTPS audience, container bind address, port, database host/port/name,
schema/role coordinates, fixed synthetic household/member coordinates, readiness path, and public
fixture metadata. The fixture includes an identifier, provenance, review date, and SHA-256 digest.
There is no environment flag that can replace those values or enable the real-text pilot.

The API process listens inside its own namespaces but publishes no host port. A dedicated TCP
ingress is the only service allowed to publish `127.0.0.1:3443`; it forwards opaque TLS bytes to the
API's fixed app-ingress address and never receives a secret mount, database coordinate, dynamic
target, or application dependency closure. This is not equivalent to opening a LAN/public endpoint.

### Docker source mounts and app tmpfs copies have different lifetimes

On the reviewed Docker 29.7.2 daemon, `/run/secrets` is root `0:0/0755` while Compose materializes
each source as an app `10001:10001/0400`, `nlink=1`, readable, read-only bind mount. This is a fixed
target-daemon contract, not a claim that local Docker secrets are portable across implementations.
A non-root bootstrap validates the exact seven-file inventory and a stable multi-file snapshot, then
creates app-owned read-only copies in a fixed tmpfs directory using no-follow/exclusive file
operations. The existing exact loader consumes that directory.

TLS construction synchronously copies the certificate/private key into Node's native secure
context. Crypto constructors derive their own owned material; the exact source bundle is disposed
before PostgreSQL startup. Once the exact app/database composition succeeds, the app-owned tmpfs
copies are removed before `listen` begins. Failure cleanup verifies recorded inode identities and
does not traverse unknown entries.

The app-owned read-only Docker source mounts remain readable to the sole process until the container
is destroyed, and Node's native TLS context retains necessary key material until server close/
garbage collection. JavaScript strings and native TLS state cannot be claimed as in-place zeroized.
Rotation therefore requires a full container replacement rather than an in-place file swap.

### TLS and HTTP admission are exact

The HTTPS host accepts only a currently valid end-entity certificate whose sole SAN is
`127.0.0.1`, whose extended usage is server authentication, and whose key/signature/lifetime match
the reviewed policy. TLS minimum and maximum are both 1.3. Host, Origin, Fetch Metadata, session,
CSRF, idempotency, body size, and no-store behavior retain the exact API contracts.

For the turn POST, the listened shell requires the exact JSON content type and exact semantic body
containing the reviewed fixture. Fastify necessarily receives and parses bounded request bytes
before semantic validation; rejected text is not persisted and does not enter proof/session,
request-ID, safety/reply policy, encryption, or database capabilities. Documentation must not claim
that the process never received those bytes.

The proof result must be one of the two fixed synthetic principals. POST replay results and GET
results are checked against the fixture and fixed local reply before any response is emitted. A
labelled but contaminated external volume therefore cannot make the listener return arbitrary
stored plaintext.

### The deployed candidate is three services with two minimal images

The standalone Compose file cannot include or extend the existing local stacks. It contains exactly
`postgresql`, `pilot-api`, and `pilot-ingress`. PostgreSQL has no published host port and uses one
externally created, preinitialized, labelled volume. Raw startup fails if the volume or seven source
files are absent; the runtime never receives migrator or issuer credentials.

The runtime image contains only the pilot entrypoint, required internal package builds, and the
exact production dependency closure. Provider, channel, agent, worker, queue, Redis/BullMQ, OCR,
browser, and cloud SDK packages are absent rather than merely blocked at runtime. A second image
contains only the fixed TCP relay. Its exact source, entrypoint, non-root/read-only configuration,
file inventory, and absence of secrets/application closure are covered by an independent image
policy; replacing its listener or upstream coordinates is not supported.

The service/network graph is fixed and cross-attested against live Docker container and network
metadata:

- `parenting-assistant-local-pilot-data-v1` (`172.30.253.0/29`) is internal/isolated and contains
  only PostgreSQL at `.2` and the API at `.3`.
- `parenting-assistant-local-pilot-app-ingress-v1` (`172.30.252.0/29`) is internal/isolated and
  contains only the API at `.2` and ingress at `.3`.
- `parenting-assistant-local-pilot-frontend-v1` (`172.30.251.0/29`) has NAT gateway mode with IP
  masquerade and inter-container communication disabled and contains only ingress at `.2`.

PostgreSQL therefore attaches only to data. The API attaches only to data plus app-ingress, has no
published port, and has exactly the two direct `/29` routes with no default route. Ingress attaches
only to app-ingress plus frontend, gets the topology's sole default route, and is the sole publisher
of `127.0.0.1:3443`. All three fixed subnets are rejected if any overlaps an existing host or Docker
network.

Docker Desktop may route a published loopback endpoint through `host.docker.internal`, a bridge
gateway, or the frontend address from another same-host bridge. The daemon-backed contract therefore
does not claim every foreign container is TCP-blocked from ingress. Every reachable ingress path
must complete TLS 1.3 and return only the exact unauthenticated `401`/no-store response without a
credential; otherwise it may be blocked. From that foreign namespace, both fixed API addresses and
PostgreSQL `5432` must remain TCP-unreachable. A host LAN address other than loopback must also remain
unable to reach `3443`. API-side probes separately prove PostgreSQL reachability and deny public
IPv4/IPv6, external DNS, metadata, LAN/host-gateway, and provider candidates.

### Operations remain fail-closed and non-provisioning

The control command is the only supported startup path. It requires an explicit synthetic-only
acknowledgement, exact secret-root checks, the expected external-volume labels, no concurrent volume
attachment, and exact network state before startup. It may build/start/status/readiness/stop the
fixed project but may not create, migrate, seed, relabel, delete, or remove the volume. Expected
failure never triggers a broader cleanup.

Raw `docker compose up` naturally fails when the external volume or secret files are absent, but a
Compose container cannot attest Docker-daemon volume labels. Direct raw Compose invocation is
therefore unsupported and is not evidence that a present volume has the reviewed operational
identity. Runtime catalog/role/HBA/principal/corpus checks remain independent defense in depth.

### Evidence snapshot and intentional limits

The exact infra static suite passes 26/26. Daemon-backed policy passes independently for both the
runtime (`LOCAL_PILOT_IMAGE_POLICY_OK`) and the secret-free relay
(`LOCAL_PILOT_INGRESS_IMAGE_POLICY_OK`). A fresh invocation completed offline initialization, exact
three-service startup, TLS/auth/spouse/fixture/database/artifact/network checks, and emitted
`LOCAL_PILOT_E2E_OK`; its exact cleanup removed the nonce-owned containers, three networks, volume,
and published bundle.

That evidence closes the currently implemented synthetic deployment path only. It neither proves a
portable Docker isolation guarantee nor authorizes non-fixture input. Final independent review and
any still-unrun root-wide checks remain separately visible in the task list, and all 14 real-data
gates remain pending regardless of the synthetic E2E result.

## Risks / Trade-offs

- A synthetic listener can still receive accidental bytes before rejecting them; it is not a real
  data collection surface and must not be presented to a family.
- PostgreSQL traffic is plaintext inside the isolated data bridge in this candidate. That decision is
  limited to synthetic-only evidence and is not approval for a future non-loopback deployment.
- Runtime `up` remains deliberately non-provisioning. The separate strong-ack bootstrap/E2E workflow
  may create an invocation-owned synthetic volume, but runtime startup still never repairs, adopts,
  migrates, seeds, or removes one.
- The frontend bridge gives the secret-free ingress a default route. The security claim depends on
  the relay's fixed, credential-free closure plus measured protected-address and response behavior,
  not on treating that container as an application trust boundary.
- Container/network and published-port behavior varies by Docker implementation, so daemon-backed
  evidence is required on the target host and may fail closed rather than infer isolation from YAML.

## Migration Plan

There is no real pilot deployment or data migration. Use a new synthetic-specific database, roles,
schema, volume, keys, and fixture. Never attach an existing durable-synthetic or ad-hoc volume.

## Open Questions

- What deletion/purge/backup/restore and consent policy will govern the later real-text profile?
