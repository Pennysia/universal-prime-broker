import type { AdminPolicyRules } from "@upb/core/contract/admin";
import { ADMIN_CONFIG_SPECS } from "@upb/core/contract/config-registry";
import { type AdminFeatureItem, PLATFORM_FEATURES } from "@upb/core/contract/feature-registry";
import { USER_CONFIG_SPECS } from "@upb/core/contract/user-config-registry";
import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { FeaturesCatalogPanel } from "./FeaturesCatalogPanel";
import { AdminControlsTable, UserSettingsTable } from "./FeaturesConfigTables";

const INLINE_ATTR = ["sty", "le="].join("");

const RULES: AdminPolicyRules = {
  ordersPaused: false,
  pausedSources: [],
  maxProtocolFeeBps: 100,
  maxSlippageBps: 300,
  maxOrderUsd: 50_000,
  walletDailyUsd: 250_000,
  perpsEnabled: true,
  perpsAllowedVenues: ["pacifica", "bulk", "gmtrade", "jupiter_perps"],
  perpsMaxLeverage: 25,
  perpsMaxNotionalUsd: 100_000,
  gaslessEnabled: false,
  privySponsorEnabled: true,
  koraMaxLamports: null,
  koraDailyLamports: null,
  koraPerWalletDailyLamports: null,
  verifiedTokensOnlyDefault: true,
  maintenanceBanner: null,
};

const FEATURES: readonly AdminFeatureItem[] = PLATFORM_FEATURES.map((f) => ({
  ...f,
  controlledBy: [...f.controlledBy],
  status: f.id === "sanctum_gateway_failover" ? "optional" : "live",
  detail: f.id === "sanctum_gateway_failover" ? "SANCTUM_GATEWAY_URL unset" : "Active",
}));

describe("Admin Console Features & Configuration Catalog", () => {
  it("renders FeaturesCatalogPanel, UserSettingsTable, and AdminControlsTable with live values and zero inline styles", () => {
    const panelHtml = markup(
      <FeaturesCatalogPanel
        features={FEATURES}
        rules={RULES}
        overrides={["maxSlippageBps", "perpsEnabled"]}
      />,
    );
    expect(panelHtml).toContain("Spot Best-Price Aggregation");
    expect(panelHtml).toContain("Sanctum Gateway Multi-Rail Failover");
    expect(panelHtml).toContain("User Settings");
    expect(panelHtml).toContain("Admin Controls");
    expect(panelHtml).not.toContain(INLINE_ATTR);

    const userHtml = markup(<UserSettingsTable specs={USER_CONFIG_SPECS} query="" />);
    expect(userHtml).toContain("Spot Slippage Tolerance");
    expect(userHtml).toContain("Execution Lane");
    expect(userHtml).toContain("Perps Leverage Multiplier");
    expect(userHtml).not.toContain(INLINE_ATTR);

    const adminHtml = markup(
      <AdminControlsTable
        specs={ADMIN_CONFIG_SPECS}
        rules={RULES}
        overrideSet={new Set(["maxSlippageBps"])}
        query=""
      />,
    );
    expect(adminHtml).toContain("Emergency Pause All Orders");
    expect(adminHtml).toContain("Modified");
    expect(adminHtml).toContain("Edit in Rules");
    expect(adminHtml).toContain("SANCTUM_GATEWAY_URL");
    expect(adminHtml).not.toContain(INLINE_ATTR);
  });
});
