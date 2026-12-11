# Quote Providers Guide

Operator setup and security reference for all 11 Solana quote providers registered in
`packages/sources/src/registry.ts` (3 keyless out of the box, 8 optional keyed providers). For
deployment, secret rotation, and incident response, see [runbook.md](runbook.md).

## How providers are enabled and enforced

- **Fail-closed activation:** Every keyed provider stays off (`needs_key`) until its primary key
  **and** every required secondary credential part are configured in `.env`. Setting a secondary
  part (for example `OKX_API_SECRET` or `HASHFLOW_SOURCE`) without its primary `*_API_KEY` stops
  the server at boot with a `ConfigError` naming the variable, never its value.
- **Zero integrator fees:** Every provider integration omits integrator/referral fee parameters and
  refuses non-zero platform fees in both JSON responses and decoded swap instruction bytes.
- **Single-instruction composition and allowlists:** The server discards provider compute-budget,
  setup, and cleanup instructions, keeps **exactly one** swap instruction whose program ID and
  discriminator appear in the enabled provider's `rules.ts`, brackets it with Lighthouse min-out
  and max-in guards, runs policy checks, and simulates the exact v0 message before returning it for
  the wallet to sign.
- **Stand-in vs connected-wallet quoting (`needsWallet`):** Providers with `needsWallet: false`
  quote immediately even before a user connects a wallet (either because their quote endpoint needs
  no taker address or by using reviewed mainnet stand-in addresses from
  `packages/sources/src/standins/`). Providers with `needsWallet: true` (`liquidmesh`) return
  `needs_wallet` without calling the vendor until a wallet is connected.
- **Pacing and circuit breaking:** Every provider has a dedicated `PaceGate` (`2.5 s` per-call
  timeout inside the `3 s` quote fan-out; builds jump ahead of queued quotes; `429` backs off to
  `Retry-After`, capped at `60 s`) and circuit-breaker isolation (`5` consecutive `5xx`/timeout
  failures open for `15 s` with a single half-open recovery probe).

## Provider reference matrix

All 11 providers in `PROVIDER_ORDER`:

