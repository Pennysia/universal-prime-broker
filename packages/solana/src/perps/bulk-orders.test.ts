import { base58Encode } from "@upb/core/model/base58";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import type { Address } from "../types";
import { BULK_DOMAIN_MAINNET } from "./bulk";
import { buildBulkCancelOrder, buildBulkLimitOrder } from "./bulk-orders";
import { encodeGmtradeOrderParams } from "./gmtrade";
import {
  GMTRADE_MIN_EXECUTION_LAMPORTS,
  GMTRADE_ORDER_KIND_LIMIT_DECREASE,
  GMTRADE_ORDER_KIND_LIMIT_INCREASE,
  GMTRADE_ORDER_KIND_STOP_LOSS_DECREASE,
  GMTRADE_SWAP_TYPE_NO_SWAP,
} from "./gmtrade-state";

const WALLET = testKeypair(55).wallet as string as Address;

describe("Bulk Limit/Cancel & GMTrade Limit/TP/SL binary encoders", () => {
  it("encodes Bulk LimitOrder (discriminant 1) with Legacy wincode layout and Base58 signing bytes", () => {
    const prepared = buildBulkLimitOrder({
      symbol: "SOL-USD",
      isBuy: true,
      price: "145.5",
      size: "2.25",
      tif: "ALO",
      reduceOnly: false,
      isolated: false,
      nonce: 1_760_000_000_000_000_123n,
      account: WALLET,
      domain: BULK_DOMAIN_MAINNET,
    });
    expect(prepared).not.toBeNull();
    if (prepared === null) return;
    // First 8 bytes: actions vec len = 1; next 4 bytes: TxAction::LimitOrder disc = 1
    const view = new DataView(prepared.rawBytes.buffer, prepared.rawBytes.byteOffset);
    expect(view.getBigUint64(0, true)).toBe(1n);
    expect(view.getUint32(8, true)).toBe(1);
    expect(prepared.wireAction).toEqual({
      l: { c: "SOL-USD", b: true, px: "145.5", sz: "2.25", tif: "ALO", r: false, i: false },
    });
    expect(new TextDecoder().decode(prepared.base58SigningBytes)).toBe(
      base58Encode(prepared.rawBytes),
    );
  });

  it("encodes Bulk CancelOrder (discriminant 3) with 32-byte order hash", () => {
    const oidHex = "aa".repeat(32);
    const cancel = buildBulkCancelOrder({
      symbol: "BTC-USD",
      oid: oidHex,
      nonce: 1_760_000_000_000_000_456n,
      account: WALLET,
    });
    expect(cancel).not.toBeNull();
    if (cancel === null) return;
    const view = new DataView(cancel.rawBytes.buffer, cancel.rawBytes.byteOffset);
    expect(view.getUint32(8, true)).toBe(3);
    expect(cancel.wireAction).toHaveProperty("cx.c", "BTC-USD");

    expect(
      buildBulkCancelOrder({
        symbol: "BTC-USD",
        oid: "too-short",
        nonce: 1n,
        account: WALLET,
      }),
    ).toBeNull();
  });

  it("encodes GMTrade LimitIncrease, LimitDecrease (TP), and StopLossDecrease (SL) with triggerPrice", () => {
    const withTrigger = encodeGmtradeOrderParams({
      kind: GMTRADE_ORDER_KIND_LIMIT_INCREASE,
      decreaseSwapType: null,
      executionLamports: GMTRADE_MIN_EXECUTION_LAMPORTS,
      initialCollateralDeltaAmount: 100_000_000n,
      sizeDeltaValueE20: 500_000_000_000_000_000_000_000n,
      isLong: true,
      isCollateralLong: false,
      minOutput: 0n,
      triggerPrice: 123_450_000_000n,
      acceptablePrice: 124_684_500_000n,
      shouldUnwrapNativeToken: false,
    });
    expect(withTrigger[0]).toBe(6);

    const tp = encodeGmtradeOrderParams({
      kind: GMTRADE_ORDER_KIND_LIMIT_DECREASE,
      decreaseSwapType: GMTRADE_SWAP_TYPE_NO_SWAP,
      executionLamports: GMTRADE_MIN_EXECUTION_LAMPORTS,
      initialCollateralDeltaAmount: 0n,
      sizeDeltaValueE20: 500_000_000_000_000_000_000_000n,
      isLong: true,
      isCollateralLong: false,
      minOutput: 0n,
      triggerPrice: 150_000_000_000n,
      acceptablePrice: 148_500_000_000n,
      shouldUnwrapNativeToken: false,
    });
    expect(tp[0]).toBe(7);

    const sl = encodeGmtradeOrderParams({
      kind: GMTRADE_ORDER_KIND_STOP_LOSS_DECREASE,
      decreaseSwapType: GMTRADE_SWAP_TYPE_NO_SWAP,
      executionLamports: GMTRADE_MIN_EXECUTION_LAMPORTS,
      initialCollateralDeltaAmount: 0n,
      sizeDeltaValueE20: 500_000_000_000_000_000_000_000n,
      isLong: true,
      isCollateralLong: false,
      minOutput: 0n,
      triggerPrice: 90_000_000_000n,
      acceptablePrice: 89_100_000_000n,
      shouldUnwrapNativeToken: false,
    });
    expect(sl[0]).toBe(8);
    // trigger_price Option<u128> = Some adds 16 bytes vs None
    const withoutTrigger = encodeGmtradeOrderParams({
      kind: GMTRADE_ORDER_KIND_STOP_LOSS_DECREASE,
      decreaseSwapType: GMTRADE_SWAP_TYPE_NO_SWAP,
      executionLamports: GMTRADE_MIN_EXECUTION_LAMPORTS,
      initialCollateralDeltaAmount: 0n,
      sizeDeltaValueE20: 500_000_000_000_000_000_000_000n,
      isLong: true,
      isCollateralLong: false,
      minOutput: 0n,
      triggerPrice: null,
      acceptablePrice: 89_100_000_000n,
      shouldUnwrapNativeToken: false,
    });
    expect(sl.length - withoutTrigger.length).toBe(16);
  });
});
