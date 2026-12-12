# Pennysia Provider & Integration Guide

Authoritative inventory of every liquidity venue, market intelligence feed, unified account
capability, and API key used by Pennysia, plus minimal step-by-step playbooks for adding new
venues while maintaining all security invariants.

Every integration obeys the repository's non-negotiable rules:
- **Fail closed:** missing quotes, stale prices, unreadable accounts, or unknown programs return an
  explicit error or `null` with a reason — never a guessed or synthesized value.
- **Bigint token math end to end:** raw token amounts are `bigint` in code and canonical decimal
  integer strings on the wire; `number` is used only at display edges.
- **Exact server-built bytes & zero standing approvals:** wallets sign only; the server builds,
  policy-checks, simulates, and submits its own serialized v0 transaction.
- **Memory-only CoinGecko caches (`<= 24 h`):** CoinGecko data never touches disk.

---

## 1. Spot Liquidity Sources (19 Total — 7 Keyless Live, 12 Keyed)

Listed in canonical `PROVIDER_ORDER` (`packages/core/src/model/offer.ts`, registered in
`packages/sources/src/registry.ts`). Keyed providers stay disabled (`needsKey: true`) until every
required variable is configured in `.env`.

### Keyless & Optional-Key Sources (Live Out of the Box)

| # | ID | Kind | Auth / `.env` Variable | Execution Path | Docs / Reference |
|---|---|---|---|---|---|
| 1 | `jupiter` | `aggregator` | Optional `JUPITER_API_KEY` | Swap API -> server v0 compiler | https://dev.jup.ag/docs/swap-api |
| 2 | `raptor` | `aggregator` | Keyless | Swap API -> server v0 compiler | https://docs.raptor.trade |
| 3 | `raydium` | `aggregator` | Keyless | Trade API -> v0 decompiler | https://docs.raydium.io/raydium/traders/trade-api |
| 4 | `lifi` | `aggregator` | Optional `LIFI_API_KEY` | `GET /v1/quote` -> `extractAtomicV0Swap` | https://docs.li.fi/li.fi-api/li.fi-api |
| 5 | `relay` | `intent` | Optional `RELAY_API_KEY` | `POST /quote` -> `extractRelaySwap` / v0 fallback | https://docs.relay.link/references/api/overview |
| 6 | `debridge` | `intent` | Keyless | `GET /v1.0/chain/{estimation,transaction}` -> `extractAtomicV0Swap` | https://docs.debridge.finance/dln-details/api-overview |
| 7 | `direct_amm` | `amm` | Keyless (Solana RPC only) | On-chain `getMultipleAccounts` -> exact bigint CPMM/StableSwap math -> direct ix | `packages/sources/src/direct-amm/NOTES.md` |

### Keyed Sources (Enable by Adding Credentials to `.env`)

| # | ID | Kind | Required `.env` Variables | Optional `.env` | Docs / Reference |
|---|---|---|---|---|---|
| 8 | `zerox` | `aggregator` | `ZEROX_API_KEY` | — | https://0x.org/docs/api |
| 9 | `titan` | `aggregator` | `TITAN_API_KEY` | — | https://docs.titan.exchange |
| 10 | `okx` | `aggregator` | `OKX_API_KEY`, `OKX_API_SECRET`, `OKX_API_PASSPHRASE` | `OKX_PROJECT_ID` | https://web3.okx.com/build/docs/waas/dex-introduction |
| 11 | `dflow` | `aggregator` | `DFLOW_API_KEY` | — | https://pond.dflow.net/swap-api-reference/introduction |
| 12 | `bitget` | `aggregator` | `BITGET_API_KEY`, `BITGET_API_SECRET` | — | https://web3.bitget.com/en/docs/swap/overview.html |
| 13 | `binance` | `aggregator` | `BINANCE_API_KEY`, `BINANCE_API_SECRET` | — | https://developers.binance.com/docs/web3/introduction |
| 14 | `hashflow` | `rfq` | `HASHFLOW_API_KEY`, `HASHFLOW_SOURCE` | — | https://docs.hashflow.com/hashflow/taker/api |
| 15 | `liquidmesh` | `aggregator` | `LIQUIDMESH_API_KEY`, `LIQUIDMESH_PRIVATE_KEY` | — | https://docs.liquidmesh.io |
| 16 | `jupiterz` | `rfq` | `JUPITERZ_API_KEY` | — | https://dev.jup.ag/docs/ultra-api |
| 17 | `oneinch` | `rfq` | `ONEINCH_API_KEY` | — | https://portal.1inch.dev/documentation/apis/swap/intent-swap/introduction |
| 18 | `delora` | `aggregator` | `DELORA_API_KEY`, `DELORA_PROJECT_ID` | — | https://docs.delora.io |
| 19 | `sunrise` | `aggregator` | `SUNRISE_API_KEY` | — | https://docs.sunrisestake.com |

