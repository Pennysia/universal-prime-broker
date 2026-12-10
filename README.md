# Universal Prime Broker

Best-price spot trading on Solana, and an honest receipt for every fill.

- **Shop:** one order is quoted across several Solana aggregators at once; the server builds the
  transaction, checks it and simulates it; your wallet signs it.
- **Audit:** for any Solana wallet, each swap is compared with the market price at that moment
  (CoinGecko data), and the hidden cost of slippage is totalled, with every assumption shown.

Built for the CoinGecko **Long Tail: Trading & Financial Markets** track (Superteam Earn,
December 2026).

## Where this comes from

This repository is a clean rebuild, started on 10 December 2026. It is informed by Pennysia, a
private Solana trading store started in October 2026, whose code is not copied here: we studied
what worked and what didn't, and rewrote the core from scratch with a sturdier architecture.
Everything in this repository was written from 10 December 2026; the commit history is the record.

## Status

Work in progress. Setup steps, the CoinGecko and Solana sections, and screenshots follow as the
build lands.
