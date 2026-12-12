# deBridge DLN (`debridge`)

Verified against official docs (`https://docs.debridge.finance`) and keyless live same-chain Solana endpoints on **2026-12-13**.

## Endpoints & parameters

- **Quote (estimation):** `GET https://dln.debridge.finance/v1.0/chain/estimation`
  - `chainId=7565164` (Solana)
  - `tokenIn=<base58 mint>`
  - `tokenInAmount=<raw integer decimal string>`
  - `tokenOut=<base58 mint>`
  - `slippage=<percent string>` (e.g. `"0.5"` for 50 bps, computed with pure bigint decimal math)
- **Build (transaction):** `GET https://dln.debridge.finance/v1.0/chain/transaction`
  - Same params plus `tokenOutRecipient=<taker>` and `senderAddress=<taker>`
- **Auth:** Keyless (`key: "none"`).

## Response shapes (verified live 2026-12-13)

- `/v1.0/chain/estimation`: `{ estimation: { tokenIn: { address, amount }, tokenOut: { address, amount, minAmount }, comparedAggregators } }`
- `/v1.0/chain/transaction`: `{ tokenIn: { address, amount }, tokenOut: { address, amount, minAmount }, tx: { data: "0x..." } }`
  - `tx.data` is a `0x`-prefixed hex-encoded Solana v0 `VersionedTransaction`.

## Security & pacing

- Every build transaction is strictly hex-decoded via `decodeHexBytes(..., MAX_V0_TX_BYTES)` and verified via `extractAtomicV0Swap` (`v0-extract.ts`), enforcing `version === 0`, single signer = taker, zero standing approvals, and allowlisted `ATOMIC_ROUTER_RULES` programs.
- **Pacing:** `intervalMs: 1_000, backOffMs: 10_000` (keyless).
