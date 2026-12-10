# Universal Prime Broker

Best-price spot trading on Solana, and an honest receipt for every fill.

- **Shop:** one order is quoted across several Solana aggregators at once; the server builds the
  transaction, checks it and simulates it; your wallet signs it.
- **Audit:** for any Solana wallet, each swap is compared with the market price at that moment
  (CoinGecko data), and the hidden cost of slippage is totalled, with every assumption shown.

Built for the CoinGecko **Long Tail: Trading & Financial Markets** track (Superteam Earn,
December 2026).

## Where this comes from

Pennysia started in October 2026 as a Solana trading store. For this hackathon we rebuilt its data
and price tracking, its trade analytics and its execution path from scratch, starting on
10 December 2026, with a new architecture designed from what we learned. All code in this
repository was written from that date; nothing was copied from the earlier codebase, and the
commit history is the record.

## Run it

Prerequisites: Node.js 22.12 or later (CI runs 22 and 24) and Corepack, which ships with Node
and installs the pinned pnpm.

```bash
corepack enable
pnpm install && cp .env.example .env && pnpm dev
```

Open http://localhost:3000. The API listens on http://127.0.0.1:4020; the web forwards
`/api/*` to it. Every value in `.env.example` is empty, which means "use the default", so the
copy is optional and everything runs keyless: CoinGecko and GeckoTerminal without a key, the
public Solana RPC, and the keyless quote providers.

One optional key changes the most: `COINGECKO_API_KEY`. Keyless works; a free
[Demo key](https://www.coingecko.com/en/api/pricing) raises the call budget and the size of a
report. The plan is resolved once at start and shown as a badge on the report.

| | Keyless | Demo (free key) | Analyst (paid key) |
|---|---|---|---|
| CoinGecko hosts | `api.coingecko.com`, `api.geckoterminal.com` | `api.coingecko.com` + `x-cg-demo-api-key` | `pro-api.coingecko.com` + `x-cg-pro-api-key` |
| Our call budget | 4 per minute per host | 80 per minute, 300 per day | 400 per minute, 15,000 per day |
| Report reference | minute candles | minute candles | 1-second candles, minute fallback |
| Report size | 10 swaps, last 2 days | 50 swaps, last 7 days | 200 swaps, last 30 days |
| Signatures scanned | 200 | 200 | 1,000 |
| Badge | Keyless · minute candles | Demo · minute candles | Analyst · 1-second candles |

`COINGECKO_PLAN=auto` (the default) finds the key's host with one probe at start. A key on the
wrong host, or a rejected key, stops the start with a message naming the fix.

Other commands: `pnpm dev:server` and `pnpm dev:web` run one side; `pnpm build` type-checks and
builds the web for production.

## How CoinGecko API is used

CoinGecko is the independent market reference behind every number the product shows. Prices
from the quote providers are never mixed into it. With a key, every call goes to the key's
CoinGecko host (on-chain paths under `/onchain`); keyless, the aggregate calls go to
`api.coingecko.com/api/v3` and the on-chain calls to `api.geckoterminal.com/api/v2`.

| Endpoint | What it feeds on screen | Code |
|---|---|---|
| `/simple/token_price/solana?contract_addresses=…&vs_currencies=usd&include_last_updated_at=true` | Trade: **vs market** for each offer, and the price conversion of SOL fees into the output token for **You get (net)**. Priced by mint, so a bridged token is never priced as its underlying; the age is CoinGecko's `last_updated_at`. | `packages/coingecko/src/endpoints/simple-price.ts` |
| `/onchain/simple/networks/solana/token_price/{mints}` | Trade: the same, for a token the aggregate does not price. The response carries no time, so the value shows "age unknown" and never counts as known for the risk check. | `endpoints/onchain-price.ts` |
| `/onchain/networks/solana/tokens/{mint}/pools` | Report: the candidate pools for a fill: pools the swap touched first, then the token's pinned pool, then its top 3. A pool holding both tokens enables the pair method. | `endpoints/pools.ts`, `reference/candidates.ts` |
| `/onchain/networks/solana/pools/{pool}/ohlcv/minute` and `/ohlcv/second` | Report and receipt: the market price just before each fill, its age and its band (method, age and band in each row and in the fill drawer). `token={mint}` is sent on every call, and a response whose base token is not that mint is refused, so a price is never read upside down. | `endpoints/ohlcv.ts`, `reference/` |
| `/key` (pro host), `/ping` (demo host) | The plan badge. One probe at start when a key is set; none keyless. | `packages/coingecko/src/resolve.ts` |
| `/coins/{id}` | Nothing at run time: the offline token-list script reads each token's Solana address and logo, cross-checked against the chain, and the result is committed. | `scripts/tokens/generate.ts` |

**Plan behaviour.** The plan is resolved once at start and frozen (table in [Run it](#run-it)).
Keyless and Demo price fills with minute candles; an Analyst key uses 1-second candles and falls
back to minutes per fill when the second history is short. A key the API refuses at run time is
a report-level plan error, never a per-row "no price". A network failure at start leaves the
plan unresolved: report routes answer 503 and the probe retries in the background.

**Caching and budget.** One client owns the plan, one HTTP helper (6 s timeout, no redirects, 2
MiB cap) and one budget per host: a sliding minute window and a UTC-day counter. Trade requests
may use the whole minute; reports at most 75 % of it, so a running report never starves the
trade screen. A call that cannot run within 2 s is refused with a retry time (the report waits
for it) instead of queueing; a 429 pauses the host for its `Retry-After` (60 s without one);
three failures in a row pause it for 60 s. Trade prices are fresh for 30 s (60 s keyless) and
served stale for up to 5 minutes while one refresh runs; pool lists are kept for 1 hour; candles
are cached only once they are final (2 minutes after the candle ends, to cover the indexing
lag). Every entry lives in memory and expires within 24 hours; nothing from CoinGecko is written
to disk, and a report keeps only the identifiers needed to fetch its reference again (pool,
mint, timeframe, candle start).

**Attribution.** The lines are worded as CoinGecko's
[attribution guide](https://brand.coingecko.com/resources/attribution-guide) asks, linked, and
placed next to the data they credit (`packages/coingecko/src/attribution.ts`):

| Where | Keyless or Demo | Analyst |
|---|---|---|
| Trade, under the offers | "Price data by CoinGecko" (or "Source: GeckoTerminal" for an on-chain price) | "Data provided by CoinGecko" |
| Report, under the cards and the fills | "On-chain data provided by GeckoTerminal" | "Data provided by CoinGecko" |
| Fill drawer | "Source: GeckoTerminal", linked to the pool's page | same |
| Every page footer | "Powered by CoinGecko API" | same |