| Provider (`id`) | Tier / kind | Env vars (required / optional) | Auth method | Documented rate limits (local pace) | Swap program ID(s) | `needsWallet` | Notes |
|---|---|---|---|---|---|---|---|
| **Jupiter** (`jupiter`) | Keyless (`optional` key) · aggregator | Optional: `JUPITER_API_KEY` | None keyless; header `x-api-key` when set | Keyless `0.5 req/s`, Free `1 req/s`, Dev `10`, Launch `50`, Pro `150` (`2,000 ms` keyless / `1,000 ms` keyed) | `JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4` | `false` | [NOTES.md](../../packages/sources/src/jupiter/NOTES.md) |
| **Raptor** (`raptor`) | Keyless · aggregator | None | None | Unpublished shared hosted service (`500 ms` / `2 req/s`) | `RaptorD5ojtsqDDtJeRsunPLg6GvLYNnwKJWxYE4m87` | `false` | [NOTES.md](../../packages/sources/src/raptor/NOTES.md) |
| **Raydium** (`raydium`) | Keyless · aggregator | None | None | `120` quotes/min, `60` builds/min per IP (`1,000 ms` shared gate) | `routeUGWgWzqBWFcrCfv8tritsqukccJPu3q5GPP3xS` | `false` | [NOTES.md](../../packages/sources/src/raydium/NOTES.md) |
| **0x** (`zerox`) | Keyed · aggregator | Required: `ZEROX_API_KEY` | Header `0x-api-key` | Free tier ~`5 req/s` fixed 1 s windows (`200 ms` / `5 req/s`) | `Sett1erwx2eqT5A8uvu8GBxDFT2W5TNnhirL7hLmb8m` | `false` | [NOTES.md](../../packages/sources/src/zerox/NOTES.md) |
| **Titan** (`titan`) | Keyed · aggregator | Required: `TITAN_API_KEY` | Header `x-api-key` | Sandbox `1 req/s` (`2.5M`/mo), Build `10`, Scale `50`, Growth `150` (`1,000 ms` / `1 req/s`) | `T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT` | `false` | [NOTES.md](../../packages/sources/src/titan/NOTES.md) |
| **OKX DEX** (`okx`) | Keyed · aggregator | Required: `OKX_API_KEY`, `OKX_API_SECRET`, `OKX_API_PASSPHRASE`; Optional: `OKX_PROJECT_ID` (non-secret) | HMAC-SHA256 (`OK-ACCESS-*` headers, ±30 s clock skew) | Trial `1 req/s` (60 days, up to `5 req/s` on review); higher on Start-Up/Enterprise (`1,000 ms` / `1 req/s`) | `proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u` | `false` | [NOTES.md](../../packages/sources/src/okx/NOTES.md) |
| **DFlow** (`dflow`) | Keyed · aggregator | Required: `DFLOW_API_KEY` | Header `x-api-key` | Per-key production tier limits, no fixed public cap (`200 ms` / `5 req/s`) | `DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH` | `false` | [NOTES.md](../../packages/sources/src/dflow/NOTES.md) |
| **Bitget Wallet** (`bitget`) | Keyed · aggregator | Required: `BITGET_API_KEY`, `BITGET_API_SECRET` | HMAC-SHA256 (`x-api-key`, `x-api-timestamp` ±10 min, `x-api-signature`) | Unpublished ToB tier limit (`1,000 ms` / `1 req/s`) | `JUPSjgjMFjU4453KMgxhqVmzep6W352bQpE4RsNqXAx`, `s7SunwrPG5SbViEKiViaDThPRJxkkTrNx2iRPN3exNC` | `false` | [NOTES.md](../../packages/sources/src/bitget/NOTES.md) |
| **Binance Wallet** (`binance`) | Keyed · aggregator | Required: `BINANCE_API_KEY`, `BINANCE_API_SECRET` | HMAC-SHA256 (`X-OC-APIKEY`, `X-OC-TIMESTAMP` ±5 s, `X-OC-NONCE`, `X-OC-SIGN`) | `5 req/s` per endpoint; `1,200`/min per key & IP; `6,000`/min per user (`200 ms` / `5 req/s`) | `BinAnceLh73MadMEF4zdi47Q3FN2kfMuQHG3fzuhhbs5` | `false` | [NOTES.md](../../packages/sources/src/binance/NOTES.md) |
| **Hashflow RFQ** (`hashflow`) | Keyed · `rfq` | Required: `HASHFLOW_API_KEY`, `HASHFLOW_SOURCE` (non-secret) | Header `Authorization: <key>` + `source` parameter/field | Unpublished (`500 ms` discovery, `1,000 ms` `/rfq`) | `CRhtqXk98ATqo1R8gLg7qcpEMuvoPzqD5GNicPPqLMD` | `false` | [NOTES.md](../../packages/sources/src/hashflow/NOTES.md) |
| **LiquidMesh** (`liquidmesh`) | Keyed · aggregator | Required: `LIQUIDMESH_API_KEY`, `LIQUIDMESH_PRIVATE_KEY` | Ed25519 JWT (`LM-API-KEY` + `Authorization: Bearer <EdDSA JWT>`, 2 s TTL) | Individual `1 req/s` per endpoint (5 whitelisted wallets); Enterprise custom (`1,000 ms` / `1 req/s`) | `HuTkmnrv4zPnArMqpbMbFhfwzTR7xfWQZHH1aQKzDKFZ` | `true` | [NOTES.md](../../packages/sources/src/liquidmesh/NOTES.md) |

## Keyless providers

### Jupiter (`jupiter`)

- **Endpoints:** `GET https://api.jup.ag/swap/v2/build` (used for both quote and build so quoted
  output matches the built instruction).
- **Credentials:** Keyless works out of the box (`0.5 req/s`). Set `JUPITER_API_KEY` (sent as
  `x-api-key`) to double the local pace ceiling to `1 req/s` on Free keys (or higher on paid
  plans).
- **Allowlist:** `JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4`, discriminator `route_v2`
  (`bb64facc31c4af14`) only. `shared_accounts_route_v2` is intentionally refused as `no_route`.
- **Operational notes:** `maxAccounts=36` keeps multi-hop transactions within v0 size bounds after
  Lighthouse guards and Sender tip; `wrapAndUnwrapSol=false` lets UPB manage wSOL wrapping/closing.
  See [packages/sources/src/jupiter/NOTES.md](../../packages/sources/src/jupiter/NOTES.md).

### Raptor (`raptor`)

- **Endpoints:** `GET https://raptor.solanatracker.io/quote` and `POST /swap-instructions`
  (`jitRouting=false`, `maxHops=2`, `wrapUnwrapSol: false`).
- **Credentials:** None.
- **Allowlist:** `RaptorD5ojtsqDDtJeRsunPLg6GvLYNnwKJWxYE4m87`, discriminator `swap`
  (`f8c69e91e17587c8`) only; `jit_swap` is excluded because a JIT instruction must sit last and
  cannot be followed by a Lighthouse output guard.
