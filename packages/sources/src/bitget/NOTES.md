# Bitget Wallet (Web3 Trading API, Instruction Mode, Solana)

Facts we rely on, with the date and official source. Re-check them when a live test fails or a
vendor page changes, and update this file in the same commit.

## Endpoints

- Base URL: `https://bopenapi.bgwapi.io`. Solana chain identifier: `sol`.
  Source: https://web3.bitget.com/en/docs/authentication (2026-12-11) and
  https://web3.bitget.com/en/docs/authentication/supported-chains (2026-12-11).
- Quote: `POST /bgw-pro/swapx/pro/quote` (needs no wallet; `needsWallet: false`).
  - Parameters we send:
    - `fromChain: "sol"`, `toChain: "sol"`
    - `fromContract`: sell mint (wSOL mint `So11111111111111111111111111111111111111112` for SOL)
    - `toContract`: buy mint (wSOL mint for SOL)
    - `fromAmount`: canonical positive decimal integer string (raw smallest units)
    - `amountUnit: "wei"` (required; omitting it switches to human-readable token units where `"1"` means 1 whole token)
    - `feeRate: 0` (required; omitting `feeRate` applies the channel's default fee)
    - `solTxVersion: "v0"` (our composer builds v0 transactions with ALTs; never `"v1"` or `"preferV1"`)
    - `solMaxAccounts: "36"` (string; leaves room for our compute budget, setup/cleanup, Lighthouse guards and tip within 1,232 bytes)
  - Parameters we never send: `estimateGas`, `feeRecipientEnabled`, `feeRecipientAddress`, `skipCache`.
  - Envelope: `{ status: 0, error_code?: 0, data: { toAmount, amountUnit, market, estimateRevert?, slippage?, computeUnits?, gasLimit? } }`.
  - `/quote` does not return `minToAmount` or per-pool hops; we compute `floorAfterSlippage(out, slippageBps)` for the offer floor and store `market` in the server-only quote payload so `/swap` re-quotes that channel for the real taker.
  - Note on `estimateRevert`: the docs note that omitting `fromAddress` causes Bitget to use a default address for gas estimation, which can produce `estimateRevert: true` even for valid routes (shown in the docs' own `/quote` response example). We therefore do not refuse `/quote` solely on `estimateRevert`; our order pipeline always simulates the composed transaction for the real taker.
  Source: https://web3.bitget.com/en/docs/trading/instruction-mode (2026-12-11).
- Build: `POST /bgw-pro/swapx/pro/swap` (re-quotes the chosen `market` for the real taker and returns Solana instructions).
  - Parameters we send: all `/quote` parameters above, plus:
    - `fromAddress`: taker wallet
    - `toAddress`: taker wallet
    - `market`: channel name returned by `/quote`
    - `slippage`: numeric percentage (e.g. `0.5` for `50` bps; capped at `MAX_SLIPPAGE_BPS` = `1000` bps / `10%` upfront to match `floorAfterSlippage`, stricter than Bitget's `< 100%` ceiling)
    - `requestMod: "simple"` (returns `toAmount` and `minToAmount` in `wei`)
  - Parameters we never send: `feePayer`, `executorAddress`, `feeRecipientEnabled`, `feeRecipientAddress`, `solTxVersion: "v1"`.
  - Endpoints we never call: `/bgw-pro/swapx/pro/swapr` (restricted solver/payment quota), `/bgw-pro/swapx/pro/send` (our server broadcasts via our own send path), `/bgw-pro/swapx/pro/signBgwSolTx` (cosigner/fee-exempt path; our policy requires the wallet to be the sole signer).
  - Response fields read:
    - `amountUnit` (must echo `"wei"`, else refused)
    - `market` (must echo the requested `market`)
    - `version` (when present, must be `"v0"`; `"v1"` is refused)
    - `toAmount` and `minToAmount` (raw decimal integer strings parsed to `bigint`, never via `Number`; `minToAmount` must satisfy `floorAfterSlippage(toAmount, slippageBps) <= minToAmount <= toAmount`)
    - `deadline` (required positive integer order timeout in seconds; missing, zero, negative, or non-integer values are refused fail-closed)
    - `computeUnits` (optional integer hint, never trusted above composer caps)
    - `instructionLists[]`: `{ programId, accounts: [{ pubkey, isSigner, isWritable }], data }` (base64). Helper instructions (`ComputeBudget`, `System`, `SPL Token`, `Token-2022`, `ATA`) are discarded after checking `onlyTakerSigns`; we require **exactly one** allowlisted router swap instruction and refuse unknown programs, extra signers, or multiple router instructions.
    - `addressLookupTableAccount[]`: ALT addresses (deduplicated, capped at `MAX_LOOKUP_TABLES`).
    - Fee / sponsor fields if echoed (`swapFee`, `fee`, `platformFee`, `appFee`, `feeRate`, `feeDueAmount`, `feeRecipientAddress`, `feeRecipientEnabled`, `feePayer`, `executorAddress`, `fromAddress`, `toAddress`): any non-zero fee (including `fee.appFee`, `fee.platformFee.items`, and non-USD `amount`/`rate`/`feeRate`/`feeDueAmount`), non-`false` `feeRecipientEnabled`, fee recipient, or non-taker payer/recipient is refused fail-closed.
  Source: https://web3.bitget.com/en/docs/trading/instruction-mode (2026-12-11).

## Authentication

- Required headers on every request:
  - `x-api-key`: API key (`BITGET_API_KEY`, issued via https://portal-web3.bitget.com).
  - `x-api-timestamp`: Unix timestamp in milliseconds as a decimal string (`String(now)`). Requests whose clock drift exceeds `±10 minutes` from server time are rejected.
  - `x-api-signature`: `Base64(HMAC-SHA256(BITGET_API_SECRET, contentJson))`, where `BITGET_API_SECRET` is supplied by Bitget support.
  Source: https://web3.bitget.com/en/docs/authentication (2026-12-11).
- Signing payload (`contentJson`):
  - Flat JSON object with keys sorted lexicographically (ascending UTF-16 code unit order), serialized as compact JSON with no spaces:
    - `"apiPath"`: request path without query string (e.g. `"/bgw-pro/swapx/pro/quote"`)
    - `"body"`: the exact raw UTF-8 JSON body string sent on the wire (`""` when empty), encoded as a JSON string value (so quotes inside the body are escaped)
    - one string entry per query parameter (none for our POST endpoints)
    - `"x-api-key"`: API key
    - `"x-api-timestamp"`: millisecond timestamp string
  - Cross-checked against both the Go/Java/Node examples on https://web3.bitget.com/en/docs/authentication and the official MIT TypeScript SDK https://github.com/bitgetwallet/tob-api-sdk-ts/blob/main/auth.ts (2026-12-11).
  - Our provider passes the exact signed string via `rawBody` in `providerCall` so the bytes signed are guaranteed identical to the bytes sent.
  - Live unauthenticated probe on 2026-12-11 (`POST https://bopenapi.bgwapi.io/bgw-pro/swapx/pro/quote`, body `"{}"`, `User-Agent: node`) returned HTTP `400` with plain-text body `"missing header x-api-key"`.
  - Never log `x-api-key`, `x-api-signature`, or `BITGET_API_SECRET`.

## Native SOL vs wSOL

- Bitget's API represents native SOL as `""` (empty string) in `fromContract` / `toContract`.
  Source: https://web3.bitget.com/en/docs/authentication/supported-chains (2026-12-11).
- Our composer wraps SOL into the taker's wSOL ATA before the Lighthouse input guard, asserts token-amount deltas on the taker's input and output ATAs, and closes the wSOL ATA after the output guard. We therefore always pass the wSOL mint (`So11111111111111111111111111111111111111112`) rather than `""`, and require the returned swap instruction to spend from the taker's input ATA and deliver to the taker's output ATA (the wSOL ATA for SOL). Any route that wraps or unwraps native SOL through a temporary account instead of using the taker's wSOL ATA is refused fail-closed.

## Markets, swap programs and discriminators

- Markets documented by Bitget: `jupiter`, `jupiter.router`, `bgwaggregator` / `bgwAggregator` (Fast Mode on Solana), `bgwaggregatorplus` (Full Mode RFQ+AMM, enabled on request).
  Source: https://web3.bitget.com/en/docs/trading/instruction-mode (2026-12-11) and
  https://web3.bitget.com/en/docs/features/aggregator-dual-channel (2026-12-11).
- Note on compute-budget marker: the official Solana v0 docs example attaches a read-only marker account `jitodontfront111111111111111111BitgetWaLLet` to a `ComputeBudget` instruction. We discard all provider `ComputeBudget` instructions and write our own.
- Neither router program publishes an on-chain Anchor IDL account (verified via `getMultipleAccounts` on Solana mainnet 2026-12-11: derived IDL PDAs `GJj4hhhWJj6WSmdLMGyXvCw9YoBwhHJnMDNmfx8zue1d` and `FYaXtTTfJjxFLF4nN9PbHvxv4vNpFeSRoUszawq82f7v` do not exist). Both programs are BPF-upgradeable and not source-verified; our Lighthouse guards and effects checks bound every execution.
- Allowed swap programs and discriminators in `rules.ts` (one router instruction per build; mixing routers in one build is refused):
  1. **`JUPSjgjMFjU4453KMgxhqVmzep6W352bQpE4RsNqXAx`** (Bitget Wallet Swap Router — appears in both Solana examples on https://web3.bitget.com/en/docs/trading/instruction-mode, checked 2026-12-11; mainnet account read 2026-12-11: executable BPF upgradeable, `programData: 5jgxahubSx61EPFSGpnYx8BrHhQQQCDi1AGoyH53wUiQ`, deployed slot `407177305`, upgrade authority `9hdBK7FUzv4NjZbtYfm39F5utJyFsmCwbF9Mow5Pr1sN`):
     - `shared_accounts_route_v2` (`d19853937cfed8e9` = `sha256("global:shared_accounts_route_v2")[0..8]`): decoded directly from the base64 instruction data (`0ZhTk3z+2Ok...`) in Bitget's official Solana `instruction-mode` docs examples (2026-12-11). Follows Jupiter v6 layout: accounts `0: program_authority (r)`, `1: user_transfer_authority (taker, s)`, `2: source_token_account (taker input ATA, w)`, `3: program_source_token_account (w)`, `4: program_destination_token_account (w)`, `5: destination_token_account (taker output ATA, w)`, `6: source_mint`, `7: destination_mint`, `8: source_token_program`, `9: destination_token_program`; args `id u8`, `in_amount u64`, `quoted_out_amount u64`, `slippage_bps u16`, `platform_fee_bps u16`, `positive_slippage_bps u16`, `route_plan vec`. Note: decoding the official docs example (`fromAmount: "0.5"` USDT, `slippage: 1`, `feeRate` omitted) yields `in_amount = 500000`, `quoted_out_amount = 497501`, `slippage_bps = 100`, `platform_fee_bps = 50` (0.50%), confirming why `feeRate: 0` and on-chain byte verification of `platform_fee_bps === 0` and `positive_slippage_bps === 0` are mandatory.
     - `route_v2` (`bb64facc31c4af14` = `sha256("global:route_v2")[0..8]`): Jupiter v6 direct swap layout: accounts `0: user_transfer_authority (taker, s)`, `1: user_source_token_account (taker input ATA, w)`, `2: user_destination_token_account (taker output ATA, w)`, `3: source_mint`, `4: destination_mint`, `5: source_token_program`, `6: destination_token_program`, optional `7: destination_token_account`; args `in_amount u64`, `quoted_out_amount u64`, `slippage_bps u16`, `platform_fee_bps u16`, `positive_slippage_bps u16`, `route_plan vec`.
  2. **`s7SunwrPG5SbViEKiViaDThPRJxkkTrNx2iRPN3exNC`** (Bitget Wallet Aggregator Router — active Solana mainnet router for `bgwaggregator`; mainnet account read 2026-12-11: executable BPF upgradeable, `programData: DEcSydUJGmtg4SSpvaNfsqSikXnT2evjEwGXmoRPgj8D`, deployed slot `479768025`, upgrade authority `22WRsfxoB9A6ctwD7735eyYxJidWsVbSvXQKcPAtaywB`):
     - `swap_spl_spl_v3` (`4d639b2e421598ab` = `sha256("global:swap_spl_spl_v3")[0..8]`): verified on finalized Solana mainnet txs `4N4S8ydDChWtMbMHA38vFTPAowiEXoiVNmUZaJeqPAuaaqNLbdwvaYjQTiwCwnqegEyRPchUf2N7r6ezCiffbWfa` and `3VWTas6NP4EL...` (log `Instruction: SwapSplSplV3`, 2026-12-11). Accounts: `0: router_state (w)`, `1: payer (taker)`, `2: source_owner (taker, s)`, `3: destination_owner (taker)`, `4: router_authority (w)`, `5: source_mint (r)`, `6: destination_mint (r)`, `7: source_token_program (r)`, `8: destination_token_program (r)`, `9: source_token_account (taker input ATA, w)`, `10: destination_token_account (taker output ATA, w)` (followed by router vaults and fee accounts `11..16`). Data (exact length `64 + 5 * N`): `disc[0..8]`, `id u8 @ 8` (opaque, not a fee flag), `in_amount u64 LE @ 9`, `quoted_out_amount u64 LE @ 17`, `min_out_amount u64 LE @ 25`, `slot_count u8 @ 33`, `steps_len u32 LE @ 34` (`N >= 1`), `N` × 5-byte steps (`dex_id u8, in_idx u8, out_idx u8, weight_bps u16 LE`), trailing `commission_bps u16 LE` (e.g. `50` in `4N4S8yd...` transferring 50 bps to fee ATA `[15]`), `fixed_fee u64 LE` (e.g. `125,663` in `3VWTas6...` transferring to fee ATA `[16]`), and `trace_id[16]`. Both `commission_bps` and `fixed_fee` must be `0`.
     - `swap_spl_white_v4` (`9863aef360e0631a` = `sha256("global:swap_spl_white_v4")[0..8]`): verified on finalized Solana mainnet tx `2LJ7GcAU7ZqpTfvT4MhJWmicGgqR8XvKf93KiNDvASUgzAv8rMCTiAgoVqQZkskco2hC4RurfADN3wfXAB1VL1BB` (log `Instruction: SwapSplWhiteV4`, 2026-12-11) and sibling v4 txs `3dYe3VqN9uQd...` / `VjCY7kXoTRTY...` (2026-12-11). Accounts include `4: optional_whitelist_account` (must equal `s7SunwrPG5SbViEKiViaDThPRJxkkTrNx2iRPN3exNC`, Anchor `Option::None` sentinel), shifting `5: router_authority`, `6: source_mint`, `7: destination_mint`, `8: source_token_program`, `9: destination_token_program`, `10: source_token_account (taker input ATA, w)`, `11: destination_token_account (taker output ATA, w)`. Data: same 38-byte header through `steps_len`, followed by `N` steps of `5 B + Option<Vec<u8>>` (`0x00` = None, `0x01 + u32 len + len B` = Some), followed by exact 41-byte tail (`25 B` fee/commission/partner block carrying `fixed_fee u64 LE` at `+1` and `commission_bps u16 LE` at `+9` — e.g. `50` in `2LJ7GcA...` transferring 50 bps output fee to fee ATA `[16]` — plus `trace_id[16]`). All 25 trailing fee bytes must be `0`.
- Deliberately excluded from `rules.ts` (refused by parser and `checkPolicy`):
  - Native-SOL swap variants of `s7SunwrPG5SbViEKiViaDThPRJxkkTrNx2iRPN3exNC` observed on mainnet 2026-12-11: `swap_sol_spl_v3` (`83b651c5dded6cac`), `swap_spl_sol_v3` (`9435acd457f73837`), `swap_sol_spl_v4` (`741dafc2808f0017`), `swap_spl_sol_v4` (`37c672edb48a89b8`) — these wrap or unwrap native SOL via temporary accounts instead of spending from / delivering to the taker's wSOL ATA.
  - Non-swap or unsafe router instructions: `create_token_account`, `claim`, `close_token`, `set_token_ledger`, `exact_out_route_v2`, `route_with_token_ledger`, `shared_accounts_exact_out_route_v2`.
  - Bridge contracts listed on Bitget's "On-chain Addresses" documentation.

## Rate limits, fees and terms

- Rate limits: Bitget Wallet does not publish a fixed RPS limit for the ToB Web3 Trading API (checked https://web3.bitget.com/en/docs/authentication and https://web3.bitget.com/en/docs/authentication/error-codes on 2026-12-11); HTTP `429` signals rate limiting. We pace all Bitget calls (quote and build combined) conservatively at **1 req/s** (`BITGET_PACE = { intervalMs: 1_000, backOffMs: 10_000 }`) and honor `Retry-After` capped at `60,000 ms`.
- Fees: `feeRate` is a decimal fraction (`0` or `0.0001`–`0.02`); omitting it applies the channel default fee. We always send `feeRate: 0`, never enable fee sharing, and refuse any response or instruction data carrying a non-zero fee or fee recipient.
  Source: https://web3.bitget.com/en/docs/trading/instruction-mode (2026-12-11).
- Terms and access: keys are issued via https://portal-web3.bitget.com and secrets via Bitget support. Nothing in the documentation requires passing a real end-user wallet to `/bgw-pro/swapx/pro/quote` (`fromAddress` is optional), so `needsWallet: false`; `/bgw-pro/swapx/pro/swap` is called with the real taker at build time.
  Source: https://web3.bitget.com/en/docs/authentication (2026-12-11) and
  https://web3.bitget.com/en/docs/trading/instruction-mode (2026-12-11).

## Error codes

Bitget returns HTTP status codes (`200`, `400`, `403`, `429`, `5xx`) and, on HTTP `200`, a JSON
envelope `{ status: 0 | 1, error_code?: number, data, msg }`.
Source: https://web3.bitget.com/en/docs/authentication/error-codes (2026-12-11).

| Condition | Status | Notes |
|---|---|---|
| HTTP `429` | `rate_limited` | `Retry-After` fed into pace gate (capped at 60 s) |
| HTTP `401` / `403` | `unavailable` | Not whitelisted, bad signature, or timestamp outside ±10 min |
| `error_code` in `80007`, `80019` | `unavailable` | Partner not found/invalid; market not allowed for partner |
| `error_code` in `80000` | `unavailable` | Internal error |
| `error_code` in `80001`, `80016` | `unavailable` | Insufficient token balance or native gas balance pre-check |
| `error_code` in `80002`, `80003`, `80005`, `80009`, `80010`, `80012`, `80013`, `80020`, `80022`, `80023`, `80024` | `no_route` | Amount bounds, liquidity, unknown token, quote failed, unsupported chain/market, deviation, risk check, RWA limits |
| HTTP `408` / `504`, abort or 2.5 s timeout | `timeout` | |
| HTTP `5xx` | `unavailable` | |
| HTTP `400` without mapped `error_code`, `error_code` in `80004`, `80006`, `80008`, `80011`, `80014`, `80015`, `80017`, `80018`, `80021`, `80025`–`80030`, unknown code, or parse/echo refusal | `invalid_response` | Zero output (`toAmount === "0"`) maps to `no_route` |

## Unverified until a key

The following can only be confirmed by running `bitget.live.test.ts` with a real `BITGET_API_KEY`
and `BITGET_API_SECRET`:

1. Which exact router program and discriminator live `/bgw-pro/swapx/pro/swap` emits today for wSOL → USDC and USDC → wSOL (`JUPSjgjMFjU4453KMgxhqVmzep6W352bQpE4RsNqXAx` `route_v2`/`shared_accounts_route_v2`, or `s7SunwrPG5SbViEKiViaDThPRJxkkTrNx2iRPN3exNC` `swap_spl_spl_v3`/`swap_spl_white_v4`, or a newer `v4` SPL-to-SPL variant not yet observed in sampled mainnet traffic).
2. Whether passing the wSOL mint (`So11111111111111111111111111111111111111112`) on both sides causes Bitget to emit an SPL-to-SPL instruction directly touching the taker's wSOL ATA (rather than normalizing to native SOL and emitting `swap_sol_spl_*` / `swap_spl_sol_*` with temporary wSOL accounts).
3. Whether `s7SunwrPG5SbViEKiViaDThPRJxkkTrNx2iRPN3exNC` emits `quoted_out_amount === toAmount` and `min_out_amount === minToAmount` at data offsets `17` and `25`, zeroes all trailing fee bytes (`10 B` in v3, `25 B` in v4) when `feeRate: 0`, and which of accounts `[1]` (`payer`) / `[2]` (`source_owner`) / `[3]` (`destination_owner`) carry `isSigner: true` in uncompiled `instructionLists` (we require `[1, 2, 3]` to equal `taker`, `[2]` to sign, and `onlyTakerSigns`).
4. Whether `/bgw-pro/swapx/pro/swap` pre-checks the taker's token/SOL balance (`80001` / `80016`) for a stand-in or real wallet.
5. Whether `solMaxAccounts: "36"` always fits within the 1,232-byte v0 packet limit once composed with our compute budget, Lighthouse guards and Sender tip.
6. Whether HTTP `429` includes a `Retry-After` header and what per-key RPS ceiling is enforced on our issued key.
7. Whether `/bgw-pro/swapx/pro/quote` returns `estimateRevert: true` when `fromAddress` and `estimateGas` are omitted, and whether `market` casing (e.g. `bgwaggregator` vs `bgwAggregator`) is echoed identically by `/swap`.
