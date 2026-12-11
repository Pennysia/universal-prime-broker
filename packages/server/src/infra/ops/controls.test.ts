import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import {
  checkOrderAllowed,
  OperatorControlsError,
  parseOperatorControls,
  ROLLING_24H_MS,
  WalletDailyTracker,
} from "./controls";

const WALLET_A = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const WALLET_B = "4ACfpUFoaSD9bfPdeu6DBt89gB6ENTeHBXCAi87NhDEE";

describe("operator controls", () => {
  it("parses empty env as permissive defaults", () => {
    const controls = parseOperatorControls({});
    expect(controls.ordersPaused).toBe(false);
    expect(controls.pausedSources.size).toBe(0);
    expect(controls.maxOrderUsd).toBeNull();
    expect(controls.walletDailyUsd).toBeNull();
  });

  it("parses valid flags, paused sources, and USD caps", () => {
    const controls = parseOperatorControls({
      OPS_ORDERS_PAUSED: "TRUE",
      OPS_PAUSED_SOURCES: " Jupiter , raydium , 0x-test ",
      OPS_MAX_ORDER_USD: "2500.5",
      OPS_WALLET_DAILY_USD: "10000",
    });
    expect(controls.ordersPaused).toBe(true);
    expect([...controls.pausedSources]).toEqual(["jupiter", "raydium", "0x-test"]);
    expect(controls.maxOrderUsd).toBe(2500.5);
    expect(controls.walletDailyUsd).toBe(10_000);
  });

  it("fails closed on invalid config values", () => {
    expect(() => parseOperatorControls({ OPS_ORDERS_PAUSED: "maybe" })).toThrow(
      OperatorControlsError,
    );
    expect(() => parseOperatorControls({ OPS_MAX_ORDER_USD: "-50" })).toThrow(
      OperatorControlsError,
    );
    expect(() => parseOperatorControls({ OPS_MAX_ORDER_USD: "0" })).toThrow(OperatorControlsError);
    expect(() => parseOperatorControls({ OPS_MAX_ORDER_USD: "NaN" })).toThrow(
      OperatorControlsError,
    );
    expect(() => parseOperatorControls({ OPS_WALLET_DAILY_USD: "Infinity" })).toThrow(
      OperatorControlsError,
    );
    expect(() => parseOperatorControls({ OPS_WALLET_DAILY_USD: "abc" })).toThrow(
      OperatorControlsError,
    );
    expect(() => parseOperatorControls({ OPS_PAUSED_SOURCES: "jupiter,,raydium" })).toThrow(
      OperatorControlsError,
    );
    expect(() => parseOperatorControls({ OPS_PAUSED_SOURCES: "bad source!" })).toThrow(
      OperatorControlsError,
    );
  });

  it("blocks when orders are paused globally", () => {
    const clock = fixedClock();
    const controls = parseOperatorControls({ OPS_ORDERS_PAUSED: "1" });
    const tracker = new WalletDailyTracker();
    const res = checkOrderAllowed(controls, tracker, {
      wallet: WALLET_A,
      orderUsd: 100,
      provider: "jupiter",
      now: clock.now(),
    });
    expect(res).toMatchObject({ ok: false, reason: "orders_paused" });
  });

  it("blocks paused providers (case-insensitive) and allows others", () => {
    const clock = fixedClock();
    const controls = parseOperatorControls({ OPS_PAUSED_SOURCES: "raydium,okx" });
    const tracker = new WalletDailyTracker();

    expect(
      checkOrderAllowed(controls, tracker, {
        wallet: WALLET_A,
        orderUsd: 100,
        provider: "RAYDIUM",
        now: clock.now(),
      }),
    ).toMatchObject({ ok: false, reason: "source_paused" });

    expect(
      checkOrderAllowed(controls, tracker, {
        wallet: WALLET_A,
        orderUsd: 100,
        provider: "jupiter",
        now: clock.now(),
      }),
    ).toEqual({ ok: true });
  });

  it("enforces per-order USD cap and fails closed when orderUsd is missing", () => {
    const clock = fixedClock();
    const controls = parseOperatorControls({ OPS_MAX_ORDER_USD: "1000" });
    const tracker = new WalletDailyTracker();

    expect(
      checkOrderAllowed(controls, tracker, {
        wallet: WALLET_A,
        orderUsd: 1000,
        provider: "jupiter",
        now: clock.now(),
      }),
    ).toEqual({ ok: true });

    expect(
      checkOrderAllowed(controls, tracker, {
        wallet: WALLET_A,
        orderUsd: 1000.01,
        provider: "jupiter",
        now: clock.now(),
      }),
    ).toMatchObject({ ok: false, reason: "order_cap_exceeded" });

    expect(
      checkOrderAllowed(controls, tracker, {
        wallet: WALLET_A,
        orderUsd: null,
        provider: "jupiter",
        now: clock.now(),
      }),
    ).toMatchObject({ ok: false, reason: "order_cap_exceeded" });
  });

  it("enforces rolling 24h wallet daily cap and expires spend after 24h", () => {
    const clock = fixedClock();
    const controls = parseOperatorControls({ OPS_WALLET_DAILY_USD: "500" });
    const tracker = new WalletDailyTracker();

    tracker.record(WALLET_A, 300, clock.now());
    expect(
      checkOrderAllowed(controls, tracker, {
        wallet: WALLET_A,
        orderUsd: 200,
        provider: "jupiter",
        now: clock.now(),
      }),
    ).toEqual({ ok: true });

    expect(
      checkOrderAllowed(controls, tracker, {
        wallet: WALLET_A,
        orderUsd: 201,
        provider: "jupiter",
        now: clock.now(),
      }),
    ).toMatchObject({ ok: false, reason: "wallet_daily_cap_exceeded" });

    // Missing USD notional fails closed while daily cap is active.
    expect(
      checkOrderAllowed(controls, tracker, {
        wallet: WALLET_A,
        orderUsd: null,
        provider: "jupiter",
        now: clock.now(),
      }),
    ).toMatchObject({ ok: false, reason: "wallet_daily_cap_exceeded" });

    // Other wallet is unaffected.
    expect(
      checkOrderAllowed(controls, tracker, {
        wallet: WALLET_B,
        orderUsd: 500,
        provider: "jupiter",
        now: clock.now(),
      }),
    ).toEqual({ ok: true });

    // Halfway through the window, record another 150.
    clock.advance(ROLLING_24H_MS / 2);
    tracker.record(WALLET_A, 150, clock.now());
    expect(tracker.spent(WALLET_A, clock.now())).toBe(450);

    // Advance past the first 300's 24h window: only 150 remains active.
    clock.advance(ROLLING_24H_MS / 2);
    expect(tracker.spent(WALLET_A, clock.now())).toBe(150);
    expect(
      checkOrderAllowed(controls, tracker, {
        wallet: WALLET_A,
        orderUsd: 350,
        provider: "jupiter",
        now: clock.now(),
      }),
    ).toEqual({ ok: true });

    // Advance another 12h: all spend expires and prunes cleanly.
    clock.advance(ROLLING_24H_MS / 2);
    expect(tracker.prune(clock.now())).toBe(1);
    expect(tracker.size()).toBe(0);
  });
});
