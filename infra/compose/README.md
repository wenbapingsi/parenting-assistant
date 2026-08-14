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
