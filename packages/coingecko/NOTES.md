# CoinGecko and GeckoTerminal: facts this package relies on

Shapes and behaviour only; no CoinGecko or GeckoTerminal values are recorded (ADR 0004).
Day-one facts are in `docs/spikes/2026-12-10.md` (F1-F6); this file adds what the code and
its live tests found.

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
- **Demo and Analyst live variants** need the key in the test process; the live gate
  (`@upb/testkit/live`) does not expose one yet, so they are not written.
- Error bodies: `error_code` is read at the top level and under `status`
  (https://docs.coingecko.com/docs/errors-and-rate-limits).
