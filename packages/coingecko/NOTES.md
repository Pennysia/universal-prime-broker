# CoinGecko and GeckoTerminal: facts this package relies on

Shapes and behaviour only; no CoinGecko or GeckoTerminal values are recorded (ADR 0004).
Day-one facts are in `docs/spikes/2026-12-10.md` (F1-F6); this file adds what the code and
its live tests found, and how a fill is priced (the methodology, below).

## How a fill is priced (methodology, 2026-12-11)

Decision: `docs/decisions/0003-reference-method.md`. Code: `reference/` (one `priceFill` for
the report and the receipt). Constants live in `@upb/core/model/observed` (`MAX_AGE_MS`,
`INDEX_LAG_MS`) and `@upb/core/report-math` (band floors, W, widen factor), except the
prior-trade window, which is in `reference/prior-trade.ts` until core has a row for it.

**Methods, in order, per plan** (`plan.ts`):

| Plan | Methods |
|---|---|
| Keyless, Demo | `pair_1m` → `usd_1m` → `prior_trade` (latest 300 pool trades of 24 h) |
| Analyst | `pair_1s` → `usd_1s` → `pair_1m` → `usd_1m` → `prior_trade` (trades by range) |

A reference with a band wins at once; a thin one (band null, `thin_pool`) is kept while later
methods are tried. Each row records the method that priced it, so a row that fell back from
seconds to minutes says `pair_1m`. Budget and plan errors stop a row at once (never a
different pool); a plan error on second candles moves the row, the job and, for an hour, the
client's served plan to minute candles (meta then shows "Analyst · minute candles").

**Candles** (`pair_*`, `usd_*`): stamps are period starts (spike F3); only candles closed
before the fill count (`start + interval ≤ blockTime`); the reference is the last one's close,
its age "≤ blockTime − start". `pair_*`: one pool with both mints, `currency=token`,
`token=<sell>` (buy per sell). `usd_*`: two pools, `currency=usd`, the ratio of the legs, the
older age, bands added. A response that does not name the requested mint as `meta.base` is
refused (C1).

**Prior trade** (`prior_trade`, `reference/prior-trade.ts`): the last trade, in a pool holding
both mints, from an earlier slot than the fill (`block_number < slot`; `block_number` is the
slot, measured below), so a same-slot sandwich leg is never the reference. Dropped: trades sent
by the wallet, trades whose hash is one of the wallet's swaps, trades flagged anomalous, and
trades GeckoTerminal leaves out by default (`include_anomalous=false`). If the wallet's own
swap on one of the fill's mints lies in the window at or before that trade, the reference steps
back to a trade before it (within the maximum age), else the row is flagged
`own_trade_in_window` and the band window starts W before that swap, so the band includes its
move (as the candle path does). Keyless and Demo read the latest 300 trades of 24 h and use them only if
the oldest is before the fill (the list is contiguous from the newest); Analyst reads
`/trades/range` from a minute before the 10-minute limit to the minute after the fill, and
uses nothing from a range that names a next page. Price = the trade's buy amount over its sell
amount (decimal strings, parsed exactly). The dollar value of the cost comes from a minute USD
candle of the buy mint's first candidate pool; none usable means no dollar cost, never a guess.

**Band, floors and windows:**

| Method | Window W (widened once ×3 if under 2 distinct prices) | Floor |
|---|---|---|
| 1-second candles | 10 s | 10 bps |
| minute candles | 180 s | 10 bps |
| prior trade | 200 s (600 s widened, the maximum age) | 50 bps |

Half of (max − min) over the reference, rounded up, never below the floor; still under 2
distinct prices after widening → band null → `thin_pool` (cost shown, outside totals).

**Maximum ages** (`MAX_AGE_MS`, older → next pool or method → `stale`): 1-second candles 30 s,
minute candles 180 s, prior trade 10 min. Prior-trade ages are shown as `blockTime − trade
time + 1 s` (both stamps are whole seconds).

**Finality:** a candle or trade counts only `INDEX_LAG_MS` (120 s) after it ended; before that
the row is `pending` with its retry time, and the report re-prices it when viewed. Non-final
candle ranges are never cached; trade answers are kept 60 s and judged final per fill.

**Discovery (Analyst, optional):** `/wallets/{wallet}/trades` (from/to, 300 per page, up to 4
pages, `include_anomalous=true`) keeps only tx hash, pools, time and the anomaly flag
(`endpoints/wallet-trades.ts`, the one file allowed to name the USD price fields, which it
never reads). Trades are merged by tx hash. When the RPC signature scan hits its cap, listed
swaps it missed are read from RPC (up to the swap limit); every amount still comes from the
chain. A listed transaction that is not a swap of the wallet counts as a skip (or missing), like
the scan's; one dated outside the window on chain is not counted. A listed anomalous transaction flags its row `anomalous`.

