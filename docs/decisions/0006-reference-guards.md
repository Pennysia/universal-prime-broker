# 0006: Reference guards (when a fill is not scored)

Date: 2026-12-11. Status: proposed; **the founder reviews the constants**.

## Context

Decision 0003 says how a fill is priced. It does not say when a reference is too weak to
support a number. Two keyless reports on 2026-12-11 printed numbers no reader should trust:

- **Wallet `Egef5b6F81y6scHYHiyn7t6NfGJMCAjg3nWHmRTKQp33`** traded a pump.fun token minutes
  after launch through PumpSwap. The reference pool (`HtCx9piv…`) held about $81 of reserves
  and the token's price fell about 30× within minutes. Nine rows were priced: vsMarket from
  +32% to −637%, bands from 47% to 220%. The arithmetic was right; the reference was not a
  market price.
- **Wallet `FHpcNSe6tb2n15bAdq4BkeYWGyZKFD7yLYrH92ng7wCT`** sent SOL→USDC arbitrage
  transactions. Each one "sold" 754,000 lamports (0.000754 SOL, about $0.04 at $58.81) and
  "got" 0.046 to 0.13 USDC, the bot's profit. With a band at its 10 bps floor, the report
  showed "improvements" of 2.7% to 192%.

## Decision

Four guards, each shown to the user as a reason instead of a number, and one rule (5) that
keeps a stable pair from reading as a thin pool. The constants live in
`packages/core/src/report-math.ts`, next to the other modelling constants.

1. **Minimum pool reserve.** A pool may be a reference only when GeckoTerminal reports its
   reserve and it is at least `MIN_REFERENCE_RESERVE_USD` = **$10,000**. An unknown reserve
   fails, pinned reviewed pools included. Selection moves on to the next pool; when no pool
   qualifies the row is `thin_pool` ("Pool too thin").
2. **Band cap.** A reference whose band is above `MAX_BAND_CENTI_BPS` = **100,000 centi-bps
   (10%)** gives no cost: the row is `volatile` ("Market moved too much"). The reference and
   its band stay on the row for the drawer.
3. **Dust.** A swap whose sell side is worth less than `DUST_USD` = **$1** at the reference is
   not scored: `dust` ("Too small to score"). The value is the market output at the reference
   times the bought token's USD price; without a USD price the guard cannot apply.
4. **Implausible gap.** When `|vsMarket|` is above `max(10 × band, 25%)` the transaction is not
   a plain swap at that price (arbitrage, a bundled transfer): `not_comparable` ("Not a plain
   swap"), never a cost or an improvement.
5. **Flat window in a deep pool.** Decision 0003 needs 2 distinct prices for a band, but a
   stable pair's candles are flat: one price. When the pool passed guard 1 and the candle
   window, already widened once, still holds a single price (the reference close) over at least
   `MIN_FLAT_POINTS` = **3** candles, the band is the method's floor (10 bps per candle leg),
   not null; the row is priced by the usual rules. Fewer candles, a pool not known to be deep, or
   a single price other than the close stay `thin_pool`. The prior-trade method keeps the
   2-price rule: it serves pools too quiet for candles, where a flat run is not evidence of a
   stable price. This rule acts where the band is computed (reference selection), not in the
   row builder. Why: a keyless report on 2026-12-11 (wallet
   `F1ZRd2UrzzNLuQYpCQFHg2aPFQUqJ9yXQznnHafEey7g`, ten USDC → FCNY swaps through Jupiter and
   Titan) printed every row as `thin_pool`, band null, with vsMarket between −0.001% and
   −0.041%: flat candles in a deep pool are evidence of a stable price, not of a thin pool.

The guards run in that order on every row, in core's one row builder, so a receipt and its
report row still agree. A thin reference (no band, design C3) cannot be volatile, but dust and
the 25% floor of guard 4 still apply before the row is `thin_pool`: a thin row shows its cost
only when it passes both. A guarded row keeps its reference but has no vsMarket, cost, lower
bound or class; it is counted under `unpriced.<reason>` and never in a total.

## Consequences

- Fresh launches and thin pools read "Pool too thin" instead of a cost; a wallet that only
  trades them gets a report with few or no priced rows. That is the honest answer.
- A genuine 30% loss on a pool with a 2% band exceeds `max(20%, 25%)` and reads "Not a plain
  swap" rather than a cost. Fills that bad on a pool deep enough to pass guard 1 are rare and
  usually are not plain swaps; the founder may raise the 25% floor if real users hit it.
- Changing a constant is a change to this decision. The report's Assumptions card and the
  row tooltips format them from core's constants, so the screen follows a change; the README
  does not list them.
