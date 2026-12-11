# Delora Routing API Provider (Solana)

- **Verified:** `2026-12-11`
- **API host:** `https://api.delora.build`
- **Official docs:** https://docs.delora.build
- **Auth:** Required `x-api-key` header (`DELORA_API_KEY`) and integrator/project identifier (`DELORA_PROJECT_ID`, passed as `integrator` query parameter via `credential.project`).
- **Rate limits:** Keyed tier allows 200 quote requests/min (~3 req/s); we pace at `intervalMs: 350`, `backOffMs: 10_000` and honor `Retry-After` on HTTP 429.

## Endpoints

- `GET /v1/quotes`
  - Query parameters:
    - `originChainId=1000000001`, `destinationChainId=1000000001` (same-chain Solana only)
    - `originCurrency`, `destinationCurrency` (Solana mint addresses)
    - `amount` (raw bigint string)
    - `senderAddress`, `receiverAddress` (taker wallet, or reviewed stand-in during walletless quote)
    - `slippage` (decimal fraction, e.g. `50 bps` → `"0.005"`)
    - `includeExchanges=JUPITER,OKX,DFLOW` (reviewed atomic Solana routers only)
    - `integrator` (`DELORA_PROJECT_ID`)
  - Returns `adapter`, `executionRoute`, `inputAmount`, `outputAmount`, `minOutputAmount`, and `calldata.data` (base64 v0 transaction).

## Supported Swap Programs & Discriminators

Only reviewed atomic routers are requested and permitted in `DELORA_RULES`:

| Adapter | Program ID | Allowed Discriminators |
|---|---|---|
| `JUPITER` | `JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4` | `route_v2` (`bb64facc31c4af14`) |
| `OKX` | `proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u` | `swap` (`f8c69e91e17587c8`), `proxy_swap` (`132c829448382cee`), `swap_tob` (`aa2955b184501f35`), `swap_tob_enhanced` (`be9ca9b0959aa16c`), `swap_tob_v3` (`0ebf2cf68ee1e09d`) |
| `DFLOW` | `DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH` | `swap` (`f8c69e91e17587c8`), `swap2` (`414b3f4ceb5b5b88`) |

Non-atomic or unreviewed adapters (such as `RELAY` or `RISE`) are excluded from `includeExchanges` and rejected if returned.

## Security & Quirks

- **No platform fees or fee transfers:** Some Delora routes skim an input fee (`inputAmount < amount`) via an extra SPL Token transfer instruction (and open a rent-bearing fee ATA on SOL sells). Our parser fails closed: any `inputAmount !== request.amount`, any non-zero fee field in JSON, any embedded router platform fee, or any SPL/SOL transfer, delegate (`Approve`/`SetAuthority`), or third-party ATA creation instruction in `calldata.data` is refused.
- **Native SOL alias:** Some underlying routers echo native SOL as `11111111111111111111111111111111`; our mint echo accepts this alias only when `WSOL_MINT` was requested.
- **Single-signer v0 decomposition:** `extractDeloraSwap` decodes the v0 transaction, resolves any lookup tables from chain RPC (never trusting provider claims), enforces a single taker signer and fee payer, discards only compute-budget and taker-owned ATA creates, and isolates the single reviewed router swap instruction.
