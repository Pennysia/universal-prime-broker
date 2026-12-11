# LiquidMesh (Solana Aggregator)

Facts we rely on, with the date verified (`2026-12-11`) and official source URL. Re-check them
when a live test fails or a vendor page changes, and update this file in the same commit.

## Endpoints

- Base URL: `https://api.liquidmesh.io`. Solana network path prefix: `/v1/sol/`.
  Source: https://docs.liquidmesh.io/docs/api-access-and-usage (2026-12-11).
- Quote: `GET /v1/sol/quote`.
  - Parameters we send: `inputToken`, `outputToken`, `amount` (raw smallest units, decimal
    string), `userAddress` (always the real connected taker; see "Terms, user address and IP
    screening" below).
  - Parameters we never send: `commissionDirection`, `commissionRate`, `dexes`, `excludeDexes`.
  - `/v1/sol/quote` takes no slippage parameter and returns no minimum output amount; we compute
    `floorAfterSlippage(outputAmount, slippageBps)` for the offer floor and re-quote before
    calling `/v1/sol/swap` at build.
  - Envelope: `{ code: 0, msg?: string, message?: string, data: { chainId?, inputToken,
    inputAmount, outputToken, outputAmount, priceImpactPct?, midPrice?, routePlans[],
    blockNumber? } }`.
  - Note on OpenAPI types: `quote-3` declares `inputAmount`, `outputAmount` and
    `routePlans[].amount` as `type: "string"` while showing integer JSON examples (`2000000`,
    `49325060`). We parse HTTP JSON with `@upb/solana/json` `parseJsonExact` so both decimal
    strings and JSON integers above `2^53` are read as exact `bigint` from the source text, never
    through `Number`.
  Source: https://docs.liquidmesh.io/reference/quote-3 (2026-12-11).
- Swap (build): `POST /v1/sol/swap`.
  - Request JSON body we send:
    `{ userAddress, slippageBps, swapInfo, disableSimulate: true }`, where `swapInfo` is rebuilt
    strictly from the validated documented quote fields (`inputToken`, `inputAmount`,
    `outputToken`, `outputAmount`, `routePlans[]`).
  - `disableSimulate: true` is sent because we discard LiquidMesh's compute budget, add our own
    wSOL wrap/unwrap and Lighthouse guards around the swap instruction, and simulate the final
    composed transaction ourselves.
  - Parameters we never send: `commission`, `posSlippage`, `jitoAccount`, `jitoTips`,
    `prioritizationFeeLamports`, `computeUnitLimit`, `showSimulateLogs`.
  - Envelope: `{ code: 0, msg?: string, message?: string, data: { chainId?, orderId?,
    recentBlockHash?, swapTransaction, computeUnitLimit?, estimatedComputeUnitConsumed?,
    prioritizationFeeLamports?, simulateLogs? } }`.
  - `data.swapTransaction` is a base64-encoded unsigned Solana transaction (v0 or V1; there is
    no instructions-only endpoint).
  Source: https://docs.liquidmesh.io/reference/post_v1-sol-swap (2026-12-11).

## Authentication

- Every request requires two headers:
  - `LM-API-KEY`: the public API key (`LIQUIDMESH_API_KEY`).
  - `Authorization: Bearer <jwt>`: a short-lived Ed25519-signed JWT (`EdDSA`) signed with the
    private key (`LIQUIDMESH_PRIVATE_KEY`) whose public key is registered for `LM-API-KEY`.
  Source: https://docs.liquidmesh.io/docs/api-access-and-usage (2026-12-11) and
  https://docs.liquidmesh.io/docs/portal (2026-12-11).
- JWT header: `{ "typ": "JWT", "alg": "EdDSA" }` (base64url, no padding).
- JWT payload:
  - `tim`: millisecond Unix timestamp (`number`, replay protection).
  - `message`: lowercase hex SHA-256 of `${tim}${METHOD}${pathWithQuery}${body}`, where `METHOD`
    is uppercase (`GET` or `POST`), `pathWithQuery` is the canonical path plus `?query` for GET
    (no scheme or host), and `body` is the exact UTF-8 raw JSON string for POST (empty for GET).
  - `iss`: the `LM-API-KEY` value.
  - `iat`: `Math.floor(tim / 1000)` (seconds).
  - `exp`: `iat + 2` (recommended TTL <= 2 seconds).
  Source: https://docs.liquidmesh.io/docs/api-access-and-usage (2026-12-11).
- Accepted `LIQUIDMESH_PRIVATE_KEY` encodings (matching the official key-generation snippet in
  `api-access-and-usage`, which prints `PRIVATE_KEY_BASE64` = 64-byte `seed || pubkey` and
  `PRIVATE_KEY_BASE64_SEED` = 32-byte base64url seed):
  - 32-byte raw Ed25519 seed (base64 or base64url), or
  - 64-byte `seed || pubkey` (base64 or base64url), where the public half is verified to match
    the seed's derived Ed25519 public key in constant time.
  - Any other length, invalid encoding, or mismatched public half fails closed.
- No official JWT test vector is published in the docs (checked 2026-12-11); `sign.test.ts` tests
  against RFC 8032 Section 7.1 Ed25519 test vectors using `node:crypto`.
- Unauthenticated live probe on 2026-12-11 (`GET https://api.liquidmesh.io/v1/sol/quote?...`):
  returned HTTP `401` with body `{"code":42103,"msg":"Unauthorized, invalid LM-API-KEY"}`.
  Note: `docs/error-codes` lists HTTP `400` and field `message` for `42103`, whereas the live
  gateway returned HTTP `401` and field `msg` (matching the OpenAPI `msg` schema). Our error
  mapper handles both HTTP `400` and `401`/`403` and ignores error message text when mapping.
- Never log `LM-API-KEY`, `LIQUIDMESH_PRIVATE_KEY`, the JWT, or the `Authorization` header.

## Native SOL vs wSOL

- Since 2026-04-16 12:00 UTC, LiquidMesh distinguishes native SOL and wrapped SOL:
  - `So11111111111111111111111111111111111111111`: native SOL.
  - `So11111111111111111111111111111111111111112`: wrapped SOL (wSOL).
  Source: https://docs.liquidmesh.io/changelog/wsol-mapping-and-feature-activation (2026-12-11)
  and https://docs.liquidmesh.io/changelog/sol-wsol-token-representation-update (2026-12-11).
- Our composer wraps SOL into the taker's wSOL ATA before the Lighthouse input guard and unwraps
  after the output guard, so we always send the wSOL mint (`So111...112`) and require the swap
  instruction's source and destination token accounts to be the taker's ATAs (the wSOL ATA when
  SOL is on either side).

## Rate limits

- Individual tier (Portal default): 1 API key, 5 whitelisted wallet addresses, **1 RPS** per
  endpoint (Quote, Swap, Order). Enterprise limits are custom.
  Source: https://docs.liquidmesh.io/docs/portal (2026-12-11).
- We pace all LiquidMesh requests through one `PaceGate` at `intervalMs: 1_000`, `backOffMs:
  10_000` (1 req/s). A build uses two calls (fresh `/v1/sol/quote` + `/v1/sol/swap`), spaced by
  the gate. HTTP `429` (with `Retry-After`) and error code `40001` both trip the gate's backoff.

## Fees

- We never request `commission` or `posSlippage`, and we refuse any response or instruction that
  includes a non-zero commission/platform fee or sets a commission or positive-slippage recipient
  account on the router instruction. `fees` on `ProviderQuote` is `[]`.
  Source: https://docs.liquidmesh.io/reference/post_v1-sol-swap (2026-12-11).

## Terms, user address and IP screening

- LiquidMesh's Security Engine performs pre-trade risk screening on both token mints and
  `userAddress`. The docs explicitly state: "Always pass the actual end-user address. Using
  placeholder, zero, or incorrect addresses may result in request rejection." Individual-tier
  accounts must also whitelist end-user addresses in the Portal (up to 5).
  Source: https://docs.liquidmesh.io/docs/overview (2026-12-11),
  https://docs.liquidmesh.io/changelog/liquidmesh-security-update (2026-12-11), and
  https://docs.liquidmesh.io/docs/portal (2026-12-11).
- Therefore `needsWallet: true`: LiquidMesh NEVER quotes without a connected wallet (`taker ===
  null` returns `needs_wallet` without making any network call) and NEVER uses a stand-in taker.
- Geographic IP screening: LiquidMesh blocks restricted territories (US, CA, NL, GB, JP, IR, CU,
  KP, UA-Crimea/Donetsk/Luhansk) with HTTP `403`, code `42106` ("IP restricted by compliance
  check"), and restricts bStock tokens across 57 jurisdictions with HTTP `403`, code `42107`
  ("Quote forbidden"). Bypassing IP screening via VPN or proxy is prohibited by their terms; we
  fail closed (`42106` -> `unavailable`, `42107` -> `no_route`).
  Source: https://docs.liquidmesh.io/docs/access-eligibility-and-ip-screening (2026-12-11).

## Swap program, discriminators and transaction format (v0 & V1)

- Router program: `HuTkmnrv4zPnArMqpbMbFhfwzTR7xfWQZHH1aQKzDKFZ` ("Solana" row of Router
  Addresses).
  Source: https://docs.liquidmesh.io/docs/smart-contracts (2026-12-11).
- Verified on Solana mainnet (slot `480183102`, 2026-12-11): executable, owned by
  `BPFLoaderUpgradeab1e11111111111111111111111`, programData
  `BbNg33EhQ4RcJ2KVmvt6No9uvQmtCS6NfjWKsK1GEBsC`. No on-chain Anchor IDL exists at the derived
  IDL account `3eg769sbm3Ghnf5E64ZVHfVrPp2mGAVYv2uAaJvtkaJP`.
- Allowed discriminator in `rules.ts`:
  - `swap`: `f8c69e91e17587c8` (`sha256("global:swap")[0..8]`).
  - Verified on Solana mainnet transactions on 2026-12-11:
    - Direct swap: `47fEb8GhBjZMvGSCcH156XCV9PyKkzFoPf1v9qyMppN3MsjWmDc6kzsQ3rsdZ8kqdLJeK7R7wWU3Vo8nYq9yvUJa`
    - CPI swaps: `4Tjh3R1X8gMhNYbhreKK9yFbpicYfNTDbToZCq75gdHCGMDzwpgnKH11VbjoWR3xJjcNdgRHPTZNab6qzYB7hRsp`
      and `63dQHEGZYuD2gg4RRDKNch6mb78iig2FY8R5LbBa9cdwF7MGTWZ5JEqgQtBMvCjR9YbxRH2bB47F6Z5Gh6xpRFMw`.
- Leading instruction data layout (observed consistently across all three mainnet swaps on
  2026-12-11 and matching error codes `41202`–`41204` in `docs/error-codes`):
  - `[0..8]`: Anchor discriminator (`f8c69e91e17587c8`).
  - `[8..16]`: `amount_in` (`u64` LE) — must equal `request.amount`.
  - `[16..24]`: `expect_amount_out` (`u64` LE) — must equal the re-quoted `outputAmount`.
  - `[24..32]`: `min_return` (`u64` LE) — must sit in `[floorAfterSlippage(quotedOut, slippageBps),
    quotedOut]`.
- Leading account slots (observed on mainnet `47fEb8Gh...` and `4Tjh3R1X...`, 2026-12-11):
  - `[0]` taker (`ws`), `[1]` input mint, `[2]` output mint, `[3]` router authority PDA
    (`6TYDxGmVxkBPBmEfnmLXx6jVff9LknsjRHqdTjVyZmG8`), `[4]` optional commission recipient
    (`HuTkmnrv...` sentinel when absent), `[5]` optional positive-slippage recipient
    (`HuTkmnrv...` sentinel when absent), `[6]` input token program, `[7]` output token program,
    `[8]` ATA program, `[9]` System program, `[10]` `__event_authority` PDA
    (`275r6rNn5nRKn3ZWPC5fxdi6e42nHEaYTkmUCDxF1uxj`), `[11]` router program, `[12]` taker input
    ATA (`w`), `[13]` taker output ATA (`w`).
- Transaction versions (v0 and V1 / SIMD-0385):
  - LiquidMesh announced switching `POST /v1/sol/swap` from v0 to Solana V1 transactions
    (SIMD-0385: first byte `0x81`, up to `4,096` bytes, up to `64` accounts, no address lookup
    tables, compute unit limit and priority fee lamports in message config header) around
    2026-11-20. Sampled mainnet transactions on 2026-12-11 were still v0.
    Source: https://docs.liquidmesh.io/changelog/solana-swaps-switching-to-v1-transactions
    (2026-12-11) and https://docs.liquidmesh.io/reference/post_v1-sol-swap (2026-12-11).
  - `@solana/kit` `8.6.0` natively decodes both v0 (`version: 0`) and V1 (`version: 1`)
    transactions via `getTransactionDecoder().read` and `getCompiledTransactionMessageDecoder().read`.
    We verify exact byte consumption (no trailing bytes), reject legacy messages, reject more
    than 1 signature or a fee payer other than the taker, discard only `ComputeBudget` and ATA
    `Create`/`CreateIdempotent` instructions, and require exactly one `HuTkmnrv...` swap
    instruction.
  - For v0 transactions, we resolve `addressTableLookups` read-only through `deps.rpc`
    (`fetchLookupTables`) and return those table addresses in `SwapParts.lookupTables`.
  - For V1 transactions (which carry no lookup tables), we return LiquidMesh's shared lookup
    table `8yaum345f4TErAhc3i12KD4mSk2THggKNbqQRigwCree` (verified active on mainnet slot
    `480183102`, 217 addresses starting with `HuTkmnrv...`, present in sampled mainnet swaps) so
    our v0 composer can compress the transaction within the 1,232-byte v0 packet limit. V1 routes
    too large to fit v0 even with the shared table fail closed at v0 compilation in the composer.

## Error codes

Source: https://docs.liquidmesh.io/docs/error-codes (2026-12-11),
https://docs.liquidmesh.io/docs/access-eligibility-and-ip-screening (2026-12-11),
https://docs.liquidmesh.io/docs/overview (2026-12-11), and
https://docs.liquidmesh.io/reference/quote-3 (2026-12-11).

- `rate_limited` (also trips pace gate): HTTP `429`, or code `40001`.
- `no_route`: codes `20001` (path not found), `40102` (path not found / unsupported DEX),
  `40103` (amount too small), `40104` (insufficient liquidity), `40105` (no liquidity),
  `40106` (price impact too high), `41106` (insufficient liquidity on swap), `42000` (Security
  Engine rejection: risky token or address), `42107` (restricted bStock).
- `unavailable`: HTTP `401`/`403` (other than `42107`), HTTP `5xx`, codes `42103` (invalid API
  key), `42104` (invalid IP), `42106` (IP restricted by compliance check), `41107` (outdated
  params), `41108` (timestamp outdated), `50001`, `51002`, `51110`, `51111`.
- `timeout`: HTTP `408`, `504`, or transport abort/timeout.
- `invalid_response`: HTTP `400` with `40101` (invalid input), `42102` (unknown path), malformed
  JSON, or unexpected error codes.

## Unverified until a key

No API key or whitelisted wallet was available during implementation. The following items can
only be confirmed with a live authenticated call using `LIQUIDMESH_API_KEY`,
`LIQUIDMESH_PRIVATE_KEY`, and a Portal-whitelisted `LIQUIDMESH_TEST_WALLET`:

1. Live Ed25519 JWT acceptance by `api.liquidmesh.io` (exact `tim` tolerance, `iat`/`exp`
   handling, whether `pathWithQuery` with URL-encoded query parameters matches the gateway's
   canonical preimage).
2. Exact JSON types in live `GET /v1/sol/quote` responses (whether `inputAmount`, `outputAmount`,
   `routePlans[].amount` arrive as JSON strings or integers, whether `priceImpactPct` is a
   fraction or percentage and its sign, and whether `msg` vs `message` is used on HTTP 200).
3. Whether `POST /v1/sol/swap` currently returns v0 or V1 transactions by default without
   `useSolanaV1`, and whether `useSolanaV1: false` vs omitted behaves identically after the
   announced 2026-11-20 V1 switch.
4. Exact live `POST /v1/sol/swap` `swap` instruction layout for wSOL (`So111...112`) swaps:
   confirming that `accounts[4]` and `accounts[5]` equal `HuTkmnrv...` when `commission` and
   `posSlippage` are omitted, `accounts[12]`/`accounts[13]` equal the taker's wSOL/SPL ATAs, and
   `data[8..32]` carries `amount_in`, `expect_amount_out` (`=== quote.out`), and `min_return`
   (`>= floorAfterSlippage`).
5. Whether live V1 swap routes for common pairs (wSOL -> USDC, wSOL -> JUP) fit inside the
   1,232-byte v0 packet limit once recomposed with our Lighthouse guards and compressed using the
   shared lookup table `8yaum345f4TErAhc3i12KD4mSk2THggKNbqQRigwCree`.
6. Live HTTP status and body shapes for rate-limit (`40001` / HTTP `429` + `Retry-After`) and
   no-route (`20001` / `40102`–`40106`) responses.
