import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { baseFee, SOL_MINT } from "./fees";
import { buildFillRow, type PricedFill } from "./fill-row";
import {
  type CentiBps,
  mint,
  type PriceE18,
  raw,
  type UnixMs,
  type UsdE18,
  unixMs,
  wallet,
} from "./model/amount";
import type { FillRow, ReferenceMethod, UnpricedReason } from "./model/report";
import { contributes, coverage, type SummaryMeta, summarize, total } from "./summary";

const E18 = 10n ** 18n;
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const T = unixMs(Date.UTC(2026, 11, 10, 12, 0, 0));
const META: SummaryMeta = {
  scanned: { signatures: 12, swaps: 10, skipped: { transfer: 2 } },
  plan: "keyless",
  window: { from: (T - 48 * 3_600_000) as UnixMs, to: T },
  limits: { maxSwaps: 10, days: 2 },
};

interface Spec {
  sig: string;
  landed: bigint;
  band: bigint | null;
  unpriced?: UnpricedReason;
  method?: ReferenceMethod;
  /** False: the buy token has no USD price, so the row has no dollar cost. */
  usd?: boolean;
}

/** A row selling 1 SOL for USDC against a 150 USDC/SOL reference, through the real builder. */
function row({ sig, landed, band, unpriced, method = "pair_1m", usd = true }: Spec): FillRow {
  const at = (T - 60_000) as UnixMs;
  const source = { id: "geckoterminal" as const, endpoint: "GT pool OHLCV minute" };
  const priced: PricedFill =
    unpriced === undefined
      ? {
          reference: {
            price: {
              value: { value: (150n * E18) as PriceE18, base: SOL_MINT, quote: USDC },
              source,
              observedAt: at,
              fetchedAt: T,
            },
            ageUpperS: 60,
            bandCentiBps: band as CentiBps | null,
            evidence: {
              method,
              pools: ["pool"],
              tokenParam: [SOL_MINT],
              timeframe: "minute",
              lastCandleStart: at,
              window: { from: (T - 180_000) as UnixMs, to: T },
              distinctPrices: 3,
              steppedBackFrom: null,
            },
            buyUsd: usd
              ? {
                  value: { value: E18 as PriceE18, base: USDC, quote: "usd" },
                  source,
                  observedAt: at,
                  fetchedAt: T,
                }
              : null,
          },
          unpricedReason: null,
        }
      : { reference: null, unpricedReason: unpriced };
  return buildFillRow(
    {
      signature: sig,
      slot: 1n,
      blockTime: T,
      wallet: wallet("11111111111111111111111111111112"),
      sell: {
        mint: SOL_MINT,
        raw: raw("1000000000"),
        decimals: 9,
        program: "spl-token",
        symbol: null,
      },
      buy: { mint: USDC, raw: raw(landed), decimals: 6, program: "spl-token", symbol: null },
      venue: { programs: [], label: "Jupiter" },
      fees: [baseFee(1)],
      anomalous: false,
    },
    priced,
    null,
  );
}

const dollars = (n: bigint) => (n * E18) as UsdE18;

