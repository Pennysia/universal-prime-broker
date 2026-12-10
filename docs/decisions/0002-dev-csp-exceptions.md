# 0002: Development-only CSP exceptions

Date: 2026-12-11. Status: accepted.

## Context

The web app sends a per-request nonce CSP built by `apps/web/lib/csp.ts` and set in
`apps/web/proxy.ts`. In production it has zero exceptions: scripts need this request's nonce
(`'strict-dynamic'` lets them load their own chunks), styles need `'self'` or the nonce, images
come only from `'self'`, `data:` and CoinGecko's and GeckoTerminal's image hosts, and nothing
may frame the app. `next start` was checked: all nine scripts on a page carried the nonce and
no element had a `style` attribute.

`next dev` needs a little more: React's dev tooling and Turbopack evaluate code, hot reload
talks over a local WebSocket, and the dev server injects style tags without a nonce.

## Decision

Only when `NODE_ENV` is `development`:

1. `script-src` adds `'unsafe-eval'`. Scripts stay nonce-only: `'unsafe-inline'` is never in
   `script-src`, in any mode (tested).
2. `connect-src` adds `ws://localhost:*` and `ws://127.0.0.1:*` for hot reload.
3. `style-src` becomes `'self' 'unsafe-inline'` **without** the nonce (a nonce would make the
   browser ignore `'unsafe-inline'`). Our own code still has no inline styles (rules test).
4. `upgrade-insecure-requests` is dropped (the dev server is plain http on localhost).

`proxy.ts` decides with `process.env.NODE_ENV`, a constant Next inlines at build time. It is
the one exception to "process.env only in packages/config, next.config.ts and
testkit/live.ts", allowed by name in `scripts/rules.ts` (any other variable there fails).

`proxy.ts` also deletes inbound `x-forwarded-for`, `forwarded` and `x-real-ip` on every request,
`/api/*` included, so a browser cannot choose its own rate-limit bucket at the API. `/api/*`
responses keep the API's own `default-src 'none'` policy.

## Consequences

- Any further exception, in either mode, needs a new decision and the founder's approval.
- Production pages render per request (the root layout awaits `connection()`), because a
  nonce cannot be baked into a static page.
- VERIFY in the smoke test: a production build served over http on localhost still loads with
  `upgrade-insecure-requests` (browsers treat localhost as potentially trustworthy).
