# Binance Wallet Web3 API (Trading API, Solana)

Facts we rely on, with the date and official source. Re-check them when a live test fails or a
vendor page changes, and update this file in the same commit.

## Endpoints

- Base URL: `https://web3.binance.com`. Every Web3 Trading API path starts with `/build/api/v1/...`.
  Solana chain identifier: `binanceChainId=CT_501`.
  Source: https://web3.binance.com/en/dev-docs/authentication (2026-12-11) and
  https://web3.binance.com/en/dev-docs (Trading API / DEX Aggregator, 2026-12-11).
- Quote: `GET /build/api/v1/dex/aggregator/quote` (needs no wallet).
  - Parameters we send: `binanceChainId=CT_501`, `amount` (raw smallest units, decimal string),
    `fromTokenAddress`, `toTokenAddress`.
  - Envelope: `{ code: 0, msg: string, data: Route[], timestamp?: number }`.
  - `data[]` contains one candidate route per liquidity vendor (e.g. Jupiter, LiquidMesh, DFlow),
    each with `quoteId` (~30 s TTL), `executionMode` (`"SWAP"` or `"RFQ"` — we take `"SWAP"` only;
    `"RFQ"` is for tokenized equity/RWA flows and is ignored), `vendorName`, `binanceChainId`,
    `fromToken`, `toToken`, `fromTokenAmount`, `toTokenAmount`, optional `feeAmount`, optional
    `priceImpactPercent`, and optional `dexRouterList[]`.
  - `/quote` takes no slippage parameter and returns no minimum; we compute
    `floorAfterSlippage(out, slippageBps)` for the offer floor and re-quote before building.
  Source: https://web3.binance.com/en/dev-docs (DEX Aggregator `/quote`, 2026-12-11).
