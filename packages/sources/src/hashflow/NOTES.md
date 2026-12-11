# Hashflow (RFQ market makers, keyed)

Facts we rely on, with the date and source. Re-check them when a live test fails or a vendor
page changes, and update this file in the same commit. No key was available when this was
written: every API response shape below is from the docs, not from a live call. The Solana
instruction **is** checked against the chain (the on-chain IDL and a real mainnet trade).

Main sources (all read 2026-12-11):

- Taker guide: https://docs.hashflow.com/hashflow/taker/getting-started-api-v3.md ("taker").
- Maker guide: https://docs.hashflow.com/hashflow/market-making/getting-started-api-v3.md
  ("maker"): price-level semantics, quote signing, the Solana pool account.
- Fees: https://docs.hashflow.com/hashflow/hashflow/protocol-fees-and-revenue-share.md.
- The program's Anchor IDL, read from chain (see "Program" below).

## Access and auth

- Keyed only. Credentials come from Hashflow on request (taker, section 1; form linked from
  there). An aggregator gets a **`source` name** and a **key bound to it**.
- Every request carries the header `Authorization: <key>` and the `source` field: in the
  query for GET, in the JSON body for POST (taker, "Authenticating requests"). There is no
  request signing, so this provider has `auth.ts` (header and source) and no `sign.ts`.
- Config: `HASHFLOW_API_KEY` (secret) and `HASHFLOW_SOURCE` (the source name, public). The
  provider is off unless both are set (`entry.ts`: key required, part `project`).
- Without credentials the API answers **403 with a Cloudflare HTML page** (two unauthenticated
  calls on 2026-12-11, `GET /market-makers` and `POST /rfq`). We map 401 and 403 to
  `unavailable` and log `auth` (`errors.ts`); the body is never read.

## Endpoints (base `https://api.hashflow.com/taker/v3`)

### GET /market-makers

