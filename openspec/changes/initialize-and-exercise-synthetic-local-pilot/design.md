## Context

The runtime Compose file intentionally requires an externally initialized volume and seven-file
secret root. Its API container has only the runtime credential, while its dedicated TCP ingress has
no secret or application credential at all. Migrations, authority provisioning, and proof issuance
must happen before the three-service composition exists. The initializer therefore has a different
trust boundary and must never be copied into either deployed image.

## Goals / Non-Goals

**Goals:**

- Initialize exactly one previously absent synthetic-only volume without external network access.
- Keep every credential and proof bearer out of argv, environment, inspect output, and logs.
- Publish a complete secret/proof bundle atomically and make partial state unusable.
- Run the fixed three-service/three-network Compose topology and collect honest, target-daemon
  evidence, including the authenticated boundary of any published ingress path reachable from a
  foreign same-host bridge.

**Non-Goals:**

- Repairing, adopting, overwriting, or deleting an existing volume.
- Enabling real family text or changing the real-text preflight.
- Shipping a bootstrap entrypoint, pilot migration assets, privileged credentials, or callable
  migration/provisioning/issuance composition in the runtime stage. Shared inert DB library code is
  tracked as a later image-minimization debt and is not authority without credentials and wiring.

## Decisions

### Bootstrap is a separate network-disabled image

The bootstrap target contains pinned PostgreSQL 17 tooling and only the Node modules needed for the
offline workflow. It runs with `--network none`, starts PostgreSQL with `listen_addresses=''`, and
uses a private tmpfs Unix socket. Dynamic credentials and proof material are generated in the
container and written only to owner-only tmpfs/files; they never appear in Docker arguments,
environment, stdout, stderr, or container logs.

The runtime Docker target remains independently inventoried and SHALL contain no bootstrap
entrypoint, pilot migration assets, callable offline command, issuer credential, or administrator
authority. Existing shared DB library modules may contain otherwise unreachable helper functions;
the runtime import graph and entrypoint must not make those helpers callable. The separately
inventoried ingress target contains only a fixed TCP relay and Node runtime. It has no secret mounts,
database coordinate, dynamic target, application package closure, or bootstrap capability.

### A new volume is owned by an invocation nonce

The host control command first proves the fixed volume and project are absent. It creates the volume
once with exact code-owned labels plus a cryptographically random invocation nonce, then re-reads
Docker metadata. `docker volume create` idempotence is never treated as proof of creation.

Labels are operational coordinates, not completion evidence. Bootstrap first shuts PostgreSQL down
cleanly and returns an unsealed volume plus the staged bundle. The host then validates the complete
artifact inventory, atomically renames the bundle into place, and syncs its parent directory. Only
after that publication succeeds may a separate network-disabled marker writer atomically write and
sync the `PGDATA` marker. The marker binds the exact contract, initializer image ID, invocation
nonce, and published receipt digest. The supported startup command cross-checks exact volume labels,
marker, and bundle receipt before Compose starts. Startup also binds both reviewed deployed image
IDs to the exact three-service/three-network topology and rechecks them after container creation.

### Output publication is one atomic directory rename

The caller supplies one canonical parent directory outside the repository. The final bundle path
must not exist. Host orchestration creates an owner-only sibling staging directory, records its
identity, and mounts only that directory into bootstrap. The resulting inventory is fixed:

- `runtime-secrets/`: exactly the seven `0400` files accepted by the runtime secret loader;
- `one-time-proofs/`: exactly `husband.proof` and `wife.proof`, both `0400`;
- `receipt.json`: body-free public coordinates, image/contract/nonce and proof expiry only.

After exact metadata/content validation, the host publishes the bundle with one rename and fsyncs
the parent before marker publication. Linux ownership is set explicitly to the recorded host
effective UID/GID and then revalidated on the host; Docker Desktop UID mapping is not treated as a
portable guarantee. Failure cleans only identity-recorded staging and nonce-owned Docker resources.
A crash residue is never reused; any later cleanup requires a separate stronger acknowledgement and
exact nonce/label/marker inspection.

Node does not expose a portable directory `renameat2(RENAME_NOREPLACE)`. The supported bootstrap
therefore holds an owner-only, `O_CREAT|O_EXCL|O_NOFOLLOW` lock in the already attested `0700`
parent from the first target-absence check through rename, parent fsync, and marker completion. It
re-attests the lock inode and parent before unlinking the lock and syncing the parent. This excludes
accidental concurrent supported bootstrap invocations. A malicious process running as the same host
UID, or a Docker-daemon controller, is outside this local single-operator threat model because it can
already read/delete the bundle or control the volume; the final target is still rechecked absent
immediately before rename.

