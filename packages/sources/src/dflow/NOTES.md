# DFlow Trading API (`dflow`)

Facts we rely on, each verified on **2026-12-11** against official DFlow documentation
(`https://pond.dflow.net`), the Trading API OpenAPI 3.1 specification, an unauthenticated
production API call, or read-only Solana mainnet RPC inspection. Re-check them when a live
test fails or a vendor page changes, and update this file in the same commit.

## Endpoints and authentication

- **Production base URL:** `https://quote-api.dflow.net` (OpenAPI 3.1 `servers`;
  https://pond.dflow.net/get-started/endpoints.md, https://pond.dflow.net/resources/trading-api/openapi.json,
  2026-12-11).
  - `GET https://quote-api.dflow.net/quote` — prices an imperative swap and returns the
    `QuoteResponse` (amounts, `slippageBps`, `routePlan`, `priceImpactPct`). Takes no wallet
    address (`needsWallet: false`).
  - `POST https://quote-api.dflow.net/swap-instructions` — takes `{ userPublicKey, quoteResponse, ... }`
    and returns composable Solana instructions (`computeBudgetInstructions`, `setupInstructions`,
    `swapInstruction`, `cleanupInstructions`, `otherInstructions`) and `addressLookupTableAddresses`.
  - Note: DFlow recommends `GET /order` (which bundles a prebuilt transaction) for new standalone
    integrations, while keeping `GET /quote` and `POST /swap-instructions` available for
    composable instruction builders (`https://pond.dflow.net/resources/trading-api/imperative/quote.md`,
    `https://pond.dflow.net/resources/trading-api/imperative/swap-instructions.md`, 2026-12-11).
    We use `GET /quote` + `POST /swap-instructions` because our composer builds the v0 message
    and brackets the single swap instruction with Lighthouse min-out and max-in guards.
- **Developer endpoint (`DFLOW_API_KEY=dev` opt-in for local dev/testing only):**
  `https://dev-quote-api.dflow.net` is keyless and rate-limited (verified live 2026-12-14:
  `GET https://dev-quote-api.dflow.net/quote` returned HTTP 200). Setting `DFLOW_API_KEY=dev`
  routes to this host without sending `x-api-key` and paces at 1.5 s; any real key uses the
  production host `https://quote-api.dflow.net` with `x-api-key`.
  (`https://pond.dflow.net/get-started/endpoints.md`, 2026-12-11 / 2026-12-14).
- **Auth:** required HTTP header `x-api-key` on every production request (`DFLOW_API_KEY`;
  https://pond.dflow.net/get-started/api-key.md, https://pond.dflow.net/resources/recipes/api-keys.md,
  2026-12-11).
- **Unauthenticated response** (live keyless check 2026-12-11, `GET https://quote-api.dflow.net/quote?...`
  without `x-api-key`): HTTP `403 Forbidden` with `content-length: 0` (empty body).

## Request fields we send

### `GET /quote`
Source: `https://pond.dflow.net/resources/trading-api/imperative/quote.md` and `openapi.json` (2026-12-11).

- `inputMint` (required, base58): `request.sell` (wSOL mint `So11111111111111111111111111111111111111112`
  for SOL).
- `outputMint` (required, base58): `request.buy`.
- `amount` (required, atomic integer string): `request.amount.toString()`.
- `slippageBps` (optional, u16 or `"auto"`): always set to `String(request.slippageBps)` so
  DFlow applies our exact slippage and never auto-widens it.
- `transactionVersion`: `"v0"` (default is `"v0"`; explicitly set to match our v0 composer so
  v1-only routes are never quoted).
- **Omitted on purpose:** `platformFeeBps`, `platformFeeMode`, `sponsoredSwap`, `sponsorExec`,
  `destinationSwap`, `forJitoBundle`, `onlyJitRoutes`, `maxRouteLength` (setting `maxRouteLength`
  can trigger `invalid_max_route_length_for_jit_route` on JIT routes), `priceImpactTolerancePct`,
  `skipPumpfunCashbackClaim`.

### `POST /swap-instructions`
Source: `https://pond.dflow.net/resources/trading-api/imperative/swap-instructions.md` and
`openapi.json` (`SwapRequest`, 2026-12-11).

- `userPublicKey` (required, base58): the real taker's wallet address (`accounts.taker`).
- `quoteResponse` (required, object): the fresh `QuoteResponse` returned by the build-time
  re-quote on `GET /quote`, sent back verbatim.
