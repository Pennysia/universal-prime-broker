# OKX DEX (Onchain OS Classic Swap v6, Solana)

Facts we rely on, with the date and official source. Re-check them when a live test fails or a
vendor page changes, and update this file in the same commit.

## Endpoints

- Base URL: `https://web3.okx.com`. Solana chain identifier: `chainIndex=501`.
  Source: https://web3.okx.com/onchainos/dev-docs/trade/dex-get-quote (2026-12-11) and
  https://web3.okx.com/onchainos/dev-docs/trade/dex-solana-swap-instruction (2026-12-11).
- Quote: `GET /api/v6/dex/aggregator/quote` (needs no wallet).
  - Parameters we send: `chainIndex=501`, `amount` (raw smallest units, decimal string),
    `fromTokenAddress`, `toTokenAddress`, `swapMode=exactIn`.
  - `/quote` takes no slippage parameter and returns no minimum; we compute
    `floorAfterSlippage(out, slippageBps)` for the offer floor, which matches the truncating
    floor OKX's `/swap-instruction` example produces (`floor(610455 * 0.995) = 607402`), and
    re-quote from `/swap-instruction` at build.
  - Envelope: `{ code: "0", msg: string, data: [ routerResult ] }`.
- Build: `GET /api/v6/dex/aggregator/swap-instruction` (Solana only; re-quotes for the real taker).
  - Parameters we send: `chainIndex=501`, `amount`, `fromTokenAddress`, `toTokenAddress`,
    `userWalletAddress` (taker), `slippagePercent` (percent string, e.g. `"0.5"` for 50 bps;
    Solana range 0 to < 100), `swapMode=exactIn`, `maxAccounts=36` (leaves room for our compute
    budget, setup/cleanup, Lighthouse guards and tip).
  - Parameters we never send: `autoSlippage` (would override our slippage), `feePercent`,
    `fromTokenReferrerWalletAddress`, `toTokenReferrerWalletAddress`, `positiveSlippagePercent`,
    `swapReceiverAddress`, `closeAuthorityAddress`, `useTokenLedger`, `computeUnitPrice`,
    `computeUnitLimit`.
  - Envelope: `{ code: "0", msg: string, data: { instructionLists, addressLookupTableAccount, routerResult, tx } }`.
- Response fields read:
  - `routerResult`: `chainIndex` (`"501"`), `swapMode` (`"exactIn"`), `fromTokenAmount` and
    `toTokenAmount` (raw decimal strings parsed to `bigint`), `priceImpactPercent` (percent
    string `(received - paid) / paid`, shown as provider impact only, never used by us),
    `fromToken` and `toToken` (`tokenContractAddress`, `isHoneyPot`, `taxRate`),
    `dexRouterList[]` (`dexProtocol.dexName`, `dexProtocol.percent`, `fromToken`, `toToken`).
    OKX returns no pool addresses in hops, only the venue name.
  - `tx`: `from` (must equal taker), `to` (must equal the OKX router program),
    `minReceiveAmount` (raw decimal string parsed to `bigint`), `slippagePercent` (must equal
    our requested slippage).
  - `instructionLists[]`: `{ programId, accounts: [{ pubkey, isSigner, isWritable }], data }`
    (base64). ComputeBudget, System, Token, Token-2022, ATA and router setup instructions are
    discarded; we keep exactly one swap instruction (the router swap) and refuse unknown
    programs or instructions signed by anyone other than the taker.
  - `addressLookupTableAccount[]`: ALT addresses (deduplicated; the official guide notes
    duplicates may appear).
    Source: https://web3.okx.com/onchainos/dev-docs/trade/dex-use-swap-solana-advance-control (2026-12-11).

## Authentication

- Required headers on every request:
  - `OK-ACCESS-KEY`: API key (`OKX_API_KEY`).
  - `OK-ACCESS-TIMESTAMP`: UTC ISO-8601 timestamp with milliseconds, e.g.
    `2020-12-08T09:08:57.715Z` (`new Date(ms).toISOString()`). Must be within 30 seconds of OKX
    server time.
  - `OK-ACCESS-PASSPHRASE`: passphrase chosen when creating the key (`OKX_API_PASSPHRASE`).
  - `OK-ACCESS-SIGN`: `Base64(HMAC-SHA256(secret, prehash))` using `OKX_API_SECRET`.
  Source: https://web3.okx.com/onchainos/dev-docs/home/api-access-and-usage (2026-12-11) and
  https://web3.okx.com/onchainos/dev-docs/trade/dex-use-swap-solana-quick-start (2026-12-11).
- Optional header:
  - `OK-ACCESS-PROJECT`: project id (`OKX_PROJECT_ID`), sent only when configured. Omitted from
    the current Onchain OS auth doc pages (`api-access-and-usage`, `dex-use-swap-solana-quick-start`,
    and `developer-portal`, checked 2026-12-11).
  Source: OKX official SDK https://github.com/okx/okx-dex-sdk (`src/okx/core/http-client.ts`,
  2026-12-11).
