import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { PortfolioPerpRow } from "./PortfolioPerpRow";
import { PortfolioPerpsSection } from "./PortfolioPerpsSection";
import type { PerpsAccountPositionWire, PerpsAccountWire } from "./perps-account-api";
import { computeLiqAlertPlan, createPerpLiqAlert } from "./perps-liq-alert";

const WALLET = testKeypair(93).wallet;
const SOL_MINT = REVIEWED_TOKENS.find((t) => t.symbol === "SOL")?.mint ?? "";
const CBBTC_MINT = REVIEWED_TOKENS.find((t) => t.symbol === "cbBTC")?.mint ?? "";

const LONG_SOL: PerpsAccountPositionWire = {
  venue: "pacifica",
  symbol: "SOL",
  side: "long",
  sizeBase: "5",
  entryPriceUsd: "180.00",
  markPriceUsd: "192.50",
  collateralUsd: "200.00",
  unrealizedPnlUsd: "62.50",
  fundingUsd: "-1.25",
  liquidationPriceUsd: "145.00",
  isolated: false,
};

const SHORT_BTC: PerpsAccountPositionWire = {
  venue: "jupiter_perps",
  symbol: "BTC",
  side: "short",
  sizeBase: "0.05",
  entryPriceUsd: "95000.00",
  markPriceUsd: "94200.00",
  collateralUsd: "500.00",
  unrealizedPnlUsd: "40.00",
  fundingUsd: "0.50",
  liquidationPriceUsd: "104000.00",
  isolated: true,
};

describe("computeLiqAlertPlan exact bigint math", () => {
  it("computes long (liq * 1.10, below) and short (liq * 0.90, above) targets with canonical mints", () => {
    const longPlan = computeLiqAlertPlan(LONG_SOL);
    expect(longPlan).toEqual({
      mint: SOL_MINT,
      symbol: "SOL",
      direction: "below",
      targetPriceUsd: "159.5",
      formattedTargetUsd: "$159.50",
    });

    const shortPlan = computeLiqAlertPlan(SHORT_BTC);
    expect(shortPlan).toEqual({
      mint: CBBTC_MINT,
      symbol: "cbBTC",
      direction: "above",
      targetPriceUsd: "93600",
      formattedTargetUsd: "$93,600.00",
    });
  });

  it("fails closed when liquidationPriceUsd is null, zero, negative, invalid, or unmapped", () => {
    expect(computeLiqAlertPlan({ ...LONG_SOL, liquidationPriceUsd: null })).toBeNull();
    expect(computeLiqAlertPlan({ ...LONG_SOL, liquidationPriceUsd: "0" })).toBeNull();
    expect(computeLiqAlertPlan({ ...LONG_SOL, liquidationPriceUsd: "-50" })).toBeNull();
    expect(computeLiqAlertPlan({ ...LONG_SOL, liquidationPriceUsd: "not-a-num" })).toBeNull();
    expect(computeLiqAlertPlan({ ...LONG_SOL, symbol: "UNLISTED_TOKEN_XYZ" })).toBeNull();
  });
});

describe("createPerpLiqAlert POST /api/v1/alerts flow", () => {
  it("checks VAPID, subscribes push, and posts exact target price and direction", async () => {
    const requests: { url: string; method: string; body: unknown }[] = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      requests.push({ url, method, body });

      if (url === "/api/v1/alerts/vapid") {
        return new Response(
          JSON.stringify({ enabled: true, publicKey: "BEl62iUYgUivxIkv69yViEui" }),
          {
            status: 200,
          },
        );
      }
      if (url === "/api/v1/alerts" && method === "POST") {
        return new Response(JSON.stringify({ alert: { id: "alert_liq_1" } }), { status: 201 });
      }
      return new Response("not found", { status: 404 });
    };

    const res = await createPerpLiqAlert({
      position: LONG_SOL,
      fetchFn: fakeFetch,
      subscribePush: async () => ({
        endpoint: "https://fcm.googleapis.com/fcm/send/example",
        keys: { p256dh: "p256dh_key", auth: "auth_key" },
      }),
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.alertId).toBe("alert_liq_1");
      expect(res.plan.targetPriceUsd).toBe("159.5");
      expect(res.plan.direction).toBe("below");
    }
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual({
      url: "/api/v1/alerts",
      method: "POST",
      body: {
        mint: SOL_MINT,
        symbol: "SOL",
        direction: "below",
        targetPriceUsd: "159.5",
        subscription: {
          endpoint: "https://fcm.googleapis.com/fcm/send/example",
          keys: { p256dh: "p256dh_key", auth: "auth_key" },
        },
      },
    });
  });

  it("fails closed when server VAPID is disabled or POST /api/v1/alerts rejects", async () => {
    const disabledFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ enabled: false }), { status: 200 });
    const disabledRes = await createPerpLiqAlert({
      position: SHORT_BTC,
      fetchFn: disabledFetch,
    });
    expect(disabledRes.ok).toBe(false);
    if (!disabledRes.ok) expect(disabledRes.message).toContain("disabled");

    const errorFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/v1/alerts/vapid") {
        return new Response(
          JSON.stringify({ enabled: true, publicKey: "BEl62iUYgUivxIkv69yViEui" }),
          {
            status: 200,
          },
        );
      }
      return new Response(JSON.stringify({ error: { message: "Too many requests." } }), {
        status: 429,
      });
    };
    const errRes = await createPerpLiqAlert({
      position: SHORT_BTC,
      fetchFn: errorFetch,
      subscribePush: async () => ({
        endpoint: "https://fcm.googleapis.com/fcm/send/example",
        keys: { p256dh: "p256dh_key", auth: "auth_key" },
      }),
    });
    expect(errRes.ok).toBe(false);
    if (!errRes.ok) expect(errRes.message).toBe("Too many requests.");
  });
});

describe("PortfolioPerpsSection & PortfolioPerpRow liquidation alert markup", () => {
  it("renders Alert 10% before liq only for valid positive liquidation prices and renders confirmed state without inline styles", () => {
    const account: PerpsAccountWire = {
      wallet: WALLET,
      totalCollateralUsd: "700.00",
      totalUnrealizedPnlUsd: "102.50",
      positions: [LONG_SOL, { ...SHORT_BTC, liquidationPriceUsd: null }],
      venues: [],
      observedAt: 1_760_000_000_000,
    };

    const html = markup(
      <PortfolioPerpsSection connected account={account} loading={false} error={null} />,
    );
    const matches = html.match(/Alert 10% before liq/g) ?? [];
    expect(matches).toHaveLength(1);
    expect(html).toContain("Push alert when SOL moves below $159.50 (10% before liquidation)");
    expect(html).not.toMatch(/ style\s*=/);

    const plan = computeLiqAlertPlan(LONG_SOL);
    expect(plan).not.toBeNull();
    const rowHtml = markup(
      <table>
        <tbody>
          <PortfolioPerpRow
            position={LONG_SOL}
            canClose={false}
            closeState={undefined}
            onClose={() => {}}
            alertState={plan !== null ? { kind: "done", plan } : undefined}
            onAlertLiq={() => {}}
          />
        </tbody>
      </table>,
    );
    expect(rowHtml).toContain("Alert set ✓");
    expect(rowHtml).toContain("Alert set: SOL below $159.50");
    expect(rowHtml).not.toMatch(/ style\s*=/);
  });
});