---

## 2. Perpetual Futures Venues (7 Total — 3 Solana-Native, 4 Omnichain)

Served via `GET /api/v1/perps/markets`, `GET /api/v1/perps/book?symbol=<SYM>[&venue=<VENUE>]`,
`GET /api/v1/perps/account?wallet=<WALLET>`, and `POST /api/v1/perps/preview`.

| Venue ID | Settlement | Market Feed | Live L2 Book | Taker Fee (bps) | Auth | Docs / Reference |
|---|---|---|---|---|---|---|
| `pacifica` | Solana | `GET api.pacifica.fi/api/v1/info` + `/info/prices` + `/info/fees` | Yes (`GET /book?symbol=`) | Dynamic (`/info/fees`) | Optional `PACIFICA_API_KEY` | https://docs.pacifica.fi |
| `phoenix` | Solana | `GET perp-api.phoenix.trade/v1/view/exchange/markets` + `/v1/markets/stats/latest` | Yes (`GET /v1/view/orderbook/{sym}`) | Venue schedule | Keyless | https://ellipsis-labs.gitbook.io/phoenix-dex |
| `jupiter_perps` | Solana | On-chain Solana RPC (`getMultipleAccounts` custody + Pyth/Doves oracles) | No (AMM pool) | On-chain custody bps | Keyless (Solana RPC) | https://dev.jup.ag/docs/perps-api |
| `hyperliquid` | Arbitrum L1 | `POST api.hyperliquid.xyz/info` (`metaAndAssetCtxs`) | Yes (`POST /info` `l2Book`) | `4.5` | Keyless | https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint |
| `orderly` | Omnichain | `GET api-evm.orderly.org/v1/public/futures` + `/v1/public/info` | No | `6.0` | Keyless | https://orderly.network/docs/build-on-omnichain/evm-api/restful-api/public |
| `lighter` | zkRollup | `GET mainnet.zklighter.elliot.ai/api/v1/orderBookDetails` + `/funding-rates` | No | Dynamic (`taker_fee * 10000`, `0` valid) | Keyless | https://apidocs.lighter.xyz |
| `aster` | Omnichain | `GET fapi.asterdex.com/fapi/v1/premiumIndex` + `/exchangeInfo` | Yes (`GET /fapi/v1/depth?symbol=&limit=20`) | `3.5` | Keyless | https://docs.asterdex.com |

**Perps operator controls (`.env`):** `PERPS_ENABLED`, `PERPS_ALLOWED_VENUES`, `PERPS_MAX_LEVERAGE`
(default `20`), `PERPS_MAX_NOTIONAL_USD` (default `100000`), `PACIFICA_API_KEY`.

---

## 3. Cross-Chain & Solana Intent Solvers (4 Solvers × 8 Chains)

Served via `GET /api/v1/intents/chains` and `GET /api/v1/intents/quote`
(`packages/server/src/services/intents/`). All 4 solvers fan out in parallel with a `4.5 s`
per-solver timeout and rank offers strictly by `BigInt(amountOutRaw)` descending.

| Solver ID | Protocol | Endpoint | Optional `.env` Key |
|---|---|---|---|
| `mayan` | Mayan Swift / MCTP | `GET https://price-api.mayan.finance/v3/quote` | `MAYAN_API_KEY` |
| `debridge` | deBridge DLN | `GET https://dln.debridge.finance/v1.0/dln/order/create-tx` (or `/chain/estimation`) | Keyless |
| `lifi` | LI.FI Cross-Chain | `GET https://li.quest/v1/quote` | `LIFI_API_KEY` |
| `relay` | Relay Intents | `POST https://api.relay.link/quote` | `RELAY_API_KEY` |

**Supported chains (8):** `solana`, `ethereum`, `arbitrum`, `base`, `optimism`, `polygon`,
`avalanche`, `bsc` (each carries native USDC address and solver-specific chain IDs in
`packages/server/src/services/intents/chains.ts`).

---

## 4. Unified Prime Account & Gas Sponsorship (Privy / Kora)

- **Endpoint:** `GET /api/v1/account/prime?wallet=<ON_CURVE_SOLANA_WALLET>` (`access: "public"`,
  `cache-control: no-store`).