- `wrapAndUnwrapSol`: `false` — "If false, the transaction will use wrapped SOL." Our composer
  handles wSOL ATA creation, wrapping (`System.Transfer` + `Token.SyncNative`) before the
  Lighthouse input guard, and unwrapping (`Token.CloseAccount`) after the Lighthouse output guard.
- `transactionVersion`: `"v0"`.
- `prioritizationFeeLamports`: `"disabled"` — "where the server leaves the prioritization fee
  unspecified" (our composer sets compute budget limit and price itself).
- `dynamicComputeUnitLimit`: `false` (our composer sets its own compute limit).
- **Omitted on purpose:**
  - `destinationTokenAccount`: "If not specified, the user's associated token account for the
    output mint will be used." Omitting it (with `wrapAndUnwrapSol: false`) routes directly into
    the taker's output ATA (the wSOL ATA when buying SOL) via `swap`/`swap2`, avoiding
    `destinationSwap=true` and `swap*_with_destination*` variants.
  - `feeAccount`, `createFeeAccount`, `positiveSlippage`, `sponsor`, `sponsorExec`,
    `outputCloseAuthority`, `includeJitoSandwichMitigationAccount`, `computeUnitPriceMicroLamports`.

## Response fields we read

### `QuoteResponse` (`GET /quote`)
Source: `openapi.json` (`QuoteResponse`, `RoutePlanLeg`, 2026-12-11).

- `inputMint`, `outputMint` (required, string): echoed mints, checked against `request.sell` and
  `request.buy`.
- `inAmount`, `outAmount`, `otherAmountThreshold`, `minOutAmount` (required, decimal strings):
  parsed directly as exact `bigint` (`Raw`, never through `Number`). `minOutAmount` is documented
  as "Same as `other_amount_threshold`"; we require `minOutAmount === otherAmountThreshold`,
  `outAmount > 0n`, `providerMin <= outAmount`, and `providerMin >= floorAfterSlippage(out, slippageBps)`.
- `slippageBps` (required, integer): must equal `request.slippageBps`.
- `priceImpactPct` (required, decimal string): fraction where `"0.01"` = 1% (`priceImpactPct * 100`
  gives percent for display; shown only, never used by us).
- `routePlan` (required, array of `SingleMarketRoutePlanLeg | DynamicRoutePlanLeg`): each leg
  has `venue`, `marketKey`, `inputMint`, `outputMint`, `inAmount`, `outAmount`,
  `inputMintDecimals`, `outputMintDecimals` (and `data` on dynamic/JIT legs). Verified as an
  acyclic connected flow from `request.sell` to `request.buy` spending `request.amount` and
  producing at least `outAmount`.
- `platformFee` (optional, `PlatformFee | null`): refused unless absent/null or zero
  (`feeBps === 0 && amount === "0"`).
- `outTransferFee` (optional, string): refused unless absent/null or `"0"`.
- `forJitoBundle` (optional, boolean): must be absent, `null`, or `false` (any other value is
  refused).
- Parsed with `parseJsonExact` (`@upb/solana/json`) so no JSON integer can silently lose precision.

### `SwapInstructionsResponse` (`POST /swap-instructions`)
Source: `openapi.json` (`SwapInstructionsResponse`, 2026-12-11).

- `swapInstruction` (required, `InstructionResponse`): `{ programId, accounts: [{ pubkey,
  isSigner, isWritable }], data (base64) }`. Must target `DFLOW_PROGRAM`, use an allowlisted
  discriminator (`swap` or `swap2`), have `accounts.taker` as `user_token_authority` (index 3,
  signer) and the sole signer, and include `accounts.source` and `accounts.destination` as writable
  accounts in the remaining accounts. `SwapParams` / `Swap2Params` are forward-decoded in full
  (`swap-data.ts`): `actions: Vec<Action>` must contain at least one allowlisted spot swap action
  (plus only vetted non-value-transfer metadata/guard actions; `TransferFee*`, `WrapSol`,
  `UnwrapSol`, `SetSponsor*`, `InitAtaIdempotent`, `OpenPredictionsOrder`,
  `WorldPredictionMarketSwap`, `IncludeAccount`, `C`, `TransferHookAccounts`, and unknown variants
  are refused), input amounts are validated against `request.amount`, tail args are read at the
  exact post-`actions` offset (`quoted_out_amount === quote.out`,
  `slippage_bps === request.slippageBps`, `platform_fee_bps === 0`, and for `swap2`
  `positive_slippage_fee_limit_pct === 0`), and every byte must be consumed (`offset === data.length`).
