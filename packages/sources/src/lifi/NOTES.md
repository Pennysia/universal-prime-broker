# LI.FI (`lifi`)

Verified against official docs (`https://docs.li.fi`) and keyless live `GET https://li.quest/v1/quote` on **2026-12-13**.

## Endpoint & parameters

- **URL:** `GET https://li.quest/v1/quote`
- **Auth:** Optional `x-lifi-api-key` header (keyless works out of the box; a key raises throughput).
- **Query params:**
  - `fromChain=SOL`, `toChain=SOL` (Solana chain ID `1151111081099710`)
  - `fromToken=<base58 mint>`, `toToken=<base58 mint>`
  - `fromAmount=<raw integer decimal string>`
  - `fromAddress=<base58 wallet>` (required by `/v1/quote`; indicative keyless quotes without a connected wallet use the well-known non-system placeholder `9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin`, and `build()` always re-quotes with the real taker)
  - `slippage=<decimal fraction>` (e.g., `0.005` for 50 bps, formatted via pure bigint scaling)
  - `svmTransactionVersion=0`

## Response fields (verified live 2026-12-13)

- `tool`: router key (e.g. `"titan"`, `"dflow"`, `"jupiter"`)
- `toolDetails.name`: human display name (e.g. `"Titan"`, `"DFlow"`)
- `action`: `{ fromChainId: 1151111081099710, toChainId: 1151111081099710, fromToken: { address }, toToken: { address }, fromAmount }`
- `estimate`: `{ fromAmount, toAmount, toAmountMin }` (all decimal integer strings)
- `transactionRequest.data`: base64-encoded Solana v0 `VersionedTransaction`

## Security & pacing

- Every build transaction is strictly base64-decoded (`<= 1,232` bytes) and passed through `extractAtomicV0Swap` (`v0-extract.ts`), enforcing `version === 0`, single signer = taker, zero standing approvals, and allowlisted `ATOMIC_ROUTER_RULES` programs.
- **Pacing:** `intervalMs: 1_000, backOffMs: 10_000` keyless; `intervalMs: 250, backOffMs: 10_000` when an API key is configured.