**Sources** (read 2026-12-11): pool OHLCV
https://docs.coingecko.com/reference/pool-ohlcv-contract-address; pool trades
https://docs.coingecko.com/reference/pool-trades-contract-address (latest 300 of 24 h without
Analyst parameters; `include_anomalous` default false); trades by range
https://docs.coingecko.com/reference/pool-trades-contract-address-range (from/to required,
inclusive, ≤ 30 days, ISO `YYYY-MM-DDTHH:MM` or UNIX, `per_page` ≤ 300, cursor); wallet
trades https://docs.coingecko.com/reference/wallet-trades (Analyst+, from/to ≤ 30 days, 17
fields per trade, cursor).

## Live runs, 2026-12-11 (keyless, `coingecko.live.test.ts`, two runs)

| Fact | Result |
|---|---|
| `/simple/token_price/solana` with `include_last_updated_at=true`, one address | answered; `usd` and `last_updated_at` (seconds) present; age well under 30 min |
| `/networks/solana/tokens/{SOL}/pools?page=1` | answered; a SOL/USDC pool found by `relationships.base_token/quote_token` ids (`solana_<mint>`) |
| `/pools/{SOL/USDC}/ohlcv/minute?currency=usd&token=USDC` | `meta.base` = USDC; last close within 1 % of $1 |
| `/pools/{SOL/USDC}/ohlcv/minute?currency=token&token=SOL` | `meta.base` = SOL, `meta.quote` = USDC; stamps aligned to 60 s; newest stamp in the past and under 3 min old (the open minute, a period start); close within 2 % of CoinGecko's SOL price |
| `/simple/networks/solana/token_price/{SOL,USDC}` | **not verified live**: both runs got `429` on a later GeckoTerminal call (run 1: 5th call, run 2: 4th, within ~3 s, about 40 s after run 1). The test now asks it first. Spike F6 (2026-12-10) already found no time field. |

Keyless GeckoTerminal rate-limits within seconds of a burst; the keyless budget (4/min per
host) and the 60 s pause on a 429 with `Retry-After: 0` (spike F2) are set for that.

## Index lag (`index-lag.live.test.ts`, keyless, two runs on 2026-12-11)

`INDEX_LAG_MS` = 120 s (`@upb/core/model/observed`): a candle or trade counts only that long
after it ended. Measured as the age, at fetch, of the newest trade GeckoTerminal serves for a
deep SOL/USDC pool (it trades every few seconds, so that age is the indexing lag).

| Date | Fact | Result |
|---|---|---|
| 2026-12-10 | newest trade age, `/pools/{SOL/USDC}/trades` (spike) | 51 s |
| 2026-12-11, run 1 | newest trade age on the top SOL/USDC pool found at run time | under 120 s (passed) |
| 2026-12-11, run 1 | public RPC `getSlot` − newest trade's `block_number` | in [0, 1,500): `block_number` is the slot (a block height is tens of millions lower) |
| 2026-12-11, run 1 | the minute candle holding the newest trade is served | **not verified**: 429 on the third GeckoTerminal call |
| 2026-12-11, run 2 | the same on the reviewed SOL `referencePool` (pinned, no pools call) | its newest trade was 873 s old, 146 trades in 24 h: that pool is too quiet to measure the lag; the slot gap (4,055) again fits a slot number |

The 120 s margin stands: every deep-pool measurement so far is well under it. The test now
always finds the pool at run time. Run-to-run numbers are annotated by the test, not stored.

## Assumptions still to verify

- **Demo and paid `contract_addresses` limit** per `/simple/token_price` call. Docs
  (https://docs.coingecko.com/reference/simple-token-price, read 2026-12-11) say "Maximum of
  515 contract addresses per request" with no per-plan note, while keyless allows 1 (spike F1).
  We send 30 per call with a key; a plan error on a multi-address call falls back to one per
  call (`endpoints/simple-price.ts`).
- **1-second history depth on Analyst**: `second-history.live.test.ts` asks 1, 7 and 30 days
  back (keyed by `COINGECKO_API_KEY`); not run yet (no Analyst key claimed).
- **`/trades/range` and `/wallets/{wallet}/trades` live shape**: built from the docs only (no
  key). Assumed: ISO minutes are UTC; a range page is newest-first or not, it does not matter
  (a range with a next page is never used); a multi-hop swap lists one trade per pool.
- **Candle availability after a trade**: the third check of `index-lag.live.test.ts` met a
  429 and has not passed yet.
- **A long-tail report end to end** (`report-longtail.live.test.ts` in the server): both runs
  on 2026-12-11 stopped while finding a subject in GeckoTerminal's new pools (keyless 429s
  to this IP); it now picks pools at least 30 minutes old and says what each step saw.
- **Prior-trade window W** (200 s, widened to 600 s) is a modelling constant like the candle
  windows; ADR 0003 lists only the candle ones, so the founder's review should cover it.
