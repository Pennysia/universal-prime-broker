# 0004: CoinGecko plans and licence

Date: 2026-12-11. Status: accepted.

## Context

The product works keyless, with a free Demo key, or with a paid key (the hackathon grants
Analyst access until 31 December 2026). CoinGecko's keyless and Demo access, and hackathon
access, are for non-commercial use, and its terms ask that data is refreshed within 24 hours
and not stored.

## Decision

1. Keyless and Demo are first-class for running and judging the project; the README leads with
   "keyless works" and shows what a free Demo key changes. Analyst features are described as
   "with a CoinGecko Analyst key", never as the default.
2. **Before any commercial launch, the project moves to a paid CoinGecko plan** with commercial
   rights. Nothing in the code assumes a plan; the plan is resolved at boot and shown.
3. CoinGecko data is held only in memory caches evicted within 24 hours and is never written
   to disk, committed as fixtures, or stored in reports; reports keep only the identifiers
   needed to refetch a reference (pool, mint, timeframe, candle start).
4. Attribution follows CoinGecko's brand guide, next to the data, with links; never "partner"
   or "official". Logos are added only once their download is approved.

## Consequences

- Test fixtures for CoinGecko are constructed by hand (`*.constructed.json`), never captured.
- A commercial deployment is a business decision with a cost, recorded before it happens.
