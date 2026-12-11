# Titan (Developers Portal REST API, `/api/v1/quote/swap`)

Facts we rely on, each with the date checked (`2026-12-11`) and its official source URL or
on-chain evidence. Re-check them when a live test fails or a vendor page changes, and update
this file in the same commit.

## Endpoint and authentication

- Base URL: `https://portal.api.titan.exchange` (one hostname serves every plan; "Sandbox" is
  the free tier on the same host and routing engine, not a separate environment).
  Source: https://titan-exchange.gitbook.io/titan/developer-doc/developers-portal/introduction.md (2026-12-11).
- Quote & build endpoint: `GET https://portal.api.titan.exchange/api/v1/quote/swap`. We quote
  from the same endpoint we execute and re-quote for the real taker at build.
  Source: https://titan-exchange.gitbook.io/titan/developer-doc/developers-portal/reference/quote-swap.md (2026-12-11).
- Authentication: `x-api-key: <key>` header on every request, server-side only (keys are
  organization-scoped; created at https://developer.titan.exchange/). No wallet signature is
  required to fetch quotes.
  Source: https://titan-exchange.gitbook.io/titan/developer-doc/developers-portal/authentication.md (2026-12-11).
- Encoding: **always send `Accept: application/json`**. The default response encoding when
  `Accept` is omitted is MessagePack (`application/vnd.msgpack`). In JSON, public keys are
  base58 strings and instruction data (`d`) is base64.
  Source: https://titan-exchange.gitbook.io/titan/developer-doc/developers-portal/reference/quote-swap.md (2026-12-11).
- Keyless live check (2026-12-11): `GET https://portal.api.titan.exchange/api/v1/info` with
  `Accept: application/json` and no `x-api-key` answered HTTP `401` with
  `{"error":{"code":"invalid_api_key"}}` (matching the docs).
- Distributor access (Triton / QuickNode) uses JWT auth on distributor hosts and is not used
  here; Portal keys only work on `portal.api.titan.exchange`.
  Source: https://titan-exchange.gitbook.io/titan/developer-doc/developers-portal/faq.md (2026-12-11).

## Request parameters we send

Flat query parameters on `GET /api/v1/quote/swap` (lists comma-separated, booleans `true`/`false`):

| Parameter | Value | Why |
|---|---|---|
| `inputMint` | `request.sell` | Mint being sold |
| `outputMint` | `request.buy` | Mint being bought |
| `amount` | `request.amount.toString()` | Exact raw u64 input amount |
| `userPublicKey` | `taker` (or reviewed stand-in when quoting without a wallet) | Instructions target this wallet's token accounts |
| `slippageBps` | `String(request.slippageBps)` | Server default is `100`; we send ours and verify it is echoed |
| `providers` | `Titan` | Restricts to the Titan router; excludes `Titan-DART` (empty `steps` and `RequestHeapFrame` compute-budget instruction) |
| `numQuotes` | `1` | One route from `Titan` |
| `titanSwapVersion` | `3` | Integer `3` (string `"V3"` returns 400); Swap V3 is the default and Swap V2 is deprecated |
| `transactionFormat` | `0` | Versioned v0 (1,232 bytes with ALTs); our composer compiles v0 transactions |
| `sizeConstraint` | `880` | Reserves room inside 1,232 bytes for our compute budget, ATA create, wSOL wrap/unwrap, 2x Lighthouse guards, and tip (tuning unverified until a live key) |
| `outputWsol` | `true` when buying SOL (`outputMint === WSOL_MINT`), omitted otherwise | Swap V3 unwraps SOL output inside the swap instruction by default, bypassing our wSOL ATA output guard; `outputWsol=true` keeps wSOL so our guard sees it and our tidy closes it |
| `simulate` | `false` on `quote` only; omitted (default `true`) on `build` | Avoids quote failures for shoppers/stand-ins without balance while keeping server pre-flight simulation on build |

Parameters we intentionally omit:
- `feeAccount`, `feeBps`, `feeFromInputMint`: we charge no integrator fee.
- `payer`, `positiveSlippageFeeReceiver`: we allow no separate fee payer/sponsor and no
  positive-slippage skim.
- `closeInputTokenAccount`: our composer manages wSOL cleanup itself.
- `createOutputTokenAccount`: left at default `true` so Titan's build-time simulation succeeds
  when the taker's output ATA does not yet exist; our composer runs `CreateIdempotent` before
  the swap and discards any top-level setup instructions.
- `includeAltContents`: we resolve lookup tables directly from Solana RPC, never from provider
  response bodies.
- `transactionTemplate`: requires MessagePack and is mutually exclusive with `sizeConstraint`.

Sources:
- https://titan-exchange.gitbook.io/titan/developer-doc/developers-portal/reference/quote-swap.md (2026-12-11)
- https://titan-exchange.gitbook.io/titan/developer-doc/swap-api/guides/swap-v2-vs-v3.md (2026-12-11)
- https://titan-exchange.gitbook.io/titan/developer-doc/dart-swap-api/how-to-use.md (2026-12-11)

## Response fields we read

- Top-level `SwapQuotes`: `inputMint`, `outputMint`, `amount` (JSON u64 number), optional
  `swapMode` (if present, must be `"ExactIn"`), `quotes` (object keyed by provider ID, NOT an
  array — we read `quotes["Titan"]`).
- `SwapRoute` (`quotes["Titan"]`):
  - `inAmount`, `outAmount` (JSON u64 numbers, read as exact `bigint` from JSON source text
    via `@upb/solana/json` `parseJsonExact`, never via lossy `Number`).
  - `slippageBps` (u16; must equal `request.slippageBps`).
  - `platformFee` (must be absent or `null`; any non-null `platformFee`, including zero, is
    refused).
  - `transaction` (must be absent or `null`; prebuilt transactions are refused).
  - `steps[]`: non-empty `RoutePlanStep` list (`ammKey`, `label`, `inputMint`, `outputMint`,
    `inAmount`, `outAmount`, `allocPpb` in `1..1_000_000_000`). Must form a connected flow from
    `request.sell` to `request.buy` with input-leg amounts summing to `request.amount`.
  - `instructions[]`: short-name objects `{ p: programId, a: [{ p, s, w }], d: base64 }`.
    Must contain **exactly one** Titan router swap instruction (`T1TAN...`), bounded to at most
    256 per-instruction metas (`MAX_TITAN_IX_ACCOUNTS`) so multi-hop/split routes repeating
    shared accounts across hops (75-92 metas observed on mainnet for ~50 unique keys) pass while
    parser work stays bounded. Only `SetComputeUnitLimit` / `SetComputeUnitPrice` compute-budget
    instructions and System / Token / Token-2022 / ATA setup/cleanup instructions may accompany
    it and are discarded; `RequestHeapFrame` or any other program is refused.
  - `addressLookupTables[]`: pubkey addresses (at most 16); contents resolved from chain.
  - `computeUnitsSafe` / `computeUnits`: optional u64 compute-unit hint for our composer.
  - `expiresAtMs`: optional u64 unix millisecond expiry; already-expired values
    (`<= clock.now()` or `< startedAt`) are refused on both `quote()` and `build()`.
- **No minimum-out field and no price impact field**: Titan returns `outAmount` (expected
  before slippage) and `slippageBps`, with no `otherAmountThreshold` / `minAmountOut` and no
  `priceImpactPct`. We derive `providerMin = floorAfterSlippage(outAmount, slippageBps)` in
  exact bigint (rounded down) and enforce it on chain with Lighthouse. `providerImpactPct` is
  `null` (never synthesized).
- Routes are computed against `contextSlot` and expire within seconds: never cache.

Sources:
- https://titan-exchange.gitbook.io/titan/developer-doc/developers-portal/reference/quote-swap.md (2026-12-11)
- https://titan-exchange.gitbook.io/titan/developer-doc/developers-portal/quickstart.md (2026-12-11)
- https://titan-exchange.gitbook.io/titan/developer-doc/swap-api/reference/direct/new-swap-quote-stream.md (2026-12-11)

## Swap program and discriminators

- Program: **Titan Exchange Router `T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT`**.
  Executable on mainnet, owner `BPFLoaderUpgradeab1e11111111111111111111111` (verified via
  `getAccountInfo`, 2026-12-11). No on-chain Anchor IDL account exists at its derived Anchor
  IDL address (`HrPcWAWGndcmzCwP2R4ps6sZ8EN439sCD5xR32UZ9Rz4` is `null`, verified 2026-12-11).
  Not used: Titan Limit Orders (`TitanLozLMhczcwrioEguG2aAmiATAPXdYpBg3DbeKK`).
- Discriminator: **`swap_route_v3` = single-byte native tag `0x2a` (decimal `42`)**.
  - Matches Titan's official `quote-swap.md` instruction example
    (`"d": "KgIAypo7AAAAADe2AQYAAAAAZAACAAAUBAAAAA0A"` -> hex `2a02 00ca9a3b00000000 37b6010600000000 6400 ...`:
    byte 0 = `0x2a`, bytes 2..10 = `1_000_000_000` u64 LE, bytes 18..20 = `100` u16 LE).
  - Verified on-chain (2026-12-11) across mainnet transactions logging
    `Program log: Instruction: SwapRouteV3` on `T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT`
    (e.g. `5vfNB9HDAWnLpW3LWYHnAdXpJmkvtkfCC4pZx5Tz47AkvRQc8KGYVnrLDRzQRBKCHh8iZUzqXdNejfMYsJjQ3p66`,
    `5t2fcavMq4ekFAc5Ji5w5tsWn98baiZBNLBLDa7425DfDVbB88rruVqhy1LxhrXqrvAtmTh6FZNA7bnycwe4iZ94`,
    `5nNSFD1FMRT3LvFbdHna1hsfyBCxp8K33wUQ4MBPHKuTsQkswMEpxdGcmEbEgQX999LjzW4c3AvT3wLHfoRg252Z`).
- Account layout observed on mainnet `SwapRouteV3` transactions (2026-12-11; at least 12 leading
  accounts required):
  - `[0]` payer (`ws`, must be taker)
  - `[1]` user (`ws`, must be taker)
  - `[2]` router authority PDA (`D5YqVMoSxnqeZAKAUUE1Dm3bmjtdxQ5DCF356ozqN9cM`)
  - `[3]` user source token account (`w`, must be taker's input ATA — wSOL ATA when selling SOL)
  - `[4]` user destination token account (`w`, must be taker's output ATA — wSOL ATA when buying SOL with `outputWsol=true`)
  - `[5]` `TOKEN_PROGRAM` (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`)
  - `[6]` `TOKEN_2022_PROGRAM` (`TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`)
  - `[7]` `SYSTEM_PROGRAM` (`11111111111111111111111111111111`)
  - `[8]` `ATA_PROGRAM` (`ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL`)
  - `[9]` `TITAN_PROGRAM` sentinel (`T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT`)
  - `[10]` client fee recipient (`TITAN_PROGRAM` sentinel when absent; any other address refused)
  - `[11]` `positiveSlippageFeeReceiver` (`TITAN_PROGRAM` sentinel when absent; any other address refused)
- Data prefix observed on `quote-swap.md` and mainnet `SwapRouteV3` transactions (2026-12-11;
  at least 23 bytes required):
  - byte `0`: discriminator `0x2a`
  - byte `1`: mode/flags (`0x00` or `0x02` observed; enforced `=== 0x02` SPL-input mode)
  - bytes `2..10`: `inAmount` (u64 LE; checked equal to `request.amount`)
  - bytes `10..18`: `outOrMin` / quoted output baseline (u64 LE; checked `>= providerMin`)
  - bytes `18..20`: `slippageBps` (u16 LE; checked equal to `request.slippageBps`)
  - byte `20`: fee-mode / step header byte
  - bytes `21..23`: `clientFeeRate` (u16 LE in centi-bps; checked equal to `0`)

## Plans, rate limits, and fees

- Plans (all on `portal.api.titan.exchange`, rolling 60 s window of `rps * 60` shared across
  all keys and regions of the organization; 1 credit per request, any endpoint, any status):
  - Sandbox ($0): **1 req/s** (60/min), 2,500,000 credits/month, 1 key
  - Build ($25/mo): 10 req/s (600/min), 25,000,000 credits/month, 5 keys
  - Scale ($100/mo): 50 req/s (3,000/min), 125,000,000 credits/month, 5 keys
  - Growth ($500/mo): 150 req/s (9,000/min), 400,000,000 credits/month, 5 keys
  Source: https://titan-exchange.gitbook.io/titan/developer-doc/developers-portal/plans-rate-limits-credits.md (2026-12-11).
- We pace to the Sandbox ceiling (`TITAN_PACE`: `intervalMs: 1_000`, `backOffMs: 10_000`).
- Rate-limit headers (`x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-reset` in
  seconds until capacity frees, and `retry-after` with the same value) are returned on `429`
  responses only.
- Fees: Titan charges **no platform fee** (`platformFee` is empty on Titan routes). Integrator
  client fees require passing `feeAccount` + `feeBps`, which we never send.
  Source: https://titan-exchange.gitbook.io/titan/developer-doc/swap-api/guides/fee-collection.md (2026-12-11).
  Note: `fee-collection.md` also states "If [feeBps is] not specified, the default fee for your
  account is used" when `feeAccount` is set, and JSON `platformFee` never reports client fees or
  positive-slippage skims. We omit all fee query parameters, refuse any non-null `platformFee`,
  and check SwapRouteV3 directly (`accounts[10..11] === TITAN_PROGRAM` and `u16@21 === 0`).

## Errors

| HTTP status | Body | ProviderStatus |
|---|---|---|
| `400` | Plain text (`Failed to deserialize query string: ...`) or JSON `{ code, message }` | `invalid_response` |
| `401` | `{"error":{"code":"invalid_api_key"}}` | `unavailable` |
| `403` | `{"message":"Missing Authentication Token"}` (unknown method/path at API edge) | `unavailable` |
| `404` | `{"code":-7, ..., "metadata":{"errors":{...}}}` (no provider could route) | `no_route` |
| `404` | Missing `metadata.errors` (pre-routing validation failure, e.g. unusable wallet) | `invalid_response` |
| `429` | `{"error":{"code":"rate_limited"}}` | `rate_limited` (back-off from `retry-after` / `x-ratelimit-reset`, capped at 60 s) |
| `429` | `{"error":{"code":"allowance_exhausted"}}` (monthly credits spent) | `rate_limited` (max back-off 60 s; retrying will not resolve until plan reset) |
| `408`, `504` | Timeout | `timeout` |
| `5xx` | Upstream failure | `unavailable` |

Source: https://titan-exchange.gitbook.io/titan/developer-doc/developers-portal/errors.md (2026-12-11).

## Terms

- Portal sign-in at https://developer.titan.exchange/ gates access behind Titan's Terms of
  Service and Privacy Policy. No public documentation page prohibits quoting with a stand-in
  `userPublicKey` before a wallet connects, so `needsWallet` is `false` (using the reviewed
  stand-in list when `request.taker` is null). Confirm the portal sign-in terms before
  enabling production traffic.

## Unverified until a key

No `TITAN_API_KEY` was available when this provider was written; every fixture is constructed
from the official documented schema (`quote-swap.md`, `quickstart.md`, `errors.md`) and
on-chain `SwapRouteV3` observations. Verify all of the following with a real key before turning
Titan on in production:

1. **Live success JSON shape**: confirm exact field names and casing on `GET /api/v1/quote/swap`
   with `Accept: application/json`, `providers=Titan`, `numQuotes=1`, `titanSwapVersion=3`,
   `transactionFormat=0`.
2. **SOL-input wrap interaction and `data[1]` flags**: on mainnet `SwapRouteV3` transactions
   with `data[1] = 0x00` (e.g. `5vfNB9...`), `SwapRouteV3` transfers native lamports directly
   from `accounts[1]` (user) into a router wSOL account instead of spending `accounts[3]` (our
   Lighthouse-guarded wSOL ATA). Because `compose.ts`'s tidy `CloseAccount` refunds an untouched
   wSOL ATA back to the wallet, `effects.ts` sees net `solSpent <= solBound` and would NOT catch
   an unguarded native pull. We therefore fail closed to `data[1] === 0x02` (SPL-input mode).
   Live-verify with a Portal key how Swap V3 encodes `data[1]` for SOL-input swaps (when the wSOL
   ATA exists or does not exist) and confirm all flag bits.
3. **`outputWsol=true` output account**: confirm that buying SOL with `outputWsol=true` sets
   `accounts[4]` to the taker's wSOL ATA (writable) and delivers wSOL there instead of
   unwrapping native SOL to the wallet.
4. **Transaction size tuning (`sizeConstraint=880`)**: confirm that composed v0 transactions
   (compute budget + ATA setup + 2x Lighthouse guards + `SwapRouteV3` + tidy + tip) fit within
   1,232 bytes across multi-hop routes, and tune `sizeConstraint` if needed.
5. **`SwapRouteV3` instruction bytes & accounts**: confirm `accounts[0..11]` (including `[5..9]`
   canonical program slots and `[10..11]` `TITAN_PROGRAM` fee sentinels), `u64@2` (`inAmount`),
   `u64@10` (`outOrMin` — verify whether it always equals JSON `outAmount` exactly or has any
   tolerance), `u16@18` (`slippageBps`), and `u16@21` (`clientFeeRate === 0`) hold across live
   Portal responses for SPL->SPL, SOL->SPL, and SPL->SOL swaps, and whether any other swap
   discriminator is ever returned for `titanSwapVersion=3`.
6. **Stand-in quoting with `simulate=false`**: confirm Portal accepts our reviewed stand-in
   addresses with `simulate=false` on `quote` and with default `simulate=true` on `build`.
7. **Portal Terms of Service**: review the terms presented at https://developer.titan.exchange/
   at key creation (including whether stand-in quoting is permitted).
