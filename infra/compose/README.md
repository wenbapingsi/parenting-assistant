# Local infrastructure

This stack is for synthetic local development only. It binds PostgreSQL/pgvector, Redis, and S3-compatible object storage to loopback interfaces.

```bash
docker compose -f infra/compose/docker-compose.yml up -d
```

On the first start, PostgreSQL enables the `vector` extension and the one-shot
`object-storage-init` service creates the private `parenting-private` bucket. The
scripts create infrastructure only: they never seed household, child, message,
document, or provider data.

Check initialization without loading any application data:

```bash
docker compose -f infra/compose/docker-compose.yml ps
docker compose -f infra/compose/docker-compose.yml logs object-storage-init
```

The application migrations remain the database schema source of truth. Destroying
named volumes is a destructive operation and is intentionally not part of the
normal setup instructions.

Never reuse the local credentials in production and never load real family data
into this stack before the privacy release gates are approved.

## Retained synthetic application stack

The base file above remains useful when only infrastructure is needed. A separate
overlay adds the development-only API, worker, managed migration/seed jobs, and a
digest-only Mock channel:

```bash
npm run local:up
npm run local:smoke
npm run local:restart
npm run local:down
```

The overlay is [`docker-compose.local-durable.yml`](docker-compose.local-durable.yml).
It uses a dedicated Compose project and named volumes. API, worker, PostgreSQL,
Redis, and the Mock channel remain exclusively on an internal network without a
host interface or default gateway. A credential-free, fixed-destination TCP gateway
is the only service joined to a normal ingress bridge and the only service that
publishes ports, all on loopback. Application containers run on non-root Node 24.
Migration and seed jobs are idempotent and fail closed on checksum, field-key,
marker, or unknown-foundation drift. `local:down` preserves volumes; no normal
command deletes volumes or clears PostgreSQL/Redis.

This retained profile still accepts synthetic data only and has no persistent Web
UI. See [the local durable runbook](../../docs/runbooks/local-durable-development.md)
for the exact boundaries and verification flow.

## Optional ARM64 knowledge engine

The supervised local Alpha has a separate AnythingLLM profile for public or otherwise explicitly
authorized parenting knowledge. It is not part of the durable application stack and is not started by
`alpha:web`:

```bash
npm run alpha:anythingllm:up
npm run alpha:anythingllm:doctor
npm run alpha:anythingllm:down
```

The profile pins the official multi-architecture image by manifest digest and publishes only
`127.0.0.1:3001`. Local state lives under the gitignored `.local/anythingllm` directory and normal
`down` preserves it. C1 must not contain child reports, conversations, profiles or family notes; its
retrieval results are transient previews and do not enter model context. See
[the local real-text runbook](../../docs/runbooks/local-real-text-alpha.md) for setup and testing.
