# 0x Swap API on Solana (`zerox`)

Facts we rely on, each verified on **2026-12-11** against official 0x documentation, an
unauthenticated API call, or read-only Solana mainnet RPC inspection. Re-check them when a live
test fails or a vendor page changes, and update this file in the same commit.

## Endpoint and authentication

- **Base URL:** `https://api.0x.org/solana` (OpenAPI 3.1 `servers`).
  - `POST https://api.0x.org/solana/swap-instructions` — single endpoint returning quote amounts,
    `route_plan`, `address_lookup_tables`, and raw Solana `instructions` together. There is no
    separate price/quote endpoint, so quote and build call the same endpoint.
  - `GET https://api.0x.org/solana/enabled-sources` — lists enabled DEX labels for the team.
  - Sources (2026-12-11):
    - https://docs.0x.org/solana/solana-swap-api/introduction.md
    - https://docs.0x.org/api-reference/solana-swap-api/swap/instructions.md
    - https://docs.0x.org/openapi/solana-swap-apis.json
- **Auth:** required header `0x-api-key` (from https://dashboard.0x.org). The Solana API does
  **not** use `0x-version` (confirmed in `introduction.md` and the OpenAPI spec, 2026-12-11).
- **Unauthenticated response** (live keyless check 2026-12-11, `POST /solana/swap-instructions`
  with `{}`): HTTP `401 Unauthorized` from Kong gateway with JSON body
  `{"message":"No API key found in request","request_id":"..."}` and
  `WWW-Authenticate: Key`.

## Request fields we send

- `amount_in` (required, int64 JSON integer ≥ 1): input amount in base units. Serialized directly
  from `bigint.toString()` as raw JSON digits so amounts above `2^53 - 1` never pass through
  IEEE-754 `Number`.
- `taker` (required, base58): wallet address (at quote time, the visitor's wallet or the first
  reviewed stand-in for `sell` from `../standins/`; at build time, the real wallet).
- `token_in`, `token_out` (required, base58): always SPL mints. For SOL we always send the wSOL
  mint `So11111111111111111111111111111111111111112`, **never** 0x's native SOL sentinel
  `So11111111111111111111111111111111111111111`. Our composer creates the wSOL ATA, wraps the
  exact `amount`, guards `wsol` with Lighthouse (`AssertAccountDelta >= -amount` when selling,
  `>= +floor` when buying), and closes it in `tidy`. Passing the wSOL mint avoids 0x's native-SOL
  wrap/sweep path (which can sweep a pre-existing wSOL balance).
- `slippage_bps` (optional, integer `0..10000`, default 50): always set to `request.slippageBps`.
- `transaction_version`: `"v0"`. The docs recommend `"v1"` for standalone integrators, and
  document `"v0"` with `address_lookup_tables` and `reserve_transaction_bytes` for v0
  transactions; our composer compiles v0 messages.
  Source: https://docs.0x.org/solana/guides/get-started.md (2026-12-11).
- `reserve_transaction_bytes`: `280` (reserves bytes in v0 for our composer's compute budget,
  setup, Lighthouse memory write/assert/close, wSOL close, and tip).
- **Omitted on purpose:** `swap_fee_ppm`, `swap_fee_recipient`, `swap_fee_side`,
  `trade_surplus_cap_ppm`, `trade_surplus_recipient`, `recipient`, `sponsor`, `disabled_sources`.

## Response fields we read

From the OpenAPI 3.1 `SwapInstructionsResponse` schema (2026-12-11):

- `amount_out` (required, int64 JSON number ≥ 0): estimated output after fees, in base units.
  Parsed from JSON source text via `@upb/solana/json` (`parseJsonExact` + `exactInt`) so values
  above `2^53 - 1` never lose precision.
- `min_amount_out` (required, int64 JSON number ≥ 0): minimum output after slippage and fees.
  Parsed identically as exact `bigint`. Must satisfy `min_amount_out <= amount_out` and
  `min_amount_out >= floorAfterSlippage(amount_out, request.slippageBps)`.
- `instructions` (required, array of `{program_id: int[32], accounts: [{pubkey: int[32],
  is_signer: bool, is_writable: bool}], data: int[]}`): flat ordered instruction list (setup,
  one Settler swap, cleanup; no compute budget instructions). We validate every instruction,
  refuse if any instruction has a signer other than `taker`, require **exact count = 1** Settler
  instruction, and only discard expected setup/cleanup instructions (ComputeBudget, ATA
  `Create`/`CreateIdempotent` including foreign-wallet ATA creates, and SPL Token / Token-2022
  `CloseAccount`); any other program or instruction (such as a `SystemProgram.Transfer` wrap or
  a second DEX program) is refused immediately at parse time.
- `address_lookup_tables` (required, array of base58 strings): lookup tables for v0 compilation,
  capped at `MAX_LOOKUP_TABLES` (16).
- `route_plan` (required, array of `SwapInstructionsRoutePlanStep`): each leg has `amount_in`
  (string), `amount_out` (string), `dex_address`, `dex_label`, `dex_program_id`, `ppb` (parts per
  billion of remaining amount), `token_in`, `token_out`, and optional `alternatives`. Because the
  response does not echo request mints, input amount, or slippage, `route.ts` verifies that legs
  form an acyclic flow from `request.sell` to `request.buy` (no self-loops, sell/buy cycles, or
  unconsumed intermediate mints), never substitute native SOL (`...111`), spend `request.amount`
  within ±1 raw unit per leg leaving `request.sell` (and consume every intermediate mint within
  ±1 raw unit per consuming leg), and produce at least `amount_out`. `shareBps` is derived from
  each leg's `amount_in` share of total routed input for its `token_in` (since `ppb` is a share
  of the remaining amount, not the total).
