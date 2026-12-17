# Omnichain Perps Adapters (`hyperliquid`, `orderly`, `lighter`, `aster`)

Keyless read-only market & L2 orderbook adapters verified live on **2026-12-13**.

## 1. Hyperliquid (`hyperliquid`)
- **Docs:** `https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint`
- **Markets:** `POST https://api.hyperliquid.xyz/info` with `{"type":"metaAndAssetCtxs"}` (weight 20; 235 live markets verified 2026-12-13).
  - Returns `[meta, assetCtxs]` where `meta.universe[i]` carries `{ name, maxLeverage }` and `assetCtxs[i]` carries `{ markPx, oraclePx, funding, openInterest }`.
  - **Funding:** `funding` is already a 1-hour decimal fraction -> `fundingRateHourlyBps = Number(funding) * 10_000`.
  - **Open interest USD:** `openInterest * markPx`.
  - **Fees / Margin:** `takerFeeBps: 4.5`, `minNotionalUsd: "10"`, `maintenanceMarginBps = max(50, round(5000 / maxLeverage))`.
- **L2 Book:** `POST https://api.hyperliquid.xyz/info` with `{"type":"l2Book","coin":"<SYM>"}` (weight 2).
  - Returns `{ levels: [bids, asks] }` with `{ px, sz }` string levels.

## 2. Orderly Network (`orderly`)
- **Docs:** `https://orderly.network/docs/build-on-omnichain/evm-api/restful-api/public`
- **Markets:** `GET https://api-evm.orderly.org/v1/public/futures` joined with optional `GET https://api-evm.orderly.org/v1/public/info` (145 live markets verified 2026-12-13).
  - `data.rows[]` with `symbol: "PERP_<BASE>_USDC"`, `status: "ACTIVE"`, `mark_price`, `index_price`, `est_funding_rate`, `last_funding_rate`, `open_interest`.
  - `info.data.rows[]` adds `min_notional`, `base_imr` (`maxLeverage = clamp(round(1 / base_imr), 1, 100)`), `base_mmr` (`maintenanceMarginBps = round(base_mmr * 10_000)`), and `funding_period` (hours, default 8).
  - **Funding:** `fundingRateHourlyBps = (rate / funding_period) * 10_000`; `takerFeeBps: 6`.

## 3. Lighter (`lighter`)
- **Docs:** `https://apidocs.lighter.xyz`
- **Markets:** `GET https://mainnet.zklighter.elliot.ai/api/v1/orderBookDetails` joined with optional `GET https://mainnet.zklighter.elliot.ai/api/v1/funding-rates` (256 live markets verified 2026-12-13).
  - Filters `market_type === "perp" && status === "active" && !is_frozen && !hidden && !market_config?.hidden`.
  - Uses `mark_price`, `index_price`, `open_interest_usd`, `taker_fee` (`* 10_000` bps; `0` is valid), `min_quote_amount`, `min_initial_margin_fraction` (`maxLeverage = clamp(round(10_000 / frac), 1, 100)`), `maintenance_margin_fraction` (already in bps, e.g. `600` = 6%).
  - **Funding:** matched from `funding_rates[]` (`exchange === "lighter"`) by `market_id` or `symbol`; 8h decimal -> `(rate / 8) * 10_000` bps.

## 4. Aster (`aster`)
- **Docs:** `https://docs.asterdex.com`
- **Markets:** `GET https://fapi.asterdex.com/fapi/v1/premiumIndex` joined with optional `GET https://fapi.asterdex.com/fapi/v1/exchangeInfo` (769 live tickers verified 2026-12-13).
  - Filters `contractType === "PERPETUAL" && status === "TRADING" && quoteAsset === "USDT"` when `exchangeInfo` is present (or trailing `USDT` fallback).
  - **Funding:** `lastFundingRate` is an 8h decimal -> `(rate / 8) * 10_000` bps; `takerFeeBps: 3.5`; `openInterestUsd: null`.
- **L2 Book:** `GET https://fapi.asterdex.com/fapi/v1/depth?symbol=<SYM>USDT&limit=20` (maps `kBONK`/`kPEPE`/`kSHIB` -> `1000BONKUSDT`/`1000PEPEUSDT`/`1000SHIBUSDT`).
  - Returns `{ bids: [[price, size]], asks: [[price, size]] }`.

## 5. GMTrade / GMX-Solana (`gmtrade`)
- **Docs:** `https://docs.gmx.io/` (GMX API Solana pairs feed) & `https://docs.gmtrade.xyz/`
- **Markets:** `GET https://arbitrum.gmxapi.io/v1/pairs/solana` (keyless, CORS-open, ~60s cache; 95 live perpetual pools verified 2026-12-13).
  - Filters `product_type === "Perpetual" && target_currency === "USD"`, rejects non-positive `last_price` or stale `next_funding_rate_timestamp` (> 5 min past settlement).
  - Deduplicates multi-pool symbols (e.g. `SOL/USD[USDC-USDC]` vs `SOL/USD[WSOL-USDC]`) by highest `liquidity_in_usd` (tie-breaking on `open_interest`, then `[USDC-USDC]`).
  - **Funding:** `funding_rate` is % per `funding_interval_minutes` (60m) where positive = longs pay shorts -> `fundingRateHourlyBps = funding_rate * 100 * (60 / intervalMin)`.
  - **Open interest USD:** `open_interest` is already in USD.
  - **Fees / Margin:** `takerFeeBps: 2.4` (conservative skew-widening rate per GMTrade 2.0-2.4 bps schedule), `maxLeverage: 100`, `minNotionalUsd: "10"`, `maintenanceMarginBps: 50`.