- Build: `GET /build/api/v1/dex/aggregator/swap-instruction` (Solana only; returns uncompiled
  instructions and lookup table addresses for local v0 composition).
  - Parameters we send: `binanceChainId=CT_501`, `amount`, `fromTokenAddress`, `toTokenAddress`,
    `userWalletAddress` (real taker), `slippagePercent` (percent string, e.g. `"0.5"` for 50 bps;
    Solana documented range `[0, 99.9]`, capped locally at `MAX_SLIPPAGE_BPS = 1000` / `10%`),
    `quoteId` (from a fresh `/quote` call).
  - Parameters we never send: `autoSlippage`, any referral / integrator fee percentage or fee
    recipient wallet, priority fee, or tip parameters.
  - Envelope: `{ code: 0, msg: string, data: { routerResult, tx, instructionLists, addressLookupTableAccount } }`.
  - Response fields read:
    - `routerResult`: same route shape as a `/quote` item (`binanceChainId`, `vendorName`,
      `fromToken`, `toToken`, `fromTokenAmount`, `toTokenAmount`, `feeAmount`,
      `priceImpactPercent`, `dexRouterList`).
    - `tx`: `from` (must equal taker), `to` (must equal `BINANCE_ROUTER_PROGRAM`; note that the
      published docs example mistakenly shows another aggregator's router in `tx.to`, whereas live
      Solana execution uses Binance's router below), `minReceiveAmount` (raw u64 decimal string),
      `slippagePercent` (must equal our requested slippage).
    - `instructionLists[]`: `{ programId, accounts: [{ pubkey, isSigner, isWritable }], data }`
      (base64). Setup, cleanup and compute-budget instructions are validated and discarded; we keep
      only the single allowlisted swap instruction.
    - `addressLookupTableAccount[]`: optional ALT addresses (deduplicated; capped at 16).
  Source: https://web3.binance.com/en/dev-docs (DEX Aggregator `/swap-instruction`, 2026-12-11).

## Authentication

- Required headers on every request:
  - `X-OC-APIKEY`: API key (`BINANCE_API_KEY`).
  - `X-OC-TIMESTAMP`: current UTC time in ISO-8601 format with milliseconds, e.g.
    `2026-05-11T10:08:57.715Z` (`new Date(ms).toISOString()`). Allowed clock skew defaults to
    ±5,000 ms (optional `X-OC-RECV-WINDOW` up to `60000`).
  - `X-OC-SIGN`: `Base64(HMAC-SHA256(secret, prehash))` using `BINANCE_API_SECRET`.
  - `X-OC-NONCE` (optional in gateway, always sent by us): unique per-request anti-replay token.
    If omitted, the gateway falls back to `X-OC-SIGN`, so two identical requests within the same
    millisecond are rejected as replays (`40103`).
  Source: https://web3.binance.com/en/dev-docs/authentication (2026-12-11).
- Prehash string: `timestamp + METHOD + pathWithQuery + body`, with uppercase HTTP method.
  **Critical rule:** `pathWithQuery` MUST include the `/build` prefix (e.g.
  `/build/api/v1/dex/aggregator/quote?binanceChainId=CT_501&...`). Omitting `/build` causes
  `40102 Invalid signature`. For `GET`, `body` is empty.
  Source: https://web3.binance.com/en/dev-docs/authentication (2026-12-11).
- Unauthenticated live probe on 2026-12-11 (`GET https://web3.binance.com/build/api/v1/dex/aggregator/quote?binanceChainId=CT_501&amount=100000000&fromTokenAddress=So111...112&toTokenAddress=EPjFW...t1v`)
  returned HTTP `401` with header `x-oc-blocked-by: AuthenticationFilter/40101` and body
  `{"timestamp":1796987980952,"msg":"API Key is required","data":"","code":40101}` (confirming
  `code` is a JSON integer).
- Never log `X-OC-APIKEY`, `X-OC-SIGN`, `BINANCE_API_KEY`, or `BINANCE_API_SECRET`.

## Rate limits

- Four concurrent limits apply to authenticated Web3 API traffic:
  - Per endpoint: **5 requests/second** default (`BINANCE_PACE`: `intervalMs: 200`,
    `backOffMs: 10_000`).
  - Per API key: 1,200 requests / 60 s (`X-OC-RateLimit-Remaining`).
  - Per IP: 1,200 requests / 60 s (`X-OC-RateLimit-Limit`).
  - Per user: 6,000 requests / 60 s (`X-OC-Used-Weight`).
- Exceeding any limit returns HTTP `429` (code `42900`) with a `Retry-After` header; we feed
  `Retry-After` (capped at `MAX_BACKOFF_MS`) into the provider's pace gate.
  Source: https://web3.binance.com/en/dev-docs/authentication (Rate Limits, 2026-12-11).

## Error codes

- `40101`: Invalid / missing API key → `unavailable`.
- `40102`: Invalid `X-OC-SIGN` signature → `unavailable`.
- `40103`: Timestamp outside recv window or replayed nonce → `unavailable`.
- `40104`: Permission denied for endpoint → `unavailable`.
- `40301`: Service not available in region (prohibited jurisdiction) → `unavailable`.
- `40302`: Proxy or VPN detected → `unavailable`.
- `40401`: `quoteId` expired (~30 s TTL) → `unavailable`.
- `40421`: Insufficient liquidity / no active vendor for pair → `no_route`.
- `40441`: No valid quote from any vendor → `no_route`.
- `40461`: Swap routing / execution unavailable for pair → `no_route`.
- `40463`: Price impact exceeds protection threshold (default 90%) → `no_route`.
- `42900` (or HTTP `429`): Rate limit exceeded → `rate_limited` (with `Retry-After` back-off).
- `50000`: Internal server error, please retry later → `unavailable`.
- `50001`: Service temporarily unavailable, please retry later → `unavailable`.
  Source: https://web3.binance.com/en/dev-docs (Authentication, Trading API errors, Prohibited
  Regions, 2026-12-11).

## On-chain router program and discriminators

- Router program: `BinAnceLh73MadMEF4zdi47Q3FN2kfMuQHG3fzuhhbs5` (executable on Solana mainnet,
  owned by `BPFLoaderUpgradeab1e11111111111111111111111`, inspected via Solana mainnet RPC
  2026-12-11; native 1-byte instruction tags, no on-chain Anchor IDL).
