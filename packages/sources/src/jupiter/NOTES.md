# Jupiter (Swap API v2, `/build`)

Facts we rely on, with the date and source. Re-check them when a live test fails or a vendor
page changes, and update this file in the same commit.

## Endpoint

- `GET https://api.jup.ag/swap/v2/build` is the one endpoint we call, for quotes and for builds
  (design 3.4: quote from the endpoint we execute). It needs a `taker`; a visitor without a
  wallet is quoted for a reviewed stand-in that holds the sell token (`../standins/`).
  Source: https://developers.jup.ag/docs/api-reference/swap/build.md (2026-12-11).
- Routing is Metis only; the page states "No swap fees are charged by Jupiter" on `/build`.
  We send no `platformFeeBps` and refuse a swap whose data carries a non-zero platform fee
  (`parse.ts`). Same source (2026-12-11).
- Parameters we send: `inputMint, outputMint, amount, taker, slippageBps` (ours, echoed back),
  `maxAccounts=36` (default 64), `wrapAndUnwrapSol=false` (default true; we wrap and unwrap
  around our guards), `destinationTokenAccount` = the taker's output ATA (the wSOL ATA when
  buying SOL). `transactionVersion` stays at its default `"0"`.
- Response fields read: `inputMint, outputMint, inAmount, outAmount, otherAmountThreshold`
  (the provider minimum), `swapMode` (must be `ExactIn`), `slippageBps`, `priceImpactPct`
  (Jupiter's own figure, shown, never used), `routePlan[] {percent, bps, swapInfo}`,
  `swapInstruction`, `addressesByLookupTableAddress`, `tipInstruction` (must be null),
  `transactionVersion` (must be 0). `computeBudgetInstructions` (a unit price only, no limit),
  `setupInstructions`, `cleanupInstruction` and `otherInstructions` are discarded: the
  composer writes its own (design 3.5).

## Swap program and the allowlist

- Program `JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4`. Its Anchor IDL is published on chain
  in account `C88XWfp26heEmDkmfSzeXP7Fd7GQJ2j9dDTUsyiZbUTa` (read 2026-12-11).
- `/build` returned `route_v2` = `sha256("global:route_v2")[0..8]` = `bb64facc31c4af14`
  (spike 2026-12-10; log name `RouteV2`). That is the only discriminator in `rules.ts`.
  Shared-accounts, exact-out, token-ledger and attestation routes are absent on purpose.
- `/build` sometimes returns `shared_accounts_route_v2` =
  `sha256("global:shared_accounts_route_v2")[0..8]` = `d19853937cfed8e9` instead (2026-12-11,
  review of the keyless live test: 1 of 16 direct SOL → USDC builds, on a Raydium CLMM +
  Deriverse route; no `/build` parameter turns shared accounts off, per the build page above).
  Its data has another layout (a leading route id). The parser answers it `no_route` with the
  reason `shared_accounts_route`, before the echo reads route_v2's fee fields, so a route we
  do not take is not reported as a malformed answer. The live test asks again once on it.
- `route_v2` accounts used by the parser: 0 user transfer authority (the taker, the only
  signer), 1 user source token account (our input ATA), 2 user destination token account,
  3 source mint, 4 destination mint, 7 destination token account (ours). Data after the
  discriminator: `in_amount u64, quoted_out_amount u64, slippage_bps u16, platform_fee_bps
  u16, positive_slippage_bps u16, route_plan vec` (`program.ts`).

## Limits

- Keyless 0.5 req/s (30/min); Free key 1 req/s (60/min); Developer 10, Launch 50, Pro 150.
  60-second sliding window per organisation; Swap, Price and Tokens share one bucket.
  Source: https://developers.jup.ag/docs/portal/rate-limits.md (2026-12-11).
- We pace keyless calls 2,000 ms apart and keyed calls 1,000 ms apart (`../pace.ts`). A call
  that would wait past the quote deadline is answered `paced`, never queued.
- `x-ratelimit-remaining`, `x-ratelimit-current` and `x-ratelimit-reset` (unix seconds when
  one slot frees) come on 200 and 429 only. After a 429 we back off to `Retry-After`, else to
  `x-ratelimit-reset`, capped at 60 s (`errors.ts`). Same source (2026-12-11).
- `maxAccounts` bounds the route's accounts, not message bytes. A three-hop route was 1,055
  bytes before our guards and tip (spike 2026-12-10); 36 is our bound until the live test
  confirms the guarded transaction fits 1,232 bytes for long routes (VERIFY).

## Errors

| Answer | Status |
|---|---|
| 400 with an `error` text ("No routes found", "Failed to get quotes") | `no_route` |
| 429 | `rate_limited` (back-off as above) |
| 401, 403, 5xx | `unavailable` |
| 408, 504, our 2.5 s timeout | `timeout` |
| 200 that fails the parser or the echo check | `invalid_response` (`zero_out` is `no_route`) |
| 200 whose swap is `shared_accounts_route_v2` | `no_route` (reason `shared_accounts_route`) |

## Pitfalls

- Jupiter's own setup reuses an existing wSOL ATA and its cleanup closes it, returning the
  whole wSOL balance as SOL in the same transaction (spike F10). We discard its setup and
  cleanup; delivery counting merges wSOL with SOL (solana lane).
- A stand-in's USDC ATA was found frozen (spike F11): stand-ins are screened for frozen
  accounts when the list is generated (`../standins/verify.ts`).
- `/swap/v2/order` answered 400 "Failed to get quotes" once for a taker (spike 2026-12-10); we
  never use `/order`.


## Spot Limit Orders (Trigger API v1, verified live 2026-12-17)

- Base URL: `https://api.jup.ag/trigger/v1` (probed live 2026-12-17: `/getTriggerOrders` 200 OK keyless; optional `x-api-key` header via `JUPITER_API_KEY`).
- Endpoints used:
  - `POST /createOrder` (`{ inputMint, outputMint, maker, payer, params: { makingAmount, takingAmount, expiredAt? }, computeUnitPrice: "auto" }`) → `{ order, transaction, requestId }`.
  - `POST /cancelOrder` (`{ maker, order, computeUnitPrice: "auto" }`) → `{ transaction, requestId }`.
  - `POST /execute` (`{ requestId, signedTransaction }`) → `{ signature, status }`.
  - `GET /getTriggerOrders?user=<wallet>&orderStatus=active` → `{ orders: [...] }`.
- Server inspects every returned transaction before handing it to the browser: confirms wallet is fee payer (`staticAccounts[0]`), blocks SPL Token / Token-2022 `Approve` / `ApproveChecked` / `SetAuthority` (Rule 8), stores exact message bytes + any co-signer pre-signature in a 120 s ticket, and re-serializes from verified signature + stored bytes on submit (Rule 4).
