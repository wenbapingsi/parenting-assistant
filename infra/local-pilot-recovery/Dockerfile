FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS node-base

FROM node-base AS build

WORKDIR /workspace

COPY . .

RUN npm ci --ignore-scripts --no-audit \
  && npm run build --workspace @parenting-assistant/pilot-api \
  && mkdir -p /runtime/workspace \
  && cp infra/local-pilot-recovery/runtime-package.json /runtime/workspace/package.json \
  && node infra/local-pilot-recovery/copy-recovery-workspaces.mjs \
  && node infra/local-pilot-recovery/copy-production-closure.mjs \
  && cd /runtime/workspace \
  && node --check apps/pilot-api/dist/offline-cold-archive.js \
  && node --check apps/pilot-api/dist/offline-cold-backup.js \
  && node --check apps/pilot-api/dist/offline-purge-fence.js \
  && node --check apps/pilot-api/dist/offline-purge-orchestrator.js \
  && node --check apps/pilot-api/dist/offline-purge-recovery-runner.js \
  && node --check apps/pilot-api/dist/offline-purge-root-binding.js \
  && node --check apps/pilot-api/dist/offline-purge-watermark.js \
  && node --check apps/pilot-api/dist/offline-quarantine-restore.js \
  && node --check apps/pilot-api/dist/offline-synthetic-contract.js

FROM pgvector/pgvector:0.8.1-pg17@sha256:3e8b3adfd27b5707128f60956f62a793c3c9326ea8cfaf0eab7adccb5d700b21 AS recovery

ENV NODE_ENV=production
LABEL org.opencontainers.image.title="parenting-assistant-local-pilot-recovery" \
  org.opencontainers.image.description="One-shot network-none synthetic purge recovery; not a serving image" \
  com.parenting-assistant.data-class="synthetic-only" \
  com.parenting-assistant.runtime-profile="local-pilot-synthetic-recovery-v1" \
  com.parenting-assistant.serving="false"

COPY --from=node-base /usr/local/bin/node /usr/local/bin/node
COPY --from=build /runtime/workspace /workspace
COPY infra/local-pilot-recovery/entrypoint.sh /usr/local/bin/parenting-pilot-recovery
COPY infra/local-pilot-recovery/invoke-recovery-runner.mjs /usr/local/lib/parenting-pilot/invoke-recovery-runner.mjs
COPY infra/local-pilot-recovery/pg_hba.conf /usr/share/parenting-pilot-recovery/pg_hba.conf
COPY infra/local-pilot-recovery/postgresql.conf /etc/parenting-pilot-recovery/postgresql.conf

WORKDIR /workspace

RUN chmod 0555 \
    /usr/local/bin/parenting-pilot-recovery \
    /usr/local/lib/parenting-pilot/invoke-recovery-runner.mjs \
  && chmod 0444 \
    /usr/share/parenting-pilot-recovery/pg_hba.conf \
    /etc/parenting-pilot-recovery/postgresql.conf \
  && install -d -o 999 -g 999 -m 0700 /run/parenting-pilot-recovery \
  && install -d -o root -g root -m 0700 /run/secrets \
  && node --version \
  && node -e "if (process.version !== 'v24.18.0') process.exit(70)" \
  && node --check /usr/local/lib/parenting-pilot/invoke-recovery-runner.mjs

STOPSIGNAL SIGTERM

ENTRYPOINT ["/usr/local/bin/parenting-pilot-recovery"]
CMD ["replay"]