- Mainnet transactions inspected on 2026-12-11 (all succeeded on mainnet):
  - `4v3PZJZrkdPvwfVjew3M2XNyCWs7Q8PFiPJDYzsGMWQkBxZwmQkYHfs5ggBs3CHVmFVyMtTzkUTDnxsorPfZZ77N`
    (slot 480174690, SOL → USDC via DFlow `DF1ow4...`, 49 account metas, 161-byte data)
  - `QJNR664mAyJFoWUqLaJe4NJtFPdzZa3kSsBgopzTxVFsnmYwCBenXey7Z6rwH6NuZ8LGX4x6tBKc2WQJS1sBtiT`
    (slot 480179563, via Jupiter v6 `JUP6Lk...`, 42 account metas, 71-byte data, preceded by
    `BatchCreateTokenAccounts`)
  - `FuXpiTNh2bdHs37FWrVx3WfiEdTBpaAJotPpbKMNKXFAN2cFbEusGwXXLEQyEg98qf7wRnq947rKGZbn8rFmEaP`
    (slot 480181700, via LiquidMesh `HuTkmn...`, 48 account metas, 114-byte data, preceded by
    `BatchCreateTokenAccounts`)
  - `4x7RPonvnRsw8grU6uGS2VapQaPZtA9MCKqNRPt54xa7RxY779GdYrMd8Yh4cuLn7WUhQpGKnssHA38CcATemPDF`
    (slot 480182587, multi-hop via LiquidMesh `HuTkmn...`, 96 account metas, 162-byte data)
  - `4Tjh3R1X8gMhNYbhreKK9yFbpicYfNTDbToZCq75gdHCGMDzwpgnKH11VbjoWR3xJjcNdgRHPTZNab6qzYB7hRsp`
    (multi-hop via LiquidMesh `HuTkmn...`, 102 account metas, 158-byte data)
