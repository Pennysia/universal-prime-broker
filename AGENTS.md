# Agent rules: Universal Prime Broker

Read `ARCHITECTURE.md` (once it lands) and the decisions in `docs/decisions/` before you start.
Work only on your lane's tasks and only in your lane's files (table below). Write all code here;
do not copy code from elsewhere.

## Hard rules (non-negotiable; there is no external audit)

1. **No secrets in git.** Every variable is in `.env.example` with a comment and an empty value;
   `.env*` is ignored. Never paste a key into code, fixtures, logs, commits or chat. Every clone
   turns on the pre-commit check once (`git config core.hooksPath scripts/hooks`): it refuses
   env files, values from the local `.env` and key-shaped strings.
2. **Every route declares `access`.** Internal routes need the bearer token (SHA-256 +
   timing-safe compare); with no token configured they answer 503.
3. **Fail closed.** A missing fee, a stale or unknown price age, an unresolved plan or a bad
   config value is an error or `null` with a reason, never a guess.
4. **Exact bytes.** The server builds, checks and simulates the transaction; on submit it
   accepts only a signature over the exact message bytes it stored and sends its own
   serialization.
5. **Wallets sign, never send.** There is no send path in the web.
6. **Never synthesize** a quote, a price or an age. A failing source returns an error result.
   Mocks and examples live only in tests.
7. **Bigint for every token amount**, end to end. `number` only at the display edge
   (`format.ts`). Wire amounts are decimal strings.
8. **No standing token approvals**, ever. No transaction may add a delegate, raise
   `delegatedAmount`, change an owner or set a close authority to anyone but the wallet.
9. **Pinned dependencies.** Exact versions only, lockfile committed, CI actions pinned by SHA.
   **Lanes never add a dependency**: ask the lead.
10. **Strict CSP with nonces.** Scripts are nonce-only in every mode; never add
    `'unsafe-inline'` to `script-src`. Development-only exceptions are listed in ADR 0002.
11. **No inline styles.** CSS Modules and `styles/tokens.css`; charts are SVG with attributes.
12. **Missing is `null` with a reason, never `0`.** Every observed value carries its source and
    its age; every consumer names its maximum age from `MAX_AGE_MS`.
13. **CoinGecko data is not stored.** Caches evict within 24 h and never touch disk; stores keep
    only reference identifiers. Attribution follows the brand guide; never "partner" or
    "official".

Most of these are enforced by `scripts/check-rules.test.ts`, Biome and the type checker. A rule
that is not a check yet should become one.

## Commit protocol

- **One task = one commit, pushed right after it is made.** If you are interrupted, everything
  committed is already pushed.
- Before each commit: `pnpm lint && pnpm typecheck && pnpm test` green (and
  `pnpm install --frozen-lockfile` when the lockfile changed).
- Title: imperative, at most 72 characters. Body: what and why, and the test that covers it.
  Last line: the `Co-Authored-By` trailer your session gives you.
- Stage explicit paths only (`git add path/to/file`), never `git add .` or a whole app folder:
  other lanes work in the same repository.
- **Slices:** open a PR from your lane branch after every 3-6 green commits. The lead runs the
  full check on the merged result and merges with a **merge commit** (never squash), then you
  continue on the same branch.
- **Contract changes:** the lead owns the contract files (below). Propose a change as a small
  PR titled `contract: …`; the lead merges it at once and dependent lanes rebase.

## Working setup

- Branch `lane/<slug>`, in **your own git worktree outside the repository directory**. At most
  five lanes run at once.
- Disk is tight: only web lanes and the lead run `next build`; delete `.next` after verifying;
  remove your worktree once your lane is merged.
- Verify every vendor fact against the vendor's own docs or a keyless live call, and record it
  with the date and URL in your provider's `NOTES.md` or in `docs/spikes/`.
