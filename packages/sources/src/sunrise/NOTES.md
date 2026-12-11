# Sunrise Swap API Provider (Solana)

- **Verified:** `2026-12-11`
- **API host:** `https://api.sunrise.xyz`
- **Official docs:** https://docs.sunrise.xyz
- **Auth:** Required `Authorization: Bearer <SUNRISE_API_KEY>` header (`SUNRISE_API_KEY`).
- **Rate limits:** No public ceiling is documented; we pace conservatively at 1 req/s (`intervalMs: 1_000`, `backOffMs: 10_000`) and honor `Retry-After` on HTTP 429.

## Endpoints

- `POST /v1/quotes`
  - Body: `{ fromToken, toToken, fromAmount, fromAddress?, toAddress? }`.
  - Native SOL is represented as `"native"` (mapped to/from `WSOL_MINT`).
  - `fromAddress` and `toAddress` are omitted on `quote()` (indicative quote) and both set to `taker` on `build()`.
  - Never requests `integratorFee` or a separate fee payer.
  - Response envelope: `{ success: true, data: { quotes: [...], unavailableRoutes?: [...] } }`, capped at 16 quotes.

## Supported Atomic Routes & Swap Programs

Only atomic single-transaction Solana routes are permitted in `SUNRISE_RULES`:

| Route Name | Program ID | Allowed Discriminators |
|---|---|---|
| `jupiter` | `JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4` | `route_v2` (`bb64facc31c4af14`) |
| `titan` | `T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT` | `swap_route_v3` (`2a`) |
| `dflow` | `DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH` | `swap` (`f8c69e91e17587c8`), `swap2` (`414b3f4ceb5b5b88`) |

Non-atomic routes (such as `rfq-fill`, which opens an escrowed solver order and uses Solana v1 / SIMD-0385 transactions) and any unreviewed route names are skipped and refused.

## Security & Quirks

- **Slippage check:** Sunrise chooses `slippageBps` per quote rather than accepting it as an input field. Any quote with `slippageBps > request.slippageBps` is rejected fail-closed.
- **No platform fees:** Any non-null/non-zero `integratorFee`, `platformFee`, or `feeBps` field on a quote, or any embedded router platform fee, fee transfer, or token delegate instruction inside `unsignedTransaction` is refused.
- **Expiry:** ISO-8601 `expiresAt` timestamps are validated; expired quotes are refused and validity is capped at 30 s.
- **v0 transaction decomposition:** `extractSunriseSwap` rejects legacy and Solana v1 transactions, resolves lookup tables from chain RPC, enforces a single taker signer and fee payer, discards only compute-budget and taker-owned ATA creates, and extracts the single atomic router swap instruction.
- **Error mapping:** HTTP 403 with `error.code === "trading_halted"` and HTTP 400 with `token_not_supported` or `invalid_token` map to `no_route`; other 401/403 and 5xx map to `unavailable`; 429 maps to `rate_limited`.