- **Execution (verified live 2026-12-16):** On-chain Solana `gmsol_store` (`Gmso1uvJnLbawvw7yezdfCDcPydwW2s2iqG3w6MDucLo`, default Store PDA `CTDLvGGXnoxvqLyTpGzdGLg9pD6JexKxKXSV8tqqo8bN`). Uses `prepare_user`, `prepare_position`, and `create_order_v2` (`MarketIncrease` / `MarketDecrease`) with USDC collateral and `MIN_EXECUTION_LAMPORTS_FOR_ORDER = 300_000`. Live `MarketMeta` decoded at byte offset 88 from `Market` PDA derived from `pool_id`; `Position` PDAs decoded on-chain for open positions & full-size close.

## 6. Bulk.trade (`bulk`) — Solana-native
- **Verified live:** **2026-12-15** (execution verified **2026-12-16** against `Bulk-trade/bulk-keychain`)
- **Docs:** `https://docs.bulk.trade` (`https://docs.bulk.trade/api-reference/openapi.yaml`, `https://docs.bulk.trade/api-reference/signing.md`, `https://github.com/Bulk-trade/bulk-keychain`)
- **Markets:** `GET https://mainnet-api1.bulk.trade/api/v1/exchangeInfo` (27 live `TRADING` markets) joined with per-symbol `GET /ticker/{symbol}` (`markPrice`, `oraclePrice`, `openInterest` in base units, hourly `fundingRate` decimal -> `* 10_000` bps/hr).
- **L2 Book:** `GET https://mainnet-api1.bulk.trade/api/v1/l2book?type=l2book&coin=<SYM>-USD` (`levels: [bids, asks]` with `{ px, sz, n }`; maps `SP500` -> `US500-USD`).
- **Account (keyless):** `POST https://mainnet-api1.bulk.trade/api/v1/account` with `{"type":"fullAccount","user":"<solanaPubkey>"}` returning `margin` and `positions` (including isolated rows `iso: true`).
- **Execution:** On-chain USDC vault `deposit` (`disc 2`) and `request_withdraw` (`disc 4`) on `BULK2CNYn3mbgfYXEXiBBFxmmDChznpjQ4oRfce8w6R4` (Vault PDA `7Wpp33Dn5KKUFjaij4zKYy1XZ9kdBtHjUatAT6NcjjGt`, Vault ATA `HwdwwKH1tMXo7ggTKcA5cdQrpcgqSoVib2eQh3BiyEQL`). Off-chain market `open`/`close` via `POST /api/v1/order` (`x-bulk-sig-mode: base58`) using canonical `SigningLayout::Slippage` binary encoding wrapped in UTF-8 Base58 and verified against official `wallet-mode-vectors.json`.
- **Fees / Margin:** Tier 1 (<\$1M 14-day vol) `takerFeeBps: 3.5`, 0 bps maker; `maintenanceMarginBps = max(50, round(5000 / maxLeverage))`.

## 7. Backpack Exchange (`backpack`)
- **Verified live:** **2026-12-15**
- **Docs:** `https://docs.backpack.exchange/`
- **Markets:** `GET https://api.backpack.exchange/api/v1/markets` (88 live `PERP` markets with `orderBookState: "Open"`, `visible !== false`) joined with single-call `GET /markPrices` (`markPrice`, `indexPrice`, `fundingRate` per `fundingInterval` = `3600000` ms) and `GET /openInterest` (base units * `markPrice`). Normalizes `.US` equity suffixes (`NVDA.US` -> `NVDA`) to match canonical perp symbols.
- **L2 Book:** `GET https://api.backpack.exchange/api/v1/depth?symbol=<SYM>_USDC_PERP` (`bids: [[price, size]], asks: [[price, size]]`; maps `KBONK`/`KPEPE`/`KSHIB` -> `kBONK_USDC_PERP`/`kPEPE_USDC_PERP`/`kSHIB_USDC_PERP`).
- **Fees / Margin:** Tier 1 (<\$500k 30d futures vol) `takerFeeBps: 5.0` (`0.050%`); `maxLeverage = clamp(round(1 / imfFunction.base))`, `maintenanceMarginBps = max(25, round(mmfFunction.base * 10_000))`.

