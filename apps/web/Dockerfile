# Universal Prime Broker web frontend (apps/web).
# Build from the repository root:
#   docker build -f apps/web/Dockerfile \
#     --build-arg API_ORIGIN=http://upb-server:4020 \
#     --build-arg NEXT_PUBLIC_PRIVY_APP_ID="" \
#     -t upb-web .
# Only non-secret public/routing settings are passed at build time.

ARG NODE_IMAGE=node:22.14.0-alpine3.21

FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV CI=1 \
    NEXT_TELEMETRY_DISABLED=1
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

RUN pnpm install --frozen-lockfile --filter "@upb/web..."

COPY tsconfig.base.json tsconfig.json ./
COPY packages/core ./packages/core
COPY apps/web ./apps/web

ARG API_ORIGIN
ARG NEXT_PUBLIC_PRIVY_APP_ID=""
RUN test -n "$API_ORIGIN" || (echo "API_ORIGIN build arg is required" && exit 1)

ENV NODE_ENV=production \
    API_ORIGIN=${API_ORIGIN} \
    NEXT_PUBLIC_PRIVY_APP_ID=${NEXT_PUBLIC_PRIVY_APP_ID}

RUN cd apps/web && ./node_modules/.bin/next build

FROM ${NODE_IMAGE} AS prod-deps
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

RUN pnpm install --frozen-lockfile --filter "@upb/web..." --prod

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ARG API_ORIGIN
ARG NEXT_PUBLIC_PRIVY_APP_ID=""
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    API_ORIGIN=${API_ORIGIN} \
    NEXT_PUBLIC_PRIVY_APP_ID=${NEXT_PUBLIC_PRIVY_APP_ID}

COPY --from=prod-deps --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /app/apps/web/node_modules ./apps/web/node_modules
COPY --from=build --chown=node:node /app/packages/core ./packages/core
COPY --from=build --chown=node:node /app/apps/web/package.json ./apps/web/package.json
COPY --from=build --chown=node:node /app/apps/web/next.config.ts ./apps/web/next.config.ts
COPY --from=build --chown=node:node /app/apps/web/proxy.ts ./apps/web/proxy.ts
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
COPY --from=build --chown=node:node /app/apps/web/.next ./apps/web/.next

USER node
WORKDIR /app/apps/web
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/').then(r => process.exit(r.status < 500 ? 0 : 1)).catch(() => process.exit(1))"

CMD ["./node_modules/.bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]
