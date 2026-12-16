import { createHash } from "node:crypto";
import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  createDecreasePositionMarketRequestIx,
  createIncreasePositionMarketRequestIx,
  DECREASE_MARKET_REQUEST_DISC,
  deriveJupiterEventAuthority,
  deriveJupiterPerpetuals,
  deriveJupiterPosition,
  deriveJupiterPositionRequest,
  INCREASE_MARKET_REQUEST_DISC,
  JUPITER_PERPS_PROGRAM_ID,
  jupiterPerpsMarket,
  requestCloseOutcome,
} from "./jupiter-perps";
import {
  decodeJupiterPositionAccount,
  deriveAllJupiterPositions,
  JUPITER_POSITION_DISC,
  JUPITER_POSITION_MIN_BYTES,
  jupiterCloseMinOut,
} from "./jupiter-position";
import { hasForbiddenTokenApproval } from "./pacifica";

const OWNER = address("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

describe("solana/perps/jupiter-perps", () => {
  it("derives canonical Jupiter Perps PDAs matching mainnet addresses", async () => {
    expect(await deriveJupiterPerpetuals()).toBe("H4ND9aYttUVLFmNypZqLjZ52FYiGvdEB45GmwNoKEjTj");
    expect(await deriveJupiterEventAuthority()).toBe(
      "37hJBDnntwqhGbK7L6M1bLyvccj4u55CCUiLPdYkiqBN",
    );

    const sol = jupiterPerpsMarket("SOL");
    if (sol === null) throw new Error("expected SOL market");
    const pos = await deriveJupiterPosition(OWNER, sol, "long");
    const req = await deriveJupiterPositionRequest(pos, 42n, "increase");
    expect(pos.length).toBeGreaterThanOrEqual(32);
    expect(req.length).toBeGreaterThanOrEqual(32);
  });

  it("encodes 16-account increase and decrease market request instructions with zero approvals", async () => {
    const sol = jupiterPerpsMarket("SOL");
    if (sol === null) throw new Error("expected SOL market");
    const inc = await createIncreasePositionMarketRequestIx({
      owner: OWNER,
      market: sol,
      side: "long",
      sizeUsdDelta: 500_000_000n,
      collateralTokenDelta: 100_000_000n,
      priceSlippage: 60_000_000n,
      jupiterMinimumOut: 1_500_000_000n,
      counter: 99n,
    });
    expect(inc.ix.programAddress).toBe(JUPITER_PERPS_PROGRAM_ID);
    expect(inc.ix.accounts).toHaveLength(16);
    expect(inc.ix.accounts[0]).toEqual({ address: OWNER, role: "ws" });
    expect(inc.ix.accounts[4]).toEqual({ address: inc.position, role: "w" });
    expect(inc.ix.accounts[5]).toEqual({ address: inc.request, role: "w" });
    expect(inc.ix.data.subarray(0, 8)).toEqual(INCREASE_MARKET_REQUEST_DISC);
    expect(hasForbiddenTokenApproval([inc.ix])).toBe(false);

    const dec = await createDecreasePositionMarketRequestIx({
      owner: OWNER,
      market: sol,
      side: "long",
      priceSlippage: 54_000_000n,
      counter: 100n,
      entirePosition: true,
    });
    expect(dec.ix.programAddress).toBe(JUPITER_PERPS_PROGRAM_ID);
    expect(dec.ix.accounts).toHaveLength(16);
    expect(dec.ix.accounts[4]).toEqual({ address: dec.position, role: "r" });
    expect(dec.ix.data.subarray(0, 8)).toEqual(DECREASE_MARKET_REQUEST_DISC);
  });

  it("classifies keeper request-close outcomes accurately", () => {
    const disc = (name: string) =>
      Uint8Array.from(createHash("sha256").update(`global:${name}`).digest().subarray(0, 8));
    expect(requestCloseOutcome([disc("increase_position4"), disc("close_position_request3")])).toBe(
      "filled",
    );
    expect(requestCloseOutcome([disc("close_position_request3")])).toBe("rejected");
    expect(requestCloseOutcome([Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8)])).toBeNull();
  });

  it("decodes 210-byte Anchor Position accounts and rejects closed/malformed buffers", async () => {
    const slots = await deriveAllJupiterPositions(OWNER);
    expect(slots).toHaveLength(6);
    expect(new Set(slots.map((s) => s.address)).size).toBe(6);

    const buf = new Uint8Array(JUPITER_POSITION_MIN_BYTES);
    buf.set(JUPITER_POSITION_DISC, 0);
    const view = new DataView(buf.buffer);
    view.setBigInt64(136, 1_797_000_000n, true);
    view.setBigInt64(144, 1_797_000_120n, true);
    buf[152] = 1; // long
    view.setBigUint64(153, 120_000_000n, true); // $120 entry
    view.setBigUint64(161, 600_000_000n, true); // $600 size
    view.setBigUint64(169, 100_000_000n, true); // $100 collateral
    view.setBigInt64(177, -2_500_000n, true); // -$2.50 realised
    view.setBigUint64(201, 5_000_000_000n, true);

    expect(decodeJupiterPositionAccount(buf)).toEqual({
      side: "long",
      priceUsdE6: 120_000_000n,
      sizeUsdE6: 600_000_000n,
      collateralUsdE6: 100_000_000n,
      realisedPnlUsdE6: -2_500_000n,
      openTimeSec: 1_797_000_000n,
      updateTimeSec: 1_797_000_120n,
      lockedAmount: 5_000_000_000n,
    });

    // Closed position (sizeUsd = 0) and truncated/wrong-disc buffers decode to null.
    view.setBigUint64(161, 0n, true);
    expect(decodeJupiterPositionAccount(buf)).toBeNull();
    expect(decodeJupiterPositionAccount(buf.subarray(0, 100))).toBeNull();
    buf[0] = (buf[0] ?? 0) ^ 0xff;
    view.setBigUint64(161, 600_000_000n, true);
    expect(decodeJupiterPositionAccount(buf)).toBeNull();
  });

  it("computes conservative jupiterMinimumOut for long closes and encodes it in decrease ix", async () => {
    const sol = jupiterPerpsMarket("SOL");
    if (sol === null) throw new Error("expected SOL market");
    const longPos = {
      side: "long" as const,
      priceUsdE6: 100_000_000n,
      sizeUsdE6: 500_000_000n,
      collateralUsdE6: 100_000_000n,
      realisedPnlUsdE6: 0n,
      openTimeSec: 1_797_000_000n,
      updateTimeSec: 1_797_000_000n,
      lockedAmount: 5_000_000_000n,
    };
    // Mark $110 -> slippage $108.90 -> +$44.50 PnL -> ~143.4 USDC net -> ~136.2 USDC minOut
    const minOut = jupiterCloseMinOut(longPos, 108_900_000n, 1_797_000_600n);
    expect(minOut).not.toBeNull();
    expect(minOut).toBeGreaterThan(130_000_000n);
    expect(minOut).toBeLessThan(144_000_000n);
    // Underwater long returns null so a distressed close is never blocked.
    expect(jupiterCloseMinOut(longPos, 70_000_000n, 1_797_000_600n)).toBeNull();
    // Short positions settle directly in USDC and never require a collateral swap floor.
    expect(
      jupiterCloseMinOut({ ...longPos, side: "short" }, 90_000_000n, 1_797_000_600n),
    ).toBeNull();

    const decWithGuard = await createDecreasePositionMarketRequestIx({
      owner: OWNER,
      market: sol,
      side: "long",
      priceSlippage: 108_900_000n,
      jupiterMinimumOut: minOut,
      counter: 101n,
      entirePosition: true,
    });
    const decNoGuard = await createDecreasePositionMarketRequestIx({
      owner: OWNER,
      market: sol,
      side: "long",
      priceSlippage: 108_900_000n,
      counter: 101n,
      entirePosition: true,
    });
    // Option<u64> Some(v) adds 8 bytes over None.
    expect(decWithGuard.ix.data.length - decNoGuard.ix.data.length).toBe(8);
  });
});