describe("summarize", () => {
  const rows = [
    row({ sig: "a", landed: 148_500_000n, band: 1_000n }), // cost $1.50, 100 bps
    row({ sig: "b", landed: 151_500_000n, band: 1_000n }), // improvement −$1.50
    row({ sig: "c", landed: 149_950_000n, band: 1_000n }), // noise $0.05
    row({ sig: "d", landed: 140_000_000n, band: null }), // thin pool: shown, not counted
    row({ sig: "e", landed: 1n, band: null, unpriced: "pending" }),
    row({ sig: "f", landed: 1n, band: null, unpriced: "no_pool" }),
  ];
  const s = summarize(rows, META);

  it("totals cost, improvement, noise and net over contributing rows only", () => {
    expect(s.cost).toEqual({ value: 1_500_000_000_000_000_000n, rows: 1 });
    expect(s.improvement).toEqual({ value: -1_500_000_000_000_000_000n, rows: 1 });
    expect(s.noise).toEqual({ value: 50_000_000_000_000_000n, rows: 1 });
    expect(s.net).toEqual({ value: 50_000_000_000_000_000n, rows: 3 });
  });

  it("counts priced, unpriced (thin_pool included), methods and fees", () => {
    expect(s.priced).toBe(3);
    expect(s.unpriced).toEqual({ thin_pool: 1, pending: 1, no_pool: 1 });
    expect(s.methods).toEqual({ pair_1m: 4 });
    // 5,000 lamports at 150 USDC/SOL = $0.00075 on the 4 rows with a reference
    expect(s.fees).toEqual({ value: 3_000_000_000_000_000n, rows: 4 });
  });

  it("takes the band worst case, median, weighted mean and the worst row by lower bound", () => {
    // each contributing row: 150 USDC × 10 bps = $0.15
    expect(s.bandWorstCase).toEqual({ value: 450_000_000_000_000_000n, rows: 3 });
    expect(s.medianCentiBps).toBe(334n); // vs market: 10,000 / −10,000 / 334
    expect(s.notionalWeightedCentiBps).toBe(112n); // 334 / 3 rounded up
    expect(s.worst).toEqual({ signature: "a", lowerBoundCentiBps: 9_000n });
    expect(s.scanned).toBe(META.scanned);
    expect(s.plan).toBe("keyless");
  });

  it("is null, never $0.00, for an empty or all-unpriced report", () => {
    for (const set of [[], [row({ sig: "x", landed: 1n, band: null, unpriced: "budget" })]]) {
      const empty = summarize(set, META);
      for (const key of ["cost", "improvement", "net", "noise", "bandWorstCase", "fees"] as const) {
        expect(empty[key]).toBeNull();
      }
      expect(empty.medianCentiBps).toBeNull();
      expect(empty.notionalWeightedCentiBps).toBeNull();
      expect(empty.worst).toBeNull();
    }
  });

  it("counts the guard reasons (decision 0006) as unpriced, outside every total", () => {
    const guarded = (["volatile", "dust", "not_comparable"] as const).map((reason, i) =>
      row({ sig: `g${i}`, landed: 100_000_000n, band: 1_000n, unpriced: reason }),
    );
    const s2 = summarize([...rows, ...guarded], META);
    expect(s2.priced).toBe(3);
    expect(s2.unpriced).toEqual({
      thin_pool: 1,
      pending: 1,
      no_pool: 1,
      volatile: 1,
      dust: 1,
      not_comparable: 1,
    });
    for (const key of ["cost", "improvement", "net", "noise", "bandWorstCase"] as const) {
      expect(s2[key]).toEqual(s[key]);
    }
    expect(s2.worst).toEqual(s.worst);
  });

  it("leaves a fill whose band is over 10% out of every total, as volatile", () => {
    const wide = row({ sig: "w", landed: 120_000_000n, band: 100_100n });
    expect(wide.unpricedReason).toBe("volatile");
    const s2 = summarize([...rows, wide], META);
    expect(s2.unpriced["volatile"]).toBe(1);
    expect(s2.priced).toBe(s.priced);
    for (const key of ["cost", "improvement", "net", "noise", "bandWorstCase"] as const) {
      expect(s2[key]).toEqual(s[key]);
    }
    expect(s2.medianCentiBps).toBe(s.medianCentiBps);
    expect(s2.worst).toEqual(s.worst);
  });

  it("breaks a tie for worst by signature", () => {
    const tie = [
      row({ sig: "z", landed: 148_500_000n, band: 1_000n }),
      row({ sig: "m", landed: 148_500_000n, band: 1_000n }),
    ];
    expect(summarize(tie, META).worst?.signature).toBe("m");
  });

  it("every total is the sum of its contributing rows", () => {
    const spec = fc.record({
      landed: fc.bigInt({ min: 140_000_000n, max: 160_000_000n }),
      band: fc.option(fc.bigInt({ min: 1_000n, max: 20_000n })),
      unpriced: fc.option(fc.constantFrom<UnpricedReason>("pending", "stale", "budget")),
    });
    fc.assert(
      fc.property(fc.array(spec, { maxLength: 10 }), (specs) => {
        const built = specs.map((x, i) =>
          row({
            sig: String(i),
            landed: x.landed,
            band: x.band,
            ...(x.unpriced ? { unpriced: x.unpriced } : {}),
          }),
        );
        const sum = summarize(built, META);
        const counted = built.filter(contributes);
        const usd = (keep: (r: FillRow) => boolean) =>
          total(
            counted.filter(keep).flatMap((r) => (r.cost.costUsd === null ? [] : [r.cost.costUsd])),
          );
        expect(sum.cost).toEqual(usd((r) => r.cost.class === "cost"));
        expect(sum.improvement).toEqual(usd((r) => r.cost.class === "improvement"));
        expect(sum.noise).toEqual(usd((r) => r.cost.class === "noise"));
        expect(sum.net).toEqual(usd(() => true));
        const parts = [sum.cost, sum.improvement, sum.noise].reduce(
          (a, t) => a + (t?.value ?? 0n),
          0n,
        );
        expect(sum.net?.value ?? null).toBe(counted.length === 0 ? null : parts);
        expect(sum.priced + Object.values(sum.unpriced).reduce((a, b) => a + b, 0)).toBe(
          built.length,
        );
      }),
    );
  });
});

