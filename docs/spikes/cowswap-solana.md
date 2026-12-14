# Spike: CoW Protocol (CoW Swap) on Solana

- **Checked:** 2026-12-14
- **Official docs:**
  - Solana integration guide: https://docs.cow.fi/solana
  - Solana API overview: https://docs.cow.fi/solana/api/overview
  - SDK package: `@cowprotocol/sdk-trading-solana` (https://www.npmjs.com/package/@cowprotocol/sdk-trading-solana)

## Live Keyless Endpoint Verification (2026-12-14)

- `GET https://api.cow.fi/solana/api/v1/version` → `200 OK`
  - `v2.391.0@55713ffbec4d66a564ea3b46be8dadae20e8ba78`
- `GET https://barn.api.cow.fi/solana/api/v1/version` → `200 OK`
  - `main@8a5ade720ca60313f4b521ad17fd95f92e35079f`
- `POST https://api.cow.fi/solana/api/v1/quote` (keyless, 10 USDC → wSOL) → `200 OK`
  - Returned `quote.sellAmount`, `quote.buyAmount`, `quote.validTo`, `quote.feeAmount`, `quote.costs`, `id`, `verified: true`, and `funder`.

## Why Execution Is Currently Blocked (Hard Rule #8)

Per CoW Protocol's official Solana documentation (`docs.cow.fi/solana`):

1. **Standing SPL Token Delegate Required:** To settle a CoW Protocol order on Solana, the trader must execute an SPL Token `Approve` instruction (`sdk.approveCowProtocol(...)`) setting CoW Protocol's settlement state PDA as a **delegate** on the user's source token account.
2. **Single-Delegate Overwrite Risk:** Solana token accounts support only one active delegate at a time; approving CoW leaves a standing token delegate on the user's wallet ATA, and any other delegate overwrites it.
3. **Rule Conflict:** `AGENTS.md` Hard Rule #8 is non-negotiable:
   > *"No standing token approvals, ever. No transaction may add a delegate, raise `delegatedAmount`, change an owner or set a close authority to anyone but the wallet."*
   Our Solana effects checker (`packages/solana/src/tx/effects.ts`) and policy rules refuse any transaction that adds a delegate or raises `delegatedAmount`.

## Comparison With 1inch Fusion on Solana

Unlike CoW Protocol on Solana, **1inch Fusion on Solana** (`HNarfxC3kYMMhFkxUFeYb8wHVdPzY5t9pupqW5fL2meM`) transfers the exact `srcAmount` into a deterministic per-order **escrow PDA** (`["escrow", maker, order_hash]`) with **zero delegates and zero standing token approvals**. As a result, 1inch Fusion integrates cleanly into our async escrow execution pipeline while complying with every hard rule.

## Revisit Condition

Re-evaluate CoW Protocol on Solana if CoW ships a delegate-free per-order escrow PDA flow (similar to 1inch Fusion) that does not require `SPL Token Approve` on the user's wallet token account.
