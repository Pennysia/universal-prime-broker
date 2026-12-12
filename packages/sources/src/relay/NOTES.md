# Relay (Relay.link) — Solana Intent / Solver Provider Notes

- **Official docs:** https://docs.relay.link (verified live 2026-12-13)
- **Quote & build endpoint:** `POST https://api.relay.link/quote`
- **Solana chain ID:** `792703809` (`originChainId` and `destinationChainId` both `792703809` for same-chain Solana swaps)
- **Native SOL address:** `11111111111111111111111111111111` (SPL tokens use their standard base58 mint address)
- **Authentication:** Keyless by default; optional `x-api-key` request header for higher rate limits (`key: "optional"` in registry).

## Verified request shape (2026-12-13)

```json
{
  "user": "<base58 Solana wallet>",
  "originChainId": 792703809,
  "destinationChainId": 792703809,
  "originCurrency": "11111111111111111111111111111111",
  "destinationCurrency": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "amount": "1000000000",
  "tradeType": "EXACT_INPUT",
  "slippageTolerance": "50"
}
```

- `user` is required by `POST /quote`. For indicative quotes when `request.taker === null`, the provider passes a fixed public non-system address (`9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin`); `build()` always re-quotes with the real `taker` wallet.
- `slippageTolerance` is basis points as a decimal string (e.g. `"50"` for 0.50%).

## Verified live response shape (2026-12-13)

- `requestId`: hex request identifier (also echoed on `steps[0].requestId`)
- `details.operation`: `"swap"`
- `details.currencyIn`: `{ amount: "<raw>", currency: { address: "<mint or 111...111>" } }`
- `details.currencyOut`: `{ amount: "<raw>", minimumAmount: "<raw>", currency: { address: "<mint or 111...111>" } }`
- `fees`: `{ gas, relayer, relayerGas, relayerService, app }` — non-zero `fees.app.amount` is refused fail-closed.
- `steps[0].items[0].data`:
  - `instructions`: array of `{ programId: string, keys: [{ pubkey: string, isSigner: boolean, isWritable: boolean }], data: string }`. Live responses encode `data` as raw lowercase hex (parser also accepts `0x`-prefixed hex and canonical base64, plus `data.transaction` base64 v0 fallback).
  - `addressLookupTableAddresses`: array of base58 Address Lookup Table pubkeys.

## Security & build invariant

Live keyless quotes observed on 2026-12-13 include a Jupiter swap instruction (`JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4`) alongside prelude/postlude instructions (taker ATA create, WSOL wrap/SyncNative/CloseAccount, plus a `relayerService` fee transfer and SPL Memo). In `build()`, we enforce `onlyTakerSigns`, discard only safe prelude/postlude instructions (`ComputeBudget`, taker-owned `ATA`, taker WSOL wrap/unwrap), isolate the single allowlisted swap instruction matching `ATOMIC_SWAP_PROGRAMS`, and fail closed on any foreign transfer, foreign signer, approval, or unknown program.

## Pacing

- Keyless: `intervalMs: 1_000`, `backOffMs: 10_000`
- Keyed (`x-api-key`): `intervalMs: 250`, `backOffMs: 10_000`