- `zid` (required, string): 12-byte hex request identifier.
- `sponsor` (optional, string): only present when sponsorship was requested; **refused** if
  present and non-null.
- No price impact or expiry field is returned (`providerImpactPct: null`, `expiresAt: null`).

## Swap program and discriminators

- **Settler program ID:** `Sett1erwx2eqT5A8uvu8GBxDFT2W5TNnhirL7hLmb8m`.
  - Verified on Solana mainnet via `getAccountInfo` (2026-12-11): executable account owned by
    `BPFLoaderUpgradeab1e11111111111111111111111` (`programData`:
    `9euj8wLfhHwoF1DUhFRgoc1D7ugYueSVcCMT6bPymsdd`).
- **Discriminator:** 1-byte native tag `0x00` (`swap`).
  - No public Anchor IDL is published for Settler.
  - Observed on finalized Solana mainnet transactions of
    `Sett1erwx2eqT5A8uvu8GBxDFT2W5TNnhirL7hLmb8m` on 2026-12-11 (e.g.
    `3DL8yuLY8kE15RE69tQnuu5Ng4cm9XBC7rXRmvzfgoHASP2Xs6YLUaegj6QVeeiauAusDFQmiPSG74XWk2kr5A7Q`,
    `4VQTkXqCcfKBBBDvWsKGoaEzjyquXiug9wBbY5oxLZ4RpGLaUbXXQ2qZq8HZTuNDioSJ6xkAN9ehoXV4a3YxJksw`,
    `m8UwdUrfWhFRopjzEnfGM4crFijDtb5cukBgDX8AMnwphrnfSXGhf5Y1iqeSez2pQzEm6ZqcnbbUH1KkHPppdiX`,
    `2mX7CEc9H2rp1pdUQ28pvVAgU5yTavvNtn2h36UwNw3bYkND9EkNzrNBvqaZv4MWKiuUgTCt7QuHSK5RXmQo6GJH`):
    every Settler swap instruction begins with a 29-byte header: tag `0x00` (1 B), `zid` (12 B),
    `amount_in` (u64 LE, offset 13), and `min_amount_out` (u64 LE, offset 21), followed by
    encoded hops, with the taker's writable source account at `accounts[0]` and writable
    destination account at `accounts[1]` (native-SOL-input swaps put the taker wallet at
    `accounts[0]` while listing the wSOL ATA later, which we refuse by pinning `accounts[0]` and
    `accounts[1]` to the taker's source and destination ATAs). `parse.ts` verifies the full
    29-byte header against `zid`, `request.amount`, and `min_amount_out`.
  - `rules.ts` allows only `Sett1erwx2eqT5A8uvu8GBxDFT2W5TNnhirL7hLmb8m` with tag `0x00`; every
    other discriminator of the same program is refused by policy.

## Limits, fees, tokens, and terms

- **Rate limits:** Free tier is approximately **5 req/s** in fixed 1-second windows across all
  0x endpoints (`https://docs.0x.org/docs/developer-resources/rate-limits.md`, 2026-12-11). We
  pace calls at `ZEROX_PACE = { intervalMs: 200, backOffMs: 10_000 }` and feed 429 `Retry-After`
  (or `x-ratelimit-reset`) headers into the pace gate, capped at 60 s.
- **Fees:** Integrator fees are opt-in via `swap_fee_ppm` + `swap_fee_recipient` (up to 100,000
  ppm per entry by default; `https://docs.0x.org/solana/guides/swap-fees.md`, 2026-12-11). For
  trade surplus, the OpenAPI spec notes that when 0x controls trade surplus collection, request
  values are ignored and 0x's policy applies (`swap/instructions.md`, 2026-12-11). We request no
  swap fees, no trade surplus, and no sponsor, and refuse any response carrying `sponsor` or
  unexpected fee fields.
- **Token-2022:** SPL and Token-2022 tokens are supported, except Token-2022 tokens with an
  active transfer hook, the non-transferable extension, or paused state
  (`https://docs.0x.org/solana/need-help/faq.md`, 2026-12-11).
- **Terms:** General 0x Terms of Service at https://0x.org/legal/terms-of-service (HTTP 200,
  checked 2026-12-11); RWA trading requires separate opt-in in the dashboard (`faq.md`,
  2026-12-11). Nothing in the terms restricts quoting to end-user wallet addresses
  (`needsWallet: false`; quotes without a connected wallet use reviewed stand-in takers).

