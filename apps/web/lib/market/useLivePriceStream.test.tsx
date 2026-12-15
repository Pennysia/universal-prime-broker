import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { markup } from "../ui/testing";
import {
  applyMarketEventPayload,
  buildStreamUrl,
  chunkStreamMints,
  createLivePriceStreamController,
  type EventSourceLike,
  type LivePriceStreamSnapshot,
  MAX_STREAM_MINTS_PER_CONNECTION,
  normalizeStreamMints,
  useLivePriceStream,
  type VisibilityTargetLike,
} from "./useLivePriceStream";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const JUP_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";

type Listener = (event: MessageEvent<string> | Event) => void;

class FakeEventSource implements EventSourceLike {
  readyState = 1;
  closed = false;
  readonly listeners = new Map<string, Set<Listener>>();

  constructor(readonly url: string) {}

  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string, data?: unknown): void {
    const event =
      data === undefined
        ? ({ type } as Event)
        : ({
            type,
            data: typeof data === "string" ? data : JSON.stringify(data),
          } as MessageEvent<string>);
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
  }

  close(): void {
    this.closed = true;
    this.readyState = 2;
  }
}

class FakeVisibility implements VisibilityTargetLike {
  visibilityState: DocumentVisibilityState = "visible";
  readonly listeners = new Set<() => void>();

  addEventListener(_type: "visibilitychange", listener: () => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: "visibilitychange", listener: () => void): void {
    this.listeners.delete(listener);
  }

  setState(next: DocumentVisibilityState): void {
    this.visibilityState = next;
    for (const fn of [...this.listeners]) fn();
  }
}

describe("useLivePriceStream normalization and chunking", () => {
  it("deduplicates, validates Solana addresses, sorts, and chunks at <= 50 mints", () => {
    const normalized = normalizeStreamMints([
      SOL_MINT,
      "not-a-valid-mint",
      USDC_MINT,
      ` ${SOL_MINT} `,
      "",
    ]);
    expect(normalized).toEqual([USDC_MINT, SOL_MINT]);

    const allReviewed = REVIEWED_TOKENS.map((t) => t.mint);
    expect(allReviewed.length).toBeGreaterThan(MAX_STREAM_MINTS_PER_CONNECTION);
    const chunks = chunkStreamMints([...allReviewed, ...allReviewed]);
    expect(chunks.length).toBe(2);
    expect(chunks[0]?.length).toBe(50);
    expect((chunks[0]?.length ?? 0) + (chunks[1]?.length ?? 0)).toBe(new Set(allReviewed).size);
    expect(buildStreamUrl([USDC_MINT, SOL_MINT])).toBe(
      `/api/v1/stream?mints=${USDC_MINT},${SOL_MINT}`,
    );
  });
});

