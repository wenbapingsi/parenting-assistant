FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build

WORKDIR /workspace

COPY . .

RUN npm ci --ignore-scripts --no-audit \
  && npm run build --workspace @parenting-assistant/pilot-api \
  && mkdir -p \
    /runtime/workspace/apps/pilot-api \
    /runtime/workspace/packages/config \
    /runtime/workspace/packages/contracts \
    /runtime/workspace/packages/db \
    /runtime/workspace/packages/domain \
    /runtime/workspace/packages/safety \
  && cp infra/local-pilot/runtime-package.json /runtime/workspace/package.json \
  && cp apps/pilot-api/package.json /runtime/workspace/apps/pilot-api/package.json \
  && cp packages/config/package.json /runtime/workspace/packages/config/package.json \
  && cp packages/contracts/package.json /runtime/workspace/packages/contracts/package.json \
  && cp infra/local-pilot/runtime-db-package.json /runtime/workspace/packages/db/package.json \
  && cp packages/domain/package.json /runtime/workspace/packages/domain/package.json \
  && cp packages/safety/package.json /runtime/workspace/packages/safety/package.json \
  && node infra/local-pilot/copy-runtime-workspaces.mjs \
  && node infra/local-pilot/copy-production-closure.mjs \
  && cd /runtime/workspace \
  && node --check apps/pilot-api/dist/synthetic-https-index.js \
  && node --input-type=module -e "await import('./apps/pilot-api/dist/exact-composition.js')"

FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS ingress

ENV NODE_ENV=production
LABEL org.opencontainers.image.title="parenting-assistant-local-pilot-ingress" \
  org.opencontainers.image.description="Secret-free TCP ingress for the synthetic-only local pilot" \
  com.parenting-assistant.data-class="synthetic-only" \
  com.parenting-assistant.runtime-profile="local-pilot-synthetic-ingress-v1"

RUN groupadd --system --gid 10001 parenting-pilot \
  && useradd --system --uid 10001 --gid 10001 --no-create-home --home-dir /nonexistent parenting-pilot

WORKDIR /app

COPY --chown=10001:10001 infra/local-pilot/tcp-ingress.mjs /app/tcp-ingress.mjs

USER 10001:10001

EXPOSE 3443

STOPSIGNAL SIGTERM

ENTRYPOINT ["node", "tcp-ingress.mjs"]

CMD []

FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS runtime

ENV NODE_ENV=production
LABEL org.opencontainers.image.title="parenting-assistant-local-pilot" \
  org.opencontainers.image.description="Synthetic-only local HTTPS pilot runtime" \
  com.parenting-assistant.data-class="synthetic-only" \
  com.parenting-assistant.runtime-profile="local-pilot-synthetic-https-v1"

RUN groupadd --system --gid 10001 parenting-pilot \
  && useradd --system --uid 10001 --gid 10001 --no-create-home --home-dir /nonexistent parenting-pilot \
  && install -d -o 10001 -g 10001 -m 0700 /run/parenting-pilot/secrets

WORKDIR /workspace

COPY --from=build --chown=10001:10001 /runtime/workspace /workspace

USER 10001:10001

EXPOSE 3443

STOPSIGNAL SIGTERM

ENTRYPOINT ["node", "apps/pilot-api/dist/synthetic-https-index.js"]

CMD []
