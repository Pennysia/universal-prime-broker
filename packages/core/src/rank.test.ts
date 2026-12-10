import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { netOut, thirdPartyFee } from "./fees";
import { mint, type Raw, raw, type UnixMs } from "./model/amount";
import { type Offer, PROVIDER_ORDER, type ProviderId } from "./model/offer";
import { compareOffers, rank, rankMetric, vsBestCentiBps } from "./rank";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

interface Shape {
  id?: string;
  provider?: ProviderId;
  gross: bigint;
  net: bigint | null;
  floor?: bigint;
}

function offer({ id, provider = "jupiter", gross, net, floor = 0n }: Shape): Offer {
  return {
    id: id ?? `${provider}:${gross}:${net}:${floor}`,
    provider,
    sell: { mint: SOL, raw: 1_000_000_000n as Raw },
    out: { mint: USDC, raw: gross as Raw },
    floor: { raw: floor as Raw, enforcedBy: "lighthouse" },
    fees: [],
    net: {
      gross: gross as Raw,
      fees: net === null ? null : ((gross - net) as Raw),
      net: net as Raw | null,
      conversion: [],
    },
    vsMarket: { costCentiBps: null, reason: "no_reference", gateKnown: false },
    route: { hops: [] },
    providerImpactPct: null,
    quotedAt: 0 as UnixMs,
    expiresAt: 10_000 as UnixMs,
  };
}

const ids = (offers: Offer[]) => offers.map((o) => o.id);

describe("rank", () => {
  it("ranks by net when every net is known", () => {
    const a = offer({ id: "a", gross: 1000n, net: 990n });
    const b = offer({ id: "b", gross: 1001n, net: 980n });
    const result = rank([b, a]);
    expect(result.rankedBy).toBe("net");
    expect(ids(result.offers)).toEqual(["a", "b"]);
  });

  it("falls back to gross when any net is unknown, and says so", () => {
    const a = offer({ id: "a", gross: 1000n, net: 990n });
    const b = offer({ id: "b", gross: 1001n, net: null });
    const result = rank([a, b]);
    expect(result.rankedBy).toBe("gross");
    expect(ids(result.offers)).toEqual(["b", "a"]);
  });

  it("ranks dust offers whose fees exceed the output by gross, not as a tie at 0", () => {
    const fee = [thirdPartyFee({ mint: USDC, raw: raw(1_000n) }, "taker")];
    const dust = (id: string, gross: bigint, floor: bigint): Offer => {
      const o = offer({ id, gross, net: null, floor });
      return {
        ...o,
        net: netOut(
          o.out,
          fee,
          () => null,
          0 as UnixMs,
          () => 6,
        ),
      };
    };
    // the worse offer has the higher floor: a tie at net 0 would put it first
    const worse = dust("worse", 400n, 390n);
    const better = dust("better", 900n, 300n);
    const result = rank([worse, better]);
    expect(result.rankedBy).toBe("gross");
    expect(ids(result.offers)).toEqual(["better", "worse"]);
  });

  it("breaks ties by floor, then provider order, then id", () => {
    const tie = { gross: 1000n, net: 990n };
    const lowFloor = offer({ ...tie, id: "z", provider: "jupiter", floor: 900n });
    const highFloor = offer({ ...tie, id: "y", provider: "zerox", floor: 950n });
    const raptor = offer({ ...tie, id: "x", provider: "raptor", floor: 900n });
    const jupiterB = offer({ ...tie, id: "b", provider: "jupiter", floor: 900n });
    const result = rank([raptor, lowFloor, jupiterB, highFloor]);
    expect(ids(result.offers)).toEqual(["y", "b", "z", "x"]);
  });

  it("does not mutate its input and handles an empty book", () => {
    const input = [offer({ id: "a", gross: 1n, net: 1n }), offer({ id: "b", gross: 2n, net: 2n })];
    rank(input);
    expect(ids(input)).toEqual(["a", "b"]);
    expect(rank([])).toEqual({ offers: [], rankedBy: "net" });
  });

  it("orders by exactly the displayed metric", () => {
    const shape = fc.record({
      gross: fc.bigInt({ min: 0n, max: 10n ** 12n }),
      cut: fc.option(fc.bigInt({ min: 0n, max: 10n ** 6n })),
      floor: fc.bigInt({ min: 0n, max: 10n ** 12n }),
      provider: fc.constantFrom(...PROVIDER_ORDER),
      id: fc.string({ maxLength: 4 }),
    });
    fc.assert(
      fc.property(fc.array(shape, { maxLength: 8 }), (shapes) => {
        const offers = shapes.map((s) =>
          offer({ ...s, net: s.cut === null ? null : s.gross - s.cut }),
        );
        const { offers: ranked, rankedBy } = rank(offers);
        expect(rankedBy).toBe(offers.every((o) => o.net.net !== null) ? "net" : "gross");
        expect(ranked).toHaveLength(offers.length);
        for (let i = 1; i < ranked.length; i++) {
          const prev = ranked[i - 1] as Offer;
          const next = ranked[i] as Offer;
          expect((rankMetric(prev, rankedBy) ?? 0n) >= (rankMetric(next, rankedBy) ?? 0n)).toBe(
            true,
          );
          expect(compareOffers(prev, next, rankedBy) <= 0).toBe(true);
        }
      }),
    );
  });
});

describe("vsBestCentiBps", () => {
  it("compares on the ranking metric", () => {
    const best = offer({ gross: 1000n, net: 1000n });
    const other = offer({ gross: 1000n, net: 990n });
    expect(vsBestCentiBps(other, best, "net")).toBe(10_000n);
    expect(vsBestCentiBps(other, best, "gross")).toBe(0n);
    expect(vsBestCentiBps(best, best, "net")).toBe(0n);
    expect(vsBestCentiBps(offer({ gross: 1n, net: null }), best, "net")).toBeNull();
  });
});
