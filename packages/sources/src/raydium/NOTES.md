# Raydium (Trade API, keyless)

Facts we rely on, with the date and source. Re-check them when a capture or a vendor page
changes, and update this file in the same commit.

## Access, fees and limits

- Host `https://transaction-v1.raydium.io`; keyless and free. Quote endpoints 120 requests/min
  per IP, build endpoints 60/min, 429 with `Retry-After` beyond that.
  Source: https://docs.raydium.io/sdk-api/trade-api.md (2026-12-11). No rate-limit headers
  were seen on a 200 (capture 2026-12-11).
- We pace both endpoints through one gate, 1,000 ms apart (`../pace.ts`). After a 429 we back
  off 10 s, or to `Retry-After` capped at 60 s.
- Pool fees are inside the quote (`routePlan[].feeAmount`, `feeRate`). A referrer takes 1 %
  and adds a token transfer (same source); we send none and refuse a non-zero
  `referrerAmount`.

## GET /compute/swap-base-in

- Query: `inputMint, outputMint, amount, slippageBps, txVersion=V0` (`txVersion` required).
- Envelope `{id, success, version: "V1", data}`. Fields read: `swapType` (`BaseIn`),
  `inputMint, outputMint, inputAmount` (echo), `outputAmount, otherAmountThreshold` (the
  provider minimum), `slippageBps` (ours), `actualInputAmount` (must equal `inputAmount`),
  `referrerAmount` ("0"), `priceImpactPct` (Raydium's own percent, shown, never used),
  `routePlan[] {poolId, inputMint, outputMint, ...}` (capture 2026-12-11).
- Logical errors are HTTP 200 with `success: false` and a `msg` code. `ROUTE_NOT_FOUND` was
  captured on 2026-12-11 (→ `no_route`); any other code is `invalid_response`. The docs name
  only prose errors and two `REQ_*` examples
  (https://docs.raydium.io/api-reference/route-api-v2-endpoints/compute/compute-swap-quote-base-input.md,
  2026-12-11).
- The quote is "stable for about 30 seconds"; an older `swapResponse` returns "Quote expired"
  (trade-api.md, 2026-12-11). Offers live 10 s in our cache, so build reuses the kept compute.
- Only one-hop routes are taken. A second hop passes through the taker's own account for the
  middle mint (the SDK's `swapBaseInAutoAccount`), a wallet-owned writable token account
  outside our guards that the policy refuses and the composer does not open.

## POST /transaction/swap-base-in

- Body: `{computeUnitPriceMicroLamports: "1000", swapResponse: <the whole compute envelope>,
  txVersion: "V0", wallet, wrapSol: <sell === WSOL>, unwrapSol: false, [inputAccount], outputAccount}`.
  Verified live 2026-12-14: when selling native SOL from a wallet with no existing wSOL ATA,
  `wrapSol: false` fails with `REQ_OWNER_ACCOUNT_ERROR`; `wrapSol: true` (omitting `inputAccount`)
  succeeds and emits router tag 5 (`wrap_sol`, 9 bytes) + tag 0 (`swap_base_in`) + tag 6
  (`close_wsol`, 1 byte). Our decomposer discards tags 5 and 6 along with compute-budget
  instructions and keeps only the verified `swap_base_in` instruction; our composer wraps and
  unwraps SOL around Lighthouse guards.
- Answer `{id, version, success, data: [{transaction: base64}]}`: `data` is an array, and
  "Multiple transactions may be returned if the swap requires setup" (trade-api.md,
  2026-12-11). More than one is refused (`unavailable`).
- Captured SOL → USDC (2026-12-11, 682 bytes, v0, one signer, one lookup table
  `2immgwYNHBbyVQKVGCEkgWpi53bLwWNRMB5G2nbgYV17` owned by the lookup-table program): two
  compute-budget instructions (limit 73,770, price) and one router swap, no setup with both
  accounts passed and SOL wrapping off.

## Router program and the allowlist

- Program `routeUGWgWzqBWFcrCfv8tritsqukccJPu3q5GPP3xS` (raydium-sdk-V2
  `src/common/programId.ts` `Router`, read 2026-12-11). It is a native program; no IDL is
  published.
- `swap base in` is tag 0 (`insId` 0 in the SDK's `swapBaseInAutoAccount`,
  `src/raydium/tradeV2/instrument.ts`, read 2026-12-11; GPL-3.0, read for the layout only).
  Data: tag u8, `amountIn` u64, `amountOut` u64 (the minimum), then one u128 price limit per
  CLMM hop. The capture was 17 bytes (no price limit) on a CLMM pool, so 17 or 33 bytes are
  accepted. Tags 4 and 5 (two-step route1/route2) and every other tag stay off `rules.ts`.
- Accounts: 0 Token, 1 Token-2022, 2 Associated Token, 3 System, 4 wallet (the only signer),
  5 input account, 6 output account, then per hop: pool program, hop output (the output
  account on the last hop), in mint, out mint, pool accounts. The capture's pool program was
  Raydium CLMM.
- Raydium's compute-unit limit is its own estimate; `cuHint` stays null and the composer sets
  the limit.

## Live check

- 2026-12-11: the keyless live test (`../providers.live.test.ts`) quoted 0.1 SOL → USDC and
  built the swap parts for a stand-in, resolving the transaction's lookup table from the
  public RPC (`getMultipleAccounts`, the one chain read that test allows). Before that the
  test's RPC refused every call, so Raydium's build always ended `unavailable`
  (`lookup_table_read`) and was never checked live.

## Not verified

- Token-2022 output, SOL output (`unwrapSol: false` with our wSOL ATA) and a pool whose
  router data carries the u128 price limit were not captured.
