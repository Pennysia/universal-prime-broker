# Direct On-Chain Solana Liquidity Providers (22 Venues)

Keyless on-chain Solana quoting and swap instruction building across all 22 direct Solana liquidity venues via a shared coalescing `getMultipleAccounts` RPC reader (`rpc-cache.ts`, `2_500 ms` TTL).

## Venues Covered (All Keyless, RPC-Only)

- **Constant-Product & Dynamic AMMs:** `raydium_cpmm`, `raydium_amm`, `pumpswap`, `meteora_damm_v2`, `meteora_damm_v1`, `dooar`, `omnipair`
- **Concentrated Liquidity & Bin AMMs:** `orca`, `raydium_clmm`, `pancakeswap`, `byreal`, `meteora_dlmm`
- **Bonding Curves & Launchpads:** `pumpfun` (deterministic `["bonding-curve", mint]` PDA), `launchlab`, `meteora_dbc`, `metadao`
- **StableSwap & Liquid Staking:** `saber`, `sanctum` (SPL Stake Pools), `sanctum_infinity`
- **On-Chain Orderbooks (CLOBs):** `manifest`, `archer`, `deriverse`

## Guarantees

- Every venue brings its own verified `SwapProgramRule` allowlist entry from `@upb/solana/amm/registry`.
- Venues without a matching pool for the requested pair return `no_route` with **zero RPC calls**.
- Concurrent quotes across all 22 venues coalesce into batched `getMultipleAccounts` calls via `sharedDirectRpcReader`.
- Every decoder and builder fails closed on mismatched program owner, paused pool, zero reserves, or unresolved auxiliary accounts.
