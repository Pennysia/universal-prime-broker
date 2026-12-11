# 1inch Fusion Provider (Solana Chain 501)

- **Verified:** `2026-12-11`
- **API host:** `https://api.1inch.com/fusion`
- **Official docs:**
  - 1inch Developer Portal (Fusion on Solana): https://portal.1inch.dev/documentation/apis/swap/fusion/introduction
  - Solana Fusion Escrow Program (MIT, Anchor 0.31.1, OtterSec-verified): https://github.com/1inch/solana-fusion-protocol
- **Auth:** Required `Authorization: Bearer <ONEINCH_API_KEY>` header (`ONEINCH_API_KEY`).
- **Rate limits:** Dev plan allows 60 req/min; we pace at 1 req/s (`intervalMs: 1_000`, `backOffMs: 10_000`) and honor `Retry-After` on HTTP 429.

## Endpoints

- `GET /quoter/v1.0/501/quote`
  - Query parameters: `srcToken`, `dstToken`, `amount` (raw bigint string), `wallet` (required end-user wallet per 1inch commercial terms), `enableEstimate=true`.
  - Native SOL is named `SoNative11111111111111111111111111111111111` in 1inch's API.
  - Returns `quoteId`, `dstAmount`, `presets.fast.{startAuctionIn, auctionDuration, auctionStartAmount, auctionEndAmount}`, `fee`, and optional `priceImpactPercent`.
- `POST /quoter/v1.0/501/build?quoteId=<id>&serialize=false`
  - Body: `{ receiver: taker, preset: "fast", priorityFee: "1000" }`.
  - Returns `orderHash` (base58 32-byte SHA-256 digest) and `transaction.instructions` where each instruction's `data` is base58-encoded (unlike base64 on other providers).

## Swap Program & Discriminator

- **Program ID:** `HNarfxC3kYMMhFkxUFeYb8wHVdPzY5t9pupqW5fL2meM` (1inch Solana Fusion Protocol)
- **Allowed discriminator:**
  - `create`: `181ec828051c0777` (`sha256("global:create")[0..8]`)
- **Excluded discriminators:** `fill`, `cancel`, `cancel_by_resolver`, and admin instructions are intentionally omitted from `ONEINCH_RULES`.
- **Account layout (12 accounts, IDL order):**
  - `0`: `system_program`
  - `1`: `escrow` PDA (`["escrow", maker, order_hash]`)
  - `2`: `src_mint`
  - `3`: `src_token_program`
  - `4`: `escrow_src_ata` (`ATA(escrow, src_mint, src_token_program)`)
  - `5`: `maker` (writable signer; must be taker)
  - `6`: `maker_src_ata` (writable; taker's input ATA / wSOL ATA)
  - `7`: `dst_mint`
  - `8`: `receiver` (must be taker)
  - `9`: `associated_token_program`
  - `10`: `protocol_dst_acc` (optional; must be `FUSION_PROGRAM` sentinel when fee-free)
  - `11`: `integrator_dst_acc` (optional; must be `FUSION_PROGRAM` sentinel when fee-free)

## Security & Quirks

- **Wallet required for quotes:** `needsWallet: true`. Without `request.taker`, `quote()` immediately answers `needs_wallet` without calling 1inch.
- **No platform/protocol/integrator/surplus fees:** Both quote parsing and on-chain `OrderConfig` Borsh decoding refuse any non-zero `protocolFee`, `integratorFee`, or `surplusPercentage`, and refuse non-sentinel fee receiver accounts or third-party ATA creates.
- **Strict order hash & PDA checks:** The parser recomputes `order_hash = sha256(order_bytes || opt(protocol_dst) || opt(integrator_dst) || src_mint || dst_mint || receiver)`, verifies it equals `body.orderHash`, and re-derives both the `escrow` PDA and `escrow_src_ata`.
- **Single-signer & auction bounds:** Only the taker may sign; auction start delay <= 120 s, start age <= 60 s, duration >= 60 s, total expiry <= 15 min, and cancellation premium <= 10,000 lamports.