- Prehash string: `timestamp + METHOD + requestPath + body`, with uppercase HTTP method. For
  `GET`, `requestPath` includes the leading `?` and query string, and `body` is empty. For
  `POST`, `body` is the exact serialized JSON string sent.
- No official signature test vector is published on the auth page (checked 2026-12-11). Our unit
  tests verify `okxSign` against a worked HMAC-SHA256 vector computed independently.
- Unauthenticated live probe on 2026-12-11 (`GET /api/v6/dex/aggregator/quote?chainIndex=501&...`)
  returned HTTP `401` with body `{"msg":"Request header OK-ACCESS-KEY can not be empty.","code":"50103"}`.
- Never log `OK-ACCESS-KEY`, `OK-ACCESS-SIGN`, `OK-ACCESS-PASSPHRASE`, or `OKX_API_SECRET`.

## Native SOL vs wSOL

- OKX uses `11111111111111111111111111111111` for native SOL in its FAQ and docs examples, while
  hops inside `dexRouterList` show wSOL (`So11111111111111111111111111111111111111112`).
  Source: https://web3.okx.com/onchainos/dev-docs/trade/dex-aggregation-faq (2026-12-11).
- Our composer wraps SOL into the taker's wSOL ATA before the Lighthouse input guard and unwraps
  after the output guard, so we send the wSOL mint (`So111...112`) and require the response's
  top-level tokens and the swap instruction's `source_token_account` / `destination_token_account`
  to match the taker's ATAs (the wSOL ATA for SOL). Any response that substitutes a temporary wSOL
  account or mismatches mints is refused fail-closed.

## Token safety (honeypot and tax refusal)

- `fromToken` and `toToken` carry `isHoneyPot` (boolean) and `taxRate` (decimal fraction string
  in `0..1`, e.g. `"0"` for regular tokens, `"0.01"` for 1% tax).
  Source: https://web3.okx.com/onchainos/dev-docs/trade/dex-get-quote (2026-12-11).
- We refuse any quote or build where `fromToken` or `toToken` (or any hop token) omits or nulls
  `isHoneyPot` / `taxRate`, has `isHoneyPot !== false`, or carries a non-zero `taxRate` (anything
  other than `"0"` / `"0.0..."`), failing closed so missing safety metadata is never treated as
  zero tax or safe.

## Swap program and discriminators

- Router program: `proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u` ("DEX router address, Solana").
  Source: https://web3.okx.com/onchainos/dev-docs/trade/dex-smart-contract (2026-12-11).
- On-chain Anchor IDL: account `8wXL8gQduvMr6pmzhJnbUqsnnegJnmnPiZVPzehLjoeT` (derived via
  `anchor:idl` seed from `proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u`, read on Solana mainnet
  2026-12-11, metadata `OKX: DEX Router` v0.1.0).
- Allowed direct exact-in swap discriminators in `rules.ts` (all 5 share accounts `0: payer (signer)`,
  `1: source_token_account (w)`, `2: destination_token_account (w)`, `3: source_mint`,
  `4: destination_mint`, and leading `SwapArgs`: `order_id u64`, `amount_in u64`,
  `expect_amount_out u64`, `slippage u16`, `routes Vec<Route>`). `swap-args.ts` strictly
  forward-decodes `SwapArgs.routes` (`153` `Dex` variants from the on-chain IDL) so trailing fee
  fields are read at exact Borsh offsets and unconsumed trailing bytes or unknown `Dex` tags are
  refused:
  - `swap` (`f8c69e91e17587c8`) — fee-free direct swap.
  - `proxy_swap` (`132c829448382cee`) — fee-free SA-proxy swap.
  - `swap_tob` (`aa2955b184501f35`) — ToB API swap; trailing `commission_info u32`,
    `platform_fee_rate u16`, `trim_rate u8`; accounts `5: commission_account`,
    `6: platform_fee_account`. Parser requires both fee accounts equal the router program
    (Anchor `Option::None` sentinel) and `commission_info === 0`, `platform_fee_rate === 0`.
  - `swap_tob_enhanced` (`be9ca9b0959aa16c`) — ToB swap with `charge_rate u16`; parser also
    requires `charge_rate === 0`.
  - `swap_tob_v3` (`0ebf2cf68ee1e09d`) — ToB v3 swap; trailing `MultiCommissionConfig { flags u8,
    rates Vec<u32> }` and `Option<TrimConfig { trim_rate u16, charge_rate u16 }>`; parser requires
    zero commission flags/rates and zero `charge_rate`.
- Deliberately excluded from `rules.ts` (refused by parser and policy):
  - Non-swap router instructions: `claim`, `claim_cashback_pumpfun`, `claim_cashback_pumpswap`,
    `create_ata_with_close_authority`, `create_token_account`, `create_token_account_with_seed`,
    `init_token_ledger`, `set_token_ledger`, `wrap_unwrap`, `wrap_unwrap_with_receiver`.
  - Token-ledger swap variants (`swap_tob_with_token_ledger`, `swap_tob_with_token_ledger_v3`,
    `swap_tob_with_receiver_token_ledger`, `swap_tob_with_receiver_token_ledger_v3`): require
    `set_token_ledger` setup which our composer discards.
  - Receiver-override swap variants (`swap_tob_with_receiver`, `swap_tob_with_receiver_v3`):
    divert SOL to a third-party `sol_receiver`.
  - Two-tier commission swap (`swap_tob_v2`, `4801d7f2084b36d8`): declares
    `parent_commission_account` and `child_commission_account` (accounts `5` and `6`) as
    non-optional writable accounts in the on-chain IDL.
  - Consumer wallet instructions (`swap_toc`, `swap_toc_v2`, `swap_toc_v3`): carry consumer
    platform fees.

