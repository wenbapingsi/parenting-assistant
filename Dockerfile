FROM node:24.18.0-bookworm-slim AS build

WORKDIR /workspace

COPY . .

RUN npm ci --ignore-scripts \
  && npm run build \
  && npm prune --omit=dev --ignore-scripts

FROM node:24.18.0-bookworm-slim AS runtime

ENV NODE_ENV=development
ENV NODE_OPTIONS=--enable-source-maps

WORKDIR /workspace

COPY --from=build --chown=node:node /workspace /workspace

USER node

STOPSIGNAL SIGTERM

CMD ["node", "apps/api/dist/index.js"]
