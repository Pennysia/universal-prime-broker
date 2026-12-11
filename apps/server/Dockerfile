# Universal Prime Broker API server (apps/server).
# Build from the repository root:
#   docker build -f apps/server/Dockerfile -t upb-server .
# Secrets are injected strictly at runtime via environment variables; none are baked in.

ARG NODE_IMAGE=node:22.14.0-alpine3.21

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
ENV CI=1
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/coingecko/package.json packages/coingecko/
COPY packages/config/package.json packages/config/
COPY packages/core/package.json packages/core/
COPY packages/server/package.json packages/server/
COPY packages/solana/package.json packages/solana/
COPY packages/sources/package.json packages/sources/
COPY packages/testkit/package.json packages/testkit/

RUN pnpm install --frozen-lockfile --filter "@upb/server-app..." --prod

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=4020

RUN mkdir -p /data && chown node:node /data

COPY --from=deps --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=deps --chown=node:node /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=deps --chown=node:node /app/packages ./packages

COPY --chown=node:node tsconfig.base.json tsconfig.json ./
COPY --chown=node:node packages/coingecko/src ./packages/coingecko/src
COPY --chown=node:node packages/config/src ./packages/config/src
COPY --chown=node:node packages/core/src ./packages/core/src
COPY --chown=node:node packages/server/src ./packages/server/src
COPY --chown=node:node packages/solana/src ./packages/solana/src
COPY --chown=node:node packages/sources/src ./packages/sources/src
COPY --chown=node:node apps/server/package.json ./apps/server/package.json
COPY --chown=node:node apps/server/src ./apps/server/src

USER node
WORKDIR /app/apps/server
EXPOSE 4020

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4020/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["./node_modules/.bin/tsx", "src/main.ts"]