- `computeBudgetInstructions`, `setupInstructions`, `cleanupInstructions` (required arrays):
  validated against a strict allowlist and discarded so our composer writes its own budget and ATA
  setup. Only ComputeBudget limit/price/loaded-accounts-size directives are accepted in
  `computeBudgetInstructions`, only ATA `CreateIdempotent` for the taker's own `source` or
  `destination` ATA is accepted in `setupInstructions`, and `cleanupInstructions` must be empty.
  Extra signers, stray swaps (including destination swaps), DFlow aux instructions, token/SOL
  transfers, and unknown programs are refused.
- `otherInstructions`: must be absent, null, or empty `[]` (discarding a required side instruction
  would break or hide execution).
- `addressLookupTableAddresses` (required, `string[]`): deduplicated valid base58 addresses,
  capped at `MAX_LOOKUP_TABLES` (16).
- `transactionVersion` (required, `"v0" | "v1"`): must be `"v0"`.
- `blockhashWithMetadata`: `{ blockhash: string (base58), lastValidBlockHeight: number }` per
  OpenAPI 3.1 `BlockhashWithMetadata` (ignored by us; our composer fetches its own blockhash).
- `computeUnitLimit` / `prioritizationFeeLamports`: ignored (`cuHint: null`); our composer computes
  its own compute budget.

## Swap program and discriminators

- **Program ID:** `DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH` (DFlow Aggregator v4,
  `swap_orchestrator` v0.1.0).
- **On-chain Anchor IDL:** published in account `Cp2dCjxCWdktak2JiSrh87X6sz31EnDVKoTGtsHJvhYq`
  (read directly from Solana mainnet RPC on **2026-12-11**: 6,101-byte zlib-compressed IDL payload
  at offset 40 inside the 13,606-byte zero-padded account).
- **Allowed swap discriminators** (`rules.ts`, `program.ts`):
  - `swap` = `sha256("global:swap")[0..8]` = `f8c69e91e17587c8` (`SwapParams`: `actions: Vec<Action>`,
    then 12-byte tail `quoted_out_amount: u64`, `slippage_bps: u16`, `platform_fee_bps: u16`;
    minimum 34 bytes with >= 1 spot swap action).
  - `swap2` = `sha256("global:swap2")[0..8]` = `414b3f4ceb5b5b88` (`Swap2Params`: `actions: Vec<Action>`,
    then 13-byte tail `quoted_out_amount: u64`, `slippage_bps: u16`, `platform_fee_bps: u16`,
    `positive_slippage_fee_limit_pct: u8`; minimum 35 bytes with >= 1 spot swap action).
  - Confirmed bit-for-bit on finalized Solana mainnet transaction
    `4NkWv5gVVXN1NmKX1M1U5VEKwLCRgrzL5bNwBkhga1xGtiCW9ypQXFWNnvbgfQhDDkPyy5bGBGos45PBdZKuM7aF`
    (read 2026-12-11): `swap2` (`414b3f4ceb5b5b88`) with fixed accounts `[0]` SPL Token, `[1]` ATA
    program, `[2]` System program, `[3]` `user_token_authority` (signer), `[4]` `event_authority`
    PDA `8xeaWCsJYxRoudEZGJWURdfrtFhLYZz9b4iHJnW5tb3d`, `[5]` `DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH`,
    and the taker's writable input and output ATAs in remaining accounts.
- **Excluded discriminators (refused by policy and parser):**
  `swap_with_destination` (`a8ac184dc59c8765`), `swap2_with_destination` (`5f7bd5f67a0156e7`),
  `swap_with_destination_native` (`cd4d7f6cf120c4c3`), `swap2_with_destination_native`
  (`de64b892bac469a5`), `wrap_sol` (`2f3e9bac83cd25c9`), `unwrap_sol` (`63280e692d6bacc9`),
  `transfer_fee` (`81a4c415b130b4a2`), `transfer_sol` (`4e0aecf76d75154c`),
  `transfer_to_sponsor` (`9bb38297c48bfda3`), `close_empty_token_account` (`e84b8c88fa4ee0bc`),
  `create_referral_token_account_idempotent` (`2ee829905525aaaf`), `withdraw_fees`
  (`c6d4ab6d90d7ae59`), `init_market_ledger_idempotent` (`b72b8b4f7de1239f`).