- **Aggregation:** runs Spot portfolio + Perps account loaders in parallel and computes exact
  decimal `unified.totalEquityUsd` (scale 6 bigint); fails closed (`null`) if either side is
  unavailable or any Spot holding is unpriced.
- **Sponsorship priority (`describeSponsorship` in `packages/solana/src/tx/gasless/privy-sponsor.ts`):**
  1. **Privy Native (`mode: "privy"`):** active when `PRIVY_SPONSOR_ENABLED=true` and
     `PRIVY_FEE_PAYER_ADDRESS` is set. Zero user USDC repayment; static verifier enforces 2-signer
     header (`[feePayer, wallet]`), zero fee-payer drain, strict CloseAccount rent-refund
     protection, zero standing approvals/SetAuthority, and positive lamport caps.
  2. **Kora (`mode: "kora"`):** active when `GASLESS_ENABLED=true` and `KORA_FEE_PAYER_ADDRESS` is
     set (with USDC repayment verified by `checkGaslessTransaction`).
  3. **Standard (`mode: "none"`):** user pays Solana network fees directly.

**Relevant `.env` variables:**
- Privy: `NEXT_PUBLIC_PRIVY_APP_ID`, `PRIVY_APP_ID`, `PRIVY_APP_SECRET`, `PRIVY_SPONSOR_ENABLED`,
  `PRIVY_FEE_PAYER_ADDRESS`
- Kora: `GASLESS_ENABLED`, `KORA_URL`, `KORA_API_KEY`, `KORA_FEE_PAYER_ADDRESS`,
  `KORA_FEE_PAYMENT_OWNER`, `KORA_MAX_FEE_RAW`, `KORA_MAX_LAMPORTS`, `KORA_DAILY_LAMPORTS`,
  `KORA_PER_WALLET_DAILY_LAMPORTS`

---

## 5. CoinGecko Analyst Pro Endpoints & Cache Compliance

All CoinGecko data is cached **in memory only** with single-flight deduplication and TTL strictly
`<= 24 h` (failures are never cached; stale valid entries are preserved on transient blips). Every
UI surface displaying CoinGecko data carries `"Data provided by CoinGecko"` attribution.

| API Route | CoinGecko Upstream | In-Memory TTL | Files |
|---|---|---|---|
| `GET /api/v1/market/derivatives` | `/derivatives/exchanges`, `/derivatives` | Loader 5 m / Route SWR 60 s + 180 s | `packages/coingecko/src/endpoints/derivatives.ts`, `packages/server/src/services/market/analyst-routes.ts` |
| `GET /api/v1/market/pools/top` | `/onchain/pools/megafilter?networks=solana&sort=h24_volume_usd_desc` | Loader 5 m / Route SWR 60 s + 180 s | `packages/coingecko/src/endpoints/pools-megafilter.ts`, `packages/server/src/services/market/analyst-routes.ts` |
| `GET /api/v1/tokens/:key/top-holders` | `/onchain/networks/solana/tokens/{mint}/top_holders` | Loader 10 m / Route SWR 120 s + 300 s | `packages/coingecko/src/endpoints/top-holders.ts`, `packages/server/src/services/market/analyst-routes.ts` |
| `GET /api/v1/tokens/:mint/chart` | `/coins/{id}/market_chart` (optional `?metric=mcap` / long-range fallback) | Memory SWR `<= 24 h` | `packages/coingecko/src/endpoints/market-chart.ts`, `packages/server/src/services/market/chart.ts` |

---

## 6. Morning API-Key Activation Checklist

Everything boots and runs keyless today (`cp .env.example .env`). To unlock paid throughput, higher
rate limits, or keyed providers, fill only the lines you want in `.env` (never commit `.env`):

- [ ] **Solana RPC & Landing:** `SOLANA_RPC_URL` (Helius / Triton), `SOLANA_RPC_FALLBACK_URL`,
  `SOLANA_RPC_RPS`, `SENDER_URL` (with `swqos_only=true`)
- [ ] **CoinGecko:** `COINGECKO_API_KEY`, `COINGECKO_PLAN=pro` (or `demo` / `auto`)
- [ ] **Optional higher-rate keys for already-live sources:** `JUPITER_API_KEY`, `LIFI_API_KEY`,
  `RELAY_API_KEY`, `MAYAN_API_KEY`, `PACIFICA_API_KEY`
