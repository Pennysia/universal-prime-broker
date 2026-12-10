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

## Run it

Prerequisites: Node.js 22.12 or later (CI runs 22 and 24) and Corepack, which ships with Node
and installs the pinned pnpm.

```bash
corepack enable
pnpm install && cp .env.example .env && pnpm dev
```

Open http://localhost:3000. The API listens on http://127.0.0.1:4020; the web forwards
`/api/*` to it. Every value in `.env.example` is empty, which means "use the default", so the
copy is optional and everything runs keyless: CoinGecko and GeckoTerminal without a key, the
public Solana RPC, and the keyless quote providers.

One optional key changes the most: `COINGECKO_API_KEY`. Keyless works; a free
[Demo key](https://www.coingecko.com/en/api/pricing) raises the call budget and the size of a
report. The plan is resolved once at start and shown as a badge on the report.

| | Keyless | Demo (free key) | Analyst (paid key) |
|---|---|---|---|
| CoinGecko hosts | `api.coingecko.com`, `api.geckoterminal.com` | `api.coingecko.com` + `x-cg-demo-api-key` | `pro-api.coingecko.com` + `x-cg-pro-api-key` |
| Our call budget | 4 per minute per host | 80 per minute, 300 per day | 400 per minute, 15,000 per day |
| Report reference | minute candles | minute candles | 1-second candles, minute fallback |
| Report size | 10 swaps, last 2 days | 50 swaps, last 7 days | 200 swaps, last 30 days |
| Signatures scanned | 200 | 200 | 1,000 |
| Badge | Keyless · minute candles | Demo · minute candles | Analyst · 1-second candles |

`COINGECKO_PLAN=auto` (the default) finds the key's host with one probe at start. A key on the
wrong host, or a rejected key, stops the start with a message naming the fix.

Other commands: `pnpm dev:server` and `pnpm dev:web` run one side; `pnpm build` type-checks and
builds the web for production.
