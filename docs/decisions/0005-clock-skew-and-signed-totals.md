# 0005: Future-dated sources and signed report totals

Date: 2026-12-11. Status: accepted.

## Context

Two modelling choices came up while writing the core math (`packages/core`). Both change what a
number on screen means, so they are recorded here.

## Decision

1. **A source time in the future is usable only within 30 s.** `usable()` in
   `core/observed.ts` accepts an observed value whose age is between `−MAX_FUTURE_SKEW_MS`
   (30 s) and its consumer's maximum age. Without the lower bound, a source with a fast clock
   would stamp values "from the future" that count as fresh forever.
2. **Report dollar totals are signed like each row's cost: positive is worse for the user.**
   In `core/summary.ts`, an improvement total is negative, and
   `net = cost + improvement + noise`. Every total is `null` when no row contributes to it,
   never 0.

## Consequences

- A source whose clock runs more than 30 s ahead is treated as unusable until it is fixed, and
  its values are shown as stale, not as fresh.
- The summary cards show signs as they are: a negative total means the wallet did better than
  the market reference.
