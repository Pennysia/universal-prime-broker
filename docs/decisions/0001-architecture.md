# 0001: Modules, memory stores, tsx, no barrels

Date: 2026-12-11. Status: accepted.

## Context

Fifteen lanes build in parallel for five days. Shared files are where parallel work collides,
and a hackathon judge must be able to run the project with one command and no services.

## Decision

1. **Service modules.** The server is four `AppModule`s (meta, quote, orders, report), each in
   its own folder, created by `createApp` from one `MODULES` list written once. A module's
   `create()` is pure wiring; modules talk only through the interfaces in `apis.ts`, resolved
   lazily. A later perps venue or report variant is another module, not an edit to the others.
2. **Stores behind interfaces, in memory now.** `OrderStore` and `ReportStore` have one
   conformance suite each and an in-memory implementation (bounded maps, TTL eviction).
   `claimSubmit` is a synchronous compare-and-set, atomic within one Node process. A SQL
   adapter is a later implementation that must pass the same suites. A restart forgets orders
   in flight and receipts; the README says so.
3. **tsx, no bundle.** The API runs from TypeScript source with `tsx` in dev and start. No
   bundler configuration to maintain, no CommonJS interop questions.
4. **No barrels.** Every package exports `"./*": "./src/*.ts"`; consumers import exact
   subpaths. No `index.ts` exists anywhere (rules test), so no lane edits a shared export list.
5. **Contracts are lead-owned.** `core/src/model/**`, the `types.ts` of solana, coingecko and
   sources, and the server's `module.ts`, `modules.ts`, `apis.ts`, `http/types.ts` change only
   through `contract:` PRs.

## Consequences

- One process, one region: rate limits and stores are in memory. Multi-instance deployment
  needs a shared store and is out of scope.
- Dependencies are declared once by the scaffold; lanes never touch the lockfile.
