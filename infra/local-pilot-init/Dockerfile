FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS node-base

FROM node-base AS build

WORKDIR /workspace

COPY . .

RUN npm ci --ignore-scripts --no-audit \
  && npm run build --workspace @parenting-assistant/pilot-api \
  && mkdir -p \
    /offline-init/workspace/apps/pilot-api \
    /offline-init/workspace/packages/config \
    /offline-init/workspace/packages/contracts \
    /offline-init/workspace/packages/db \
    /offline-init/workspace/packages/domain \
    /offline-init/workspace/packages/safety \
  && cp infra/local-pilot-init/runtime-package.json /offline-init/workspace/package.json \
  && cp apps/pilot-api/package.json /offline-init/workspace/apps/pilot-api/package.json \
  && cp packages/config/package.json /offline-init/workspace/packages/config/package.json \
  && cp packages/contracts/package.json /offline-init/workspace/packages/contracts/package.json \
  && cp packages/db/package.json /offline-init/workspace/packages/db/package.json \
  && cp packages/domain/package.json /offline-init/workspace/packages/domain/package.json \
  && cp packages/safety/package.json /offline-init/workspace/packages/safety/package.json \
  && node infra/local-pilot-init/copy-init-workspaces.mjs \
  && node infra/local-pilot/copy-production-closure.mjs offline-init \
  && cp -a packages/db/pilot-migrations /offline-init/workspace/packages/db/pilot-migrations \
  && cd /offline-init/workspace \
  && node --check apps/pilot-api/dist/offline-synthetic-index.js

FROM pgvector/pgvector:0.8.1-pg17@sha256:3e8b3adfd27b5707128f60956f62a793c3c9326ea8cfaf0eab7adccb5d700b21 AS offline-init

ENV NODE_ENV=production
LABEL org.opencontainers.image.title="parenting-assistant-local-pilot-offline-init" \
  org.opencontainers.image.description="Network-none synthetic local-pilot offline initializer" \
  com.parenting-assistant.data-class="synthetic-only" \
  com.parenting-assistant.runtime-profile="local-pilot-synthetic-offline-init-v1"

COPY --from=node-base /usr/local/bin/node /usr/local/bin/node
COPY --from=build /offline-init/workspace /workspace
COPY infra/local-pilot-init/entrypoint.sh /usr/local/bin/parenting-pilot-offline-init
COPY infra/local-pilot-init/pg_hba.conf /etc/parenting-pilot-init/pg_hba.conf
COPY infra/local-pilot-init/postgresql.conf /etc/parenting-pilot-init/postgresql.conf

WORKDIR /workspace

RUN chmod 0555 /usr/local/bin/parenting-pilot-offline-init \
  && chmod 0444 \
    /etc/parenting-pilot-init/pg_hba.conf \
    /etc/parenting-pilot-init/postgresql.conf \
  && install -d -o root -g root -m 0700 /output /published /run/parenting-pilot-init \
  && node --version \
  && node -e "if (process.version !== 'v24.18.0') process.exit(70)" \
  && node --input-type=module -e "await import('./apps/pilot-api/dist/offline-synthetic-initializer.js')"

STOPSIGNAL SIGTERM

ENTRYPOINT ["/usr/local/bin/parenting-pilot-offline-init"]
CMD ["bootstrap"]
