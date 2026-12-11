# JupiterZ RFQ Provider

- **Verified:** `2026-12-11`
- **API host:** `https://api.jup.ag/swap/v2/jupiterz`
- **Official docs:**
  - Jupiter API portal & rate limits: https://dev.jup.ag/portal/rate-limits
  - Jupiter RFQ Order Engine (MIT, Offside Labs audit Nov 2024): https://github.com/jup-ag/rfq-webhook-toolkit
- **Auth:** Required `x-api-key` header (`JUPITERZ_API_KEY`) for an organization with JupiterZ access enabled (HTTP 401/403 otherwise).
- **Rate limits:** Shares Jupiter's keyed tier budget; we pace at 1 req/s (`intervalMs: 1_000`, `backOffMs: 10_000`) and honor `Retry-After` / `x-ratelimit-reset` on HTTP 429 (capped at 60 s).

## Endpoints

- `GET /swap/v2/jupiterz/order`
  - Query parameters: `inputMint`, `outputMint`, `amount` (raw bigint string), `swapMode=ExactIn`, and `taker` (omitted on indicative quotes, supplied on `build`).
  - Indicative responses return `requestId`, `quoteId`, `provider`/`maker`, and `orderInfo.{input,output}.{startAmount,endAmount}` with `transaction: null`.
  - Firm responses (with `taker`) add `expireAt` (Unix seconds, typically ~55 s) and base64 v0 `transaction`.
  - Firm RFQ invariant: `output.startAmount === output.endAmount > 0n`; any range or zero output is rejected.

## Swap Program & Discriminator

- **Program ID:** `61DFfeTKM7trxYcPQCM78bJ794ddZprZpAwAnLiwTpYH` (Jupiter Order Engine)
- **Allowed discriminator:**
  - `fill`: `a860b7a35c0a28a0` (`sha256("global:fill")[0..8]`)
- **Data layout (minimum 32 bytes, maximum 64 bytes):**
  - `0..8`: discriminator (`a860b7a35c0a28a0`)
  - `8..16`: `input_amount` (`u64` LE)
  - `16..24`: `output_amount` (`u64` LE)
  - `24..32`: `expire_at` (`i64` LE, Unix seconds)
- **Account layout (11 or 12 accounts, IDL order):**
  - `0`: `taker` (writable signer)
  - `1`: `maker` (must differ from taker)
  - `2`: `taker_input_token_account` (writable; must match taker's input ATA / wSOL ATA)
  - `3`: `maker_input_token_account`
  - `4`: `taker_output_token_account` (writable; must match taker's output ATA / wSOL ATA)
  - `5`: `maker_output_token_account`
  - `6`: `input_mint`
  - `7`: `input_token_program`
  - `8`: `output_mint`
  - `9`: `output_token_program`
  - `10`: `system_program`
  - `11` (optional): temporary account

## Security & Quirks

- **Fail-closed single-signer extraction:** Our composer wraps every swap inside a single-signer v0 transaction guarded by Lighthouse assertions. `extractJupiterzFill` therefore rejects transactions with foreign signers or sponsors (`numSignerAccounts !== 1`, fee payer !== taker, or any non-taker signer account on `fill`). Standard co-signed maker transactions requiring a maker signature and `/execute` relay are rejected fail-closed rather than bypassed.
- **No platform fees or fee transfers:** Any non-zero fee field on the JSON response or any SPL Token transfer, delegate (`Approve`/`SetAuthority`), `CloseAccount`, or SOL transfer instruction inside the returned transaction is refused.
- **Expiry window:** Builds require `expireAt > nowSec + 15` and `expireAt <= nowSec + 120`.
