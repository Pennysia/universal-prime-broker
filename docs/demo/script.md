# Demo script (3 minutes)

Every figure said or shown comes from the run being recorded. Figures are written below as
named slots in braces (`{net cost}`); fill each one from that run's screen, never from this
file or an earlier draft. A slot that has no real value yet stays a slot.

## Before recording

| Item | Value |
|---|---|
| Demo wallet (approved by the founder) | `{demo wallet}` |
| Order wallet and the swap made through us | `{order wallet}`, signature `{order signature}` |
| CoinGecko plan for the recording | `{plan badge}` |
| Build | `main` at `{commit}`, started with `pnpm dev` |

1. Run the demo wallet's report once off camera: the report must be done, with at least one row
   classed **cost** and the worst row priced by a candle method.
2. Make the order a few minutes before recording, so its receipt is priced (candles are final
   2 minutes after they end).
3. Browser at 1440 × 900, one tab, no bookmarks bar, wallet extension unlocked.

## Script

| Time | Screen | Do | Say |
|---|---|---|---|
| 0:00-0:10 | Title | | "On Solana, the price you see is not the price you get. Here is the difference, measured." |
| 0:10-0:30 | Trade | Choose SOL → JUP, type 1, wait for the offers. | "One order, quoted by {provider count} aggregators at the same moment. Ranked by what reaches the wallet after every fee." |
| 0:30-0:40 | Trade | Point at **vs market** and its age. Expand the top row. | "Each offer against CoinGecko's price for the two mints: {top offer vs market}, price {price age} old. Gross, fees, guaranteed minimum." |
| 0:40-0:50 | Trade | Connect the wallet from the picker, press **Swap**. The checks list fills; the wallet asks to sign. | "We build the transaction, check every instruction, guard the minimum on chain and simulate it. The wallet only signs." |
| 0:50-1:10 | Receipt | Open the earlier order's receipt. | "Market at quote, quoted, minimum, simulated, landed: {landed} {buy symbol}, fees on their own line." |
| 1:10-1:30 | Report | Paste the demo wallet, start. Rows appear as they are priced. | "Any wallet. Each swap read from the chain and priced against pool candles that closed before it landed." |
| 1:30-1:50 | Report | Point at the cards. | "Execution cost {execution cost}, improvement {improvement}, within noise {noise}. Fees apart: {fees} for {fee rows} of {rows} swaps." |
| 1:50-2:20 | Fill drawer | Open the worst row. Hover the reference. | "The worst fill by its lower bound: {worst vs market}. Method {method}, pool {pool}, age at most {age}, band {band}. Every number has its source." |
| 2:20-2:45 | README | Show Run it. | "pnpm install, copy the env file, pnpm dev. One optional key. Keyless works: minute candles, wider band." |
| 2:45-3:00 | Close | | "Every number has a source, an age and a band. Built on CoinGecko data and Solana." |

## After recording

Write each slot's value and where it was read (screen and time in the video) below, so the
figures can be checked against the recording.

| Slot | Value | Read from |
|---|---|---|