- Query: `source`, `baseChainType=solana`, `baseChainId=1000001` (taker, section 2: "1000001
  for Solana"). Answer `{ marketMakers: string[] }`. The docs say to re-run it periodically;
  we cache the list for 60 s per process.

### GET /price-levels (indicative quotes, no wallet needed)

- Query: `source`, `baseChainType`, `baseChainId`, `marketMakers[]` (one per maker) and the
  optional `baseToken` (our sell mint). The docs spell the other filter `quotToken`; we do not
  send it and filter the quote token ourselves (taker, section 3).
- Answer `{ status, baseChain, levels: { [maker]: [{ pair: { baseToken, quoteToken,
  baseTokenName, quoteTokenName }, levels: [{ q, p }] }] } }`. `q` and `p` are decimal text in
  whole tokens ("not in decimals"), `p` in quote tokens per base token.
- Semantics (taker section 3, maker section 3): levels are **incremental**, not cumulative;
  the first level is also the **minimum** the maker trades; a first level of `0` means any
  small amount. Example from the docs: `0.5@3000, 1.5@3000, 5@2999` → sell at least 0.5,
  at most 7; 3 ETH gets `2·3000 + 1·2999`. A sale of `x` fills the levels in order.
- "Inexpensive" and cacheable; "can be queried frequently (e.g. every second)" (taker).
- Levels **do not include fees** (maker section 5). We send no fee, so a firm quote should
  match them; any difference is caught at build (below).
- We compute the indicative output exactly in bigint: `q` and `p` are parsed with
  `@upb/core/decimal` (no exponents; refused, never rounded through a float), scaled by the
  reviewed decimals of both mints, rounded down. A pair or amount no maker covers is
  `no_route`; we never make up a price.

### POST /rfq (firm, signed quote for one wallet)

- Body: `{ source, baseChain, quoteChain, rfqs: [{ baseToken, quoteToken, baseTokenAmount,
  trader }] }` with both chains `{ chainType: "solana", chainId: 1000001 }`, tokens as mint
  addresses, `baseTokenAmount` as a raw-unit decimal string ("1000000 for 1 USDT"), and
  `trader` = the taker, "the address that will receive quoteToken on-chain" (taker,
  section 4). `effectiveTrader` is omitted ("if effectiveTrader is not present, we assume
  trader == effectiveTrader"). We never send `feesBps`, `calldata`, `quoteTokenAmount`,
  `marketMakers` or `rewardTrader`.
- Answer: `{ status: "success" | "fail", error?, rfqId, quotes?: [{ quoteData: { baseChain,
  quoteChain, baseToken, baseTokenAmount, quoteToken, quoteTokenAmount, trader,
  effectiveTrader?, txid, pool, dstPool?, quoteExpiry, nonce, externalAccount?,
  dstExternalAccount? }, signature, xChainFeeEstimate?, targetContract?, calldata?, value?,
  hftTradingRewards? }] }` (taker, section 4).
- `quoteExpiry` is unix **seconds**; the program rejects the trade after it (taker, 5b). In
  the mainnet trade below it was 47 s after the block time.
- `baseTokenAmount` may be **more** than asked; we then sell exactly our amount as
  `effectiveTokenFromAmount` and the program keeps the signed rate (taker, 5a and 5b), so our
  output is `quoteTokenAmount · amount / baseTokenAmount`, rounded down.
- Firm for one wallet: the maker signs `trader` into the quote (maker, 7a: the Solana payload
  is `trader, baseToken, quoteToken, pool, baseTokenAmount, quoteTokenAmount, floor=0,
  quoteExpiry, txid` packed little-endian, keccak-256, secp256k1, `v` 0 or 1). So a quote is
  never requested for a stand-in: without a wallet we quote from price levels only.

## Program (Solana mainnet)

- Program `CRhtqXk98ATqo1R8gLg7qcpEMuvoPzqD5GNicPPqLMD` (taker 5b; maker 1b, devnet
  `HB3LQRRBZqZWkYXhFgrPbNvXzAhUvQfX2PmFTpcceGg2`). Upgradeable: program data
  `BGoWAxawPq62hFSDvxGoLuQxv7USe2HcnHRMCiBqu22P`, upgrade authority
  `DxnbcFdLBRKgsUXRDTg4Keb78NXVHFWjK7igJsGqKN7s` (getAccountInfo, 2026-12-11).
- Anchor IDL `protocol_solana` 0.1.0, stored on chain at
  `3NgMVNnHXPGF6kN5qniMiAdRkZtmfRfAZEKAxh3DcidX` = `createWithSeed(PDA([], program),
  "anchor:idl", program)`; the data after 44 bytes is zlib JSON (read 2026-12-11).
- `trade` discriminator `sha256("global:trade")[0..8]` = `b2901ad8f1bbce82`. Data, 145 bytes,
  in IDL order: `txid [u8;32]`, `tokenFromAmount u64` (signed `baseTokenAmount`),
  `tokenToAmount u64` (signed `quoteTokenAmount`), `quoteExpiry u64`, `signature [u8;64]`
  (the first 64 bytes of the API's `signature`), `recoveryId u8` (its last byte),
  `minTokenFromAmount u64` ("always set to 0", taker 5b), `effectiveTokenFromAmount u64`.
- Accounts, 14, IDL order (mut / signer as the IDL marks them): `payer` (w, s), `trader`
  (s), `tokenFromMint`, `tokenToMint`, `pool`, `tradeReceipt` (w), `tokenFromTraderAccount`
  (w), `tokenFromPoolAccount` (w, the pool's ATA), `tokenToTraderAccount` (w; its owner must
  be the quote's `trader`, "enforced as part of the quote signature"), `tokenToPoolAccount`
  (w, the pool's ATA), `tradeRentPayer` (w), System, Token, Associated Token programs.
- The IDL gives no seeds for the two program accounts. Derived and checked against mainnet
  trade `FVwKJScJgTZCpVN2DP8Zefk8cm4DVvq5G5XFGsbd8y6NpfwzJsrfhdFSC1tA5A6BuoERNwoAuajA3uSL3tUM7iv`
  (slot 469155144, 2026-11-14, getTransaction read 2026-12-11): `tradeReceipt` = PDA
  `["trade_receipt", txid]`, `tradeRentPayer` = PDA `["trade_rent_payer"]`
  (`7sYkgBLo6FySPZWdH6UuNHyzTmM5R7W5SCAxHsMXbqeX`). `trade.ts` rebuilds that instruction byte
  for byte (fixture `trade-usdc-sol.capture-2026-12-11.json`).
- Rent: in that trade the payer (the wallet) funds the new receipt (1,793,240 lamports) and
  `tradeRentPayer` pays the same amount back to the payer inside the instruction, so the
  wallet's net SOL is unchanged. If the rent payer ever stopped refunding, our simulation's
  SOL-spend check would refuse the order (nothing is assumed here).
- Program errors 6000–6020 in the IDL; the ones a taker can meet: 6001 `QuoteExpired`,
  6002 `InvalidSignature`, 6003 `CorruptSignature`, 6004 `AmountTooHigh`, 6005
  `AmountTooLow`, 6020 `InvalidNativeMint`.
- One `tokenProgram` account: we trade SPL Token mints only and refuse Token-2022 mints
  (`no_route`) until a real Token-2022 trade shows the program accepts them.
- Activity is thin: the 20 latest program transactions span 2026-11-13 to 2026-12-07
  (getSignaturesForAddress, 2026-12-11).

## How we use it

- `quote` without a wallet: market makers (cached 60 s) + price levels → an indicative out,
  `expiresAt: null`, `providerMin` = our floor for that out (the least we accept at build).
- `quote` with a wallet: a firm `/rfq` for that wallet; `out` and `providerMin` are the
  signed output, `expiresAt` = `quoteExpiry`.
- `build`: always a fresh `/rfq` for the real taker. It is refused when the firm output is
  below `floorAfterSlippage(shown out, slippageBps)` (`no_route`, reason `worse_than_shown`)
  or when fewer than 15 s of the quote remain. We encode `trade` ourselves (`trade.ts`):
  payer = trader = the taker (the only signer), the taker's input and output ATAs (the wSOL
  ATA for SOL), our amount as `effectiveTokenFromAmount`. Provider setup, cleanup and
  compute budget do not exist here; the composer writes its own.

## Fees

- A protocol fee is "baked into your price quotes" and paid on execution; there is no
  separate fee line (fees page). Integrators may add `feesBps`, which makers take out of the
  output (maker section 5); we send none, and the quote carries no fee field, so our fee
  lines are empty.

## Limits

- No request limit is published for the Taker API (taker guide, 2026-12-11). Our own
  ceilings (`HASHFLOW_DISCOVERY_PACE`, `HASHFLOW_RFQ_PACE` in `program.ts`): discovery
  (`/market-makers`, `/price-levels`) 500 ms apart, `/rfq` 1,000 ms apart; a 429
  backs off to `Retry-After`, else 10 s, capped at 60 s.
- Makers can rate-limit a trader (`GET /restrictions`, taker section 6); the API then routes
  to other makers. We do not call it; a restricted wallet simply gets `no_route`.

## Errors

| Answer | Status |
|---|---|
| 200 `status: "fail"`, or no quote / no level for the pair or amount | `no_route` |
| 200 with more than one quote for our one RFQ | `no_route` (reason `split_quote`) |
| 429 | `rate_limited`, back-off as above |
| 401, 403 (Cloudflare HTML without a key) | `unavailable` (logged `auth`) |
| 5xx | `unavailable` |
| 408, 504, our 2.5 s timeout | `timeout` |
| 200 that fails a check below | `invalid_response` |

Refused at parse (`invalid_response` unless noted): another chain; tokens that are not our
sell and buy mints; `trader` not the taker; `effectiveTrader` set to anyone else; any of
`dstPool`, `externalAccount`, `dstExternalAccount`, `xChainFeeEstimate`, `targetContract`,
`calldata`, `value`; a `baseTokenAmount` below our amount; an amount that is not a canonical
decimal string (a JSON number is refused, never read through `Number`); a zero output
(`no_route`); `txid` not 32 bytes of hex; `signature` not 65 bytes of hex or a recovery id
other than 0 or 1; `quoteExpiry` not a whole number of seconds or already past.

## Unverified until a key

Only a live call with a key can confirm:

- The real JSON of all three endpoints: field names, that amounts are strings (not numbers),
  the hex format of `txid` and `signature` (assumed `0x`-hex, 32 and 65 bytes), and what
  `status: "fail"` and `error` carry.
- That Solana price levels list the pair with `baseToken` = the token the trader sells, and
  that SOL appears as the wSOL mint (`So111…112`, as in the mainnet trade) on both endpoints.
- The HTTP status for a valid key with a wrong `source`, and whether a 429 sends
  `Retry-After`.
- How long Solana quotes live in practice (one trade: 47 s), and how firm quotes compare to
  price levels for the same amount.
- That the program rounds a pro-rated output down (`effectiveTokenFromAmount <
  tokenFromAmount`); the one trade we decoded sold exactly the signed amount.
- Hashflow's terms for API users: https://www.hashflow.com/terms renders only with
  JavaScript and could not be read on 2026-12-11; they come with the key.