- Error bodies: `error_code` is read at the top level and under `status`
  (https://docs.coingecko.com/docs/errors-and-rate-limits).

## Analyst Pro screener & deep token intelligence (verified 2026-12-14)

- **Pools Megafilter** (`GET /onchain/pools/megafilter`, Analyst+): supports `sort` including
  `m5_trending`, `h1_trending`, `h6_trending`, `h24_trending`; `checks` including `good_gt_score`,
  `on_coingecko`, `has_social` (`no_honeypot` is not supported on Solana); and
  `quote_token_addresses` (comma-separated mints). Source: https://docs.coingecko.com/reference/pools-megafilter
- **Top Token Traders** (`GET /onchain/networks/solana/tokens/{mint}/top_traders`, Analyst+):
  returns `data.attributes.traders[]` with `address`, `label`, `realized_pnl_usd`,
  `unrealized_pnl_usd`, `average_buy_price_usd`, `average_sell_price_usd`, `total_buy_usd`,
  `total_sell_usd`, `total_buy_count`, `total_sell_count`, `explorer_url`. Cached 15 min in memory;
  only loaded on explicit user inspection (`?deep=1`). Source: https://docs.coingecko.com/reference/top-token-traders-token-address
- **Historical Token Holders Chart** (`GET /onchain/networks/solana/tokens/{mint}/holders_chart?days=7`,
  Analyst+): returns `data.attributes.token_holders_list` as `[isoTimestamp, count]` pairs.
  Cached 30 min in memory; only loaded on explicit user inspection (`?deep=1`). Source:
  https://docs.coingecko.com/reference/token-holders-chart-token-address

## SDK expansion & WebSocket streaming (verified 2026-12-15)

- **`GET /key`** (Analyst+): returns `plan`, `rate_limit_request_per_minute`, `monthly_call_credit`,
  `current_total_monthly_calls`, `current_remaining_monthly_calls`. Parsed in `resolve.ts` and
  exposed in-memory via `keyInfo()` (evicted after 24 h). Source: https://docs.coingecko.com/reference/api-usage
- **`GET /coins/{id}` deprecations**: `community_data` and `developer_data` were removed by
  CoinGecko (2026-08-28). `endpoints/coin-profile.ts` no longer sends those query flags and
  returns `null` fields in the existing `community` object.
- **OHLCV volume (`endpoints/ohlcv.ts`)**: index `[5]` of `ohlcv_list` rows is retained as
  `volume: number | null` on `Candle` (`null` when absent or non-finite).
- **New Pools (`endpoints/new-pools.ts`)**: `GET [onchain]/networks/solana/new_pools?include=base_token,dex`
  routed via the budgeted client across Pro, Demo, and keyless GeckoTerminal (TTL 60 s).
- **Liquidity Events (`endpoints/liquidity-events.ts`)**: `GET [onchain]/networks/solana/pools/{pool}/liquidity_events`
  (Analyst+, TTL 2 m). Source: https://docs.coingecko.com/reference/pool-liquidity-events-contract-address
- **Token OHLCV & Trades (`endpoints/token-market.ts`)**: `GET [onchain]/networks/solana/tokens/{mint}/ohlcv/{tf}`
  and `GET [onchain]/networks/solana/tokens/{mint}/trades` (Analyst+, TTL 60 s).
- **Coin Tickers (`endpoints/tickers.ts`)**: `GET /coins/{id}/tickers?include_exchange_logo=true&depth=true`
  (Demo+, TTL 3 m; ignores deprecated `trust_score`; keeps `bid_ask_spread_percentage`,
  `cost_to_move_up_usd`, `cost_to_move_down_usd`, `converted_last.usd`, `converted_volume.usd`).
- **Wallet Intel (`endpoints/wallet-intel.ts`)**: `GET [onchain]/wallets/{addr}/pnl`,
  `GET [onchain]/wallets/{addr}/balances`, `GET [onchain]/networks/solana/wallets/{addr}/transfers`
  (Analyst+, TTL 2 m). Token quantities remain validated decimal strings.
- **Macro & Insights (`endpoints/macro-insights.ts`)**: `GET /insights` (TTL 15 m),
  `GET /global/fear_and_greed_chart` (TTL 1 h), `GET /global/market_cap_chart` (TTL 1 h) (Analyst+).
- **WebSocket (`src/ws.ts`, `src/ws-parse.ts`)**: `wss://stream.coingecko.com/v1` via Node 22
  native `WebSocket` with `x-cg-pro-api-key` header (server-side only). ActionCable subscribe +
  channel actions for `C1` (`CGSimplePrice`), `G1` (`OnchainSimpleTokenPrice`), `G2` (`OnchainTrade`),
  `G4` (`OnchainNewToken`). 10 s ping / 20 s pong watchdog, exponential backoff reconnect,
  ref-counted subscriptions, fail-closed `disabled` state on keyless/demo.
- **Coins Megafilter (`endpoints/coins-megafilter.ts`, verified 2026-12-16)**: `GET /coins/megafilter`
  (Analyst+) requires `vs_currency=usd`, uses `volume_usd_min` (not `volume_24h_usd_min`),
  pairs `price_change_percentage_min` with `price_change_percentage_duration=24h`, accepts
  `price_change_percentage=1h,24h,7d` for multi-window response fields, and returns up to 20 coins
  per page (no `per_page` parameter). Source: https://docs.coingecko.com/reference/coins-megafilter
