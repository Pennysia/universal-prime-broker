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

## Assumptions still to verify

- **Demo and paid `contract_addresses` limit** per `/simple/token_price` call. Docs
  (https://docs.coingecko.com/reference/simple-token-price, read 2026-12-11) say "Maximum of
  515 contract addresses per request" with no per-plan note, while keyless allows 1 (spike F1).
  We send 30 per call with a key; a plan error on a multi-address call falls back to one per
  call (`endpoints/simple-price.ts`).
- **Demo and Analyst live variants** need the key in the test process; the live gate
  (`@upb/testkit/live`) does not expose one yet, so they are not written.
- **`INDEX_LAG_MS` = 120 s** (newest trade was 51 s old on 2026-12-10).
- Error bodies: `error_code` is read at the top level and under `status`
  (https://docs.coingecko.com/docs/errors-and-rate-limits).
