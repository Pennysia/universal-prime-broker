# syntax=docker/dockerfile:1
# Unified single-container image for Cloudflare Containers (standard-1: 0.5 vCPU, 4 GiB RAM):
# runs @upb/server on 127.0.0.1:4020 and @upb/web (Next.js 16) on 0.0.0.0:3000.
# Zero secrets are baked into the image; all API keys arrive via Cloudflare Worker Secrets at boot.

FROM node:22.22.3-slim@sha256:e21fc383b50d5347dc7a9f1cae45b8f4e2f0d39f7ade28e4eef7d2934522b752 AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@11.25.0 --activate
WORKDIR /app

FROM base AS web-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/coingecko/package.json packages/coingecko/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/server/package.json packages/server/package.json
COPY packages/solana/package.json packages/solana/package.json
COPY packages/sources/package.json packages/sources/package.json
COPY packages/testkit/package.json packages/testkit/package.json
RUN pnpm install --frozen-lockfile --filter @upb/root --filter @upb/server-app... --filter @upb/web...

FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/coingecko/package.json packages/coingecko/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/server/package.json packages/server/package.json
COPY packages/solana/package.json packages/solana/package.json
COPY packages/sources/package.json packages/sources/package.json
COPY packages/testkit/package.json packages/testkit/package.json
RUN pnpm install --frozen-lockfile --prod --filter @upb/server-app... --filter @upb/web...

FROM web-deps AS web-builder
ARG API_ORIGIN=http://127.0.0.1:4020
ARG NEXT_PUBLIC_PRIVY_APP_ID=""
ARG NEXT_PUBLIC_CARD_TOPUP=""
ARG NEXT_PUBLIC_BANK_DEPOSIT=""
ARG NEXT_PUBLIC_FUNDING_ENV="sandbox"
ENV API_ORIGIN=${API_ORIGIN}
ENV NEXT_PUBLIC_PRIVY_APP_ID=${NEXT_PUBLIC_PRIVY_APP_ID}
ENV NEXT_PUBLIC_CARD_TOPUP=${NEXT_PUBLIC_CARD_TOPUP}
ENV NEXT_PUBLIC_BANK_DEPOSIT=${NEXT_PUBLIC_BANK_DEPOSIT}
ENV NEXT_PUBLIC_FUNDING_ENV=${NEXT_PUBLIC_FUNDING_ENV}
ENV NEXT_TELEMETRY_DISABLED=1
COPY tsconfig.base.json tsconfig.json ./
COPY apps/server/src ./apps/server/src
COPY packages/coingecko/src ./packages/coingecko/src
COPY packages/config/src ./packages/config/src
COPY packages/core/src ./packages/core/src
COPY packages/server/src ./packages/server/src
COPY packages/solana/src ./packages/solana/src
COPY packages/sources/src ./packages/sources/src
COPY apps/web ./apps/web
RUN ESB=$(find node_modules/.pnpm -path '*/node_modules/esbuild/bin/esbuild' -print -quit) && "$ESB" apps/server/src/main.ts --bundle --platform=node --target=node22 --format=esm --banner:js="import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" --outfile=apps/server/dist/main.mjs
RUN pnpm --filter @upb/web build && rm -rf apps/web/.next/cache && mkdir -p apps/web/.next/cache

FROM node:22.22.3-slim@sha256:e21fc383b50d5347dc7a9f1cae45b8f4e2f0d39f7ade28e4eef7d2934522b752 AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV API_HOST=127.0.0.1
ENV API_PORT=4020
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
ENV TRUSTED_PROXY_HOPS=1
WORKDIR /app

COPY --from=prod-deps --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /app/apps/server ./apps/server
COPY --from=prod-deps --chown=node:node /app/apps/web ./apps/web
COPY --from=prod-deps --chown=node:node /app/packages ./packages

COPY --chown=node:node tsconfig.base.json tsconfig.json ./
COPY --chown=node:node apps/server/src ./apps/server/src
COPY --chown=node:node packages/coingecko/src ./packages/coingecko/src
COPY --chown=node:node packages/config/src ./packages/config/src
COPY --chown=node:node packages/core/src ./packages/core/src
COPY --chown=node:node packages/server/src ./packages/server/src
COPY --chown=node:node packages/solana/src ./packages/solana/src
COPY --chown=node:node packages/sources/src ./packages/sources/src

COPY --from=web-builder --chown=node:node /app/apps/server/dist/main.mjs ./apps/server/dist/main.mjs
COPY --from=web-builder --chown=node:node /app/apps/web/.next ./apps/web/.next
COPY --from=web-builder --chown=node:node /app/apps/web/public ./apps/web/public
COPY --from=web-builder --chown=node:node /app/apps/web/next.config.ts ./apps/web/next.config.ts
COPY --chown=node:node --chmod=755 deploy/cloudflare/start.sh /app/start.sh

USER node
EXPOSE 3000

CMD ["/app/start.sh"]
