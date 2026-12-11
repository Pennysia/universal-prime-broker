# Handoff: eight keyed providers and production readiness (2026-12-11)

Work was paused on 2026-12-11 because of the usage limit. This page is where the next agent
starts. The goal (founder, 2026-12-11): **production ready for real users by 15 Dec 2026**,
with every swap provider worth having, not just the three keyless ones.

## On main (424ea9d), all checks green (2,754 tests)

- **Provider ids:** `packages/core/src/model/offer.ts` adds `titan`, `okx`, `dflow`, `bitget`,
  `binance`, `hashflow` and `liquidmesh` (`zerox` was already there). Also:
  - `ProviderKind` gains `"rfq"`, for Hashflow;
  - each id is in the contract picklists, the meta view (`KEYED_WHEN_OFF`) and the web label
    `sourceName()`.
- **Credentials:** `ProviderCredential {key, secret, passphrase, project}` lives in
  `packages/core/src/model/runtime.ts`. `PROVIDER_VARS` in `packages/config/src/schema.ts` names
  each provider's variables, and `parseConfig` fills `config.providers`.
  - A part set without its key stops the boot.
  - The boot log prints `providerKeys` (the ids that have a key), never a value.
- **Registry:** `ProviderEntry` takes `parts` (the secret, passphrase or project its key also
  needs) and `create(credential, deps)`. A required provider stays off until every part is set.
- **`.env.example`:** one commented line per variable for every provider, plus the Helius RPC and
  Sender URL forms.
- **Pre-commit check:** `scripts/hooks/pre-commit` refuses env files, values from the local
  `.env` and key-shaped strings. Turn it on once per clone with
  `git config core.hooksPath scripts/hooks`.
- **Attribution logos:** the CoinGecko, GeckoTerminal and CoinGecko API logos (`AttributionMark`)
  replace the text links.

## Provider lanes: not built yet

None is wired into `packages/sources/src/registry.ts`. One lane per provider, each on branch
`lane/provider-<id>`, in its own worktree under `~/Code/upb-wt/provider-<id>`.

| Id | Provider | State | Variables |
|---|---|---|---|
| `zerox` | 0x | not started | `ZEROX_API_KEY` |
| `titan` | Titan | not started | `TITAN_API_KEY` |
| `okx` | OKX DEX | not started | `OKX_API_KEY`, `OKX_API_SECRET`, `OKX_API_PASSPHRASE`, `OKX_PROJECT_ID` (optional) |
| `dflow` | DFlow | not started | `DFLOW_API_KEY` |
| `bitget` | Bitget Wallet | not started | `BITGET_API_KEY`, `BITGET_API_SECRET` |
| `binance` | Binance Wallet | not started | `BINANCE_API_KEY`, `BINANCE_API_SECRET` |
| `hashflow` | Hashflow (rfq) | task 1 pushed (`NOTES.md`, 8a4b7a9); an unchecked `program.ts` sits uncommitted in its worktree | `HASHFLOW_API_KEY`, `HASHFLOW_SOURCE` |
| `liquidmesh` | LiquidMesh | not started | `LIQUIDMESH_API_KEY`, `LIQUIDMESH_PRIVATE_KEY` |

Left out on purpose:
- **Sunrise:** it lands its own prebuilt transaction through its execute endpoint, and our
  server must build every transaction.
- **Delora:** its 0.15% fee on top of the routers it resells means it would rarely be best.

### What a provider lane delivers

Model it on `packages/sources/src/jupiter/**`. Raptor and Raydium show a provider that encodes
its own instruction.

**Files:** only `packages/sources/src/<id>/**`. Do not edit `registry.ts`, `types.ts`, config,
core, solana or web.

**Commits:** one pushed commit per task, each leaving `pnpm lint`, `pnpm typecheck` and
`pnpm exec vitest run packages/sources packages/solana` green.

**Tasks, in order:**

1. **`NOTES.md`:** endpoints, auth, the fields we use, limits, fees, program ids and
   discriminators, and terms. Every fact gets a date and an official source URL. End with a list
   of what is unverified until a key.
2. **Request signing (`sign.ts`), where the API signs requests:**
   - HMAC-SHA256 for OKX, Bitget and Binance;
   - an Ed25519 JWT for LiquidMesh;
   - tests against fixed inputs (RFC 8032 key pairs for Ed25519);
   - `node:crypto` only, no new dependency.
3. **The parser (`parse.ts`):**
   - amounts are bigint, read from the JSON source text;
   - exactly one swap instruction, and only the taker signs;
   - fees, fee recipients and sponsors are refused.
4. **Route and amount checks:**
   - the route connects the sell mint to the buy mint, for our exact amount;
   - the provider's minimum is no looser than our slippage;
   - a mismatch is refused (tested).
