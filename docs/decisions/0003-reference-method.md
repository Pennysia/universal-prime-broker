# 0003: How a fill is priced (reference method, band, finality, ages)

Date: 2026-12-11. Status: proposed; **the founder reviews before the demo**.

## Context

The report compares each swap's landed output with the market at that moment. CoinGecko has no
endpoint for "the price at this second", so the reference is built from GeckoTerminal pool
candles, and every modelling choice behind it must be visible and fixed in one place
(`core/report-math.ts`, `MAX_AGE_MS`, `INDEX_LAG_MS`).

## Decision

1. **Method order.** `pair_1s`/`pair_1m`: one pool holding both mints, `currency=token`,
   `token=<sell mint>`, giving buy per sell directly (one age, one band). Then `usd_1s`/`usd_1m`:
   two pools, `currency=usd`, one per mint, the ratio of the two; their bands add. Then
   `prior_trade`: the last trade in the pool from an earlier slot, never the wallet's own.
   One-second candles only on a paid plan; otherwise minute candles.
2. **Candles.** Timestamps are period starts (checked on 2026-12-10, `docs/spikes/`). Use only
   candles that closed before the fill (`start + interval ≤ blockTime`), so the fill's own trade
   is never inside its reference. The reference is the close of the last one;
   `ageUpperS = blockTime − start(last)`, shown as "≤ N s". Every response must name the
   requested mint as its base token, or it is refused.
3. **Finality.** A candle counts only `INDEX_LAG_MS = 120 s` after it ended; before that the row
   is `pending` (the receipt shows "pending" and fills in). The day-one spike saw about 50 s of
   lag on GeckoTerminal trades; 120 s leaves margin. Non-final candles are never cached.
4. **Band.** Over the closed final candles in `[blockTime − W, blockTime]` (W = 10 s for 1-second
   candles, 180 s for minute candles): half of `(max high − min low) / close`, never below a
   floor of **10 bps for candles** and **50 bps for prior trade**. At least 2 distinct prices are
   needed; otherwise widen W once (×3), then try the next method, then mark the row
   `thin_pool` (shown with its cost, excluded from totals and from "within noise"). A candle's
   open is the previous close, so only high and low count. A band is never 0.
5. **Classes.** Cost when `vsMarket > band`, improvement when `< −band`, noise otherwise. The
   worst row is chosen by its lower bound (`vsMarket − band`).
6. **Maximum ages** (`MAX_AGE_MS`): Shop gate 60 s, Shop display 5 min, fee conversion 10 min,
   report 1-second 30 s, report minute 180 s, prior trade 10 min. Older → next pool or method
   → `stale`.
7. **Own trades.** If the wallet's own swap on the same mint falls inside the window, step the
   reference back to before it (within the maximum age); otherwise flag `own_trade_in_window`
   and widen the window to include its move.
8. **Dollar value.** Used only for a row's dollar figures (cost, band, fees) and the dust guard
   of decision 0006, never in the reference or the class. For every method, the bought token's
   own USD candle comes first: the pair pool for `pair_*`, the buy leg for `usd_*`, and for
   `prior_trade` the first of the buy mint's deep pools (decision 0006) that has one, trying
   at most three: first the pools that pair it with another reviewed token, then the buy
   leg's usual candidates. When it has no usable candle, the value is derived from the sold
   token's: its USD candle (`currency=usd`, closed before the fill, final, within the maximum
   age) from the first of its deep pools that has one, in the same order and limit. GeckoTerminal's listing can lead with pools whose reported reserve is
   inflated and that rarely trade (2026-12-11: the first ten listed for USDC, billions in
   reported reserve, no trades in 5 minutes; SOL/USDC was eleventh). The candle is divided by
   the fill's reference price (buy per sell). The derived value's source says so ("derived
   from the sold token") and its `observedAt` is the older of the two parts. Neither side
   known: `null`, and the row has no dollar cost. GeckoTerminal's trade USD fields are never
   used (H4). Added 2026-12-11: long-tail buys priced by prior trade had a percentage but no
   dollar figure, so the summary's execution cost was empty while the rows said "cost".

## Consequences

- On deep pools the band can exceed the real cost, so many rows read "noise"; that is honest,
  and the demo wallet is chosen from real reports with long-tail swaps.
- The floors, W, the lag and the ages are modelling constants listed in the README's
  Assumptions table. Changing one is a change to this decision.
