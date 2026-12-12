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
});