describe("coverage", () => {
  it("counts every class as valued when all rows have dollars", () => {
    const rows = [
      row({ sig: "a", landed: 148_500_000n, band: 1_000n }),
      row({ sig: "b", landed: 151_500_000n, band: 1_000n }),
      row({ sig: "c", landed: 149_950_000n, band: 1_000n }),
      row({ sig: "d", landed: 140_000_000n, band: null }), // thin: not counted
    ];
    expect(coverage(rows)).toEqual({
      cost: { rows: 1, valued: 1, medianCentiBps: 10_000n },
      improvement: { rows: 1, valued: 1, medianCentiBps: -10_000n },
      noise: { rows: 1, valued: 1, medianCentiBps: 334n },
      all: { rows: 3, valued: 3, medianCentiBps: 334n },
    });
  });

  it("says how many rows of a class have dollars when some do not", () => {
    const rows = [
      row({ sig: "a", landed: 148_500_000n, band: 1_000n }),
      row({ sig: "b", landed: 148_000_000n, band: 1_000n, usd: false }),
      row({ sig: "c", landed: 149_950_000n, band: 1_000n }),
    ];
    const got = coverage(rows);
    expect(got.cost).toEqual({ rows: 2, valued: 1, medianCentiBps: 11_667n });
    expect(got.all).toEqual({ rows: 3, valued: 2, medianCentiBps: 10_000n });
    // The total covers only the valued row; coverage says it is 1 of 2.
    expect(summarize(rows, META).cost).toEqual({ value: 1_500_000_000_000_000_000n, rows: 1 });
  });

  it("keeps the count and median of a class when none has dollars", () => {
    const rows = [
      row({ sig: "a", landed: 148_500_000n, band: 1_000n, usd: false }),
      row({ sig: "b", landed: 148_000_000n, band: 1_000n, usd: false }),
      row({ sig: "c", landed: 149_950_000n, band: 1_000n }), // noise, valued
    ];
    const got = coverage(rows);
    expect(got.cost).toEqual({ rows: 2, valued: 0, medianCentiBps: 11_667n });
    const s = summarize(rows, META);
    expect(s.cost).toBeNull();
    // The summary's net alone comes from the noise row: the coverage shows it is not the whole.
    expect(s.net).toEqual({ value: 50_000_000_000_000_000n, rows: 1 });
    expect(got.all).toEqual({ rows: 3, valued: 1, medianCentiBps: 10_000n });
  });

  it("is empty over no counted rows", () => {
    const none = { rows: 0, valued: 0, medianCentiBps: null };
    const got = coverage([row({ sig: "x", landed: 1n, band: null, unpriced: "budget" })]);
    expect(got).toEqual({ cost: none, improvement: none, noise: none, all: none });
  });
});

describe("total", () => {
  it("sums values and is null over none", () => {
    expect(total([])).toBeNull();
    expect(total([dollars(1n), dollars(-3n)])).toEqual({ value: dollars(-2n), rows: 2 });
  });
});
