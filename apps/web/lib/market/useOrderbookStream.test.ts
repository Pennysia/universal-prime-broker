import { describe, expect, it } from "vitest";
import { computeBookDiff, rowKey } from "./useOrderbookStream";

describe("computeBookDiff", () => {
  it("does not flash on initial snapshot, then emits alternating up/down/new row and mid-price tokens", () => {
    const tracker = {
      sizes: new Map<string, number>(),
      seq: new Map<string, number>(),
      midPrice: null as number | null,
      midSeq: 0,
      initialized: false,
    };

    const initial = computeBookDiff(
      tracker,
      {
        asks: [{ price: 100.1, size: 10, total: 10 }],
        bids: [{ price: 100.0, size: 8, total: 8 }],
        midPrice: 100.05,
      },
      { rowFlash: new Map(), midTick: null },
    );
    expect(initial.rowFlash.size).toBe(0);
    expect(initial.midTick).toBeNull();

    // Tick 2: ask size increases, bid size decreases, new bid enters, midPrice rises.
    const tick2 = computeBookDiff(
      tracker,
      {
        asks: [{ price: 100.1, size: 14, total: 14 }],
        bids: [
          { price: 100.0, size: 5, total: 5 },
          { price: 99.9, size: 20, total: 25 },
        ],
        midPrice: 100.08,
      },
      initial,
    );
    expect(tick2.rowFlash.get(rowKey("ask", 100.1))).toBe("up-a");
    expect(tick2.rowFlash.get(rowKey("bid", 100.0))).toBe("down-a");
    expect(tick2.rowFlash.get(rowKey("bid", 99.9))).toBe("new-a");
    expect(tick2.midTick).toBe("up-a");

    // Tick 3: consecutive increase on the same ask flips token from up-a -> up-b so CSS replays.
    const tick3 = computeBookDiff(
      tracker,
      {
        asks: [{ price: 100.1, size: 18, total: 18 }],
        bids: [
          { price: 100.0, size: 5, total: 5 },
          { price: 99.9, size: 20, total: 25 },
        ],
        midPrice: 100.04,
      },
      tick2,
    );
    expect(tick3.rowFlash.get(rowKey("ask", 100.1))).toBe("up-b");
    expect(tick3.rowFlash.get(rowKey("bid", 100.0))).toBe("down-a");
    expect(tick3.midTick).toBe("down-b");
  });
});
