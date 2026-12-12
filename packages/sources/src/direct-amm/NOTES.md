# Direct On-Chain Solana AMM Provider (`direct_amm`)

Pure RPC direct on-chain quoting & swap instruction building with **zero external HTTP APIs**, verified on Solana mainnet **2026-12-13**.

## Supported On-Chain Programs

- **Raydium CPMM** (`CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C`)
  - Decoded via `decodeRaydiumCpmmPool` (637-byte Anchor account, 8-byte discriminator)
  - Exact bigint constant-product quoting via `quoteConstantProduct` (fee rounds up, output floors down, post-swap invariant `k' >= k` verified, accrued protocol/fund/creator fees subtracted from live vault balances)
  - Direct instruction via `buildRaydiumCpmmSwapIx` (`swap_base_input`)
- **Saber StableSwap** (`SSwpkEEcbUqx4vtoEByFjSkhKdCT862DNVb52nZg1UZ`)
  - Decoded via `decodeSaberPool` (395-byte account; verified live on-chain `YAkoNb6HKmSxQN9L8hiBE5tPJRsniSSMzND1boHmZxe`, 395 bytes, 2026-12-13)
  - Exact bigint Newton-Raphson StableSwap quoting via `quoteStableSwap` (conservative `-1` patch, post-swap `D' >= D` verified)
  - Direct instruction via `buildSaberSwapIx` (authority PDA derived from `[pool, nonce]`)
- **Orca Whirlpool** (`whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc`) — program allowlisted in `DIRECT_AMM_RULES`.

## RPC & Fail-Closed Guarantees

- Keyless (`key: "none"`, `kind: "amm"`, `needsKey: false`, `needsWallet: false`).
- Uses at most 2 batched `rpc.getMultipleAccounts` calls per quote/build (pool accounts, then live SPL vault balances); zero external HTTP requests.
- Verifies pool program ownership (`RAYDIUM_CPMM_PROGRAM` / `SABER_PROGRAM`), token vault ownership (`TOKEN_PROGRAM` / `TOKEN_2022_PROGRAM`), non-paused status, and exact `floorAfterSlippage` on `build()`. Any RPC error or missing account fails closed (`unavailable` / `no_route`); never synthesizes quotes.