- Instruction discriminators (1-byte tag at `data[0]`):
  - `0x11` — `SwapWithPositiveSlippageV4` (**ALLOWED** in `BINANCE_RULES`):
    - Accounts (minimum 12): `[0]` inner DEX router program (must be read-only and match the
      `BINANCE_INNER_PROGRAMS` allowlist entry for `routerResult.vendorName`: Jupiter v6
      `JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4`, LiquidMesh
      `HuTkmnrv4zPnArMqpbMbFhfwzTR7xfWQZHH1aQKzDKFZ`, or DFlow
      `DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH`), `[1]` taker (signer, writable), `[2]` taker
      source ATA (writable), `[3]` source mint, `[4]` source token program, `[5]` taker destination
      ATA (writable), `[6]` destination mint, `[7]` destination token program, `[8]`/`[9]` Binance
      collection accounts (writable; pinned `accounts[8] === accounts[9]` on fee-free swaps),
      `[10]` System program, `[11]` router config/authority PDA, `[12..]` inner CPI accounts.
    - Data layout (minimum 35 bytes, observed across all 5 sampled mainnet swaps):
      - `0`: `0x11` (u8 discriminator)
      - `1..8`: order id (8 bytes)
      - `9..16`: `inAmount` (u64 LE; matched exact input spent in all 5 sampled txs)
      - `17..20`: 4 bytes (observed `0` in all sampled mainnet swaps; enforced `=== 0` fail-closed;
        see Unverified below)
      - `21..28`: `expectOut` (u64 LE; matched quoted output ceiling in all 5 sampled txs)
      - `29..30`: 2 bytes (observed `0` in all sampled mainnet swaps; enforced `=== 0` fail-closed;
        see Unverified below)
      - `31..34`: `cpiDataLen` (u32 LE; `35 + cpiDataLen === data.length` in all 5 sampled txs)
      - `35..`: embedded inner DEX CPI instruction data.
    - Multi-hop routes repeat shared accounts in the meta list (up to 96–102 metas observed on
      mainnet while staying within Solana's 256-key v0 limit), so Binance's instruction parser
      caps account metas at 256 and lets `compileV0` enforce the 256-key / 1,232-byte limits.
  - `0x07` — `BatchCreateTokenAccounts` (**NOT** in `BINANCE_RULES`; discarded as setup after
    strict layout validation): `data` is 1 byte (`0x07`), accounts are
    `[payer=taker, System, ATA_PROGRAM, ...(tokenProgram, owner, mint, account)]`. Our composer
    creates only the taker's own ATAs and never creates third-party collection accounts at the
    user's cost; if Binance's collection account for a token does not already exist on chain,
    simulation fails cleanly rather than charging rent to the user.
  - `0x09` — router wSOL close (**NOT** in `BINANCE_RULES`; discarded as cleanup only when it
    matches `[owner=taker, dest=taker, TOKEN_PROGRAM, takerWsolAta]` on a SOL leg).

## Fees and positive slippage

- We send no referral/integrator fee parameters and refuse any response carrying a non-zero
  `feeAmount`, non-zero `platformFee`, non-zero 0x11 fee bytes (`data[17..20]` / `data[29..30]`),
  or split `accounts[8]`/`accounts[9]`. We also defensively refuse any token object carrying a
  non-zero `taxRate` or `isHoneyPot !== false` when present (Binance's public Trading API docs do
  not specify `taxRate`/`isHoneyPot` on `/quote` token objects—token security endpoints expose
  `taxRateBuy`/`taxRateSell` and simulation checks separately—so exact field presence is listed
  under Unverified below; Source: https://web3.binance.com/en/dev-docs, 2026-12-11).
- **Positive slippage retention:** `SwapWithPositiveSlippageV4` sweeps output above `expectOut`
  (`data[21..29]`) into Binance's collection account (`accounts[8]`/`[9]`). In mainnet tx
  `4v3PZJZrkd...` (2026-12-11), the user received exactly `expectOut` (`500,236,169` USDC raw).
  Consequently, a Binance quote is an output ceiling even when `feeAmount` is null. At build time
  we fetch a fresh `/quote` and immediately call `/swap-instruction` with its `quoteId`, refusing
  if `/swap-instruction` switches `vendorName`, returns `toTokenAmount < freshQuote.out`, or
  encodes `expectOut < toTokenAmount` in the instruction.

## Regions and terms

- Official prohibited regions list (strict server and Developer Portal IP enforcement, no
  exemptions): United States (including Guam, Northern Mariana Islands, Puerto Rico, U.S. Virgin
  Islands, American Samoa, U.S. Minor Outlying Islands), United Kingdom (`GB`), Canada,
  Netherlands, Iran, Cuba, North Korea, and Crimea / DPR / LPR regions of Ukraine; Japan is
  conditional. Both server IP and client IP/KYC are screened (`40301`/`40302`); never proxy
  around regional blocks.
  Source: https://web3.binance.com/en/dev-docs/web3-api-prohibited-regions (2026-12-11).
- Terms of Use: https://www.binance.com/en/terms (checked 2026-12-11; API access is subject to
  separate Binance Web3 API terms presented when creating an API key; the operator must review and
  accept them before configuring `BINANCE_API_KEY` / `BINANCE_API_SECRET`).

## Unverified until a key

No `BINANCE_API_KEY` / `BINANCE_API_SECRET` was available when authoring this provider
(2026-12-11). The following must be verified on the first keyed run (`UPB_LIVE=1` running
`binance.live.test.ts`):

1. Exact JSON wire types of `/quote` and `/swap-instruction` responses (confirm `code` is integer
   `0`, confirm `fromTokenAmount`/`toTokenAmount`/`minReceiveAmount` are decimal strings, confirm
   exact `vendorName` spellings against `BINANCE_INNER_PROGRAMS` (`Jupiter`, `LiquidMesh`,
   `DFlow`), confirm whether `fromToken`/`toToken` carry `taxRate`/`isHoneyPot` fields, and
   confirm `dexRouterList` shape across every active Solana vendor).
2. Confirm that `tx.to` returned by `/swap-instruction` is always
   `BinAnceLh73MadMEF4zdi47Q3FN2kfMuQHG3fzuhhbs5` (and not an alternate router) and that
   `SwapWithPositiveSlippageV4` (`0x11`) is the only swap discriminator emitted for Solana swaps.
3. Confirm that `quoteId` returned by `/quote` pins `vendorName` and `toTokenAmount` on the
   subsequent `/swap-instruction` call (and verify whether `expectOut` at `data[21..29]` always
   equals `routerResult.toTokenAmount`).
4. Confirm that bytes `17..20` and `29..30` of `SwapWithPositiveSlippageV4` data are always `0`
   and `accounts[8] === accounts[9]` on fee-free `/swap-instruction` responses (our parser
   enforces both fail-closed).
5. Confirm whether `/swap-instruction` always uses the taker's canonical wSOL ATA for SOL legs
   (both SOL → token and token → SOL) rather than a `createAccountWithSeed` temporary account.
6. Confirm the exact `priceImpactPercent` sign convention and whether all Solana pairs return
   `dexRouterList` or if some vendors omit it.
7. Confirm whether any additional setup/cleanup instructions appear in `instructionLists` on
   SOL → USDC and USDC → SOL swaps beyond ComputeBudget, ATA, System wrap, Token SyncNative/Close,
   router `0x07` `BatchCreateTokenAccounts`, and router `0x09` close.
