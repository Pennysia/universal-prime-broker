import { createHash } from "node:crypto";
import { address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { buildGmtradeMarketOrderIxs } from "./gmtrade";
import {
  decodeGmtradeMarketMeta,
  decodeGmtradePosition,
  deriveGmtradeMarketAddress,
  deriveGmtradePositionAddress,
  GMSOL_DEFAULT_STORE,
  GMSOL_STORE_PROGRAM_ID,
  GMTRADE_MIN_EXECUTION_LAMPORTS,
  GMTRADE_ORDER_KIND_MARKET_DECREASE,
  GMTRADE_ORDER_KIND_MARKET_INCREASE,
  GMTRADE_SWAP_TYPE_NO_SWAP,
  GMTRADE_USDC_MINT,
} from "./gmtrade-state";
import { hasForbiddenTokenApproval } from "./pacifica";

const OWNER = address("J2xccRtuG43drESLYznHhLhQkLTdfepcKYbiQ9BsJVaf");
const SOL_MARKET_TOKEN = address("6UU9sF5fryafHDYPcmVcV7ucfnYs6iMVcvb8p7SBQgTc");
const SOL_INDEX_TOKEN = address("So1Zu7vPQQxrguzUehKAyVLpjcc769zxgBuDAsxTUMH");
const EXPECTED_SOL_MARKET_PDA = address("CJg17Dn4xgUyEW3gKSSyteNw7LhP1o9pzm9eLtvuNjkQ");

describe("GMTrade (GMX-Solana) pure encoders, PDAs & decoders", () => {
  it("derives the live mainnet Store and SOL Market PDAs exactly", async () => {
    const emptyHash = createHash("sha256").update("").digest();
    const [store] = await getProgramDerivedAddress({
      programAddress: GMSOL_STORE_PROGRAM_ID,
      seeds: [Buffer.from("data_store"), emptyHash],
    });
    expect(store).toBe(GMSOL_DEFAULT_STORE);

    const solMarket = await deriveGmtradeMarketAddress(SOL_MARKET_TOKEN);
    expect(solMarket).toBe(EXPECTED_SOL_MARKET_PDA);

    const posLong = await deriveGmtradePositionAddress(
      OWNER,
      SOL_MARKET_TOKEN,
      GMTRADE_USDC_MINT,
      true,
    );
    const posShort = await deriveGmtradePositionAddress(
      OWNER,
      SOL_MARKET_TOKEN,
      GMTRADE_USDC_MINT,
      false,
    );
    expect(posLong).not.toBe(posShort);
  });

  it("decodes MarketMeta and Position zero-copy buffers cleanly and fails closed on empty data", () => {
    const enc = getAddressEncoder();
    const marketBuf = new Uint8Array(260);
    marketBuf.set(enc.encode(SOL_MARKET_TOKEN), 88);
    marketBuf.set(enc.encode(SOL_INDEX_TOKEN), 120);
    marketBuf.set(enc.encode(GMTRADE_USDC_MINT), 152);
    marketBuf.set(enc.encode(GMTRADE_USDC_MINT), 184);
    marketBuf.set(enc.encode(GMSOL_DEFAULT_STORE), 216);

    const meta = decodeGmtradeMarketMeta(marketBuf);
    expect(meta).toEqual({
      marketTokenMint: SOL_MARKET_TOKEN,
      indexTokenMint: SOL_INDEX_TOKEN,
      longTokenMint: GMTRADE_USDC_MINT,
      shortTokenMint: GMTRADE_USDC_MINT,
      store: GMSOL_DEFAULT_STORE,
    });
    expect(decodeGmtradeMarketMeta(new Uint8Array(100))).toBeNull();

    const posBuf = new Uint8Array(256);
    posBuf.set(enc.encode(GMSOL_DEFAULT_STORE), 10);
    posBuf[42] = 1; // Long
    posBuf.set(enc.encode(OWNER), 56);
    posBuf.set(enc.encode(SOL_MARKET_TOKEN), 88);
    posBuf.set(enc.encode(GMTRADE_USDC_MINT), 120);
    const dv = new DataView(posBuf.buffer);
    dv.setBigUint64(184, 5_000_000_000n, true); // size_in_tokens
    dv.setBigUint64(200, 100_000_000n, true); // collateral_amount (100 USDC)
    dv.setBigUint64(216, 500n * 10n ** 12n, true); // non-zero size_in_usd
    const decoded = decodeGmtradePosition(posBuf);
    expect(decoded?.side).toBe("long");
    expect(decoded?.collateralAmount).toBe(100_000_000n);
    expect(decoded?.sizeInUsdE20).toBe(500n * 10n ** 12n);

    // Uninitialized kind=0 fails closed
    posBuf[42] = 0;
    expect(decodeGmtradePosition(posBuf)).toBeNull();
  });

  it("builds approval-free MarketIncrease and MarketDecrease instruction groups with 25-account create_order_v2", async () => {
    const nonce32 = new Uint8Array(32);
    nonce32[0] = 7;
    const marketMeta = {
      marketTokenMint: SOL_MARKET_TOKEN,
      indexTokenMint: SOL_INDEX_TOKEN,
      longTokenMint: GMTRADE_USDC_MINT,
      shortTokenMint: GMTRADE_USDC_MINT,
      store: GMSOL_DEFAULT_STORE,
    };

    const incIxs = await buildGmtradeMarketOrderIxs({
      owner: OWNER,
      marketMeta,
      collateralMint: GMTRADE_USDC_MINT,
      nonce32,
      orderParams: {
        kind: GMTRADE_ORDER_KIND_MARKET_INCREASE,
        decreaseSwapType: null,
        executionLamports: GMTRADE_MIN_EXECUTION_LAMPORTS,
        initialCollateralDeltaAmount: 100_000_000n,
        sizeDeltaValueE20: 500n * 10n ** 20n,
        isLong: true,
        isCollateralLong: true,
        minOutput: 0n,
        acceptablePrice: 57n * 10n ** 11n,
        shouldUnwrapNativeToken: false,
      },
      needsPrepareUser: true,
      needsPreparePosition: true,
    });
    // prepare_user + 1 deduplicated escrow ATA (USDC==long==short) + prepare_position + create_order_v2
    expect(incIxs).toHaveLength(4);
    const createIx = incIxs[3];
    expect(createIx?.accounts).toHaveLength(25);
    expect(Array.from(createIx?.data.subarray(0, 8) ?? [])).toEqual([
      200, 157, 3, 182, 3, 164, 162, 240,
    ]);
    expect(hasForbiddenTokenApproval(incIxs)).toBe(false);

    const decIxs = await buildGmtradeMarketOrderIxs({
      owner: OWNER,
      marketMeta,
      collateralMint: GMTRADE_USDC_MINT,
      nonce32,
      orderParams: {
        kind: GMTRADE_ORDER_KIND_MARKET_DECREASE,
        decreaseSwapType: GMTRADE_SWAP_TYPE_NO_SWAP,
        executionLamports: GMTRADE_MIN_EXECUTION_LAMPORTS,
        initialCollateralDeltaAmount: 100_000_000n,
        sizeDeltaValueE20: 500n * 10n ** 20n,
        isLong: true,
        isCollateralLong: true,
        minOutput: 0n,
        acceptablePrice: 54n * 10n ** 11n,
        shouldUnwrapNativeToken: false,
      },
      needsPrepareUser: false,
      needsPreparePosition: false,
    });
    // escrow ATA + owner receive ATA + create_order_v2
    expect(decIxs).toHaveLength(3);
    expect(decIxs[2]?.accounts).toHaveLength(25);
    expect(hasForbiddenTokenApproval(decIxs)).toBe(false);
  });
});