- Tests use `@upb/testkit` (`fixedClock`, `fakeTimers`, `fixtureFetch`, `fakeRpc`,
  `captureLog`, `loadFixture`, `testKeypair`); no real sleeps, no network, no `vi.mock` of our
  own modules. Live tests are `*.live.test.ts`, gated by `live()`.
- Signing and policy lanes (solana-tx, orders) get two independent reviews (security,
  correctness) before any real transaction. Real money is the founder's call alone.

## Lane ownership (disjoint within a wave)

| Lane | Wave | Branch | Owns |
|---|---|---|---|
| scaffold (lead) | 0 | `main` | root files, `.github/**` (except `smoke.yml`), `scripts/{repo,rules}.ts`, `scripts/check-rules.test.ts`, `scripts/vitest*.test.ts`, `docs/decisions/**`, `docs/spikes/**`, `AGENTS.md`, `ARCHITECTURE.md`, `.env.example`, every `package.json`, `pnpm-lock.yaml`, `packages/config/**`, `packages/testkit/**`, `packages/core/src/model/**`, `packages/{solana,coingecko,sources}/src/types.ts`, `packages/server/src/{module,modules,apis}.ts`, `packages/server/src/http/types.ts`, `apps/web/{next.config.ts,proxy.ts,lib/csp.ts,lib/csp.test.ts,tsconfig.json,next-env.d.ts}` |
| core-math | 1 | `lane/core-math` | `packages/core/src/{decimal,bps,observed,fees,rank,market,stats,report-math,fill-row,summary,funds,format,amount-input}.ts` and their tests |
| contract | 1 | `lane/contract` | `packages/core/src/contract/**`, `packages/core/src/tokens/**`, `scripts/tokens/**` |
| http-server | 1 | `lane/http-server` | `packages/server/src/{app.ts,app.test.ts}`, `packages/server/src/http/**` (except `types.ts`), `packages/server/src/infra/**`, `apps/server/**` (except `package.json`) |
| coingecko | 1 | `lane/coingecko` | `packages/coingecko/**` (except `src/types.ts`, `package.json`) |
| solana-read | 1 | `lane/solana-read` | `packages/solana/src/{constants,json}.ts`, `packages/solana/src/{rpc,balance,read,send}/**` |
| report | 2 | `lane/report` | `packages/server/src/services/report/**` |
| web-report | 2 | `lane/web-report` | `apps/web/app/{layout.tsx,globals.css}`, `apps/web/app/report/**`, `apps/web/styles/**`, `apps/web/components/{ui,shell,report}/**`, `apps/web/lib/{api,ui,report}/**` |
| quote | 2 | `lane/quote` | `packages/server/src/services/{meta,quote}/**` |
| sources | 2 | `lane/sources` | `packages/sources/**` (except `src/types.ts`, `package.json`) |
| solana-tx | 2 | `lane/solana-tx` | `packages/solana/src/tx/**` |
| orders | 3 | `lane/orders` | `packages/server/src/services/orders/**` |
| web-trade | 3 | `lane/web-trade` | `apps/web/app/page.tsx`, `apps/web/app/order/**`, `apps/web/components/{trade,wallet}/**`, `apps/web/lib/{trade,wallet}/**` |
| report-depth | 3 | `lane/report-depth` | `packages/server/src/services/report/**`, `packages/coingecko/**` (except `src/types.ts`, `package.json`) |
| docs-demo | 3 | `lane/docs-demo` | `README.md`, `docs/{screenshots,demo}/**`, `scripts/smoke.ts`, `.github/workflows/smoke.yml` |
| sources-0x (optional) | 3 | `lane/sources-0x` | `packages/sources/src/zerox/**`, `packages/sources/src/registry.ts` (its config variable via a lead PR) |

Each service module stub (`packages/server/src/services/<id>/module.ts`) belongs to the lane that
owns that folder; `modules.ts`, which lists them, stays with the lead.

## Commands

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm lint && pnpm typecheck && pnpm test
pnpm test:live   # keyless calls to real services; never signs
pnpm dev         # API on 127.0.0.1:4020 and web on localhost:3000
```
