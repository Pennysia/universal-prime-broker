# Pennysia — Universal Prime Broker

**Unified on-chain liquidity on Solana.** Pennysia connects heterogeneous spot and perpetual
exchanges—AMMs, CLOBs, aggregators, RFQ/intent solvers, and perp engines—regardless of their
underlying architecture, and settles on Solana so traders can access every venue from **one
non-custodial account and one interface**.

- **Live Web Application (Cloudflare Containers):** **[https://upb.pennysia.com](https://upb.pennysia.com)**
  - Explore & Market Data Hub: [/explore](https://upb.pennysia.com/explore) (Tokens, Rankings, Bundles, Market Data & DEX Pool Screener, Providers, Live Transactions)
  - Unified Spot + Perps Token Terminal: [/t/SOL](https://upb.pennysia.com/t/SOL)
  - Perpetual Futures Analytics & Cross-Venue Arb: [/perps](https://upb.pennysia.com/perps)
  - Unified Profile, Portfolio & Perps Risk Desk: [/profile](https://upb.pennysia.com/profile)
  - Execution Audit Report: [/report](https://upb.pennysia.com/report)
- **Built for:** CoinGecko **Long Tail: Trading & Financial Markets** track (Superteam Earn, December 2026).

### Judge's 2-Minute Walkthrough (No Wallet Required)

1. **[Market Overview (`/` )](https://upb.pennysia.com/)** — Live Solana market pulse, multi-asset spotlight, moving market ticker, sector Market Health treemap, and 12-column `TokenList` with hover popovers (2-sided perp funding vs Jupiter borrow fees, Buy Flow USD volume, OI, Liquidity, Holders, eligible routing venues).
2. **[Unified Spot + Perps Terminal (`/t/SOL`)](https://upb.pennysia.com/t/SOL)** — Try **1x Spot** (Market Swap across 43 venues, **Jupiter Trigger Limit**, and **Smart Fill** TWAP micro-slicing with Standard vs MEV Protect lanes), then slide the leverage wheel above `1x` to switch seamlessly into **Solana-native Perps** with a real-time multi-venue L2 Orderbook, Limit + TIF (`GTC`/`IOC`/`ALO`), and native TP/SL. Inspect any spot-only token like [`/t/USDC`](https://upb.pennysia.com/t/USDC) to see automatic perp-capability gating.
3. **[Explore & CoinGecko Intelligence (`/explore`)](https://upb.pennysia.com/explore)** — Browse **848+** Solana tokens, Rankings, Category Bundles, Market Data (sector treemap, Macro/Fear & Greed, DEX Pool Screener, Derivatives, Public Treasuries, RWAs, News/Calendar), and all **56** integrated liquidity venues.
4. **[Perps Analytics & Basis/Arb Desk (`/perps`)](https://upb.pennysia.com/perps)** — Compare live mark, funding, OI, CEX basis benchmarks (via CoinGecko Derivatives), unified L2 books across Solana CLOBs, and crossed-spread **Basis/Arb Tickets** net of taker fees.
5. **[Execution Audit Report (`/report`)](https://upb.pennysia.com/report)** — Paste any Solana wallet to score landed swaps against closed pre-fill CoinGecko/GeckoTerminal candles with explicit uncertainty bands, 4 fail-closed statistical guards, RFC-4180 CSV export, and 1-click **Share Card (PNG)**.

**Quick Navigation:** [UX & Onboarding](#ux--onboarding-one-platform-instead-of-three-apps) · [Mainnet Capabilities](#mainnet-vs-devnet--live-capabilities) · [Integrated Protocols (56 Venues)](#integrated-protocols--liquidity-stack) · [Run Locally](#run-it) · [Try It](#try-it) · [Architecture](#architecture) · [CoinGecko API (36 Modules)](#how-coingecko-api-is-used) · [Solana Execution](#how-solana-is-used) · [Math & Guards](#how-the-numbers-are-computed) · [Security Model](#security-model) · [Configuration](#configuration) · [Tests](#tests)

| Metric | Live Implementation |
|---|---|
| **Spot liquidity venues** | **43** (18 aggregators & meta-routers, 3 RFQ market makers, 22 direct on-chain Solana AMM/CLOB pools) |
| **Perpetual futures venues** | **13** (**8 Solana-native** active by default + **5 omnichain** adapters gated for multi-chain expansion; unified `1x` spot-to-perps leverage wheel) |
| **Cross-chain intent solvers** | **4** (Mayan Swift, deBridge DLN, LI.FI, Relay) |
| **CoinGecko API coverage** | **36** endpoint modules (Coins API + Onchain/GeckoTerminal API) + Pro WebSocket (`G1`/`G4`) |
| **Token universe** | **848+** live Solana tokens (**765** verified via CoinGecko + Solana Foundation `tokens.xyz`, including **67** audited core tokens pinned in git) |
| **Settlement & custody** | **100% non-custodial Solana Mainnet** — Privy embedded Solana wallets (email/Google/Apple, key-exportable); server builds, checks & simulates; wallet signs only |
| **Execution & delivery** | Market, Trigger Limit & Smart Fill (TWAP) spot; Market/Limit + TP/SL + Basis/Arb perps; Helius Sender (`MEV Protect`) + RPC + Sanctum Gateway multi-rail failover |
| **Automated verification** | **529** unit test files / **4,615** unit tests (+ **20** keyless live test files; exact-math invariants, attack simulations, feature/README/rule drift checks) |

| Home — Market Spotlight | Explore — Tokens & Discovery |
|---|---|
| ![Home: featured Solana spotlight, live ticker, market pulse, and top movers](docs/screenshots/home.png) | ![Explore: 848 listed tokens, categories, rankings, bundles, market data, and screener](docs/screenshots/explore.png) |
| **Token Terminal — Unified Spot & Perps (`/t/SOL`)** | **Explore List — Multi-Venue Routes, Leverage & Flow** |
| ![Token terminal: 1D LED dot-matrix chart, full-span volume, overlays, event pins, and unified trade box](docs/screenshots/token-sol.png) | ![Explore list: dot-matrix sparklines, 250x/100x perp badges, buy/sell flow, OI, funding, and +30 venue route stacks](docs/screenshots/explore-list.png) |
| **Market Intelligence — Sector Treemap & Macro Cycle** | **Providers — 56 Integrated Venues** |
| ![Market intelligence: Solana sector treemap, breadth, 30D macro cycle regime, and CoinGecko AI insights](docs/screenshots/market-map.png) | ![Providers: 43 spot providers and 13 perps venues with live status](docs/screenshots/providers.png) |
| **Ops Console — Live Integrations & Feature Registry (`/admin`)** | **Ops Console — Production Guardrails (`/admin/rules`)** |
| ![Ops console integrations: spot aggregators, intents, direct AMMs, perps venues, and infrastructure integrations](docs/screenshots/admin-integrations.png) | ![Ops console rules: protocol fee cap, slippage cap, order/24h notional caps, perps venue controls, and Kora/Privy gasless sponsorship](docs/screenshots/admin-rules.png) |

### Unified Perps Analytics (`/perps`) & Global Token Search (`/` or `⌘K`)

| Perps Analytics — Unified L2 Book & Cross-Venue Arb (`/perps`) | Global Token Search (`/` or `⌘K`) |
|---|---|
| ![Perps analytics: live Solana-native venues, funding, OI, unified L2 orderbook with venue brand logos, and fee-adjusted crossed-spread arb](docs/screenshots/perps.png) | ![Global token search modal: Trending, Hot, Top Gainers, Top Losers, Newly Listed dot-matrix cards, recently viewed tokens, and instant mint/wallet lookup](docs/screenshots/desktop-search.png) |

### Responsive Mobile & Tablet UI

Full responsive layout with an adaptive 5-tab mobile footer, touch-scrollable market ticker & category rows, sticky mobile Buy/Sell bar, and draggable native-style bottom sheets (More, Sign-In, Deposit, Intro, Menu).

| Mobile Home | Mobile Explore | Mobile Token Terminal | Draggable Bottom Sheets |
|---|---|---|---|
| ![Mobile Home: Market pulse, live ticker, 7D multi-asset chart, and 5-tab footer nav](docs/screenshots/mobile-home.png) | ![Mobile Explore: Trending, Top Gainers, Top Losers, and scrollable categories](docs/screenshots/mobile-explore.png) | ![Mobile Token Terminal: SOL 1D LED dot-matrix chart, volume, event pins, and sticky Buy/Sell bar](docs/screenshots/mobile-token.png) | ![Mobile More bottom sheet: Research & Info with Perps Analytics, Compare, and FAQ](docs/screenshots/mobile-more-sheet.png) |

## UX & Onboarding: One Platform Instead of Three Apps

Trading on-chain today forces every user to juggle **three separate pieces of software**:

1. **A wallet** to custody funds, fund accounts via on-ramps, and track portfolio balances.
2. **Multiple exchanges** (spot DEXs, aggregators, and perps platforms), because no single venue
   consistently offers the best price or deepest liquidity—sticking to one exchange means paying
   real opportunity cost on every trade.
3. **An analytics & news dashboard** to check charts, liquidity depth, token safety, market
   sentiment, and news before placing an order.

**Pennysia brings all three into one non-custodial Solana interface:**

- **Instant Onboarding & Embedded Solana Account ([Privy](https://www.privy.io/)):**
  Production (`upb.pennysia.com`) signs users in in seconds with **email, Google, or Apple** through
  **Privy** embedded Solana wallets—non-custodial, private-key exportable, with built-in Solana
  crypto deposits, fiat card / Apple Pay / Google Pay on-ramps, and optional gasless sponsorship
  (zero browser extension required; local keyless dev builds fall back to browser Wallet Standard
  when `NEXT_PUBLIC_PRIVY_APP_ID` is unset). Balances, watchlists, on-chain wallet PnL, spot
  holdings, open limit orders, active perp positions with SVG distance-to-liquidation Risk Desk
  bars, and an interactive dot-matrix equity chart all live in one `/profile` hub—alongside
  **1-click Empty ATA Rent Reclaim** (recovering locked `~0.00204 SOL` rent per zero-balance token
  account via simulated exact-bytes transactions) and non-custodial **Idle-SOL Yield** staking
  routes into audited Solana LSTs via Sanctum.
- **One Execution Surface Across 56 Venues:** Every order compares quotes across **43 spot
  liquidity venues** and **13 perpetuals venues** (**8 Solana-native** enabled by default so
  Solana-funded accounts only see Solana-settleable markets, with 5 omnichain adapters gated for
  future multi-chain expansion) plus 4 cross-chain intent solvers. One trade card supports **Market
  Swap**, **Jupiter Trigger Limit**, **Smart Fill** (TWAP 2–5× exact-bigint micro-slicing),
  `Standard` vs `MEV Protect` execution lanes, and an interactive `1x` spot-to-perps leverage
  wheel with **Limit + TIF (`GTC`/`IOC`/`ALO`)**, **native TP/SL**, **partial close**, guided
  **1-flow Fund & Open** CLOB margin orchestration, and a **Cross-Venue Basis / Arb Ticket**.
- **Built-in Institutional Analytics & Governance:** CoinGecko-powered multi-series charts (with
  TradingView-standard volume histogram and live browser-tab prices), Solana sector Market Map
  treemap, DEX Pool Screener, macro cycle & Fear/Greed regime charts, public company/government
  treasuries with brand logos, news/event chart pins, Tokenomics/Security/Holders/CEX-depth
  panels, and Smart-Money Avg Entry sit directly beside execution—plus a live **Ops Console
  (`/admin`, `/admin/features`, `/admin/integrations`, `/admin/rules`)** governing all features,
  notional caps, circuit-breakers, and audit logs (single source of truth in
  [docs/FEATURES.md](docs/FEATURES.md)).
- **Responsive Across Desktop, Tablet & Mobile:** Designed to feel native at every viewport—desktop
  borderless icon sidebar, command-palette token search (`/` or `⌘K`), and split-pane live
  WebSocket/SSE multi-venue orderbook with venue brand logos, plus a mobile/tablet bottom
  navigation bar, sticky Buy/Sell action bar, touch-scrollable stats ticker and category pills,
  draggable glass bottom sheets, and cross-platform haptic feedback.

## Mainnet vs. Devnet & Live Capabilities

Pennysia is **Solana Mainnet-first**. None of the trading, routing, or indexing flows rely on
Devnet stubs or synthetic quotes:

| Layer | Network / Mode | Details |
|---|---|---|
| **Spot routing & settlement** | **Solana Mainnet** | All 43 spot providers quote and build against live Solana Mainnet pools, IDLs, and lookup tables. Supports Market Swap, Jupiter Trigger v1 Limit orders, Smart Fill TWAP micro-slicing, and atomic bundles (`sendBundle`). Transactions are guarded by Mainnet Lighthouse assertions, simulated on Mainnet RPC, signed by the user's wallet, and landed via Helius Sender (`Standard` SWQOS / `MEV Protect` Max) + RPC + optional Sanctum Gateway failover. |
| **Direct on-chain AMM builders** | **Solana Mainnet** | All 22 direct Solana AMM/CLOB venues read real Mainnet pool/vault state over RPC and compose verified swap instructions directly—zero third-party aggregator hop required. |
| **Perpetual futures** | **Solana Mainnet** (Solana-native default) | **8 Solana-native venues** (**Pacifica**, **Phoenix Perps**, **Jupiter Perps**, **GMTrade**, **Bulk.trade**, **Bullet**, **Imperial**, **Velocity**) active by default with live mark/oracle/funding/OI and unified L2 orderbooks; non-custodial execution (`open`/`close`/Limit/TP-SL/partial-close/margin) wired for Pacifica, Jupiter Perps, Phoenix, GMTrade, and Bulk.trade. **5 omnichain adapters** (Hyperliquid, Lighter, Aster, Backpack, Orderly) remain code-complete and paused behind `PERPS_ALLOWED_VENUES` / `/admin/rules` until multi-chain settlement is enabled. |
| **Market data & token intelligence** | **Mainnet / Production APIs** | 36 CoinGecko Coins + Onchain (GeckoTerminal) REST modules & Pro WS, Jupiter Token API v2 (on-chain liquidity, holders, 24h DEX buy/sell USD flow with `$10K` min-volume guard, and dead-feed fallback), plus Solana Foundation `tokens.xyz` verified registry. Keyless works out of the box; Demo or Pro keys unlock deeper budgets and Analyst endpoints. |
| **Wallets & funding** | **Mainnet + configurable fiat sandbox** | Production runs Privy embedded Solana wallets (`NEXT_PUBLIC_PRIVY_APP_ID`, non-custodial & key-exportable, zero external wallet extension needed); local keyless dev falls back to browser Wallet Standard (`solana:mainnet`). Fiat on-ramp defaults to `NEXT_PUBLIC_FUNDING_ENV=sandbox` until switched to `production`. |
| **Gasless sponsorship** | **Mainnet (opt-in)** | Kora fee-payer sponsorship (`GASLESS_ENABLED`) and Privy native Solana gas sponsorship (`PRIVY_SPONSOR_ENABLED`) are implemented for Mainnet and fail closed (disabled) unless configured. |
| **Devnet / Local Testing** | **Zero Devnet dependency** | All 4,615 unit tests (529 files) run deterministically offline with injected clocks, fake RPC, and fixture fetch (`@upb/testkit`). Keyless live integration tests (`pnpm test:live`, 20 files) run read-only against Mainnet APIs and never sign. |

## Integrated Protocols & Liquidity Stack

Pennysia abstracts exchange-specific mechanics behind typed adapters so every venue competes in one
ranked order book with exact `bigint` amounts and unified `vs market` CoinGecko scoring.

### Spot Liquidity Venues (43)

- **Aggregators & Meta-Routers (18):**
  - *Keyless / optional key:* **Jupiter** (`/swap/v2/build`), **Raptor** (Solana Tracker), **Raydium Trade API**, **LI.FI**, **Relay**, **deBridge**, **Rubic**.
  - *Keyed when configured:* **0x**, **Titan**, **OKX DEX**, **DFlow**, **Bitget Wallet**, **Binance Wallet Web3**, **1inch Solana**, **Delora**, **Sunrise**, **Rango**, **RocketX**.
- **RFQ & Intent Market Makers (3):** **JupiterZ RFQ**, **Hashflow RFQ**, **LiquidMesh** (Ed25519 JWT-signed).
- **Direct On-Chain Solana AMM & CLOB Pools (22, keyless RPC-decoded & composed directly):**
  - *CPMM / AMM:* **Raydium CPMM**, **Raydium AMM v4**, **Meteora DAMM v1**, **Meteora DAMM v2**, **PumpSwap**, **DOOAR V2**, **MetaDAO AMM**, **Omnipair**.
  - *CLMM / DLMM:* **Orca Whirlpool**, **Raydium CLMM**, **Meteora DLMM**, **PancakeSwap CLMM**, **Byreal CLMM**.
  - *Bonding / Launchpad:* **pump.fun**, **Raydium LaunchLab**, **Meteora DBC**.
  - *Stableswap / LST / CLOB:* **Saber**, **Sanctum** (SPL Stake Pool), **Sanctum Infinity**, **Manifest**, **Archer**, **Deriverse**.

### Perpetual Futures Venues (13) & Cross-Chain Intents (4)

| Category | Venues | Capabilities |
|---|---|---|
| **Solana-Native Perps — Default Active (8)** | **Pacifica**, **Jupiter Perps** (on-chain RPC custody decoding), **Phoenix Perps**, **GMTrade**, **Bulk.trade**, **Bullet**, **Imperial**, **Velocity** *(active markets only; `reduceOnly` skipped)* | Live mark/oracle/funding/OI (with 2-sided perp funding cleanly separated from Jupiter Perps' 1-sided JLP borrow fee), unified real-time L2 orderbooks (Pacifica, Phoenix, Bulk, Bullet, Imperial, Velocity) with crossed-spread arb detection, and non-custodial execution (`open`/`close`/Limit/TP-SL/partial-close/`deposit`/`withdraw` per venue). |
| **Omnichain Perps — Multi-Chain Ready (5)** | **Hyperliquid**, **Lighter**, **Aster**, **Backpack**, **Orderly** *(paused by default on Solana-only accounts; toggleable via `PERPS_ALLOWED_VENUES` / `/admin/rules`)* | Full market, funding, OI, basis, and L2 orderbook adapters (Hyperliquid, Aster, Backpack) ready for multi-chain expansion and benchmarked against CEX derivatives via CoinGecko. |
| **Cross-Chain Intent Solvers (4)** | **Mayan Swift**, **deBridge DLN**, **LI.FI**, **Relay** | Parallel multi-solver intent routing into and out of Solana with bounded 4.5 s per-solver timeouts and exact `bigint` ranking. |

### Data, RPC, Execution & Wallet Infrastructure

- **Market & On-Chain Intelligence:** **CoinGecko** (36 Coins + Onchain/GeckoTerminal REST modules, Pro WebSocket `G1`/`G4`), **Jupiter Token API v2** (Solana on-chain liquidity, holder counts, 24h DEX buy/sell USD flow with `$10K` volume floor, and stale-feed fallback), **Solana Foundation `tokens.xyz`** (verified token metadata), **TradingView** & **GeckoTerminal** embedded chart widgets.
- **RPC & Transaction Landing:** **Solana JSON-RPC** (`SOLANA_RPC_URL` with automatic `SOLANA_RPC_FALLBACK_URL` failover on 429/5xx/timeout and adaptive per-method pacing), **Helius Sender** (`Standard` SWQOS & `MEV Protect` dual-broadcast + `getPriorityFeeEstimate` + atomic `sendBundle`), **Sanctum Gateway** (optional multi-rail failover when RPC & Sender fail), **Lighthouse** on-chain pre/post-swap assertion program.
- **Account, Wallets & Alerts:** **Privy** (production email/Google/Apple non-custodial embedded Solana wallets + fiat card/Apple Pay/Google Pay on-ramp + optional gas sponsorship), **Wallet Standard** (`@wallet-standard/app`, local keyless dev fallback), **Kora** (optional USDC-repaid gasless fee payer), **Web Push** (P-256 VAPID price alerts) & **CoinGecko Webhook** receiver.

## Where this comes from

Pennysia started in October 2026 as a Solana trading store. For this hackathon we rebuilt its data
and price tracking, its trade analytics and its execution path from scratch, starting on
10 December 2026, with a new architecture designed from what we learned. All code in this
repository was written from that date; nothing was copied from the earlier codebase, and the
commit history is the record.

## Run it

Prerequisites: Node.js 22 (22.14 or later) or 24, checked on 22.14, 22.22 and 24.14; CI runs
the latest 22 and 24. With nvm, `nvm install` reads `.nvmrc`. These versions include Corepack,
which installs the pnpm pinned in `package.json` (11.25.0) and asks once to download it; answer
yes. Earlier 22.x releases ship a Corepack that cannot verify pnpm's signature.

```bash
corepack enable
pnpm install && cp .env.example .env && pnpm dev
```

If `corepack` is not found (Node 25 and later no longer include it), run
`npm install -g corepack` first. If `corepack enable` fails with `EACCES`, Node was installed
system-wide: run it with `sudo`, or use nvm.

Open http://localhost:3000. The API listens on http://127.0.0.1:4020; the web forwards
`/api/*` to it. Every value in `.env.example` is empty, which means "use the default", so the
copy is optional and everything runs keyless: CoinGecko and GeckoTerminal without a key, the
public Solana RPC, and the keyless quote providers.

One optional key changes the most: `COINGECKO_API_KEY`. Keyless works; a free
[Demo key](https://www.coingecko.com/en/api/pricing) raises the call budget and the size of a
report. The plan is resolved once at start and shown as a badge on the report.

| | Keyless | Demo (free key) | Paid key (Analyst profile) |
|---|---|---|---|
| CoinGecko hosts | `api.coingecko.com`, `api.geckoterminal.com` | `api.coingecko.com` + `x-cg-demo-api-key` | `pro-api.coingecko.com` + `x-cg-pro-api-key` |
| Our call budget | 4 per minute per host | 80 per minute, 300 per day | 400 per minute, 15,000 per day |
| Report reference | minute candles | minute candles | 1-second candles, minute fallback |
| Report size | 10 swaps, last 2 days | up to 50 swaps, last 7 days | up to 200 swaps, last 30 days |
| Signatures scanned | 200 | 200 | 1,000 |
| Badge | Keyless · minute candles | Demo · minute candles | Analyst · 1-second candles |

`COINGECKO_PLAN=auto` (the default) finds the key's host at start: the pro host's `/key` first,
then the demo host's `/ping`, so at most two calls. A key on the wrong host, or a rejected key,
stops the start with a message naming the fix. Any key the pro host accepts gets the Analyst
profile and its budget, whatever the paid tier. A plan with a day cap prices at most what is left
of the day's budget at 4 calls a swap, so a second Demo report on the same UTC day may cover
fewer swaps.

**How long a report takes.** Reading the chain sets the pace. On the default public RPC,
`getTransaction` goes one call at a time, 1.3 s apart, and a report reads up to 200 of the
wallet's transactions in its window: up to about 4 minutes 20 seconds, keyless or Demo (an
Analyst key scans up to 1,000, so pair it with your own RPC). Rows then appear as they are
priced. Keyless, pricing shares GeckoTerminal's free limit (about 5 calls a minute per IP; a
report uses at most 3 a minute), so a keyless 10-swap report takes a few minutes. A Demo or
Analyst key raises the pricing budget, not the chain reads. Any other `SOLANA_RPC_URL` reads
transactions in batches of 10, up to 3 a second, so the same 200 take about a minute.

Other commands: `pnpm dev:server` and `pnpm dev:web` run one side; `pnpm build` type-checks and
builds the web for production. If port 4020 is taken, set `API_PORT` and `API_ORIGIN` together
in `.env` (for example `4021` and `http://127.0.0.1:4021`).

Reports, orders and receipts are kept in memory for 24 hours. Restarting the API forgets them
(`pnpm dev` restarts it when a server file changes); the chain does not.

## Try it

You can test the live app at **[https://upb.pennysia.com](https://upb.pennysia.com)** (hosted
24/7 on Cloudflare Containers) or locally at http://localhost:3000. No wallet is needed to inspect
live quotes, charts, market data, or reports.

**Explore & Market Data** (`/explore`). Unified discovery hub combining **Explore tokens**,
**Rankings**, **Bundles**, **Market Data** (Market Map treemap, Macro & Fear/Greed, DEX Pool
Screener & decision log, Derivatives, Public Treasuries, RWAs, Calendar, News & Articles),
**Providers** (all 43 spot providers + 13 perps venues + execution track record), and live
**Transactions**.

**Token Terminal — Unified Spot & Perps** (`/t/SOL` or any reviewed/ecosystem token).

1. Opens on the token's live `1D` LED dot-matrix price & TradingView-style volume chart (with
   live price updates in the browser tab title, instant switchers to **TradingView** and
   **GeckoTerminal** candlestick widgets, multi-series overlays including Market Cap, Circulation,
   Smart-Money Avg Entry, clickable event pins, and a unified multi-venue L2 Orderbook with venue
   brand logos on perp-enabled tokens).
2. Enter an amount in the trade card—choose **Swap** (Market), **Limit** (Jupiter Trigger v1), or
   **Smart Fill** (2–5× TWAP micro-slicing), pick `Standard` or `MEV Protect` delivery, or drag
   the `1x` leverage wheel on perp-enabled tokens to switch seamlessly into **Perps** (Market or
   Limit + TIF `GTC`/`IOC`/`ALO` + native TP/SL). Spot-only tokens stay pure Spot. Enabled spot
   providers—including keyless Jupiter, Raptor, Raydium, and 22 direct Solana AMMs plus any
   configured keyed providers—are asked at once; within 3 s the offers appear, ranked by
   **You get (net)** inside the **Offers** tab. Each row shows **vs market (gross)** against
   CoinGecko's price, the **Minimum** the transaction will enforce, the **Fees** in the output
   token and an **Expires** countdown. The **Market** line under the table gives the market output
   and each token's CoinGecko price with its age. Open a row for gross, minimum and net output,
   each fee, and the route.
3. **Sign In** creates or unlocks your non-custodial Privy embedded Solana wallet via email,
   Google, or Apple in seconds (local keyless builds without `NEXT_PUBLIC_PRIVY_APP_ID` list
   Wallet Standard browser wallets via **Connect**). **Swap** has the server build, check and
   simulate the transaction, then asks the wallet only to sign it (Build, Sign, Submit, Confirm).
   A gap to the market of 5 % or more, an unknown gap, or one resting on a price older than 60 s
   needs a tick first. Signing sends a real mainnet transaction; the order page then shows its
   receipt: market, quoted, minimum, simulated and landed output.
4. Browse token intelligence tabs alongside **Offers**: **About**, **Tokenomics**, **Security**
   (GT Score + LP Drain Radar), **Holders**, **Financials**, **Pools**, **Trades**, **Perps**
   (perp-enabled tokens only), and **My orders**.

**Token Coverage.** Pennysia dynamically indexes **848+ live Solana tokens** (**765 verified** via
CoinGecko + Solana Foundation `tokens.xyz`, plus any Solana mint via live lookup) across Explore,
Search, Charts, and Trading. At the core, the audited default set pins 67 reviewed tokens in git.
The Trade list is 67 reviewed tokens: SOL, USDC, USDT, JUP, BONK, WIF, JTO, PYTH, RAY, mSOL,
ORCA, KMNO, MPLX, MET, DBR, ORE, PUMP, PYUSD, USDG, USD1, USDS, EURC, cbBTC, WBTC, ETH, ZEC,
HYPE, JitoSOL, JupSOL, BNSOL, dSOL, INF, bSOL, TRUMP, PENGU, FARTCOIN, AAPLx, MSFTx, GOOGLx,
AMZNx, NVDAx, METAx, TSLAx, SPYx, QQQx, CRCLx, MSTRx, GMEx, JLP, GLDx, CASH, JupUSD, PSOL,
bbSOL, hSOL, BP, SKR, ARC, USELESS, jellyjelly, SPCX, TTWO, NVDA, TSLA, AMZN, AMD and SKHY.
Each core mint, its decimals, token program and pinned pool were generated from CoinGecko and the
chain, then reviewed and committed (`scripts/tokens/generate.ts`), while dynamic discovery merges
the broader CoinGecko Solana ecosystem and `tokens.xyz` verified registry (`GET /api/v1/tokens/universe`),
and the report reads any token, long tail included.

**Profile, Portfolio & Risk Desk** (`/profile`). Unified Solana account hub with Deposit/Withdraw
modal (crypto QR + Privy fiat on-ramp), **1-click Empty ATA Rent Reclaim** (`/api/v1/reclaim/*`),
non-custodial **Idle-SOL Yield** LST staking via Sanctum, Watchlist, interactive dot-matrix equity
chart, live SPL/SOL spot holdings + expandable per-token intel, on-chain wallet PnL, open Spot &
Perps limit orders, and the **Perps Risk Desk** (active positions with SVG distance-to-liquidation
health bars, inline TP/SL edits, 25–100% partial closes, and 1-click **Share PnL** PNG cards).

**Perps Analytics & Basis/Arb Desk** (`/perps`). Cross-venue perpetual futures analytics comparing
8 Solana-native venues by default (Pacifica, Phoenix, Jupiter Perps, GMTrade, Bulk, Bullet,
Imperial, Velocity) against CEX derivatives benchmarks, with a unified L2 orderbook and a
**Cross-Venue Basis / Arb Ticket** that detects fee-adjusted crossed spreads with sequential
signing and 1-click unwind.

**Report** (`/report`). Paste any Solana wallet address and press **Run report**
(`/report?wallet=<address>` fills the form). Keyless, it covers the wallet's last 10 swaps in the
past 2 days and takes a few minutes ([Run it](#run-it)); the progress line shows what was scanned,
the swaps found, how many are priced and when the next price can run. Running the same wallet
again within 10 minutes shows the same report.

| Column | Meaning |
|---|---|
| Via | **UPB** for a swap placed here, **External** for any other |
| Pair, Time, Landed | What was sold and bought, when, and the amount received |
| vs market | Landed output against the market price just before the fill; positive is worse |
| Band | How far that market price can be off: half its recent range, with a floor |
| Class | **Cost** above the band, **Improvement** below minus the band, **Noise** within it, or the reason the row is not scored |

Click a pair to open the fill drawer: the method, the pool with a link to GeckoTerminal, the
age ("≤ N s"), the band, and every amount from gross to net. The cards above the table total
the scored rows, Fees every row with a valued fee ([Summary cards](#how-the-numbers-are-computed)).

A row is shown but not scored when its Class reads **Pending** (its candle is not final yet),
**No pool**, **No candle**, **Stale**, **Pool too thin**, **Market moved too much**, **Too small
to score**, **Not a plain swap**, **Budget reached**, **Plan error**, **Unsupported token** (a
Token-2022 extension that changes amounts), **Precision**, **Bad response** or **Amount
unsafe**. Hover a reason for its detail; the guard reasons are explained under
[Guards](#how-the-numbers-are-computed).

## Architecture

Two processes, one monorepo: the **API** (`apps/server`, `@upb/server`) holds every key and talks
to Solana RPC, all spot/perps/intent liquidity venues, and CoinGecko; the **web** (`apps/web`,
Next.js 16) holds zero secrets and proxies same-origin `/api/*` requests to the API. Deep layering
rules and paths live in [ARCHITECTURE.md](ARCHITECTURE.md); the complete feature & user/admin
configuration registry lives in [docs/FEATURES.md](docs/FEATURES.md); production ops in
[docs/operations/runbook.md](docs/operations/runbook.md); per-provider setup in
[docs/operations/providers.md](docs/operations/providers.md).

```mermaid
flowchart LR
  W["Wallet<br/>Privy Embedded (prod)<br/>Wallet Standard (local)"] -- "signs only" --> B[Browser]
  B -- "/api/* + SSE" --> N["Next.js 16 web<br/>nonce CSP, no secrets"]
  N -- rewrite --> A["API server<br/>router, rate limits, ops guardrails"]
  A --> Q["43 Spot Providers<br/>18 aggregators, 3 RFQ, 22 direct AMMs<br/>+ Trigger Limit & Smart Fill"]
  A --> P["13 Perps Venues + 4 Intent Solvers<br/>8 Solana-native default + 5 omnichain<br/>+ Unified L2 Books & Basis/Arb"]
  A --> C["CoinGecko API & Pro WS<br/>36 endpoints + GeckoTerminal<br/>+ Jupiter v2 & tokens.xyz"]
  A --> T["Solana Tx Security Core<br/>compose v0, Lighthouse guards, policy, simulation"]
  T --> R["Solana Mainnet RPC<br/>paced + automatic failover"]
  A --> S["Helius Sender + RPC<br/>+ Sanctum Gateway failover"]
  A --> R
```

| Package / App | Responsibility |
|---|---|
| `packages/core` | Pure isomorphic model types, exact `bigint` math (`decimal`, `bps`, `fees`, `rank`, `market`, `report-math`, `summary`), reviewed token list, wire contracts |
| `packages/config` | Single `process.env` reader -> frozen, typed runtime configuration (fails closed on bad values) |
| `packages/coingecko` | Plan auto-resolution, per-host sliding budgets, 36 REST endpoint modules, Pro WebSocket client, fill-reference engine, attribution helpers |
| `packages/solana` | Paced RPC + failover, SPL/Token-2022 balance & swap reader, 22 direct on-chain AMM decoders/builders, perps tx builders (GMTrade/Bulk/Pacifica/Jupiter), v0 composer, Lighthouse policy & attack verifier, exact-bytes signed verifier, Helius Sender + Kora gasless support |
| `packages/sources` | One isolated adapter folder per quote provider + 22 direct on-chain Solana AMM entries + unified `ProviderRegistry` |
| `packages/server` | HTTP router (CSRF, bearer access, rate limits, deadlines, geoblocking), SWR caches, durable optional JSONL stores, and 11 domain services: `meta`, `quote`, `orders`, `report`, `market`, `perps`, `intents`, `account`, `alerts`, `launchpad`, `admin` |
| `packages/testkit` | Injected clocks, fake timers, fixture fetch, fake RPC, log capture, test keypairs |
| `apps/server`, `apps/web` | Thin Node/tsx API entry point and Next.js 16 App Router UI with strict per-request nonce CSP |

## How CoinGecko API is used

CoinGecko is the independent market reference behind every number the product shows. Prices
from the quote providers are never mixed into it. With a key, every call goes to the key's
CoinGecko host (on-chain paths under `/onchain`); keyless, the aggregate calls go to
`api.coingecko.com/api/v3` and the on-chain calls to `api.geckoterminal.com/api/v2`. When an
Analyst/Pro key is present, a single server-side CoinGecko Pro WebSocket client (`G1` simple prices
and `G4` on-chain pool trades) multiplexes real-time SSE ticks to token pages and the launchpad.

| Endpoint | Plans | What it feeds on screen | Code |
|---|---|---|---|
| `/simple/token_price/solana?contract_addresses=…&vs_currencies=usd&include_last_updated_at=true` | all | Trade: **vs market** for each offer, and the price conversion of SOL fees into the output token for **You get (net)**. Priced by mint, so a bridged token is never priced as its underlying; the age is CoinGecko's `last_updated_at`. | `packages/coingecko/src/endpoints/simple-price.ts` |
| `/coins/markets?vs_currency=usd&ids=…&sparkline=true&price_change_percentage=1h,24h,7d` | all | Storefront: prices, 1h/24h/7d changes, market cap, 24h volume, 24h range and 7d sparklines for the reviewed tokens (`GET /api/v1/market`). Missing fields stay `null`, never `0`. | `packages/coingecko/src/endpoints/markets.ts` |
| `/coins/{id}/market_chart?vs_currency=usd&days=…` | all | Token chart: canonical USD price, market-cap, derived circulating supply, and full-span fallback volume across `1H`–`ALL`; cached in memory only (≤ 6 h). | `packages/coingecko/src/endpoints/market-chart.ts` |
| `/coins/{id}` (runtime profile) | all | Token page: community sentiment, ATH/ATL, supply, market-cap rank, description and verified links (`GET /api/v1/tokens/:key/profile`); cached in memory only (10 min). | `packages/coingecko/src/endpoints/coin-profile.ts` |
| `/coins/{id}/supply_breakdown` | Analyst | Token page Tokenomics tab: circulating, non-circulating, outstanding and total supply plus labeled non-circulating wallets (`GET /api/v1/tokens/:key/fundamentals`); cached in memory only (15 min). | `packages/coingecko/src/endpoints/supply-breakdown.ts` |
| `/coins/list?include_platform=true` and `/coins/markets?category=solana-ecosystem` | all | Markets & search: verified Solana mint map (6 h TTL) and Solana ecosystem coins merged with the reviewed catalog and Solana Foundation `tokens.xyz` (**848+** live tokens via `GET /api/v1/tokens/universe`); memory-only (10 min). | `packages/coingecko/src/endpoints/solana-universe.ts` |
| `/global`, `/global/decentralized_finance_defi`, `/search/trending`, `/coins/top_gainers_losers` | all (`top_gainers_losers`: Analyst) | Market intelligence: global crypto & DeFi macro, dominance, trending coins/categories, and 24h gainers/losers (`GET /api/v1/market/intelligence`); memory-only SWR (3–5 min). | `packages/coingecko/src/endpoints/intelligence.ts` |
| `/coins/categories`, `/news`, `/onchain/networks/solana/trending_pools` | all (`news`: Analyst) | Market intelligence: crypto sectors leaderboard, live news articles, and trending Solana DEX pools (`GET /api/v1/market/intelligence`); memory-only SWR (3–10 min). | `packages/coingecko/src/endpoints/intelligence-feed.ts` |
| `/news` (per-coin & paginated), `/coins/list/new` | Analyst | Market calendar & token chart events: recent CoinGecko listings (`activated_at`) and token-specific news catalysts (`GET /api/v1/market/calendar`, `GET /api/v1/tokens/:key/events`); memory-only (10–15 min). | `packages/coingecko/src/endpoints/calendar-feed.ts` |
| `/coins/markets?vs_currency=usd&category=…&price_change_percentage=1h,24h,7d` | all | Market health terminal: multi-sector treemap, 4-level industry/submarket drill-down, breadth (ATH & 24h range), and movers (`GET /api/v1/market/health`); memory-only (5 min). | `packages/coingecko/src/endpoints/market-health.ts` |
| `/derivatives/exchanges` and `/derivatives` | all | Perps & derivatives macro intelligence: top derivatives exchanges by open interest and perpetual contracts with funding, OI, and basis (`GET /api/v1/market/derivatives`); memory-only (5 min). | `packages/coingecko/src/endpoints/derivatives.ts` |
| `/onchain/networks/solana/tokens/{mint}/top_holders` | Analyst | Token holder distribution: top-40 Solana whale concentration, top-10/top-20 supply share, and labeled exchange/vault wallets (`GET /api/v1/tokens/:key/top-holders`); memory-only (10 min). | `packages/coingecko/src/endpoints/top-holders.ts` |
| `/onchain/pools/megafilter` | Analyst | Deep Solana DEX pools intelligence: top Solana liquidity pools ranked by 24h volume, reserve USD, FDV, and buy/sell counts (`GET /api/v1/market/pools/top`); memory-only (5 min). | `packages/coingecko/src/endpoints/pools-megafilter.ts` |
| `/onchain/pools/megafilter` (parameterized screener) | Analyst | Solana Trading Screener: filters Solana DEX pools by DEX, quote token, liquidity, volume, FDV band, pool age, transaction count, trending sorts, and GT Score / social checks (`GET /api/v1/market/screener`); memory-only (5 min). | `packages/coingecko/src/endpoints/pools-screener.ts` |
| `/onchain/networks/solana/tokens/{mint}/info` | Analyst | Pre-trade token intelligence & safety: GeckoTerminal GT Score (5-pillar breakdown), mint/freeze authority flags, holder distribution bands, and social metadata (`GET /api/v1/tokens/:key/intel`); memory-only (10 min). | `packages/coingecko/src/endpoints/token-info.ts` |
| `/onchain/networks/solana/tokens/{mint}/top_traders` | Analyst | Smart-Money Avg Entry chart overlay & Risk drawer breakdown: top Solana wallets by realized/unrealized PnL and buy/sell volume (`GET /api/v1/tokens/:key/intel?deep=1`); memory-only (15 min), never pre-fetched. | `packages/coingecko/src/endpoints/top-traders.ts` |
| `/onchain/networks/solana/tokens/{mint}/holders_chart` | Analyst | On-demand 7-day holder growth trend inside the Risk drawer (`GET /api/v1/tokens/:key/intel?deep=1`); memory-only (30 min), never pre-fetched. | `packages/coingecko/src/endpoints/holders-chart.ts` |
| `/onchain/networks/solana/new_pools?include=base_token,dex` | all | Launchpad discovery: newly created Solana DEX pools routed through the budgeted Pro/Demo/keyless client; memory-only (60 s). | `packages/coingecko/src/endpoints/new-pools.ts` |
| `/onchain/networks/solana/pools/{pool}/liquidity_events` | Analyst | Pool liquidity intelligence & LP Drain Radar: add/remove liquidity events for a Solana pool; memory-only (2 min). | `packages/coingecko/src/endpoints/liquidity-events.ts` |
| `/onchain/networks/solana/tokens/{mint}/ohlcv/minute` and `/onchain/networks/solana/tokens/{mint}/trades` | Analyst | Token-wide multi-pool OHLCV candles (with volume) and recent DEX trades across Solana pools; memory-only (60 s). | `packages/coingecko/src/endpoints/token-market.ts` |
| `/coins/{id}/tickers?include_exchange_logo=true&depth=true` | Demo, Analyst | Exchange ticker & 2% orderbook depth comparison (`cost_to_move_up_usd`, `cost_to_move_down_usd`, bid/ask spread, USD volume); memory-only (3 min). | `packages/coingecko/src/endpoints/tickers.ts` |
| `/onchain/wallets/{addr}/pnl`, `/onchain/wallets/{addr}/balances`, `/onchain/networks/solana/wallets/{addr}/transfers` | Analyst | Wallet intelligence: realized/unrealized PnL, multi-chain token balances (decimal strings), and Solana token transfers; memory-only (2 min). | `packages/coingecko/src/endpoints/wallet-intel.ts` |
| `/insights`, `/global/fear_and_greed_chart`, `/global/market_cap_chart` | Analyst | Macro intelligence: editorial coin insights (15 min) plus historical Fear & Greed and global market-cap charts (1 h); memory-only. | `packages/coingecko/src/endpoints/macro-insights.ts` |
| `/token_lists/solana/all.json` | Demo, Analyst | Discovery: full CoinGecko Solana token list (mint, symbol, name, decimals, logo); memory-only (6 h, never persisted to disk). | `packages/coingecko/src/endpoints/token-list.ts` |
| `/onchain/search/pools` and `/onchain/networks/solana/pools` | Demo, Analyst | Discovery & Demo+ pool fallback: search Solana DEX pools by query and list top Solana pools by page; memory-only (2 min). | `packages/coingecko/src/endpoints/pool-search.ts` |
| `/coins/megafilter` | Analyst | Fundamental coin screener: filters coins by category, market cap, 24h volume, FDV, 24h price change, sort order and page; memory-only (5 min). | `packages/coingecko/src/endpoints/coins-megafilter.ts` |
| `/onchain/categories` and `/onchain/categories/{category_id}/pools` | Analyst | On-chain sector discovery: lists GeckoTerminal categories (30 min) and drills into top pools per category (5 min); memory-only. | `packages/coingecko/src/endpoints/onchain-categories.ts` |
| `/{entity}/public_treasury/{coin_id}` | Demo, Analyst | Institutional desk: public company and government holdings for SOL, BTC and ETH; memory-only (2 h). | `packages/coingecko/src/endpoints/treasuries.ts` |
| `/rwas/markets` | Demo, Analyst | Institutional desk: tokenized real-world asset markets, issuers, chains and yields; memory-only (30 min). | `packages/coingecko/src/endpoints/rwas.ts` |
| `/derivatives/underlyings` | Analyst | Institutional desk: aggregated open interest, 24h volume, funding and basis by underlying asset; memory-only (5 min). | `packages/coingecko/src/endpoints/perps-underlyings.ts` |
| `/coins/{id}/history` | Demo, Analyst | Historical snapshot valuation: daily USD/BTC/ETH price, market cap and volume for a validated `dd-mm-yyyy` date; memory-only (6 h). | `packages/coingecko/src/endpoints/coin-history.ts` |
| `/onchain/simple/networks/solana/token_price/{mints}` | all | Trade: the same, for a token the aggregate does not price. The response carries no time, so the value shows "age unknown" and never counts as known for the risk check. | `endpoints/onchain-price.ts` |
| `/onchain/networks/solana/tokens/{mint}/pools` | all | Report: the candidate pools for a fill: pools the swap touched first, then the token's pinned pool, then its top 3. Each pool's reserve in USD decides whether it may be a reference at all (guard 1, [Assumptions](#assumptions)). A pool holding both tokens enables the pair method. | `endpoints/pools.ts`, `reference/candidates.ts` |
| `/onchain/networks/solana/pools/{pool}/ohlcv/minute` and `/ohlcv/second` | minute: all; second: Analyst | Report and receipt: the market price just before each fill, its age and its band (method, age and band in each row and in the fill drawer), and the dollar value of each row (`currency=usd`). `token={mint}` is sent on every call, and a response whose base token is not that mint is refused, so a price is never read upside down. | `endpoints/ohlcv.ts`, `reference/` |
| `/onchain/networks/solana/pools/{pool}/trades` | Keyless, Demo | Report: the `prior_trade` method, the long-tail fallback for a pool too quiet for candles. The pool's last 300 trades of the past 24 hours; the reference is the last one from an earlier slot than the fill, never the wallet's own and never one flagged anomalous. Only slot, time, sender, mints and amounts are read, never GeckoTerminal's own price fields. | `endpoints/trades.ts`, `reference/prior-trade.ts` |
| `/onchain/networks/solana/pools/{pool}/trades/range` | Analyst | The same method, with every trade in a window around the fill instead of the latest 300. An answer with a next page is not used, since it may lack the very trade the fill needs. | `endpoints/trades.ts` |
| `/onchain/networks/solana/wallets/{wallet}/trades` | Analyst | Report: a second listing of the wallet's swaps when the signature scan hits its cap. Only transaction hash, pools and time are kept; every amount still comes from `getTransaction`. | `endpoints/wallet-trades.ts` |
| `/key` (pro host), `/ping` (demo host) | Demo, Analyst | The plan badge & live Admin credit telemetry. At start, one probe per host tried: one for a paid key, two for a Demo key on `auto`; none keyless. | `packages/coingecko/src/resolve.ts` |
| `/coins/{id}` | keyless (offline script) | Nothing at run time: the offline token-list script reads each token's Solana address and logo, cross-checked against the chain, and the result is committed. | `scripts/tokens/generate.ts` |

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
served stale for up to 5 minutes while one refresh runs; pool lists are kept for 1 hour; pool
trades for 60 s; a candle series whose every candle is final (2 minutes after it ends, to cover
the indexing lag) up to 24 hours, and a recent series for 2 minutes, so a fill retried after a
budget wait reuses it (each candle is still judged final against the series' own fetch time,
so a reuse can only make a row pending). The wallet listing is never cached. Every entry lives in
memory and expires within 24 hours; nothing from CoinGecko is written to disk, and a report keeps
only the identifiers needed to fetch its reference again (pool, mint, timeframe, candle start).

**Attribution.** The lines are worded as CoinGecko's
[attribution guide](https://brand.coingecko.com/resources/attribution-guide) asks, linked, and
placed next to the data they credit (`packages/coingecko/src/attribution.ts`):

| Where | Keyless or Demo | Analyst |
|---|---|---|
| Trade, under the offers | "Price data by CoinGecko" (or "Source: GeckoTerminal" for an on-chain price) | "Data provided by CoinGecko" |
| Report, under the cards and the fills | "On-chain data provided by GeckoTerminal" | "Data provided by CoinGecko" |
| Fill drawer | "Source: GeckoTerminal", linked to the pool's page | same |
| Every page footer | "Powered by CoinGecko API" | same |

## How Solana is used

**Wallets sign, they never send.** In production (`NEXT_PUBLIC_PRIVY_APP_ID`), users sign in with
non-custodial **Privy embedded Solana wallets** (private-key exportable); local keyless builds
discover browser wallets through the
[Wallet Standard](https://github.com/wallet-standard/wallet-standard) (`@wallet-standard/app`)
supporting `solana:mainnet`, `standard:connect` and `solana:signTransaction` for version 0
transactions. In both modes, the web asks the wallet only to sign; there is no send path in the
web at all.

**Unified routing across 43 spot venues & 13 perp venues.** One order is quoted across all enabled
spot providers at once—keyless aggregators (Jupiter `/swap/v2/build`, Raptor `/quote`, Raydium
Trade API `/compute/swap-base-in`, LI.FI, Relay, deBridge, Rubic), 22 keyless direct on-chain
Solana AMMs (reading pool reserves/ticks via a shared coalescing RPC reader), and up to 14
optional keyed aggregators/RFQ market makers (0x, Titan, OKX DEX, DFlow, Bitget Wallet, Binance
Wallet, Hashflow RFQ, LiquidMesh, JupiterZ, 1inch, Delora, Sunrise, Rango, RocketX; see
[docs/operations/providers.md](docs/operations/providers.md))—each from the endpoint we later
build from, so the price shown is the price built. Spot execution also supports **Jupiter Trigger
v1 Limit orders** and **Smart Fill** (2–5× exact-bigint micro-slicing). For perps, **8
Solana-native venues** are active by default (Jupiter Perps on-chain custody decoding; Pacifica,
Phoenix Perps, GMTrade, Bulk.trade non-custodial execution; Bullet, Imperial, Velocity L2/quote
feeds) with 5 omnichain adapters gated behind `PERPS_ALLOWED_VENUES`. A provider that fails
returns a typed error, never a made-up offer.

**The server builds every transaction.** For the chosen spot offer it asks the provider again for
the real wallet (or encodes the direct AMM instruction locally), keeps only the provider's one
swap instruction (its setup, cleanup and compute budget are discarded) and composes a v0 message
in this order and no other (`packages/solana/src/tx/compose.ts`):

```
compute budget   limit and price, set by us (priority fee capped at 0.001 SOL)
setup            create the output token account; when selling SOL, wrap exactly the amount
guard write      Lighthouse snapshots the input and the output token accounts
swap             the provider's one swap instruction
guard assert     output rose by at least the reviewed minimum; input fell by at most the amount
guard close      the two Lighthouse memories, rent back to the wallet
tidy             close the wSOL account back to the wallet when SOL is on either side
tip              5,000 to 10,000 lamports to a published Helius Sender tip account (if on)
```

Lookup tables are read from the chain by us, and every account of every instruction except the
swap stays static, so nothing the checks compare can hide in a table.

**Then it checks what it built** (`packages/solana/src/tx/policy/`), and any failure is a
refusal, never a warning:

1. **Decode:** every instruction is one of the exact shapes the composer writes, or an
   instruction of a swap program an enabled provider declared; the message must re-encode to
   the same bytes.
2. **Grammar:** the sequence above, with exactly one swap and nothing between the swap and its
   guards.
3. **Value rules:** one signer (the wallet, as fee payer, or an explicitly configured Kora/Privy
   fee-payer sponsor with bounded repayment); the guards name the accounts we derived, with the
   reviewed minimum and the exact amount; the tip is within bounds and goes to a published tip
   account.
4. **Swap rules:** the swap's program and its first data bytes (the instruction discriminator)
   are on a per-provider allowlist read from the programs' on-chain IDLs; the only wallet-owned
   writable accounts it may touch are the input, the output and the wSOL account.
5. **One simulation** of the exact bytes, then the effects: delivery at or above the minimum
   into the guarded account; no other wallet token account decreased or closed; no delegate,
   delegated amount, owner or close authority changed on any writable account (so no token
   approval can ever be granted); the wallet still a plain System account; its SOL spend
   within amount, fee, tip and the rent we expect.

The two Lighthouse guards make the minimum and the maximum hold on chain as well: if the swap
delivers less than the minimum or takes more than the amount, the whole transaction fails.

**Exact bytes.** The server stores the message bytes it checked. On submit it accepts only a
transaction that is exactly one 64-byte signature followed by those bytes, verifies the
signature against the wallet's ed25519 key, simulates the signed bytes again, and sends its own
serialization (`packages/solana/src/tx/verify-signed.ts`).

**Sending.** The same bytes go to Helius Sender (keyless, `swqos_only=true` for Standard or
`MEV Protect` lane with live `getPriorityFeeEstimate`) and to the configured RPC at once, with
`skipPreflight: true, maxRetries: 0`; if both rails fail and `SANCTUM_GATEWAY_URL` is configured,
broadcast fails over automatically to Sanctum Gateway. The server confirms and resends until the
blockhash expires (`packages/solana/src/send/`). `SENDER_URL=off` sends through the RPC alone and
drops the tip from both the composer and the checks.

**Reading swaps for the report.** `getSignaturesForAddress` for the window, then
`getTransaction` (jsonParsed, `maxSupportedTransactionVersion: 1`) for each signature: in
batches of 10, except on the default public endpoint, where it goes one call at a time (below).
Amounts are read as exact bigints even above 2^53. A transaction is the wallet's swap only if the
wallet signed it and it succeeded; balances are summed per account the wallet owns, with wSOL
merged into SOL; the network fee counts only when the wallet paid it; rent comes from the
accounts actually opened and closed; tips and other SOL sent outside the swap path are listed
as fees, not as execution cost. A swap must end with exactly one token out and one token in.
Token-2022 mints with an extension that changes amounts, their meaning or who controls them
(transfer fee, interest-bearing, transfer hook, permanent delegate, scaled amount, pausable,
confidential transfer fee, or any extension not reviewed) are shown as unsupported
(`packages/solana/src/read/`).

**Pacing.** The RPC client paces every URL below the public endpoint's published limits (about
100 requests per 10 s per IP, 40 per method). It counts items, not requests (a batch of 10
counts 10), over a 10 s window: at most 80 overall and 30 per method, so 8 a second and 3 a
second per method (`packages/solana/src/rpc/pace.ts`). The default endpoint,
`api.mainnet-beta.solana.com`, is stricter than published: on 2026-12-10 one batch of 10
`getTransaction` calls made it refuse that method for about 17 s, while single calls 1.3 s apart
all passed. So on that endpoint `getTransaction` goes one call at a time, at least 1.3 s apart;
this spacing is what sets a report's duration ([Run it](#run-it)). A call that would wait more
than 15 s for its turn fails at once as paced instead of queueing, and after a 429 every call
fails at once for 5 s: the client never retries into a 429. Paid RPCs can raise the ceiling via
`SOLANA_RPC_RPS` and fail over automatically to `SOLANA_RPC_FALLBACK_URL`.

## How the numbers are computed

Every token amount is an exact integer (`bigint`) in the token's smallest unit, from the
provider's answer to the screen; `number` appears only when a value is formatted for display.
Every observed value carries its source and its age, and a value that is missing or too old is
shown as "—" with the reason on hover, never as 0. The math lives in `packages/core/src/`.

**You get (net)** (`fees.ts`, `netOut`). Gross output minus every fee the wallet pays and cannot
get back (base fee, priority fee, landing tip, third-party fees), each converted into the
output token at CoinGecko prices no older than 10 minutes and rounded against the user. Rent
for an account the wallet can close again is shown but not subtracted. If any counted fee
cannot be converted, net is unknown and the offers are ranked by gross output instead; the table
says which (`rank.ts`). One `netOut` feeds the ranking, the offer rows, the receipt and the
report.

**vs market** (`market.ts`). What the sell amount is worth in the buy token at CoinGecko's USD
prices for the two mints (one division, rounded down), compared with each offer's **gross**
output, so fees are not counted twice. Positive means worse for the user; differences are
computed in hundredths of a basis point and rounded toward worse, so a cost is never understated.
The prices' ages are shown on the Market line under the offers. A difference of 5 % or more, or
one that is unknown or rests on a price older than 60 s or of unknown age, needs an explicit tick
before **Swap**.

**Each fill's reference: method, age, band** (`report-math.ts`, `packages/coingecko/src/reference/`,
[decision 0003](docs/decisions/0003-reference-method.md)).

- *Method*, in order: `pair` (one pool holding both tokens gives buy per sell directly: one
  age, one band), then `usd` (one pool per token, priced in USD; the two bands add), then
  `prior_trade` (the last trade from an earlier slot in a pool holding both tokens, never the
  wallet's own, from the pool trades endpoint: for pools too quiet for candles). Minute candles
  keyless and on Demo; 1-second candles with an Analyst key. Only pools that pass guard 1
  (below) may be a reference.
- *Age*: only candles that **closed before the fill** count, so the fill's own trade is never
  part of its reference, and only once they are final (2 minutes after they end). The reference
  is the close of the last one; its age is at most `blockTime − candle start`, shown as
  "≤ N s". Over 180 s (minute) or 30 s (1-second) the next pool or method is tried, then the
  row is `stale`.
- *Band*: half the price range (highest high to lowest low) of the closed candles in the
  window before the fill (180 s for minute candles, 10 s for 1-second), relative to the close,
  and never below 10 bps per candle leg (50 bps for a prior trade). Fewer than two distinct
  prices widens the window once (×3). Still one price, and that price is the close, over at
  least 3 candles in a pool that passed guard 1: a stable price, so the band is the 10 bps
  floor and the row is priced as usual ([decision 0006](docs/decisions/0006-reference-guards.md),
  rule 5; a stable pair's candles are flat). Otherwise, and always for a prior trade, the row is
  `thin_pool`: shown, but kept out of every total but Fees.
- If the wallet's own earlier swap on the same token falls in the window, the reference steps
  back to before it; when it cannot, the row is flagged and the window widened to include it.

**Cost, improvement, noise** (`report-math.ts`, `summary.ts`). For each fill,
`marketOut = sell amount × reference price` and `vs market = (marketOut − landed) / marketOut`,
gross. Above the band it is a **cost**, below minus the band an **improvement**, within it
**noise**. The worst fill is chosen by its lower bound (`vs market − band`), so a wide band
cannot make a fill look worse than it provably is.

**Dollar value** ([decision 0003](docs/decisions/0003-reference-method.md), rule 8). The
dollar figure is `marketOut − landed` at the bought token's USD price, used only for dollars
(cost, band, fees) and the dust guard, never for the reference or the class. The bought
token's own USD candle comes first (the pair pool, the buy leg, or for a prior trade the first
of its deep pools that has one). Without one, the price is derived from the sold token's USD
candle divided by the reference price; its source reads "derived from the sold token" and its
age is the older of the two. Neither known: the row keeps its percentage and has no dollar
figure.

**Guards** ([decision 0006](docs/decisions/0006-reference-guards.md)). Guard 1 acts when the
reference pool is chosen (`reference/candidates.ts`); guards 2 to 4 run in that order in the one
row builder the receipt also uses (`fill-row.ts`). A row they set aside keeps its reference for
the drawer but has no vs market, cost or class, and is in no total but Fees:

1. **Pool too thin:** a pool is a reference only if GeckoTerminal reports its reserve and it
   is at least $10,000 (unknown fails, pinned pools included); with no such pool the row is
   `thin_pool`.
2. **Market moved too much:** the band is above 10%.
3. **Too small to score:** the sell side is worth under $1 at the reference.
4. **Not a plain swap:** `|vs market|` is above max(10 × band, 25%), as for an arbitrage or a
   bundled transfer.

**Summary cards** (`summary.ts`, `apps/web/components/report/SummaryCards.tsx`). Every card
but Fees covers only the rows that are priced, banded and unguarded. **Execution cost**,
**Improvement** (shown as a magnitude) and **Within noise** each sum their rows' dollar figures;
when only some rows have one the note says so ("4 of 6 swaps"), and when none has one the card
shows the class's median vs market instead ("median of 6 swaps"). **Net cost** (cost,
improvement and noise summed, with the median vs market beside it) is in dollars only when every
cost and improvement row has a dollar figure; otherwise it shows the median vs market of every
counted row. **Band** is the worst case in dollars, ± the sum of each row's band ("worst case · 4
of 6 swaps" when some rows have no dollar figure). **Fees** sum every row whose fee has a dollar
value, scored or not, and are never mixed into execution cost; the note reads "for k of n", where
n is every row in the report, priced or not. A class with no rows is "—" with the reason on
hover, never $0.00.

**What is not claimed.**

- The reference is a pool's recent price, not the price at the exact moment of the fill;
  the age and the band say how far that can be off.
- A cost within the band is reported as noise, not as a cost or a saving.
- A fill that cannot be priced (for example no pool, no candle, stale, thin pool, budget,
  unsupported token, pending) or that a guard sets aside ([Assumptions](#assumptions)) is
  counted and shown with its reason, and left out of every total but Fees.
- Fees are what the transaction shows; route and LP fees inside the swap are part of
  execution cost, because the chain does not separate them.
- No figure is a forecast: the report describes swaps that already landed.

## Assumptions

The modelling constants behind every report row, as the code defines them. Changing one is a
change to its decision. A guarded row keeps its reference but shows its reason instead of a
cost, on the report and on the receipt.

| Assumption | Value | Row shows | Code | Decision |
|---|---|---|---|---|
| Reference method order, Keyless and Demo | `pair_1m` → `usd_1m` → `prior_trade` | | `packages/coingecko/src/plan.ts` | [0003](docs/decisions/0003-reference-method.md) |
| Reference method order, Analyst | `pair_1s` → `usd_1s` → `pair_1m` → `usd_1m` → `prior_trade` | | `packages/coingecko/src/plan.ts` | [0003](docs/decisions/0003-reference-method.md) |
| Band floor, candles | 10 bps | | `BAND_FLOOR_CENTI_BPS` | [0003](docs/decisions/0003-reference-method.md) |
| Band floor, prior trade | 50 bps | | `BAND_FLOOR_CENTI_BPS` | [0003](docs/decisions/0003-reference-method.md) |
| Index lag (a candle counts once final) | 120 s | Pending | `INDEX_LAG_MS` | [0003](docs/decisions/0003-reference-method.md) |
| Maximum reference age, 1-second candles | 30 s | Stale | `MAX_AGE_MS.report1s` | [0003](docs/decisions/0003-reference-method.md) |
| Maximum reference age, minute candles | 180 s | Stale | `MAX_AGE_MS.report1m` | [0003](docs/decisions/0003-reference-method.md) |
| Maximum reference age, prior trade | 600 s | Stale | `MAX_AGE_MS.reportTrade` | [0003](docs/decisions/0003-reference-method.md) |
| Guard 1: minimum pool reserve (unknown fails) | $10,000 | Pool too thin | `MIN_REFERENCE_RESERVE_USD` | [0006](docs/decisions/0006-reference-guards.md) |
| Guard 2: band cap | 10% | Market moved too much | `MAX_BAND_CENTI_BPS` | [0006](docs/decisions/0006-reference-guards.md) |
| Guard 3: dust (sell side at the reference) | $1 | Too small to score | `DUST_USD` | [0006](docs/decisions/0006-reference-guards.md) |
| Guard 4: implausible gap to the market | max(10 × band, 25%) | Not a plain swap | `IMPLAUSIBLE_BAND_FACTOR`, `IMPLAUSIBLE_FLOOR_CENTI_BPS` | [0006](docs/decisions/0006-reference-guards.md) |
| Flat window in a deep pool: candles needed for the floor band | 3 | Priced, floor band | `MIN_FLAT_POINTS` | [0006](docs/decisions/0006-reference-guards.md) |

Constants without a path are in `packages/core/src/report-math.ts` (guards and band floors) and
`packages/core/src/model/observed.ts` (lag and ages); `scripts/readme.test.ts` checks every
value above against them.

## Security model

There is no external audit, so every invariant is enforced by code and automated tests
(`scripts/check-rules.test.ts`, attack simulations in `packages/solana/src/tx/attacks.test.ts`):

- **Non-custodial.** The server never holds user keys or funds. Wallets sign; the server sends
  only the exact bytes it built, verified, and simulated.
- **Exact bytes.** A signed transaction is accepted only as one signature over the exact message
  stored; one modified byte, a second signature, or trailing bytes is refused.
- **Instruction grammar + Lighthouse guards.** One swap instruction from an IDL-verified program
  and discriminator allowlist, bracketed by two Lighthouse balance-assertion guards and verified
  by simulation.
- **Zero standing token approvals.** Any transaction that adds a delegate, raises
  `delegatedAmount`, changes an owner, or assigns close authority to anyone other than the wallet
  is refused.
- **Never synthesize.** A failing provider or price feed returns an error result; missing values
  are `null` with a reason, never `0`.
- **No secrets in git.** Every variable lives in `.env.example` with an empty value; `.env*` is
  gitignored; pre-commit hooks and CI gitleaks scan every commit. The API holds all secrets; the
  web holds none.
- **Strict nonce CSP & zero inline styles.** Every response gets a fresh per-request script nonce
  (`'nonce-…' 'strict-dynamic'`), zero `'unsafe-inline'` in `script-src`, and zero inline `style=`
  attributes (`apps/web/lib/csp.ts`, [decision 0002](docs/decisions/0002-dev-csp-exceptions.md)).
- **Fail closed & operator guardrails.** Internal/admin routes require a SHA-256 timing-safe
  bearer token (503 when unset); bad config stops boot; cross-site mutations are refused; every
  route has rate limits, deadlines, optional geoblocking (`HTTP 451`), and runtime pause/notional
  caps.
- **Pinned supply chain.** Exact dependency versions, committed lockfile, CI actions pinned by SHA.

## Configuration

Everything is optional. [`.env.example`](.env.example) lists every variable with its default;
an empty value means the default. Both dev processes read the one root `.env`. A bad value
stops the start with a message naming the variable, never its value.

| Variable | Default | What it does |
|---|---|---|
| `COINGECKO_API_KEY` | unset (keyless) | A Demo or paid CoinGecko key |
| `COINGECKO_PLAN` | `auto` | Which host the key belongs to: `auto`, `demo` or `pro` (`demo` and `pro` need a key) |
| `COINGECKO_WEBHOOK_SECRET` | unset (off) | Optional CoinGecko webhook HMAC signing secret; unset disables the webhook receiver |
| `SOLANA_RPC_URL` | `https://api.mainnet-beta.solana.com` | Solana JSON-RPC (https, or http on localhost); may carry a key, never logged |
| `SOLANA_RPC_FALLBACK_URL` | unset (no failover) | Optional secondary Solana JSON-RPC URL retried automatically on primary HTTP 429, 5xx, timeout, or unreachable; never logged |
| `SOLANA_RPC_RPS` | unset (default safe profile) | Optional paid Solana RPC ceiling (`1`–`500` req/s); wired into `createRpc()` pacer |
| `SENDER_URL` | `https://sender.helius-rpc.com/fast?swqos_only=true` | Helius Sender for landing, or `off` (no tip, RPC only) |
| `SANCTUM_GATEWAY_URL` | unset (off) | Optional Sanctum Gateway JSON-RPC endpoint used as multi-rail failover when RPC and Helius Sender both fail |
| `SANCTUM_GATEWAY_API_KEY` | unset (off) | Optional Sanctum Gateway Bearer API key (never logged) |
| `JUPITER_API_KEY` | unset (keyless) | Optional Jupiter key for a higher rate limit |
| `ZEROX_API_KEY` | unset (off) | Optional 0x Solana Swap API key (`0x-api-key`) |
| `TITAN_API_KEY` | unset (off) | Optional Titan Developers Portal API key (`x-api-key`) |
| `OKX_API_KEY` | unset (off) | Optional OKX DEX API key (requires `OKX_API_SECRET` and `OKX_API_PASSPHRASE`) |
| `OKX_API_SECRET` | unset (off) | OKX DEX API secret for HMAC-SHA256 signing (needs `OKX_API_KEY`) |
| `OKX_API_PASSPHRASE` | unset (off) | OKX DEX API passphrase chosen when the key was created (needs `OKX_API_KEY`) |
| `OKX_PROJECT_ID` | unset (optional) | Optional OKX project ID sent in `OK-ACCESS-PROJECT`; not secret (needs `OKX_API_KEY`) |
| `DFLOW_API_KEY` | unset (off) | Optional DFlow production API key (`x-api-key`) |
| `BITGET_API_KEY` | unset (off) | Optional Bitget Wallet swap API key (requires `BITGET_API_SECRET`) |
| `BITGET_API_SECRET` | unset (off) | Bitget Wallet API secret for HMAC-SHA256 signing (needs `BITGET_API_KEY`) |
| `BINANCE_API_KEY` | unset (off) | Optional Binance Wallet Web3 Trading API key (requires `BINANCE_API_SECRET`) |
| `BINANCE_API_SECRET` | unset (off) | Binance Wallet Web3 API secret for HMAC-SHA256 signing (needs `BINANCE_API_KEY`) |
| `HASHFLOW_API_KEY` | unset (off) | Optional Hashflow RFQ API key (requires `HASHFLOW_SOURCE`) |
| `HASHFLOW_SOURCE` | unset (off) | Public source name assigned by Hashflow with the key; not secret (needs `HASHFLOW_API_KEY`) |
| `LIQUIDMESH_API_KEY` | unset (off) | Optional LiquidMesh API key (requires `LIQUIDMESH_PRIVATE_KEY`) |
| `LIQUIDMESH_PRIVATE_KEY` | unset (off) | Ed25519 private key bound to `LIQUIDMESH_API_KEY` for JWT signing (needs `LIQUIDMESH_API_KEY`) |
| `JUPITERZ_API_KEY` | unset (off) | Optional JupiterZ RFQ API key (`x-api-key`) |
| `ONEINCH_API_KEY` | unset (off) | Optional 1inch Solana API key (Bearer token) |
| `DELORA_API_KEY` | unset (off) | Optional Delora swap API key (requires `DELORA_PROJECT_ID`) |
| `DELORA_PROJECT_ID` | unset (off) | Public Delora integrator/project ID (needs `DELORA_API_KEY`) |
| `SUNRISE_API_KEY` | unset (off) | Optional Sunrise swap API key (Bearer token) |
| `LIFI_API_KEY` | unset (keyless) | Optional LI.FI API key (`x-lifi-api-key`) for higher rate limits on Solana & cross-chain swaps |
| `RELAY_API_KEY` | unset (keyless) | Optional Relay.link API key (`x-api-key`) for higher rate limits on Solana & cross-chain intents |
| `RANGO_API_KEY` | unset (off) | Rango Exchange API key (`api.rango.exchange`) for Solana swap routing |
| `ROCKETX_API_KEY` | unset (off) | RocketX API key (`api.rocketx.exchange`, on-chain Solana DEX routes only) |
| `MAYAN_API_KEY` | unset (keyless) | Optional Mayan Finance API key for higher cross-chain Swift rate limits |
| `API_HOST` | `127.0.0.1` | Address the API binds to |
| `API_PORT` | `4020` | Port the API listens on (`1`–`65535`) |
| `TRUSTED_PROXY_HOPS` | `0` | Proxy hops whose `X-Forwarded-For` to trust (`0`–`5`) |
| `TRUSTED_PROXY_CIDRS` | unset (loopback only) | Comma-separated IPv4/IPv6 CIDRs of trusted reverse proxies allowed to supply `X-Forwarded-For` and edge country headers |
| `GEO_BLOCKED_COUNTRIES` | unset (off) | Comma-separated ISO 3166-1 alpha-2 country codes blocked with HTTP 451 on quote/order routes behind trusted proxies |
| `INTERNAL_TOKEN` | unset | Bearer token (32+ characters) for `/internal/*`; unset, those routes answer 503 |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |
| `ORDER_STORE_PATH` | unset (in-memory) | Optional file path for durable JSONL order persistence across restarts |
| `RATE_LIMIT_STORE_PATH` | unset (in-memory) | Optional file path for durable rate-limiter state persistence |
| `STATE_SYNC_URL` | unset | Optional internal remote state-sync base URL (Cloudflare SQLite Durable Object bridge for orders, admin overrides, alerts, and watchlists) |
| `OPS_ORDERS_PAUSED` | `false` | Emergency circuit-breaker pausing all new order builds when `true`/`1` |
| `OPS_PAUSED_SOURCES` | unset | Comma-separated provider IDs temporarily paused from execution |
| `OPS_MAX_ORDER_USD` | unset | Optional single-order USD notional cap |
| `OPS_WALLET_DAILY_USD` | unset | Optional rolling 24-hour per-wallet USD notional cap |
| `VAPID_PUBLIC_KEY` | unset (off) | Base64url P-256 public VAPID key for Web Push price alerts |
| `VAPID_PRIVATE_KEY` | unset (off) | Private VAPID key for signing Web Push JWTs |
| `VAPID_SUBJECT` | unset (off) | VAPID contact URI (`mailto:` or `https://`) |
| `TOKENS_XYZ_API_KEY` | unset (off) | Optional tokens.xyz API key for Solana Foundation verified token metadata & advisories |
| `PERPS_ENABLED` | `false` | Enables Solana perps order previews when `true`/`1` |
| `PERPS_ALLOWED_VENUES` | Solana-native (8) | Comma-separated allowed perps venues (defaults to the 8 Solana-native venues; non-Solana omnichain venues stay paused until enabled) |
| `PERPS_MAX_LEVERAGE` | `20` | Maximum allowed perps leverage (`1`–`500`) |
| `PERPS_MAX_NOTIONAL_USD` | `100000` | Maximum allowed perps order notional in USD |
| `PACIFICA_API_KEY` | unset | Optional Pacifica perps API key |
| `GASLESS_ENABLED` | `false` | Enables Kora gasless fee-payer sponsorship when `true`/`1` |
| `KORA_URL` | unset | HTTPS endpoint URL for the Kora fee-payer RPC |
| `KORA_API_KEY` | unset | Secret API key for Kora fee-payer requests |
| `KORA_FEE_PAYER_ADDRESS` | unset | Solana address of the authorized Kora fee payer |
| `KORA_FEE_PAYMENT_OWNER` | unset | Solana owner address whose USDC ATA receives gasless fee repayment |
| `KORA_MAX_FEE_RAW` | unset | Maximum USDC repayment in base units per gasless transaction |
| `KORA_MAX_LAMPORTS` | unset | Maximum SOL lamports sponsored per gasless transaction |
| `KORA_DAILY_LAMPORTS` | unset | Global UTC-daily SOL lamports budget for gasless transactions |
| `KORA_PER_WALLET_DAILY_LAMPORTS` | unset | Per-wallet UTC-daily SOL lamports cap for gasless transactions |
| `PRIVY_APP_ID` | unset | Optional server-side Privy App ID for unified account verification and Solana gas sponsorship |
| `PRIVY_APP_SECRET` | unset | Optional server-side Privy App Secret (never exposed to browser) |
| `PRIVY_SPONSOR_ENABLED` | `false` | Enable Privy native Solana gas sponsorship on embedded wallets (`true`/`1`) |
| `PRIVY_FEE_PAYER_ADDRESS` | unset | Optional Solana base58 fee-payer address used when co-signing Privy-sponsored transactions |
| `API_ORIGIN` | `http://127.0.0.1:4020` | Where the web sends `/api/*`. Read when the web starts in development, and **fixed at build time** for a production build |
| `NEXT_PUBLIC_PRIVY_APP_ID` | unset (Wallet Standard only) | Optional Privy App ID (public identifier) enabling email, Google, Apple embedded Solana wallets alongside browser wallets |
| `NEXT_PUBLIC_CARD_TOPUP` | `on` (when Privy is set) | Privy card / Apple Pay / Google Pay fiat on-ramp inside Deposit (`on` or `off`) |
| `NEXT_PUBLIC_BANK_DEPOSIT` | `off` (Coming soon) | Privy Bridge bank transfer deposit inside Deposit (`on` or `off`) |
| `NEXT_PUBLIC_FUNDING_ENV` | `sandbox` | Privy fiat funding mode (`sandbox` for test mode, `production` for live payments) |
| `UPB_LIVE` | unset | `1` runs the live tests (`pnpm test:live` sets it) |

`.env.example` is checked against the config schema and this table by tests, so they cannot drift.
For production deployment and per-provider setup details, see
[docs/operations/runbook.md](docs/operations/runbook.md) and
[docs/operations/providers.md](docs/operations/providers.md).

## Tests

```bash
pnpm lint && pnpm typecheck && pnpm test   # Biome, TypeScript, unit tests (no network)
pnpm test:live                             # keyless, read-only calls to the real services
pnpm smoke                                 # the README path end to end (below)
```

- **Unit tests** (Vitest, 529 files / 4,615 tests) run with injected clocks and fake fetch and
  RPC, never the network: exact-math invariants with fast-check, number-correctness fixtures, the
  security attack tests (each refused), the router's steps in order, every provider parser, and
  README/feature-registry/config/rule drift checks (`scripts/readme.test.ts`,
  `scripts/feature-registry.test.ts`, `scripts/check-rules.test.ts`).
- **Live tests** (`*.live.test.ts`, 20 files) call the real keyless services one file at a time
  and never sign; each skips itself unless `UPB_LIVE=1`.
- **`pnpm smoke`** starts the API on a free port with every default, builds and starts the
  production web pointed at it, then requests meta, tokens and one keyless SOL → USDC quote
  through the web, checks the CSP and its nonce on every script of the Trade and Report pages,
  and checks that no example payload reached the build. CI runs it on a clean runner with the
  commands from [Run it](#run-it) (`.github/workflows/smoke.yml`). Its build replaces
  `apps/web/.next` and forwards `/api/*` to that run's port, so run `pnpm build` again before
  starting the web yourself; `pnpm smoke --skip-build` reuses it with the API on the same port.
- **Rules** (`scripts/check-rules.test.ts`) turn the hard rules into checks: `process.env` only
  in config, no inline styles, exact versions, no real sleeps in tests, layering, no secrets in
  the tree, file length.

## Attribution

Market data comes from the [CoinGecko API](https://www.coingecko.com/en/api/). In the app,
each line sits next to the data it credits, worded per CoinGecko's
[attribution guide](https://brand.coingecko.com/resources/attribution-guide) and linked:
"[Price data by CoinGecko](https://www.coingecko.com)" on the trade screen,
"[On-chain data provided by GeckoTerminal](https://www.geckoterminal.com)" on the report,
"Source: GeckoTerminal" with a link to the pool in the fill drawer, and
"[Powered by CoinGecko API](https://www.coingecko.com/en/api/)" in the footer; with a paid key
the first two read "[Data provided by CoinGecko](https://www.coingecko.com/en/api)". Token
logos are loaded from CoinGecko's image host. This project is not affiliated with or endorsed
by CoinGecko.

Quotes and execution integrate Jupiter (Swap v2, Trigger Limit v1, Token API v2), Raptor (Solana
Tracker), Raydium, 22 direct on-chain Solana AMM/CLOB venues, optional keyed aggregators/RFQ market
makers (0x, Titan, OKX DEX, DFlow, Bitget Wallet, Binance Wallet, Hashflow RFQ, LiquidMesh,
JupiterZ, 1inch, Delora, Sunrise, LI.FI, Relay, deBridge, Rubic, Rango, RocketX), perpetual venues
(Solana-native: Pacifica, Jupiter Perps, Phoenix Perps, GMTrade, Bulk.trade, Bullet, Imperial,
Velocity; omnichain-ready: Hyperliquid, Lighter, Aster, Backpack, Orderly), cross-chain intent
solvers (Mayan, deBridge DLN, LI.FI, Relay), and Solana Foundation `tokens.xyz`
([provider guide](docs/operations/providers.md)); on-chain guards use the Lighthouse program;
transactions land through Helius Sender, Solana RPC, and optional Sanctum Gateway failover. Names
and marks belong to their owners.
