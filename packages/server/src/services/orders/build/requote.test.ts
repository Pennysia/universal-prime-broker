import { raw, unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { ProviderStatus } from "@upb/core/model/offer";
import type { ProviderContext } from "@upb/sources/types";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { FLOOR, fakeProvider, QUOTED_OUT, quotedOffer, routerParts } from "../testing";
import { requote } from "./requote";

const T0 = unixMs(1_765_400_000_000);
const TAKER = testKeypair().wallet;
const ctx: ProviderContext = {
  fetch: async () => {
    throw new Error("no network in tests");
  },
  clock: { now: () => T0 },
  log: captureLog(),
  signal: new AbortController().signal,
};

const registry = (provider: ReturnType<typeof fakeProvider> | null) => ({
  get: () => provider,
});

async function refusal(promise: Promise<unknown>): Promise<{ code: string; reason: unknown }> {
  try {
    await promise;
  } catch (thrown) {
    if (thrown instanceof ApiError) return { code: thrown.code, reason: thrown.detail?.["reason"] };
    throw thrown;
  }
  throw new Error("expected a refusal");
}

describe("requote", () => {
  it("rebuilds the chosen offer for the taker from the provider quote", async () => {
    const parts = await routerParts(TAKER);
    const provider = fakeProvider(async () => ({ ok: true, parts }));
    const quoted = quotedOffer(T0);
    const result = await requote(registry(provider), quoted, TAKER, ctx);
    expect(result.parts).toBe(parts);
    expect(provider.builds).toEqual([{ quote: quoted.providerQuote, taker: TAKER }]);
  });

  it("accepts a rebuilt minimum exactly at the reviewed floor", async () => {
    const parts = await routerParts(TAKER, undefined, undefined, { providerMin: FLOOR });
    const provider = fakeProvider(async () => ({ ok: true, parts }));
    await expect(requote(registry(provider), quotedOffer(T0), TAKER, ctx)).resolves.toBeTruthy();
  });

  it("refuses a lower rebuilt minimum with offer_unavailable (the user signs the floor seen)", async () => {
    const parts = await routerParts(TAKER, undefined, undefined, {
      providerMin: raw(FLOOR - 1n),
    });
    const provider = fakeProvider(async () => ({ ok: true, parts }));
    expect(await refusal(requote(registry(provider), quotedOffer(T0), TAKER, ctx))).toEqual({
      code: "offer_unavailable",
      reason: "provider_min_below_floor",
    });
  });

  it("refuses parts whose quoted out is below their own minimum", async () => {
    const parts = await routerParts(TAKER, undefined, undefined, {
      quotedOut: raw(FLOOR - 1n),
      providerMin: FLOOR,
    });
    const provider = fakeProvider(async () => ({ ok: true, parts }));
    expect(await refusal(requote(registry(provider), quotedOffer(T0), TAKER, ctx))).toEqual({
      code: "offer_unavailable",
      reason: "invalid_response",
    });
  });

  it("refuses when the provider is off, or the quote was for another wallet", async () => {
    const parts = await routerParts(TAKER);
    const provider = fakeProvider(async () => ({ ok: true, parts }));
    expect(await refusal(requote(registry(null), quotedOffer(T0), TAKER, ctx))).toEqual({
      code: "offer_unavailable",
      reason: "provider_off",
    });
    const other = testKeypair(8).wallet;
    const quoted = quotedOffer(T0, { taker: other });
    expect(await refusal(requote(registry(provider), quoted, TAKER, ctx))).toEqual({
      code: "offer_unavailable",
      reason: "taker_changed",
    });
    expect(provider.builds).toEqual([]);
    expect(QUOTED_OUT > FLOOR).toBe(true);
  });

  it.each([
    ["no_route", "offer_unavailable"],
    ["invalid_response", "offer_unavailable"],
    ["needs_key", "offer_unavailable"],
    ["needs_wallet", "offer_unavailable"],
    ["rate_limited", "upstream_unavailable"],
    ["paced", "upstream_unavailable"],
    ["timeout", "upstream_unavailable"],
    ["unavailable", "upstream_unavailable"],
  ] as const)("maps a %s build to %s", async (status, code) => {
    const provider = fakeProvider(async () => ({
      ok: false,
      status: status as Exclude<ProviderStatus, "ok">,
    }));
    expect(await refusal(requote(registry(provider), quotedOffer(T0), TAKER, ctx))).toEqual({
      code,
      reason: status,
    });
  });
});