### PostgreSQL authority remains split

Bootstrap creates three distinct direct LOGIN roles. Migrator, issuer, and runtime are
`NOSUPERUSER`, `NOBYPASSRLS`, `NOCREATEDB`, `NOCREATEROLE`, `NOINHERIT`, and `NOREPLICATION`, with no
membership edges. The pilot database/schema are owned only by migrator; PUBLIC CONNECT/TEMP and
public-schema grants are revoked. The bootstrap superuser becomes `NOLOGIN` before shutdown.

After clean shutdown, bootstrap replaces the `initdb`-generated `PGDATA/pg_hba.conf` and
`PGDATA/postgresql.conf` with exact fail-closed files using same-directory exclusive staging,
file/directory fsync, and digest verification. This removes the otherwise surviving local `trust`
path when somebody invokes raw `postgres -D` instead of the reviewed runtime config. Marker writing
and supported runtime startup re-attest both sealed files before accepting the volume.

Only the runtime password enters `runtime-secrets/database-url`. Issuer and migrator credentials are
not persisted in the runtime bundle. Runtime HBA remains exact runtime-role SCRAM from the fixed API
address, with every other host/local rule rejected.

### Runtime topology separates data, application ingress, and host ingress

The topology has exactly three services and three fixed, non-attachable bridges:

- PostgreSQL `.2` and API `.3` share only the internal isolated data network
  `parenting-assistant-local-pilot-data-v1` (`172.30.253.0/29`).
- API `.2` and the secret-free ingress `.3` share only the internal isolated app-ingress network
  `parenting-assistant-local-pilot-app-ingress-v1` (`172.30.252.0/29`).
- Only ingress `.2` attaches to `parenting-assistant-local-pilot-frontend-v1`
  (`172.30.251.0/29`), whose NAT bridge disables masquerade and inter-container communication.

PostgreSQL has only the data attachment. API has only data plus app-ingress, no published port, and
no default route. Ingress has only app-ingress plus frontend, owns the only default route, and is the
only service publishing `127.0.0.1:3443`. Its fixed relay sends opaque TLS bytes to API
`172.30.252.2:3443`; TLS and HTTP authentication remain enforced by the API.

Target-daemon evidence does not assume Docker Desktop makes a loopback-published port unreachable
from every other local bridge. A foreign container may be TCP-blocked from ingress or may reach it
through `host.docker.internal`, a bridge gateway, or the frontend address. Any reachable path must
complete TLS 1.3 and return only the fixed unauthenticated `401`/no-store response. The same foreign
namespace must remain unable to TCP-connect to either fixed API address or PostgreSQL, and a host LAN
address other than loopback must remain unable to reach `3443`.

### Synthetic E2E is destructive only to its own invocation

The E2E command requires an explicit destructive-synthetic acknowledgement and refuses pre-existing
fixed resources. It performs image/secret gates, bootstrap, supported Compose startup, TLS login and
one-time proof replay, both spouse flows, exact fixture create/replay/pull/cross-member denial,
catalog/ciphertext/log scans, network probes, and exact shutdown.

Its `finally` path may remove only the three containers, three networks, volume, and bundle that
still match the current nonce and recorded identities. A missing positive control, a foreign path
that reaches a protected API/data address, or a reachable ingress response other than the exact
unauthenticated boundary leaves the network gate failed; timeouts or YAML declarations alone are not
approval.

On the reviewed target daemon, the infra static suite passes 26/26, both runtime and ingress image
policies pass, and a fresh invocation completed with `LOCAL_PILOT_E2E_OK`. Its finalizer then exactly
removed the invocation-owned containers, three networks, volume, and published bundle. This is
synthetic-only evidence: it does not change the real-text preflight or any of the 14 pending
real-data gates.

## Risks / Trade-offs

- JavaScript strings, native TLS state, and PostgreSQL password verifiers cannot be claimed as
  in-place zeroized; the workflow minimizes lifetime and disconnects references instead.
- A host crash can leave nonce-labelled synthetic resources. Automatic adoption is forbidden;
  recovery requires explicit cleanup evidence.
- Docker Desktop ownership and host-gateway behavior are target-daemon-specific and must be measured,
  not inferred as portable behavior.
- The frontend bridge gives only the credential-free ingress a default route. Its safety argument is
  the minimal fixed relay plus measured response/protected-address boundaries, not a claim that the
  frontend is an internal network.
