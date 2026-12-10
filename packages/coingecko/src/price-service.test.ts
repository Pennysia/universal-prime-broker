import { type Mint, mint } from "@upb/core/model/amount";
import type { PlanId } from "@upb/core/model/report";
import type { FixtureResponse } from "@upb/testkit/fetch";
import { describe, expect, it } from "vitest";
import { onchainPriceRequest } from "./endpoints/onchain-price";
import { simplePriceRequest } from "./endpoints/simple-price";
import { harness, routeOf } from "./harness.test";
import { createPriceService } from "./price-service";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const WIF = mint("EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm");
const S = 1_000;

const onchainBody = (prices: Record<string, string>) => ({
  data: { attributes: { token_prices: prices } },
});

function setup(
  plan: PlanId,
  extra: Record<string, FixtureResponse | (() => FixtureResponse)> = {},
) {
  let simpleUp = true;
  const h = harness(plan, {
    [routeOf(plan, simplePriceRequest([SOL, WIF]))]: () =>
      simpleUp
        ? { json: { [SOL]: { usd: 150, last_updated_at: 1_796_903_990 } } }
        : { status: 503 },
    [routeOf(plan, onchainPriceRequest([WIF]))]: { json: onchainBody({ [WIF]: "2.5" }) },
    ...extra,
  });
  const service = createPriceService({
    call: h.call,
    clock: h.clock,
    log: h.log,
    profile: () => h.profile,
  });
  return { h, service, down: () => (simpleUp = false) };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
}

describe("price service", () => {
  it("asks both mints in one call and falls back per missing mint, recording the source", async () => {
    const { h, service } = setup("demo");
    const got = await service.prices([SOL, WIF]);
    expect(h.calls).toHaveLength(2);
    expect(got.get(SOL)?.source.id).toBe("coingecko");
    expect(got.get(SOL)?.observedAt).toBe(1_796_903_990_000);
    expect(got.get(WIF)?.source.id).toBe("geckoterminal");
    expect(got.get(WIF)?.observedAt).toBeNull();
    expect(got.get(WIF)?.value.value).toBe(2_500_000_000_000_000_000n);
  });

  it.each([
    // [ms after the first fetch, network calls in total, how the value was served]
    [29 * S, 2, "fresh from memory"],
    [30 * S, 4, "stale, revalidated in the background"],
    [4 * 60 * S, 4, "stale, revalidated in the background"],
    [5 * 60 * S, 4, "refetched before answering"],
  ] as const)("SWR at +%i ms: %i calls (%s)", async (after, calls, _how) => {
    const { h, service } = setup("demo");
    const first = await service.prices([SOL, WIF]);
    h.clock.advance(after);
    const got = await service.prices([SOL, WIF]);
    await flush();
    expect(h.calls).toHaveLength(calls);
    const fetchedAt = got.get(SOL)?.fetchedAt;
    if (after < 5 * 60 * S) expect(fetchedAt).toBe(first.get(SOL)?.fetchedAt);
    else expect(fetchedAt).toBe(h.clock.now());
  });

  it("past 5 minutes the value is refetched before answering; a failure gives null", async () => {
    const { h, service, down } = setup("demo");
    await service.prices([SOL, WIF]);
    h.clock.advance(5 * 60 * S);
    down();
    const got = await service.prices([SOL, WIF]);
    expect(got.get(SOL)).toBeNull();
    expect(got.get(WIF)).toBeNull();
  });

  it("serves stale while a failed revalidation is not cached", async () => {
    const { h, service, down } = setup("demo");
    await service.prices([SOL, WIF]);
    down();
    h.clock.advance(31 * S);
    expect((await service.prices([SOL, WIF])).get(SOL)?.value.value).toBe(150n * 10n ** 18n);
    await flush();
    expect((await service.prices([SOL])).get(SOL)?.value.value).toBe(150n * 10n ** 18n);
  });

  it("is single-flight per mint", async () => {
    const { h, service } = setup("demo");
    const [a, b] = await Promise.all([service.prices([SOL, WIF]), service.prices([WIF, SOL])]);
    expect(a.get(SOL)).toEqual(b.get(SOL));
    expect(h.calls).toHaveLength(2);
  });

  it("keyless: one address per call, fresh for 60 s", async () => {
    const { h, service } = setup("keyless", {
      [routeOf("keyless", simplePriceRequest([SOL]))]: { json: { [SOL]: { usd: 150 } } },
      [routeOf("keyless", simplePriceRequest([USDC]))]: { json: { [USDC]: { usd: 1 } } },
    });
    await service.prices([SOL, USDC]);
    expect(h.calls).toHaveLength(2);
    h.clock.advance(59 * S);
    await service.prices([SOL, USDC]);
    await flush();
    expect(h.calls).toHaveLength(2);
  });

  it("caches 'no price anywhere' as null, never 0", async () => {
    const { h, service } = setup("demo", {
      [routeOf("demo", simplePriceRequest([USDC]))]: { json: {} },
      [routeOf("demo", onchainPriceRequest([USDC]))]: { json: onchainBody({}) },
    });
    expect((await service.prices([USDC])).get(USDC)).toBeNull();
    await service.prices([USDC]);
    expect(h.calls).toHaveLength(2);
  });

  it("answers null without calling while the plan is unresolved", async () => {
    const h = harness("demo", {});
    const service = createPriceService({
      call: h.call,
      clock: h.clock,
      log: h.log,
      profile: () => null,
    });
    const got = await service.prices([SOL as Mint]);
    expect(got.get(SOL)).toBeNull();
    expect(h.calls).toHaveLength(0);
  });
});
