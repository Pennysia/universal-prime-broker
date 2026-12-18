# Features & Configuration Registry

Single living reference of every shipped feature, user-configurable setting, and admin-configurable
control in Universal Prime Broker. The same registry powers `/admin/features` in the Admin Console
and is enforced by `scripts/feature-registry.test.ts` so docs and runtime inventory never drift.

For deep dives without duplication:
- Architecture & package boundaries: [ARCHITECTURE.md](../ARCHITECTURE.md)
- Provider credentials & rate limits: [docs/operations/providers.md](operations/providers.md)
- Production deployment, proxy & RPC ops: [docs/operations/runbook.md](operations/runbook.md)
- Complete `.env` key reference & CoinGecko math: [README.md](../README.md#configuration)

---

## 1. Platform Features

Token-level capability gating: **perp-enabled tokens** (e.g., `SOL`, `BTC`, `ETH`, `JUP`, `WIF`,
`BONK`, supported equities) surface the `Perps` market data tab, `Buy/Long` + `Sell/Short` framing,
the leverage scale (`1x`–venue max), and multi-venue L2 orderbook. **Non-perp tokens** (e.g.,
`USDC`, `USDT`, spot-only SPL tokens) hide all perp UI and remain pure Spot (`Buy` / `Sell`).

| ID | Feature | Domain | Surface | Control | Governed By | Summary |
|---|---|---|---|---|---|---|
| `spot_best_price` | Spot Best-Price Aggregation | Spot | `/t/[symbol]` | User + Admin | `ordersPaused`, `pausedSources`, `maxSlippageBps`, `maxProtocolFeeBps` | Quotes 43 Solana spot venues (aggregators, RFQs, direct AMMs) ranked net of fees. |
| `helius_execution_lanes` | Execution Lanes & Dynamic Priority Fees | Spot | `/t/[symbol]` | User + Admin | `SENDER_URL`, `ordersPaused` | Standard (SWQOS) vs MEV Protect (Helius Sender Max) with live `getPriorityFeeEstimate`. |
| `spot_limit_orders` | Non-Custodial Spot Limit Orders | Spot | `/t/[symbol]`, `/profile` | User + Admin | `ordersPaused` | Target-price Solana limit orders via Jupiter Trigger v1 with exact-bytes verification. |
| `spot_recurring_dca` | Non-Custodial Recurring DCA | Spot | `/t/[symbol]`, `/profile` | User + Admin | `ordersPaused` | Automated time-based Solana DCA schedules via Jupiter Recurring v1 with exact-bytes signing and 1-click cancel. |
| `spot_smart_fill` | Spot Smart Fill (TWAP Micro-Slicing) | Spot | `/t/[symbol]` | User | `ordersPaused`, `maxOrderUsd`, `walletDailyUsd` | Splits large/high-impact swaps into 2–5 sequential exact-bigint slices. |
| `atomic_bundles` | Atomic Multi-Leg Bundles | Spot | `/api/v1/orders/bundle/submit` | Admin | `ordersPaused`, `SENDER_URL` | Submits 2–5 signed transactions atomically via Helius `sendBundle` with RPC fallback. |
| `perps_execution` | Cross-Venue Perps Execution | Perps | `/t/[symbol]`, `/perps` | User + Admin | `perpsEnabled`, `perpsAllowedVenues`, `perpsMaxLeverage`, `perpsMaxNotionalUsd` | Live non-custodial perps on Pacifica, Bulk, GMTrade, and Jupiter Perps with guided 1-flow Fund & Open margin orchestration. |
| `perps_limit_tpsl` | Perps Limit Orders, Native TP/SL & Partial Close | Perps | `/t/[symbol]`, `/profile` | User + Admin | `perpsEnabled`, `perpsAllowedVenues` | Market/Limit + TIF (`GTC`/`IOC`/`ALO`), native TP/SL triggers, and 25–100% partial closes. |
| `cross_venue_arb_ticket` | Cross-Venue Basis / Arb Ticket | Perps | `/t/[symbol]`, `/perps` | User + Admin | `perpsEnabled`, `perpsAllowedVenues` | Detects crossed L2 spreads net of taker fees with sequential signing and 1-click unwind. |
| `unified_l2_orderbook` | Unified Multi-Venue L2 Orderbook | Intelligence | `/t/[symbol]`, `/perps` | User | `perpsAllowedVenues` | Real-time SSE/WS L2 orderbook aggregating 9 perps venues with brand logos and click-to-fill. |
| `coingecko_intelligence` | CoinGecko Market Intelligence & Screener | Intelligence | `/`, `/explore`, `/t/[symbol]` | User + Admin | `COINGECKO_API_KEY`, `COINGECKO_PLAN`, `verifiedTokensOnlyDefault` | 36 CoinGecko/GeckoTerminal endpoints, Pro WS, treemap health, screener, treasuries, and GT safety. |
| `execution_report` | Post-Trade Execution Cost Report | Intelligence | `/report`, `/profile` | User | `COINGECKO_API_KEY`, `SOLANA_RPC_URL` | Scores landed Solana swaps against closed pre-fill candles with explicit error bands, CSV export, and shareable PNG audit cards. |
| `privy_embedded_wallet` | Privy Embedded Wallets & Fiat On-Ramp | Wallet & Desk | Global, `/profile` | User + Admin | `NEXT_PUBLIC_PRIVY_APP_ID`, `NEXT_PUBLIC_CARD_TOPUP`, `NEXT_PUBLIC_BANK_DEPOSIT` | Non-custodial email/social embedded Solana wallets, card/Apple Pay top-ups, and watchlist. |
| `perps_risk_desk` | Unified Risk Desk & Open Orders Manager | Wallet & Desk | `/profile`, `/t/[symbol]` | User | `perpsEnabled`, `ordersPaused` | SVG distance-to-liquidation health bars, inline TP/SL edits, partial close, shareable PNG PnL cards, and 1-click cancel. |
| `ata_rent_reclaim` | 1-Click Empty ATA Rent Reclaim | Wallet & Desk | `/profile`, `/api/v1/reclaim/*` | User | `SOLANA_RPC_URL`, `SENDER_URL` | Scans zero-balance SPL/Token-2022 accounts and builds simulated exact-bytes CloseAccount txs returning locked SOL rent to the wallet. |
| `idle_sol_yield` | Non-Custodial Idle-SOL Yield (LSTs) | Wallet & Desk | `/profile` | User | `ordersPaused` | Surfaces idle native SOL above a 0.05 SOL gas reserve with live Sanctum/LST exchange rates and 1-click best-route staking. |
| `prime_financing_kamino` | Prime Financing & Live Kamino Yield | Wallet & Desk | `/profile`, `/api/v1/account/financing` | User | `SOLANA_RPC_URL` | Live observed Kamino Main Market supply/borrow APYs, non-custodial USDC borrow capacity, and active obligation tracking. |
| `cross_chain_bridge_deposit` | Cross-Chain Bridge Deposit & Live Status | Wallet & Desk | Deposit modal, `/api/v1/intents/*` | User + Admin | `RELAY_API_KEY`, `LIFI_API_KEY` | Multi-solver EVM-to-Solana quotes (Mayan, deBridge, LI.FI, Relay) with Relay deposit-address generation and live settlement polling. |
| `price_alerts_push` | Web Push Price Alerts | Wallet & Desk | `/t/[symbol]`, `/profile` | User + Admin | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Target-price & pre-liquidation watch rules evaluated periodically and delivered via `/sw.js` signed Web Push notifications. |
| `gasless_sponsorship` | Gasless Fee Sponsorship (Privy & Kora) | Security & Infra | `/t/[symbol]` | Admin | `gaslessEnabled`, `privySponsorEnabled`, `koraMaxLamports`, `koraDailyLamports`, `koraPerWalletDailyLamports` | Optional sponsored Solana network fees via Privy native sponsor or Kora paymaster caps. |
| `sanctum_gateway_failover` | Sanctum Gateway Multi-Rail Failover | Security & Infra | Order submission pipeline | Admin | `SANCTUM_GATEWAY_URL`, `SANCTUM_GATEWAY_API_KEY` | Optional backup broadcast rail triggered automatically if both primary RPC and Helius Sender fail. |
| `tx_security_core` | Transaction Security & Edge Guardrails | Security & Infra | Global API & Web | System | `GEO_BLOCKED_COUNTRIES`, `TRUSTED_PROXY_HOPS`, `INTERNAL_TOKEN` | Exact-bytes signing, Lighthouse balance guards, zero-approval policy, strict nonce CSP, and rate limits. |

---

## 2. User-Configurable Settings

Every option an end user can adjust directly in the web application, along with its persistence
scope and any server-enforced admin cap.

| ID | Setting | Surface | Allowed Values | Default | Persistence | Admin Cap |
|---|---|---|---|---|---|---|
| `theme` | Appearance Theme | Header / Profile | `light \| dark \| system` | `system` | `localStorage` | — |
| `slippage_bps` | Spot Slippage Tolerance | Trade Box (`/t/[symbol]`) | `0.01% – 10.00%` (presets + custom) | `0.50%` (50 bps) | `localStorage` | `maxSlippageBps` |
| `execution_mode` | Execution Lane | Trade Box (`/t/[symbol]`) | `standard` (SWQOS) \| `mev_protect` (Sender Max) | `standard` | Session state | `SENDER_URL` |
| `spot_order_mode` | Spot Order Mode | Trade Box (`/t/[symbol]`) | `Swap \| Limit \| DCA \| Smart Fill` | `Swap` | Session state | `ordersPaused` |
| `spot_limit_params` | Spot Limit Target & Expiry | Trade Box → Limit | Target USD (`-5%..+5%` or custom), Expiry `1d \| 7d \| 30d \| Never` | Market price, `7d` | Per-order | `ordersPaused` |
| `smart_fill_slices` | Smart Fill Slice Count | Trade Box → Smart Fill | `2x \| 3x \| 4x \| 5x` micro-slices | `3x` (auto-suggested ≥ 1.5% impact) | Per-order | `maxOrderUsd` |
| `perps_leverage` | Perps Leverage Multiplier | Trade Box (perp-enabled tokens) | `1x` (Spot) up to venue max leverage | `1x` (Spot) | Session / `?leverage=N` | `perpsMaxLeverage` |
| `perps_order_controls` | Perps Order Type, TIF & TP/SL | Trade Box (Perp mode) | `Market \| Limit`, TIF `GTC \| IOC \| ALO`, optional TP/SL USD | Market, `GTC`, no TP/SL | Per-order | `perpsEnabled` |
| `preferred_counter_token` | Preferred Quote / Counter Token | Trade Box token picker | `USDC`, `SOL`, `USDT`, or any catalog token | `USDC` (`SOL` on USDC) | `localStorage` | — |
| `chart_engine` | Price Chart Engine | Token Chart toolbar | `Pennysia SVG \| TradingView \| GeckoTerminal` | `Pennysia SVG` | `localStorage` | — |
| `chart_range_overlays` | Chart Timeframe & Overlays | Token Chart (`/t/[symbol]`) | `1H \| 1D \| 1W \| 1M \| 1Y \| All`; Price, Volume, MCap, Holders, Liquidity, Smart Money | `1D`; Price + Volume ON | `localStorage` (overlays) | — |
| `orderbook_venue_filter` | Orderbook Venue Filter | Token & Perps L2 Orderbook | All or any subset of 9 live L2 venues | All live venues | Session state | `perpsAllowedVenues` |
| `verified_tokens_filter` | Verified Tokens Only Toggle | Explore & Token Search | Verified only \| All Solana universe | Admin default (`verifiedTokensOnlyDefault`) | Session state | `verifiedTokensOnlyDefault` |
| `watchlist_bookmarks` | Token Watchlist & Bookmarks | Navbar, Token Header, Profile | Any Solana token mints | Empty (starter suggestions) | `localStorage` + signed sync | — |
| `price_alerts` | Target Price Alerts | Token Utility Bar & Profile | Above/below USD price threshold per token | None | Server subscription | `VAPID_PUBLIC_KEY` |

---

## 3. Admin-Configurable Controls

### 3.1 Live Runtime Controls (`/admin/rules` & `/admin/integrations`)

Editable live without restarting the server (persisted atomically to `admin-overrides.json` when
`ORDER_STORE_PATH` is configured; every change is recorded in `/admin/audit`).

| Field | Control | Default | What It Governs |
|---|---|---|---|
| `ordersPaused` | Emergency Pause All Orders | `false` (`OPS_ORDERS_PAUSED`) | Immediately halts new spot swaps, limit builds, bundles, and submits. |
| `pausedSources` | Paused Spot Providers | `[]` (`OPS_PAUSED_SOURCES`) | Disables individual spot aggregators, RFQs, or direct AMMs live. |
| `maxProtocolFeeBps` | Max Protocol Fee (bps) | `100` (`1.00%`) | Hard ceiling on protocol fee bps (`0`–`100`). |
| `maxSlippageBps` | Max Slippage Cap (bps) | `1000` (`10.00%`) | Upper bound enforced on user spot slippage (`1`–`1000` bps). |
| `maxOrderUsd` | Max Single Order (USD) | Uncapped (`OPS_MAX_ORDER_USD`) | Optional per-order USD notional limit. |
| `walletDailyUsd` | Wallet 24h Notional Cap (USD) | Uncapped (`OPS_WALLET_DAILY_USD`) | Optional rolling 24-hour per-wallet USD cap. |
| `perpsEnabled` | Perps Trading Enabled | `false` (`PERPS_ENABLED`) | Master toggle for perps execution previews and order builders. |
| `perpsAllowedVenues` | Allowed Perps Venues | Solana-native venues (`PERPS_ALLOWED_VENUES`) | Allowlist of active perps venues (non-Solana venues stay paused until enabled for multi-chain). |
| `perpsMaxLeverage` | Perps Max Leverage Cap | `20x` (`PERPS_MAX_LEVERAGE`) | Global ceiling on allowed perps leverage (`1`–`500x`). |
| `perpsMaxNotionalUsd` | Perps Max Order Notional (USD) | `$100,000` (`PERPS_MAX_NOTIONAL_USD`) | Per-order maximum notional USD cap for perps. |
| `gaslessEnabled` | Kora Gasless Enabled | `false` (`GASLESS_ENABLED`) | Enables Kora gasless fee-payer sponsorship on Solana transactions. |
| `privySponsorEnabled` | Privy Sponsor Enabled | `false` (`PRIVY_SPONSOR_ENABLED`) | Enables Privy native Solana gas sponsorship on embedded wallets. |
| `koraMaxLamports` | Kora Max Tx Lamports | Unset (`KORA_MAX_LAMPORTS`) | Maximum SOL lamports sponsored per single Kora transaction. |
| `koraDailyLamports` | Kora Daily Lamports Budget | Unset (`KORA_DAILY_LAMPORTS`) | Global UTC-daily SOL lamports budget for Kora sponsorship. |
| `koraPerWalletDailyLamports` | Kora Per-Wallet Daily Cap | Unset (`KORA_PER_WALLET_DAILY_LAMPORTS`) | Per-wallet UTC-daily SOL lamports cap for Kora sponsorship. |
| `verifiedTokensOnlyDefault` | Verified Tokens Only Default | `true` | Default filter state on Explore and Search token discovery. |
| `maintenanceBanner` | Global Maintenance Banner | `null` (off) | Optional status banner (`≤ 200` chars) shown across the web app. |

### 3.2 Boot-Time Operational Controls (`.env` / Worker Secrets)

Require process restart or redeploy to change (full variable syntax lives in [README.md](../README.md#configuration)).

| Variable | Control | Default | What It Governs |
|---|---|---|---|
| `SOLANA_RPC_URL` | Primary & Fallback Solana RPC | Mainnet public RPC | Primary RPC, optional `SOLANA_RPC_FALLBACK_URL`, and `SOLANA_RPC_RPS` ceiling. |
| `SENDER_URL` | Helius Sender Fast Lane | Helius SWQOS fast URL | Helius Sender URL for Standard/MEV Protect landing and atomic bundles, or `off`. |
| `SANCTUM_GATEWAY_URL` | Sanctum Gateway Failover | Unset (off) | Optional multi-rail failover endpoint (+ `SANCTUM_GATEWAY_API_KEY`). |
| `COINGECKO_API_KEY` | CoinGecko API Tier | Unset (keyless) | Demo or Analyst/Pro key (+ `COINGECKO_PLAN`) unlocking Pro WS and deep endpoints. |
| `GEO_BLOCKED_COUNTRIES` | Geoblocked Countries | Unset (off) | ISO-3166 alpha-2 list returning HTTP `451` on execution routes behind trusted proxies. |
| `TRUSTED_PROXY_HOPS` | Trusted Proxy Hops & CIDRs | `0` (loopback only) | Controls `X-Forwarded-For` and country header trust (+ `TRUSTED_PROXY_CIDRS`). |
| `INTERNAL_TOKEN` | Admin Console Bearer Token | Unset (`503` closed) | 32+ char SHA-256 timing-safe token protecting `/internal/admin/*`. |
| `ORDER_STORE_PATH` | Durable Store Persistence | In-memory | JSONL/JSON paths for orders, admin overrides, alerts, watchlists, rate limits (`RATE_LIMIT_STORE_PATH`), and Cloudflare SQLite DO sync (`STATE_SYNC_URL`). |
| `NEXT_PUBLIC_PRIVY_APP_ID` | Privy Auth & Fiat Funding | Unset | Public Privy App ID plus `NEXT_PUBLIC_CARD_TOPUP`, `BANK_DEPOSIT`, and `FUNDING_ENV`. |

---

## 4. Keeping This Registry Current

Whenever you add a feature, user setting, or admin rule:
1. Register it in `packages/core/src/contract/feature-registry.ts` or `config-registry.ts` (and add its live status evaluator in `packages/server/src/services/admin/feature-status.ts`).
2. Add its row here in `docs/FEATURES.md`.
3. Run `pnpm test` — `scripts/feature-registry.test.ts` fails if any feature, user setting, or `ADMIN_POLICY_FIELDS` rule is missing from either the registry or this file.