- **Operational notes:** Expired build quotes (`422` plain text or `500` expired) trigger one
  automatic re-quote held to the reviewed floor. See
  [packages/sources/src/raptor/NOTES.md](../../packages/sources/src/raptor/NOTES.md).

### Raydium (`raydium`)

- **Endpoints:** `GET https://transaction-v1.raydium.io/compute/swap-base-in` and
  `POST /transaction/swap-base-in` (`txVersion=V0`, `wrapSol: false`, `unwrapSol: false`).
- **Credentials:** None.
- **Allowlist:** `routeUGWgWzqBWFcrCfv8tritsqukccJPu3q5GPP3xS`, native 1-byte tag `0x00`
  (`swap_base_in`, 17 or 33 bytes).
- **Operational notes:** Only single-hop routes are accepted (two-hop routes touch an unguarded
  intermediate wallet token account). At build time, UPB decomposes the returned v0 transaction and
  resolves its lookup tables directly via Solana RPC (`getMultipleAccounts`). See
  [packages/sources/src/raydium/NOTES.md](../../packages/sources/src/raydium/NOTES.md).

## Keyed providers

> [!IMPORTANT]
> Keep host NTP clock synchronization active when enabling signed providers. Binance Wallet
> rejects timestamps outside `±5 s`, LiquidMesh issues `2 s` Ed25519 JWTs, OKX allows `±30 s`,
> and Bitget allows `±10 min`.

### 0x (`zerox`)

- **Setup:** Create a free key at https://dashboard.0x.org and set `ZEROX_API_KEY`.
- **Auth & endpoints:** Sends header `0x-api-key` (no `0x-version`) to
  `POST https://api.0x.org/solana/swap-instructions` with `transaction_version: "v0"` and
  `reserve_transaction_bytes: 280`.
- **Allowlist:** `Sett1erwx2eqT5A8uvu8GBxDFT2W5TNnhirL7hLmb8m`, native 1-byte tag `0x00` (`swap`),
  verifying the full 29-byte header (`tag`, `zid`, `amount_in`, `min_amount_out`) and pinning
  taker source/destination ATAs.
- **Operational notes:** Always sends the wSOL mint (`So111...112`) rather than 0x's native SOL
  sentinel so UPB controls wrapping/unwrapping. Verify on first live run with
  `UPB_LIVE=1 ZEROX_API_KEY=... pnpm exec vitest run packages/sources/src/zerox/zerox.live.test.ts`.
  See [packages/sources/src/zerox/NOTES.md](../../packages/sources/src/zerox/NOTES.md).

### Titan (`titan`)

- **Setup:** Create a Portal API key at https://developer.titan.exchange and set `TITAN_API_KEY`.
- **Auth & endpoints:** Sends `x-api-key` and `Accept: application/json` (required; omitting
  `Accept` returns MessagePack) to `GET https://portal.api.titan.exchange/api/v1/quote/swap`
  with `providers=Titan`, `titanSwapVersion=3`, `transactionFormat=0`, `sizeConstraint=880`,
  `outputWsol=true` when buying SOL, and `simulate=false` on quote only.
- **Allowlist:** `T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT`, native 1-byte tag `0x2a`
  (`swap_route_v3`), enforcing SPL-input mode (`data[1] === 0x02`), zero client fee, and sentinel
  fee recipients.
- **Operational notes:** Sandbox tier is `1 req/s` (`2.5M` credits/month across the org). Watch
  for `429` `allowance_exhausted`, which persists until monthly plan reset. See
  [packages/sources/src/titan/NOTES.md](../../packages/sources/src/titan/NOTES.md).

### OKX DEX (`okx`)

- **Setup:** Provision keys at https://web3.okx.com/onchainos and set `OKX_API_KEY`,
  `OKX_API_SECRET`, and `OKX_API_PASSPHRASE` (plus optional non-secret `OKX_PROJECT_ID`).
- **Auth & endpoints:** Signs every request (`GET https://web3.okx.com/api/v6/dex/aggregator/quote`
  and `GET /api/v6/dex/aggregator/swap-instruction`, `chainIndex=501`, `maxAccounts=36`) with
  `Base64(HMAC-SHA256(secret, timestamp + METHOD + requestPath + body))` in `OK-ACCESS-SIGN` plus
  `OK-ACCESS-KEY`, `OK-ACCESS-TIMESTAMP`, `OK-ACCESS-PASSPHRASE`, and optional
  `OK-ACCESS-PROJECT`.
