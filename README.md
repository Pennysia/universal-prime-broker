# Universal Prime Broker

Best-price spot trading on Solana, and an honest receipt for every fill.

- **Shop:** one order is quoted across several Solana aggregators at once; the server builds the
  transaction, checks it and simulates it; your wallet signs it.
- **Audit:** for any Solana wallet, each swap is compared with the market price at that moment
  (CoinGecko data), and the hidden cost of slippage is totalled, with every assumption shown.

Built for the CoinGecko **Long Tail: Trading & Financial Markets** track (Superteam Earn,
December 2026).

## Where this comes from

Pennysia started in October 2026 as a Solana trading store. For this hackathon we rebuilt its data
and price tracking, its trade analytics and its execution path from scratch, starting on
10 December 2026, with a new architecture designed from what we learned. All code in this
repository was written from that date; nothing was copied from the earlier codebase, and the
commit history is the record.

## Status

Work in progress. Setup steps, the CoinGecko and Solana sections, and screenshots follow as the
build lands.