- [ ] **Keyed Spot providers (as needed):** `ZEROX_API_KEY`, `TITAN_API_KEY`,
  `OKX_API_KEY`/`SECRET`/`PASSPHRASE`, `DFLOW_API_KEY`, `BITGET_API_KEY`/`SECRET`,
  `BINANCE_API_KEY`/`SECRET`, `HASHFLOW_API_KEY`/`SOURCE`, `LIQUIDMESH_API_KEY`/`PRIVATE_KEY`,
  `JUPITERZ_API_KEY`, `ONEINCH_API_KEY`, `DELORA_API_KEY`/`PROJECT_ID`, `SUNRISE_API_KEY`
- [ ] **Embedded Wallets & Gas Sponsorship:** `NEXT_PUBLIC_PRIVY_APP_ID`, `PRIVY_APP_ID`,
  `PRIVY_APP_SECRET`, `PRIVY_SPONSOR_ENABLED`, `PRIVY_FEE_PAYER_ADDRESS` (or Kora keys)
- [ ] **Internal Ops & Guardrails:** `INTERNAL_TOKEN` (`>= 32` chars), `PERPS_ENABLED=true`

---

## 7. AI-Agent Playbooks (< 5 Files Each)

### A. Add a New Spot Liquidity Source
1. **Contract (lead PR):** add `"<slug>"` to `PROVIDER_ORDER` in `packages/core/src/model/offer.ts`
   and optional env vars to `.env.example` + `packages/config/src/schema.ts`.
2. **Provider folder (`packages/sources/src/<slug>/`):**
   - `NOTES.md`: verified endpoint URLs, date, auth headers, and discriminator sources.
   - `parse.ts`: strict fail-closed parser (canonical bigint `Raw` outputs, zero float math).
   - `provider.ts` (`<= 300` LOC): paced via `createPaceGate` + `providerCall`; `build()` re-quotes
     live, enforces `floorAfterSlippage(shownOut, request.slippageBps)`, and extracts a single
     allowlisted swap ix via `extractAtomicV0Swap(bytes, accounts, rpc, allowedPrograms)`.
   - `entry.ts`: export `<SLUG>_ENTRY: ProviderEntry` and register in `packages/sources/src/registry.ts`.
   - `provider.test.ts` (`<= 500` LOC): deterministic `@upb/testkit` tests (no network, no `vi.mock`).
3. **Web metadata (3 files):** add `<slug>` to `apps/web/lib/providers/catalog.ts`,
   `apps/web/lib/providers/facts.ts`, and `apps/web/components/token/provider-groups.ts`.
4. **Verify:** `pnpm lint && pnpm typecheck && pnpm vitest run packages/sources/ scripts/check-rules.test.ts`.

### B. Add a New Direct On-Chain AMM Pool (Zero HTTP APIs)
1. Verify the pool address, program owner, byte length, and fee schedule against Solana mainnet RPC
   (`getAccountInfo`), and record the date and address in `packages/sources/src/direct-amm/NOTES.md`.
2. Append the `DirectAmmPoolSpec` entry to `DIRECT_AMM_POOLS` in
   `packages/sources/src/direct-amm/pools.ts` (for Raydium CPMM or Saber StableSwap). If introducing
   a new AMM program, add its exact bigint math + builder + `SwapProgramRule` in
   `packages/solana/src/amm/` and expose it in `DIRECT_AMM_RULES`.
3. Add a deterministic buffer-encoded test case in `packages/sources/src/direct-amm/provider.test.ts`.
4. **Verify:** `pnpm vitest run packages/sources/src/direct-amm/ scripts/check-rules.test.ts`.

### C. Add a New Perps Venue
1. Add the venue ID to `ALL_PERPS_VENUES` (and `L2_PERPS_VENUES` if it exposes a live L2 book) in
   `packages/server/src/services/perps/types.ts`, and document live-verified endpoints + funding
   intervals in `packages/server/src/services/perps/adapters/NOTES.md`.
2. Add pure fail-closed parsers in `packages/server/src/services/perps/adapters/omnichain-parse.ts`
   (and `omnichain-book.ts` if L2-capable); normalize funding strictly to hourly bps and prices to
   positive decimal strings via `@upb/core/decimal`.
3. Wire the loader branch in `packages/server/src/services/perps/venues.ts` (and `orderbook.ts` for
   L2), keeping shared SWR single-flight isolated from caller aborts and bounded by a per-venue
   timeout.
4. Add unit tests in `packages/server/src/services/perps/adapters/omnichain.test.ts` and verify with
   `pnpm lint && pnpm typecheck && pnpm vitest run packages/server/src/services/perps/ scripts/check-rules.test.ts`.