## Limits, fees, and terms

- **Rate limits:** DFlow documents that developer endpoints are rate-limited and production keys
  receive higher per-key tier limits without publishing a fixed numeric ceiling
  (`https://pond.dflow.net/get-started/endpoints.md`, `https://pond.dflow.net/resources/error-codes.md`,
  2026-12-11). We pace calls at `DFLOW_PACE = { intervalMs: 200, backOffMs: 10_000 }` (5 req/s
  ceiling) and feed `429` `Retry-After` headers into the pace gate (capped at 60 s).
- **Fees:** Integrator platform fees (`platformFeeBps` + `feeAccount`) and positive slippage fees
  (`positiveSlippage`) are opt-in (`https://pond.dflow.net/spot/trading/platform-fees.md`,
  2026-12-11). We request neither and refuse non-zero fees in both JSON and instruction data.
- **Terms & privacy:** Governed by DFlow Terms of Service (`https://dflow.net/`, checked
  2026-12-11). Spot swaps are non-custodial; `GET /quote` does not require a user wallet address
  (`needsWallet: false`). At build time, `POST /swap-instructions` receives the real user's wallet.
- **JIT routing:** Engages automatically on prop AMM legs (`https://pond.dflow.net/spot/jit-routing.md`,
  2026-12-11) inside the single `swap`/`swap2` instruction. Our Lighthouse input/output delta guards
  protect the swap on-chain regardless of JIT rerouting.

## Errors

Source: `https://pond.dflow.net/resources/error-codes.md` and `openapi.json` (2026-12-11).

| Answer | Status |
|---|---|
| `400` with JSON `code` in `route_not_found`, `price_impact_too_high`, `use_order_endpoint_for_prediction_markets`, `route_is_empty`, `route_too_long` | `no_route` |
| `400` with any other code or malformed body | `invalid_response` |
| `429` | `rate_limited` (`Retry-After` into pace gate, default 10 s, cap 60 s) |
| `401`, `403` (verified live: prod without key returns `403` empty body) | `unavailable` |
| `408`, `504` (`request_timed_out`), or our 2.5 s timeout | `timeout` |
| `500` (`failed_to_compute_route`, `failed_to_compute_swap`), `502`, `503` (`amm_map_not_initialized`, `amm_map_lagging`) | `unavailable` |
| `200` failing parser, route, echo, fee, or swap-instruction checks | `invalid_response` (`zero_out` → `no_route`) |

## Unverified until a key

Without a production `DFLOW_API_KEY`, the following facts are derived from the official OpenAPI
spec (`2026-12-11`), Pond documentation, and mainnet on-chain transactions, and must be confirmed
with `UPB_LIVE=1 DFLOW_API_KEY=... pnpm test:live`:

1. Live `POST /swap-instructions` response with `wrapAndUnwrapSol: false`, omitted
   `destinationTokenAccount`, `prioritizationFeeLamports: "disabled"`, and
   `dynamicComputeUnitLimit: false` returns `swap` or `swap2` (not `*_with_destination*`) using
   the taker's wSOL ATA for both SOL-sell and SOL-buy pairs.
2. Whether `POST /swap-instructions` ever returns non-empty `otherInstructions` on normal spot
   routes when no sponsor/fee/Jito options are set.
3. Exact `marketKey` format in `DynamicRoutePlanLeg` (JIT prop AMM routes) and whether multi-leg
   routes ever split across parallel legs with ±1 raw unit rounding.
4. Whether `POST /swap-instructions` with `wrapAndUnwrapSol: false` still emits any
   `setupInstructions` / `cleanupInstructions` (e.g. ATA creates) and confirms `accounts.source`
   and `accounts.destination` are always present as writable accounts in `swapInstruction.accounts`.
5. Actual production rate-limit headers on `429` (whether `Retry-After` or `x-ratelimit-*`
   headers are returned on the production host) and per-key RPS tier.
6. Whether a live composed v0 transaction with our Lighthouse guards and tip fits under 1,232
   bytes on multi-hop DFlow routes and passes `checkPolicy` + simulation on mainnet.