## Errors

OpenAPI documents `400` and `500` responses with `{code: string, error: string, zid?: string}`,
without enumerating error codes (`https://docs.0x.org/openapi/solana-swap-apis.json`, 2026-12-11).

| Answer | Status |
|---|---|
| `400` / `422` with no-route / no-liquidity / insufficient-liquidity `code` or `error` text | `no_route` |
| Other `400` / `422` | `invalid_response` |
| `429` | `rate_limited` (`Retry-After`, else `x-ratelimit-reset`, capped at 60 s) |
| `401`, `403`, `5xx` | `unavailable` |
| `408`, `504`, 2.5 s timeout | `timeout` |
| `200` with `amount_out === 0` | `no_route` |
| `200` failing parser, route, signer, sponsor, or fee checks | `invalid_response` |

## Fixtures

All JSON fixtures in `fixtures/` are **constructed** to match the documented OpenAPI 3.1
`SwapInstructionsResponse` schema (and mainnet-observed Settler tag `0x00` payload shape); none
is a recorded response from `api.0x.org`.

## Unverified until a key

The following can only be confirmed by running `zerox.live.test.ts` with a real `ZEROX_API_KEY`:

1. That `POST /solana/swap-instructions` accepts `token_in: So111...112` (wSOL) and
   `token_out: So111...112` (wSOL) for stand-in and real wallets, spends only `amount_in` from
   the taker's wSOL ATA (without sweeping pre-existing wSOL), and does not close the wSOL ATA
   inside the Settler instruction.
2. That `POST /solana/swap-instructions` quotes for our stand-in takers (which hold SOL/tokens
   on mainnet) and accepts `transaction_version: "v0"` with `reserve_transaction_bytes: 280`.
3. That the Settler swap instruction returned by the live API always uses tag `0x00`, encodes
   the 29-byte header `[0x00, zid(12), amount_in(u64 LE), min_amount_out(u64 LE)]`, lists the
   taker as the sole signer, and places the taker's writable source ATA at `accounts[0]` and
   writable destination ATA at `accounts[1]`.
4. That dropping expected setup/cleanup instructions (ComputeBudget, ATA Create/CreateIdempotent
   including foreign-wallet ATA creates, SPL Token / Token-2022 CloseAccount) matches what the
   live API returns and still passes full transaction simulation and `checkEffects` on mainnet.
5. That `min_amount_out` from the live API always satisfies
   `min_amount_out >= floorAfterSlippage(amount_out, slippage_bps)` without off-by-one shortfall.
6. The exact `code` / `error` strings returned on 400 for no-route / illiquid pairs, and the
   effective `X-RateLimit-Limit-Second` header on a Free-tier key (some keys may be capped below
   the documented 5 req/s).
7. That `reserve_transaction_bytes: 280` leaves enough room for our composed v0 message (budget,
   setup, Lighthouse guards, swap, tidy, tip) to fit within 1,232 bytes on multi-hop routes.
