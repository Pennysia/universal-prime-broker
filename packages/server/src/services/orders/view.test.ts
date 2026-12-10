import { decode } from "@upb/core/contract/codec";
import { OrderViewSchema } from "@upb/core/contract/order";
import { TICKET_TTL_MS } from "@upb/core/model/order";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import type { OrderStore } from "../../apis";
import { errorCode, routeHarness } from "../../http/testing";
import { viewRoute } from "./routes";
import { builtOrder, landedOrder } from "./testing-order";
import { viewOf } from "./view";

const KEYS = testKeypair();

/** Counts every store call that could write. */
function watched(store: OrderStore) {
  const writes: string[] = [];
  const wrapped: OrderStore = {
    ...store,
    put: (o) => {
      writes.push("put");
      store.put(o);
    },
    update: (id, change) => {
      writes.push("update");
      return store.update(id, change);
    },
    claimSubmit: (...args) => {
      writes.push("claimSubmit");
      return store.claimSubmit(...args);
    },
  };
  return { store: wrapped, writes };
}

function harness(store: OrderStore, clock: ReturnType<typeof fixedClock>) {
  const route = viewRoute((id, now) => {
    const order = store.get(id);
    return order === null ? null : viewOf(order, now);
  });
  return {
    route,
    app: routeHarness(route, { clock, log: captureLog(), timers: fakeTimers(clock) }),
  };
}

describe("GET /api/v1/orders/:id", () => {
  it("answers the order view without writing anything or calling the chain", async () => {
    const clock = fixedClock();
    const built = await landedOrder(KEYS, clock);
    const { store, writes } = watched(built.store);
    const { app } = harness(store, clock);
    const response = await app.fetch(`/api/v1/orders/${built.order.id}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const parsed = decode(OrderViewSchema, await response.text());
    expect(parsed).toEqual({ ok: true, value: viewOf(built.order, clock.now()) });
    expect(writes).toEqual([]);
    expect(built.chain.calls).toEqual([]);
  });

  it("shows an expired ticket as expired and leaves the stored order built", async () => {
    const clock = fixedClock();
    const built = await builtOrder(KEYS, clock);
    const { store, writes } = watched(built.store);
    const { app } = harness(store, clock);
    clock.advance(TICKET_TTL_MS);
    const parsed = decode(
      OrderViewSchema,
      await (await app.fetch(`/api/v1/orders/${built.order.id}`)).text(),
    );
    expect(parsed.ok && parsed.value.state).toBe("expired");
    expect(built.store.get(built.order.id)?.state).toBe("built");
    expect(writes).toEqual([]);
    expect(built.chain.calls).toEqual([]);
  });

  it.each([["o_unknownorder000000000"], ["short"], ["has%20space000000000000"]])(
    "answers 404 for %s",
    async (id) => {
      const clock = fixedClock();
      const built = await builtOrder(KEYS, clock);
      const { app } = harness(built.store, clock);
      const response = await app.fetch(`/api/v1/orders/${id}`);
      expect(response.status).toBe(404);
      expect(await errorCode(response)).toBe("not_found");
    },
  );

  it("declares a public read: 120 per client per minute, 1 s", async () => {
    const clock = fixedClock();
    const { route } = harness((await builtOrder(KEYS, clock)).store, clock);
    expect(route).toMatchObject({ method: "GET", access: "public", deadlineMs: 1_000 });
    expect(route.limit?.perClient.perMinute).toBe(120);
    expect(route.limit?.global).toBeUndefined();
  });
});
