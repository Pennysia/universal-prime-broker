# Raptor (Solana Tracker, hosted, keyless)

Facts we rely on, with the date and source. Re-check them when a live test fails or a vendor
page changes, and update this file in the same commit.

## Access, fees and limits

- Hosted at `https://raptor.solanatracker.io`; "currently free, with no API key or sign-up".
  The hosted API is a shared service and publishes no request limit.
  Source: https://docs.solanatracker.io/raptor/overview.md (2026-12-11).
- No Raptor service fee is listed. Integrators may add a platform fee (`feeAccount`,
  `feeBps`); we send none and refuse any non-zero `platformFee` or a fee wallet in the swap.
  Same source (2026-12-11).
- We pace calls 500 ms apart (2 req/s, our own ceiling, `../pace.ts`) and back off 10 s after a
  429 (or `Retry-After`, capped at 60 s so one answer cannot take Raptor out for days).

## GET /quote

- Query: `inputMint, outputMint, amount, slippageBps` (ours), `jitRouting=false`, `maxHops=2`.
  A JIT swap must be the last top-level instruction, after which our guard could not run, so
  JIT is always off. Two hops keep the route small enough for our guards (VERIFY in the live
  test that two-hop routes fit 1,232 bytes guarded).
- Fields read: `inputMint, outputMint, amountIn` (echo), `amountOut, minAmountOut` (raw
  strings), `slippageBps` (must be ours), `priceImpact` (Raptor's own percent, shown, never
  used), `routePlan[] {programId, dex, percent, ...}`, `platformFee`.
- There is **no `quoteId`**; `tokenTransfers` and `jitRouting` are absent, not null (spike
  F14, 2026-12-10). Absent means none; present and non-empty is refused.
- No route: 422 JSON, e.g. "Failed to get quote: No multi-hop route found" → `no_route`.

## POST /swap-instructions

- Body: `{userPublicKey, quoteResponse (unchanged), jitRouting: "false", wrapUnwrapSol: false,
  txVersion: "V0"}`.
  We keep the whole quote response server-side and send it back as received.
  Source: https://docs.solanatracker.io/raptor/http/build-swap-instructions.md (2026-12-11).
- Response: `computeBudgetInstructions` (limit, price and a RequestHeapFrame; all discarded),
  `setupInstructions` and `cleanupInstruction` (discarded), `tokenLedgerInstruction` (must be
  null), `swapInstruction`, `tipInstruction` (must be absent), `addressLookupTableAddresses`,
  `topLevelOnly` (`true` = JIT, refused), and `quoteResponse` when Raptor re-plans: "Use its
  amounts when present". A re-planned quote passes the same checks as the original.
- Raptor takes no destination parameter: the swap must already spend from the taker's input
  ATA and deliver to the taker's output ATA (wSOL ATA for SOL, since `wrapUnwrapSol` is
  false). With `wrapUnwrapSol: true` and SOL out, the swap unwraps inside itself and closes
  the wSOL account, which would break the output guard.
- Errors (same source, 2026-12-11): 400 invalid parameter; 422 no route (JSON), a bad body
  field (plain text) or "Quote expired, modified or unavailable on this API instance" (plain
  text); 500 "Failed to build swap: Execution plan expired" (JSON). A gone quote (422 plain
  text or 500 expired) is re-quoted once at build; the fresh quote is held to the reviewed
  floor by the orders lane.

## Swap program and the allowlist

- Program `RaptorD5ojtsqDDtJeRsunPLg6GvLYNnwKJWxYE4m87` (overview page, 2026-12-11). Its Anchor
  IDL `raptor_v1` is published on chain in account
  `BCFHzqBw2QhHv9cBJx8akV4xsrKbzyXqVKfDFSt5PCkV` (read 2026-12-11).
- `/swap-instructions` returned `swap` = `sha256("global:swap")[0..8]` = `f8c69e91e17587c8`
  (spike 2026-12-10), the only discriminator in `rules.ts`. `jit_swap` (`15f376681a9f75e1`)
  is absent on purpose.
- `swap` accounts used by the parser: 0 payer (the taker, the only signer), 1 source token
  account, 2 destination token account, 3 source mint, 4 destination mint, 5 fee wallet
  (optional; an absent optional account is the program id, and it must be absent).
- Its suggested compute unit price was far above Jupiter's (spike 2026-12-10); the composer
  sets its own.
