# Architecture

Two processes, one repository. The **API** (`apps/server` → `@upb/server`) holds every key
and talks to Solana, the quote providers and CoinGecko. The **web** (`apps/web`, Next.js) holds
no secrets; the browser calls same-origin `/api/*`, which Next rewrites to the API.

## Layout and layering

```
packages/core       pure, isomorphic: model types, exact bigint math, formatting, wire contract
packages/config     env schema → frozen Config (the only package reading process.env)
packages/testkit    clocks, timers, fetch/RPC fakes, log capture, fixtures, test keys
packages/solana     rpc/ balance/ read/ send/, and tx/ (compose, policy, effects): the security core
packages/coingecko  plan, budgets, endpoints, references, priceFill, attribution
packages/sources    one folder per quote provider + registry
packages/server     http/ (router), infra/ (log, cache, limits), services/{meta,quote,orders,report}
apps/server         main.ts: config → createApp → serve (tsx, no bundle)
apps/web            Next.js 16: pages, components, nonce CSP proxy
```

Imports only point down: `core ← config, testkit`; `core ← solana ← sources`;
`core ← coingecko`; all of them `← server ← apps/server`; `core ← apps/web`. Inside the server,
`http/` and `infra/` never import `services/`, and services reach each other only through the
interfaces in `apis.ts`. Packages expose subpath exports (`@upb/core/model/amount`), never
barrels. `scripts/check-rules.test.ts` enforces all of this.

## Composition root

`createApp(config, deps, overrides?) → {fetch, start, stop}`. Everything with a side effect
(clock, fetch, logger, randomness, timers) is injected; nothing lives at module level. It builds
logger → RPC → CoinGecko → provider registry → stores → modules (`MODULES` = meta, quote,
orders, report) → router, and `stop()` runs in reverse. Stores are interfaces with in-memory
implementations (a restart forgets in-flight orders and receipts; the chain does not).

## Request path

`(Request, conn) → Response` with a route table. The router runs, in this order: path cap and
slash strip → match (404/405) → CSRF (`Sec-Fetch-Site`) → access (internal bearer, fail closed)
→ parse (400) → rate limit per client, then global (429) → deadline (504) → handler → JSON with
security headers → access log (route template, status, ms). Errors come from one catalogue.

## Order path (Shop)

```
GET  /quote    providers in parallel (deadline 3 s) → fees → CoinGecko by-mint reference
               → netOut → rank by net                                    (0 RPC calls)
POST /orders   re-quote from the endpoint we execute → floor check → compose v0:
               budget, setup, guard writes, ONE swap ix, guard asserts (min out, max in),
               tidy, tip → grammar + swap allowlist + value rules → ONE simulation → effects
               → store exact message bytes → ticket
POST /orders/:id/submit
               exact bytes + ed25519 check → claim (CAS) → re-simulate signed bytes
               → send our own serialization to Sender + RPC → settler confirms → receipt
```

The wallet signs; it never sends. Anything the checks cannot prove is refused.

## Report path (Audit)

```
POST /reports  wallet → getSignaturesForAddress → getTransaction (batches of 10; one at a time,
               1.3 s apart, on the public mainnet endpoint) → parse swaps
               (signer only, deltas by account, real rent, tips and third-party fees)
               → mint screen → priceFill per swap under the plan's budget:
                 candidate pools → pair candle → two USD legs → prior trade
                 candles closed before the fill and final (index lag) → age bound, band
               → fill rows (gross ladder) → summary (cost, improvement, net, noise; null if empty)
GET  /reports/:id   progress, rows as they are priced, summary
```

The receipt for an order and its report row come from the same function (`buildFillRow`).
Decisions: `docs/decisions/`. API facts: `docs/spikes/`.