## Rate limits, fees and terms

- Tiers and rate limits:
  - Trial tier: **1 RPS** default (up to 5 RPS on review), valid **60 days**.
  - Start-Up tier: higher RPS after upgrade. Enterprise: custom.
  - We pace all OKX calls (quote and build combined) at `1,000 ms` interval (`OKX_PACE`, 1 RPS)
    with a `10,000 ms` default back-off on rate limits (capped at `60,000 ms`).
  Source: https://web3.okx.com/onchainos/dev-docs/trade/api-fee (2026-12-11).
- Fees and positive slippage:
  - No partner fee is charged unless `feePercent` is sent (we never send it).
  - On the Trial tier (and Start-Up without a partner fee), OKX retains positive slippage (capped
    at 10% of the trade) as its infrastructure fee; on Start-Up with partner fee, positive
    slippage is returned to users by default. This never reduces delivery below the quoted output
    or `minReceiveAmount`, and our Lighthouse guard enforces the reviewed floor on chain.
  Source: https://web3.okx.com/onchainos/dev-docs/trade/api-fee (2026-12-11).
- Terms and access:
  - Subject to the OKX Onchain OS User Agreement linked from the fee/developer portal pages;
    regional registration restrictions apply.
  - No terms requirement prevents quoting via `/aggregator/quote` without an end-user wallet
    (`needsWallet: false`); `/aggregator/swap-instruction` is called with the real taker at build.
  Source: https://web3.okx.com/onchainos/dev-docs/home/developer-portal (2026-12-11).

## Error codes

OKX returns a string `code` in its JSON envelope; some errors arrive with HTTP `200` and non-zero
`code` (including `82000` and occasionally `50011`).
Source: https://web3.okx.com/onchainos/dev-docs/trade/dex-error-code (2026-12-11).

| Condition | Status | Notes |
|---|---|---|
| `code === "82000"` (insufficient liquidity) | `no_route` | HTTP 200 |
| `code` in `82102`, `82103` (below min / above max swap limit) | `no_route` | HTTP 200 |
| `code === "82104"` (token not supported) | `no_route` | HTTP 200 |
| `code === "82112"` (price impact > protection) | `no_route` | HTTP 200 |
| HTTP `429` or `code === "50011"` (rate limit) | `rate_limited` | `Retry-After` passed to pace gate |
| HTTP `401`/`403` or `code` in `50101`–`50107`, `50111`–`50114`, `50119`, `50120` | `unavailable` | Auth/header/timestamp/signature failure |
| HTTP `408`/`504`, abort or 2.5 s timeout | `timeout` | Preserved even when an uncatalogued body `code` is present |
| HTTP `5xx` or `code` in `50026`, `82001` (system error / upgrade) | `unavailable` | Preserved even when an uncatalogued body `code` is present |
| `code` in `50014`, `51000`, `82116`, unknown HTTP 200/400 code, or parse/echo refusal | `invalid_response` | |

## Unverified until a key

The following can only be confirmed by running `okx.live.test.ts` with a real API key, secret and
passphrase:

1. Exact discriminator(s) emitted by live `/api/v6/dex/aggregator/swap-instruction` for a
   no-fee Trial or Start-Up key (`swap`, `proxy_swap`, `swap_tob`, `swap_tob_enhanced`,
   or `swap_tob_v3`), and whether `trim_rate` / `trim_config` is non-zero on a
   Trial key.
2. Whether requesting wSOL (`So11111111111111111111111111111111111111112`) in `/quote` and
   `/swap-instruction` echoes `So111...112` in `routerResult.fromToken` / `toToken` and uses the
   taker's wSOL ATA directly (rather than normalizing to `11111111111111111111111111111111` or
   inserting `create_token_account` + `set_token_ledger` + `swap_tob_with_token_ledger`).
3. Whether discarding any OKX-emitted foreign ATA creation (e.g. for an OKX positive-slippage
   collection account) leaves the composed transaction simulating cleanly on chain when that ATA
   already exists vs does not exist.
4. Whether live `/swap-instruction` ever returns `maxAccounts=36` transactions that exceed the
   1,232-byte v0 packet limit once composed with our compute budget, Lighthouse guards and tip.
5. Exact `Retry-After` header presence/format on HTTP 429 vs HTTP 200 with `code: "50011"`, and
   whether the 1 RPS Trial rate limit is enforced per API key or per project/IP.
6. Whether `OK-ACCESS-PROJECT` remains optional on newly created v6 keys.
