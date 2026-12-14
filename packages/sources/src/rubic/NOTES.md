# Rubic Solana Swap Provider Notes

- Verified live on **2026-12-14** against `https://api-v2.rubic.exchange`:
  - `POST /api/routes/quoteBest` (`srcTokenBlockchain: "SOLANA"`, `dstTokenBlockchain: "SOLANA"`, `referrer: "pennysia"`, `integratorAddress: "0xA9801117912b5849867378DabE8e12C725F7bf28"`) returned `200 OK` with `swapType: "on-chain"`, `percentFees.percent: 0`, `protocol.fixedAmount: "0"`, `provider.fixedAmount: "0"`.
  - `POST /api/routes/swap` returned `200 OK` with `transaction.data` containing a base64-encoded Solana v0 wire transaction (`[1, 64 zero sig bytes, 0x80, ...]`).
- No secret API key is required for the public API (`referrer` identifies the integrator; docs: `https://docs.rubic.finance/`).
- Execution extracts a single allowlisted swap instruction via `extractAtomicV0Swap` against `ATOMIC_ROUTER_RULES` and fails closed on any non-zero protocol/platform fee or unknown program.
