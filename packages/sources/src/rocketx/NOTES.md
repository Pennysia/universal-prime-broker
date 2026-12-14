# RocketX Solana DEX Provider Notes

- Verified live on **2026-12-14** against `https://api.rocketx.exchange` using `x-api-key` header:
  - `GET /v1/quotation?fromToken=undefined&fromNetwork=solana&toToken=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&toNetwork=solana&amount=0.1&slippage=0.5` returned `200 OK` with 7 quotes including on-chain `exchangeInfo.exchange_type === "DEX"` (`JUPITER`, `estFee: 0`) plus CEX/privacy routes.
  - `POST /v1/swap` with `fee: 0`, `disableEstimate: true`, and string `amount`/`slippage` returned `200 OK` with `swap.tx.data.swapTransaction` containing a base64 Solana v0 wire transaction (`[1, 64 zero sig bytes, 0x80, ...]`).
- Strictly filters to `exchange_type === "DEX"`: CEX and deposit-address privacy routes are never quoted or executed.
- All returned transactions are verified via `extractAtomicV0Swap` against `ATOMIC_ROUTER_RULES`.