5. **Error mapping (`errors.ts`):** no route, a 429 with Retry-After into the pace gate, auth
   failure, bad response.
6. **`rules.ts`:** the swap program and its discriminators with their provenance, plus a test
   that the policy in `packages/solana/src/tx` refuses any other discriminator of the same
   program.
7. **The provider (`provider.ts`):**
   - quote and build, paced to the documented limit (its own `PaceLimits` constant);
   - an end-to-end fixture test, including the build's re-quote for the real taker.
8. **`entry.ts`:** exports `<ID>_ENTRY: ProviderEntry` (key `"required"`, `parts`, `create`) and
   a test with `buildRegistry`: on with every part set, off and `needsKey` without.
9. **`<id>.live.test.ts`:** skips itself with `describe.skipIf(liveKey("<VAR>") === null)`;
   never prints a key or a signed header.

**Then the lead:**
- adds each reviewed `<ID>_ENTRY` to `PROVIDER_ENTRIES` in `registry.ts`;
- updates the registry tests and the README's provider list;
- merges each lane through a PR with a merge commit.

**Reviews:** each lane gets two independent reviews, security and correctness, before merge.

### Provider specifics found so far

- **0x:** `POST https://api.0x.org/solana/swap-instructions` with header `0x-api-key`, returning
  one Settler instruction.
  - It may add an idempotent ATA create for 0x's own wallet. Drop it; never pass it through.
  - Route-plan legs are rounded by up to 1 raw unit per leg.
  - Selling native SOL sweeps the wallet's whole wSOL balance. Hand 0x the input so an
    existing wSOL balance cannot be swept, and test that.
  - The free tier allows about 5 requests a second.
- **Titan:** `GET https://portal.api.titan.exchange/api/v1/quote/swap` with `x-api-key` and
  `Accept: application/json` (the default response is MessagePack).
  - Send `providers=Titan` only.
  - `quotes` is a map keyed by provider.
  - There is no minimum field: the floor is `outAmount × (10000 − slippageBps) / 10000`,
    rounded down.
  - Send `outputWsol=true` when buying SOL.
  - Refuse a `platformFee` or a prebuilt transaction.
  - The router program is `T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT`.
- **OKX:** Onchain OS Classic Swap v6, `/aggregator/quote` and `/aggregator/swap-instruction`,
  chain index 501. HMAC headers `OK-ACCESS-*`; the project header is optional.
- **DFlow:** `GET /quote` then `POST /swap-instructions` on `quote-api.dflow.net` with
  `x-api-key`. The keyless dev host is for testing only and unreliable, so never use it in
  production code.
- **Bitget:** instruction mode, `POST /bgw-pro/swapx/pro/quote` and `/swap`, HMAC over the
  compact JSON. Bitget support issues the secret.
- **Binance:** `GET /quote` then `/swap-instruction` with the `quoteId`, HMAC with the `/build`
  prefix. Its router's `BatchCreateTokenAccounts` is setup, which the composer replaces.
- **Hashflow:** see its `NOTES.md` on the branch.
  - We encode the Solana `trade` instruction ourselves from the signed quote (145-byte data,
    14 accounts).
  - Quote indicatively from price levels when there is no wallet. At build, request a firm quote
    for the real taker and refuse it if it is worse beyond our slippage.
- **LiquidMesh:** `GET /v1/sol/quote` and `POST /v1/sol/swap`, with an Ed25519-signed JWT on
  every request.
  - The swap answer is a transaction, possibly in the V1 format (SIMD-0385). Take out exactly
    one router instruction and resolve its lookup tables read-only.
  - Its terms require the real end user's address, so `needsWallet: true` and never a stand-in.
  - If V1 decoding cannot be done safely, stop after the notes, the parser and the signer.

## Production readiness: not started

An audit of what production still needs was started but stopped before it reported. Run it
again and turn its list into lanes with disjoint files. Areas to cover:

- **Deployment:** process or container, TLS, env and secret handling.
- **State:** orders and reports are in memory for 24 h and lost on restart; consider what a
  second instance would break.
- **Abuse limits:** per IP and per wallet; provider and CoinGecko budgets.
- **The send path:** retries, confirmation, stuck orders.
- **Observability:** health, metrics, alerts.
- **Web edge cases:** wallets and mobile.
- **Gaps:** tests and CI.
- **Operator docs:** a runbook and a page per provider.
- **Legal:** terms, disclaimer, geoblocking where a provider requires it.

## Waiting on the founder

- **Keys:** the founder fills them into `~/Code/universal-prime-broker/.env`. Each provider's live
  test runs once its key is there.
- **Helius:** the RPC URL form is
  `https://mainnet.helius-rpc.com/?api-key=<key>`; the Sender URL may carry the same key.
- **Also:** the licence choice (MIT recommended; the hackathon only requires a public repo),
  small real swaps, the demo video and the submission.