## 8. Bullet (`bullet`) — Solana Network Extension CLOB
- **Verified live:** **2026-12-17**
- **Docs:** `https://tradingapi.bullet.xyz/docs/` (50 req/s per IP, 150 burst)
- **Markets:** `GET https://tradingapi.bullet.xyz/fapi/v1/exchangeInfo` (31 live `TRADING` markets, Binance-FAPI compatible) joined with `GET /fapi/v1/premiumIndex` (`markPrice`, `indexPrice`, hourly `lastFundingRate * 10_000` bps/hr).
- **L2 Book:** `GET https://tradingapi.bullet.xyz/fapi/v1/depth?symbol=<SYM>-USD&limit=20` (`bids: [[price, size]], asks: [[price, size]]`).
- **Fees:** Live `takerFeeBps[0]` reported in `exchangeInfo` (currently `0` bps).

## 9. Imperial (`imperial`) — Solana Armada CLOB
- **Verified live:** **2026-12-17**
- **Endpoint:** `GET https://api.imperial.trade/api/v1/armada/orderbook?asset=<SYM>` (verified live for `SOL`, `BTC`, `ETH`, `HYPE`, `WIF`).
- **Response:** `bids` / `asks` (`{ price, size, quoteSize, total }`), `stats` (`markPrice`, `indexPrice`, `fundingRate1hPct * 100` bps/hr), plus `venueReachable` and `halt.halted` flags (strictly fail closed when halted or unreachable).

## 10. Velocity (`velocity`) — Solana DLOB + vAMM (Drift fork)
- **Verified live:** **2026-12-17**
- **Docs:** `https://docs.velocity.exchange/developers`
- **Markets:** `GET https://data.velocity.exchange/stats/markets` (5 live `marketType: "perp"` markets: `SOL-PERP`, `BTC-PERP`, `ETH-PERP`, `HYPE-PERP`, `ZEC-PERP`, reporting `markPrice`, `oraclePrice`, `limits.leverage.max`, `fees.taker`, `fundingRate24h`, `openInterest`).
- **L2 Book:** `GET https://dlob.velocity.exchange/l2?marketName=<SYM>-PERP&depth=20` (`price / 1e6`, `size / 1e9`).

## Evaluated & Skipped: Axiom.trade (Spot & Perps)
- **Verified:** **2026-12-15**
- **Perps:** Axiom routes perpetuals through Hyperliquid (already integrated directly via `hyperliquid`) rather than running an independent Solana perp engine.
- **Spot:** Axiom (`axiom.trade`) is a consumer trading terminal with no official public REST quote/swap developer API (`api.axiom.trade` is session/Cloudflare-gated; unofficial community wrappers require raw private keys or session scraping, violating non-custodial signing rules). Its spot routing executes against Solana AMMs (Raydium, Orca, Meteora, PumpSwap/pump.fun) which Pennysia already quotes directly on-chain.


## Execution Audit: Limit / TP / SL & New CLOB Venues (Verified 2026-12-17)

- **Pacifica (`pacifica`):**
  - Limit orders: `POST /api/v1/orders/create` (`type: "create_order"`, `tif: "GTC" | "IOC" | "ALO"`, optional `take_profit` & `stop_loss` objects with `stop_price` + `trigger_price_type: "mark_price"`).
  - Position TP/SL update: `POST /api/v1/positions/tpsl` (`type: "set_position_tpsl"`).
  - Cancel resting order: `POST /api/v1/orders/cancel` (`type: "cancel_order"`).
- **Bulk (`bulk`):** Verified against `Bulk-trade/bulk-keychain/crates/bulk-keychain/src/{sdk_compat,types}.rs`:
  - `TxAction::LimitOrder` (discriminant `1`, Legacy layout: `c, b, px(1e8), sz(1e8), tif(u32: GTC=0, IOC=1, ALO=2), r, i`).
  - `TxAction::Cancel` (discriminant `3`: `c, oid(32-byte hash)`).
- **GMTrade (`gmtrade`):** Verified against `gmsol-labs/gmx-solana/crates/programs/idls/gmsol_store.json`:
  - `OrderKind`: `LimitIncrease = 6`, `LimitDecrease = 7` (TP), `StopLossDecrease = 8` (SL), using `Option<u128> trigger_price` in `CreateOrderParams`.
- **Bullet (`bullet`):** Rollup `CallMessage` transactions signed with Ed25519 via `bullet-rust-sdk-wasm` + Bullet L2 deposit/onboarding; kept honest as quote + consolidated L2 venue (`PERPS_VENUE_ACTIONS.bullet = []`).
- **Imperial (`imperial`):** Trading endpoints (`POST /api/v1/mobile/orders`) require stateful mobile JWT authentication (`POST /mobile/connect` -> `/mobile/exchange`) and Imperial vault profiles; kept honest as quote + consolidated L2 venue (`PERPS_VENUE_ACTIONS.imperial = []`).
- **Velocity (`velocity`):** On-chain Drift-fork program (`vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P`) requiring `@velocity-exchange/sdk` subaccount initialization and Drift-layout oracle accounts; kept honest as quote + consolidated L2 venue (`PERPS_VENUE_ACTIONS.velocity = []`).