describe("createLivePriceStreamController", () => {
  it("parses market ticks, tracks up/down/flat direction flash, and records heartbeats", () => {
    const opened: FakeEventSource[] = [];
    const vis = new FakeVisibility();
    const ctrl = createLivePriceStreamController({
      mints: [SOL_MINT, USDC_MINT, SOL_MINT],
      createEventSource: (url) => {
        const es = new FakeEventSource(url);
        opened.push(es);
        return es;
      },
      visibilityTarget: vis,
    });

    ctrl.start();
    expect(opened).toHaveLength(1);
    expect(opened[0]?.url).toBe(`/api/v1/stream?mints=${USDC_MINT},${SOL_MINT}`);
    expect(ctrl.getSnapshot().status).toBe("connecting");

    opened[0]?.emit("market", {
      prices: [
        { mint: SOL_MINT, priceUsd: 150.0, observedAt: 1_700_000_001_000 },
        { mint: USDC_MINT, priceUsd: 1.0, observedAt: 1_700_000_001_000 },
      ],
      observedAt: 1_700_000_001_000,
      source: "coingecko",
      reason: null,
    });
    expect(ctrl.getSnapshot().status).toBe("live");
    expect(ctrl.getSnapshot().ticks[SOL_MINT]).toEqual({
      priceUsd: 150,
      observedAt: 1_700_000_001_000,
      reason: null,
      direction: "flat",
    });

    opened[0]?.emit("market", {
      prices: [
        { mint: SOL_MINT, priceUsd: 152.5, observedAt: 1_700_000_011_000 },
        { mint: USDC_MINT, priceUsd: 1.0, observedAt: 1_700_000_011_000 },
      ],
      observedAt: 1_700_000_011_000,
      source: "coingecko",
      reason: null,
    });
    expect(ctrl.getSnapshot().ticks[SOL_MINT]?.direction).toBe("up");
    expect(ctrl.getSnapshot().ticks[USDC_MINT]?.direction).toBe("flat");

    opened[0]?.emit("market", {
      prices: [
        { mint: SOL_MINT, priceUsd: 149.25, observedAt: 1_700_000_021_000 },
        { mint: USDC_MINT, priceUsd: 1.0, observedAt: 1_700_000_021_000 },
      ],
      observedAt: 1_700_000_021_000,
      source: "coingecko",
      reason: null,
    });
    expect(ctrl.getSnapshot().ticks[SOL_MINT]?.direction).toBe("down");

    opened[0]?.emit("heartbeat", { ts: 1_700_000_025_000 });
    expect(ctrl.getSnapshot().lastHeartbeatAt).toBe(1_700_000_025_000);

    ctrl.stop();
    expect(opened[0]?.closed).toBe(true);
    expect(vis.listeners.size).toBe(0);
  });

  it("fails closed when reason !== null, priceUsd === null, or stream disconnects", () => {
    const opened: FakeEventSource[] = [];
    const vis = new FakeVisibility();
    const ctrl = createLivePriceStreamController({
      mints: [SOL_MINT, JUP_MINT],
      createEventSource: (url) => {
        const es = new FakeEventSource(url);
        opened.push(es);
        return es;
      },
      visibilityTarget: vis,
    });

    ctrl.start();
    opened[0]?.emit("market", {
      prices: [
        { mint: SOL_MINT, priceUsd: 160, observedAt: 1_700_000_001_000 },
        { mint: JUP_MINT, priceUsd: 0.95, observedAt: 1_700_000_001_000 },
      ],
      observedAt: 1_700_000_001_000,
      source: "coingecko",
      reason: null,
    });
    expect(ctrl.getSnapshot().status).toBe("live");

    // Partial null tick: JUP becomes null while SOL remains priced.
    opened[0]?.emit("market", {
      prices: [
        { mint: SOL_MINT, priceUsd: 161, observedAt: 1_700_000_011_000 },
        { mint: JUP_MINT, priceUsd: null, observedAt: null },
      ],
      observedAt: 1_700_000_011_000,
      source: "coingecko",
      reason: null,
    });
    expect(ctrl.getSnapshot().ticks[SOL_MINT]?.priceUsd).toBe(161);
    expect(ctrl.getSnapshot().ticks[JUP_MINT]).toEqual({
      priceUsd: null,
      observedAt: null,
      reason: "price_unavailable",
      direction: "flat",
    });

    // Upstream failure reason !== null: NEVER hold prior SOL price as live.
    opened[0]?.emit("market", {
      prices: [
        { mint: SOL_MINT, priceUsd: null, observedAt: null },
        { mint: JUP_MINT, priceUsd: null, observedAt: null },
      ],
      observedAt: null,
      source: null,
      reason: "upstream_unavailable",
    });
    expect(ctrl.getSnapshot().status).toBe("stale");
    expect(ctrl.getSnapshot().lastErrorReason).toBe("upstream_unavailable");
    expect(ctrl.getSnapshot().ticks[SOL_MINT]?.priceUsd).toBeNull();
    expect(ctrl.getSnapshot().ticks[SOL_MINT]?.reason).toBe("upstream_unavailable");

    // Recover then simulate EventSource disconnect error.
    opened[0]?.emit("market", {
      prices: [
        { mint: SOL_MINT, priceUsd: 162, observedAt: 1_700_000_021_000 },
        { mint: JUP_MINT, priceUsd: 0.96, observedAt: 1_700_000_021_000 },
      ],
      observedAt: 1_700_000_021_000,
      source: "coingecko",
      reason: null,
    });
    expect(ctrl.getSnapshot().status).toBe("live");

    const source = opened[0];
    expect(source).toBeDefined();
    if (source !== undefined) {
      source.readyState = 0; // CONNECTING (browser reconnecting)
      source.emit("error");
    }
    expect(ctrl.getSnapshot().status).toBe("stale");
    expect(ctrl.getSnapshot().ticks[SOL_MINT]?.priceUsd).toBeNull();
    expect(ctrl.getSnapshot().ticks[SOL_MINT]?.reason).toBe("stream_disconnected");

    if (source !== undefined) {
      source.readyState = 2; // CLOSED
      source.emit("error");
    }
    expect(ctrl.getSnapshot().status).toBe("offline");

    // Malformed payload reducer check.
    const bad = applyMarketEventPayload(ctrl.getSnapshot().ticks, [SOL_MINT], "{bad json");
    expect(bad.chunkStatus).toBe("stale");
    expect(bad.errorReason).toBe("invalid_payload");
    expect(bad.ticks[SOL_MINT]?.priceUsd).toBeNull();

    ctrl.stop();
  });

  it("pauses and closes EventSource when tab is hidden and reconnects when visible", () => {
    const opened: FakeEventSource[] = [];
    const vis = new FakeVisibility();
    const ctrl = createLivePriceStreamController({
      mints: [SOL_MINT],
      createEventSource: (url) => {
        const es = new FakeEventSource(url);
        opened.push(es);
        return es;
      },
      visibilityTarget: vis,
    });

    ctrl.start();
    expect(opened).toHaveLength(1);
    opened[0]?.emit("market", {
      prices: [{ mint: SOL_MINT, priceUsd: 155, observedAt: 1_700_000_001_000 }],
      observedAt: 1_700_000_001_000,
      source: "coingecko",
      reason: null,
    });
    expect(ctrl.getSnapshot().status).toBe("live");

    vis.setState("hidden");
    expect(opened[0]?.closed).toBe(true);
    expect(ctrl.getSnapshot().status).toBe("stale");
    expect(ctrl.getSnapshot().ticks[SOL_MINT]?.priceUsd).toBeNull();
    expect(ctrl.getSnapshot().ticks[SOL_MINT]?.reason).toBe("stream_paused");

    vis.setState("visible");
    expect(opened).toHaveLength(2);
    expect(opened[1]?.closed).toBe(false);
    expect(ctrl.getSnapshot().status).toBe("connecting");

    opened[1]?.emit("market", {
      prices: [{ mint: SOL_MINT, priceUsd: 158, observedAt: 1_700_000_030_000 }],
      observedAt: 1_700_000_030_000,
      source: "coingecko",
      reason: null,
    });
    expect(ctrl.getSnapshot().status).toBe("live");
    expect(ctrl.getSnapshot().ticks[SOL_MINT]?.priceUsd).toBe(158);
    expect(ctrl.getSnapshot().ticks[SOL_MINT]?.direction).toBe("flat");

    ctrl.stop();
  });

  it("does not open EventSource if started while document is already hidden", () => {
    const opened: FakeEventSource[] = [];
    const vis = new FakeVisibility();
    vis.visibilityState = "hidden";
    const ctrl = createLivePriceStreamController({
      mints: [SOL_MINT],
      createEventSource: (url) => {
        const es = new FakeEventSource(url);
        opened.push(es);
        return es;
      },
      visibilityTarget: vis,
    });

    ctrl.start();
    expect(opened).toHaveLength(0);
    expect(ctrl.getSnapshot().status).toBe("stale");

    vis.setState("visible");
    expect(opened).toHaveLength(1);
    expect(ctrl.getSnapshot().status).toBe("connecting");
    ctrl.stop();
  });
});

function StreamProbe({ override }: { readonly override?: LivePriceStreamSnapshot | null }) {
  const stream = useLivePriceStream([SOL_MINT], { override });
  const tick = stream.ticks[SOL_MINT];
  return (
    <div>
      <span>status:{stream.status}</span>
      <span>price:{tick?.priceUsd ?? "null"}</span>
    </div>
  );
}

describe("useLivePriceStream React hook", () => {
  it("renders offline safely on SSR and supports deterministic snapshot overrides", () => {
    expect(markup(<StreamProbe />)).toContain("status:offline");
    const liveSnap: LivePriceStreamSnapshot = {
      status: "live",
      ticks: {
        [SOL_MINT]: {
          priceUsd: 164.2,
          observedAt: 1_700_000_000_000,
          reason: null,
          direction: "up",
        },
      },
      lastHeartbeatAt: 1_700_000_000_000,
      lastErrorReason: null,
    };
    const html = markup(<StreamProbe override={liveSnap} />);
    expect(html).toContain("status:live");
    expect(html).toContain("price:164.2");
  });
});
