# Rango Exchange Solana Swap Provider Notes

- Verified live on **2026-12-14** against `https://api.rango.exchange`:
  - `GET /basic/quote?from=SOLANA.SOL&to=SOLANA.USDC--EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&amount=100000000&slippage=0.5&apiKey=...` returned `200 OK` with `resultType: "OK"`, `route.outputAmount` (raw base units), and `route.swapper.id` (e.g. `OKX dex aggregator`, `Titan`).
  - `GET /basic/swap` returned `200 OK` with `tx.type: "SOLANA"`, `tx.txType: "VERSIONED"`, and `tx.serializedMessage` as a byte array (`[1, 64 zero sig bytes, 0x80, ...]`) encoding a standard Solana v0 wire transaction.
- `RANGO_API_KEY` is required (`key: "required"`). `providerCall` never logs URL query parameters.
- All returned transactions are decompiled and checked via `extractAtomicV0Swap` against `ATOMIC_ROUTER_RULES`; any unallowlisted program or extra transfer instruction fails closed.
