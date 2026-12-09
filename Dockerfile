FROM node:24.18.0-bookworm-slim AS build

WORKDIR /workspace

COPY . .

RUN npm ci --ignore-scripts --no-audit \
  && npm run build --workspace @parenting-assistant/pilot-api \
  && npm prune --omit=dev --ignore-scripts --no-audit

FROM node:24.18.0-bookworm-slim AS runtime

ENV NODE_ENV=development
ENV NODE_OPTIONS=--enable-source-maps

WORKDIR /workspace

COPY --from=build --chown=node:node /workspace /workspace

RUN install -d -o node -g node -m 0700 /run/parenting-pilot/secrets

USER node

STOPSIGNAL SIGTERM

# Local development with the synthetic pilot profile; the cloud image is planned for B8.
CMD ["node", "apps/pilot-api/dist/synthetic-https-index.js"]