- **Allowlist:** `proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u` with 5 exact-in discriminators
  (`swap`, `proxy_swap`, `swap_tob`, `swap_tob_enhanced`, `swap_tob_v3`), strictly decoding Borsh
  route/fee tails to require zero commission and platform fees.
- **Operational notes:** Refuses any token missing `isHoneyPot`/`taxRate` metadata or reporting
  honeypot/non-zero tax. Note that OKX Trial keys expire after `60 days`, and Trial / fee-free
  Start-Up tiers retain positive slippage (never reducing delivery below the Lighthouse floor).
  See [packages/sources/src/okx/NOTES.md](../../packages/sources/src/okx/NOTES.md).

### DFlow (`dflow`)

- **Setup:** Obtain a production key from DFlow (`hello@dflow.net`) and set `DFLOW_API_KEY`.
- **Auth & endpoints:** Sends `x-api-key` to `GET https://quote-api.dflow.net/quote` and
  `POST /swap-instructions` (`transactionVersion: "v0"`, `wrapAndUnwrapSol: false`,
  `prioritizationFeeLamports: "disabled"`, `dynamicComputeUnitLimit: false`). The testing-only
  `dev-quote-api.dflow.net` host is never called.
- **Allowlist:** `DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH`, discriminators `swap`
  (`f8c69e91e17587c8`) and `swap2` (`414b3f4ceb5b5b88`), forward-decoding `actions` and verifying
  zero `platform_fee_bps` and zero `positive_slippage_fee_limit_pct`.
- **Operational notes:** JIT prop-AMM routing executes inside the single `swap`/`swap2`
  instruction and remains protected by UPB's Lighthouse guards. See
  [packages/sources/src/dflow/NOTES.md](../../packages/sources/src/dflow/NOTES.md).

### Bitget Wallet (`bitget`)

- **Setup:** Obtain `BITGET_API_KEY` from https://portal-web3.bitget.com and `BITGET_API_SECRET`
  from Bitget support.
- **Auth & endpoints:** Signs `POST https://bopenapi.bgwapi.io/bgw-pro/swapx/pro/quote` and
  `POST /bgw-pro/swapx/pro/swap` (`amountUnit: "wei"`, `feeRate: 0`, `solTxVersion: "v0"`,
  `solMaxAccounts: "36"`) with `Base64(HMAC-SHA256(secret, sortedCompactJson))` in
  `x-api-signature`, plus `x-api-key` and millisecond `x-api-timestamp`.
- **Allowlist:**
  - `JUPSjgjMFjU4453KMgxhqVmzep6W352bQpE4RsNqXAx`: `shared_accounts_route_v2` (`d19853937cfed8e9`).
  - `s7SunwrPG5SbViEKiViaDThPRJxkkTrNx2iRPN3exNC`: `swap_spl_spl_v3` (`4d639b2e421598ab`) and
    `swap_spl_white_v4` (`9863aef360e0631a`).
  - Native-SOL temporary-account variants (`swap_sol_spl_*`, `swap_spl_sol_*`) are excluded.
- **Operational notes:** Always sends `feeRate: 0` (omitting it activates Bitget's default channel
  fee) and verifies zero fee bytes inside the decoded swap instruction. See
  [packages/sources/src/bitget/NOTES.md](../../packages/sources/src/bitget/NOTES.md).

### Binance Wallet (`binance`)

- **Setup:** Obtain Binance Wallet Web3 Trading API credentials and set `BINANCE_API_KEY` and
  `BINANCE_API_SECRET`.
- **Auth & endpoints:** Signs `GET https://web3.binance.com/build/api/v1/dex/aggregator/quote`
  (`binanceChainId=CT_501`) and `GET /build/api/v1/dex/aggregator/swap-instruction` with
  `Base64(HMAC-SHA256(secret, timestamp + METHOD + pathWithQuery + body))` in `X-OC-SIGN` (the
  `/build` prefix is mandatory), plus `X-OC-APIKEY`, `X-OC-TIMESTAMP`, and a per-request
  `X-OC-NONCE`.
- **Allowlist:** `BinAnceLh73MadMEF4zdi47Q3FN2kfMuQHG3fzuhhbs5`, native tag `0x11`
  (`SwapWithPositiveSlippageV4`), requiring the inner DEX program (`accounts[0]`) to match the
  quoted vendor's allowlisted program (Jupiter v6, LiquidMesh, or DFlow).
- **Operational notes:**
  - `SwapWithPositiveSlippageV4` sweeps positive slippage above `expectOut` to Binance's
    collection account; UPB verifies `expectOut >= toTokenAmount` and enforces the user's floor.
  - **Regional compliance:** Binance strictly blocks prohibited jurisdictions on both server and
    client IPs (`40301`/`40302`, including US and territories, GB, CA, NL, IR, CU, KP, and
    UA-Crimea/DPR/LPR; JP conditional). Deploy only from eligible regions and enforce regional
    blocking at your reverse proxy or CDN edge (`GEO_BLOCKED_COUNTRIES` is parsed at boot, but
    server-side enforcement is not yet active on `main`); never proxy around regional restrictions.
  - See [packages/sources/src/binance/NOTES.md](../../packages/sources/src/binance/NOTES.md).

### Hashflow RFQ (`hashflow`)

- **Setup:** Request an API key and bound `source` name from Hashflow, then set `HASHFLOW_API_KEY`
  (secret) and `HASHFLOW_SOURCE` (non-secret).
- **Auth & endpoints:** Sends `Authorization: <HASHFLOW_API_KEY>` and `source=<HASHFLOW_SOURCE>`
  to `https://api.hashflow.com/taker/v3`: `GET /market-makers` (cached `60 s`),
  `GET /price-levels` (indicative book when no wallet is connected), and `POST /rfq` (firm signed
  market-maker quote when a wallet is connected and at build, `baseChainId=1000001`).
- **Allowlist:** `CRhtqXk98ATqo1R8gLg7qcpEMuvoPzqD5GNicPPqLMD`, discriminator `trade`
  (`b2901ad8f1bbce82`). UPB encodes the 145-byte `trade` instruction and PDAs (`trade_receipt`,
  `trade_rent_payer`) locally from the signed RFQ quote.
- **Operational notes:** Supports SPL Token mints only (Token-2022 mints return `no_route`). Firm
  quotes with fewer than `15 s` remaining before `quoteExpiry` are refused at build. See
  [packages/sources/src/hashflow/NOTES.md](../../packages/sources/src/hashflow/NOTES.md).

### LiquidMesh (`liquidmesh`)

- **Setup:** Register an Ed25519 key pair in the LiquidMesh Portal and set `LIQUIDMESH_API_KEY`
  and `LIQUIDMESH_PRIVATE_KEY` (32-byte raw seed or 64-byte `seed || pubkey`, base64 or
  base64url). On the Individual tier, end-user wallet addresses must also be whitelisted in the
  Portal (up to 5 wallets).
- **Auth & endpoints:** Sends `LM-API-KEY` and `Authorization: Bearer <jwt>` (Ed25519 `EdDSA`
  JWT with `tim`, SHA-256 request digest, `iss`, `iat`, `exp = iat + 2 s`) to
  `GET https://api.liquidmesh.io/v1/sol/quote` and `POST /v1/sol/swap` (`disableSimulate: true`).
- **Allowlist:** `HuTkmnrv4zPnArMqpbMbFhfwzTR7xfWQZHH1aQKzDKFZ`, discriminator `swap`
  (`f8c69e91e17587c8`). Unpacks both v0 and V1 (SIMD-0385) unsigned transactions; resolves v0
  lookup tables via RPC and compresses V1 swaps using LiquidMesh's shared lookup table
  (`8yaum345f4TErAhc3i12KD4mSk2THggKNbqQRigwCree`).
- **Operational notes:**
  - **`needsWallet: true`:** LiquidMesh's Security Engine and terms prohibit placeholder or
    stand-in addresses, so UPB never calls LiquidMesh until a wallet is connected.
  - **Regional compliance:** LiquidMesh enforces IP screening (`42106` for US, CA, NL, GB, JP, IR,
    CU, KP, UA-Crimea/Donetsk/Luhansk; `42107` for restricted bStock tokens). Never bypass via VPN
    or proxy.
  - See [packages/sources/src/liquidmesh/NOTES.md](../../packages/sources/src/liquidmesh/NOTES.md).

## Verifying a newly keyed provider

Before routing production user traffic to a newly enabled keyed provider, run its gated live test
(read-only / unsigned — never signs or broadcasts):

```bash
UPB_LIVE=1 pnpm exec vitest run packages/sources/src/<id>/<id>.live.test.ts
```

Check the `## Unverified until a key` checklist in `packages/sources/src/<id>/NOTES.md` and confirm
the provider appears in `boot.config`'s `providerKeys` list and returns `status: "ok"` in
`GET /api/v1/quote`.
