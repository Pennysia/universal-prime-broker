import type { AdminSnapshot } from "@upb/core/contract/admin";
import type { UnixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import AdminLayout from "../../app/admin/layout";
import AdminPage from "../../app/admin/page";
import { ApiProvider } from "../../lib/api/ApiProvider";
import { markup } from "../../lib/ui/testing";
import { ExplorePageView } from "../pages/ExplorePageView";
import { AdminAuthGate } from "./AdminAuthGate";
import { AdminConsole } from "./AdminConsole";
import { AuditLogPanel } from "./AuditLogPanel";
import { filterIntegrations, IntegrationsPanel } from "./IntegrationsPanel";
import { RulesPanel } from "./RulesPanel";
import { rulesToDraft, validateAndDiffRules } from "./rules-form";
import { formatUptime, SystemHealthPanel } from "./SystemHealthPanel";

const SNAPSHOT: AdminSnapshot = {
  generatedAt: 1_797_000_000_000 as UnixMs,
  uptimeSec: 90_065,
  rules: {
    ordersPaused: false,
    pausedSources: ["raydium"],
    maxProtocolFeeBps: 75,
    maxSlippageBps: 300,
    maxOrderUsd: 50_000,
    walletDailyUsd: 250_000,
    perpsEnabled: true,
    perpsAllowedVenues: ["pacifica", "jupiter_perps"],
    perpsMaxLeverage: 25,
    perpsMaxNotionalUsd: 100_000,
    gaslessEnabled: true,
    privySponsorEnabled: true,
    koraMaxLamports: "5000000",
    koraDailyLamports: "50000000",
    koraPerWalletDailyLamports: "10000000",
    verifiedTokensOnlyDefault: true,
    maintenanceBanner: "Scheduled RPC check at 04:00 UTC",
  },
  defaults: {
    ordersPaused: false,
    pausedSources: [],
    maxProtocolFeeBps: 50,
    maxSlippageBps: 300,
    maxOrderUsd: 50_000,
    walletDailyUsd: 250_000,
    perpsEnabled: true,
    perpsAllowedVenues: ["pacifica", "jupiter_perps"],
    perpsMaxLeverage: 20,
    perpsMaxNotionalUsd: 100_000,
    gaslessEnabled: true,
    privySponsorEnabled: false,
    koraMaxLamports: "5000000",
    koraDailyLamports: "50000000",
    koraPerWalletDailyLamports: "10000000",
    verifiedTokensOnlyDefault: true,
    maintenanceBanner: null,
  },
  overrides: ["pausedSources", "maxProtocolFeeBps", "perpsMaxLeverage", "maintenanceBanner"],
  integrations: [
    {
      id: "jupiter",
      name: "Jupiter",
      category: "spot_aggregator",
      kind: "aggregator",
      authStatus: "configured",
      active: true,
      paused: false,
      envKeys: ["JUPITER_API_KEY"],
      notes: "Primary Solana meta-aggregator",
      metrics: { ok: 128, errors: 2, avgMs: 84.6 },
    },
    {
      id: "raydium",
      name: "Raydium",
      category: "spot_direct_amm",
      kind: "direct_amm",
      authStatus: "keyless",
      active: false,
      paused: true,
      envKeys: [],
      notes: "Direct AMM pools",
      metrics: null,
    },
    {
      id: "pacifica",
      name: "Pacifica",
      category: "perps_venue",
      kind: "perps",
      authStatus: "configured",
      active: true,
      paused: false,
      envKeys: ["PACIFICA_API_KEY"],
      notes: "Perpetual futures orderbook",
      metrics: { ok: 19, errors: 0, avgMs: 140 },
    },
    {
      id: "helius_sender",
      name: "Helius Sender",
      category: "infrastructure",
      kind: "sender",
      authStatus: "missing_key",
      active: false,
      paused: false,
      envKeys: ["HELIUS_SENDER_URL"],
      notes: "Fast-lane transaction submission",
      metrics: null,
    },
  ],
  system: {
    nodeEnv: "production",
    internalTokenConfigured: true,
    orderStoreMode: "durable",
    rateLimitStoreMode: "memory",
    rpcEndpointCount: 4,
    coingeckoTier: "pro",
    totalOrders: 412,
    activeOrders: 3,
  },
  audit: [
    {
      id: "aud_1",
      at: 1_797_000_000_000 as UnixMs,
      actor: "127.0.0.1",
      action: "config.patch",
      changes: [{ field: "maxProtocolFeeBps", before: 50, after: 75 }],
    },
  ],
};

describe("AdminAuthGate and /admin route", () => {
  it("renders unlock gate by default on /admin with zero inline styles", () => {
    const html = markup(
      <AdminLayout>
        <AdminPage />
      </AdminLayout>,
    );
    expect(html).toContain("Ops Console");
    expect(html).toContain("Operator Admin Console");
    expect(html).toContain("INTERNAL_TOKEN");
    expect(html).toContain('type="password"');
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders clear 401 and 503 operator guidance in AdminAuthGate", () => {
    const err401 = markup(
      <AdminAuthGate
        busy={false}
        errorKind="invalid_token"
        errorMessage="Invalid operator token."
        onUnlock={() => {}}
      />,
    );
    expect(err401).toContain("Invalid operator token (401)");
    expect(err401).not.toMatch(/ style\s*=/);

    const err503 = markup(
      <AdminAuthGate
        busy={false}
        errorKind="not_configured"
        errorMessage={null}
        onUnlock={() => {}}
      />,
    );
    expect(err503).toContain("Admin API not configured (503)");
    expect(err503).toContain("INTERNAL_TOKEN=");
    expect(err503).not.toMatch(/ style\s*=/);
  });
});

describe("AdminConsole unlocked panels", () => {
  it("renders Operator Bar, Overview KPI Strip, and Integrations tab cleanly", () => {
    const html = markup(
      <AdminConsole initialSnapshot={SNAPSHOT} initialToken="tok" initialTab="integrations" />,
    );
    expect(html).toContain("Admin Console");
    expect(html).toContain("Operational");
    expect(html).toContain("4 Overrides");
    expect(html).toContain("Pause All Orders");
    expect(html).toContain("Reset to Env Defaults");
    expect(html).toContain("Active Spot Venues");
    expect(html).toContain("0.75%");
    expect(html).toContain("$50,000");
    expect(html).toContain("$250,000");
    expect(html).toContain("Jupiter");
    expect(html).toContain("JUPITER_API_KEY");
    expect(html).toContain("Missing Key");
    expect(html).toContain('role="switch"');
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders Rules & Variables, System & Health, and Audit Log tabs without inline styles", () => {
    const rulesHtml = markup(
      <AdminConsole initialSnapshot={SNAPSHOT} initialToken="tok" initialTab="rules" />,
    );
    expect(rulesHtml).toContain("Spot Execution &amp; Fees");
    expect(rulesHtml).toContain("Risk &amp; Notional Caps");
    expect(rulesHtml).toContain("Perps Controls");
    expect(rulesHtml).toContain("Gasless &amp; Sponsorship");
    expect(rulesHtml).toContain("App Controls");
    expect(rulesHtml).toContain("Modified · env:");
    expect(rulesHtml).not.toMatch(/ style\s*=/);

    const systemHtml = markup(
      <AdminConsole initialSnapshot={SNAPSHOT} initialToken="tok" initialTab="system" />,
    );
    expect(systemHtml).toContain("Runtime Environment");
    expect(systemHtml).toContain("Active Runtime Overrides (4)");
    expect(systemHtml).toContain("maxProtocolFeeBps");
    expect(systemHtml).not.toMatch(/ style\s*=/);

    const auditHtml = markup(
      <AdminConsole initialSnapshot={SNAPSHOT} initialToken="tok" initialTab="audit" />,
    );
    expect(auditHtml).toContain("config.patch");
    expect(auditHtml).toContain("127.0.0.1");
    expect(auditHtml).toContain("maxProtocolFeeBps:");
    expect(auditHtml).not.toMatch(/ style\s*=/);
  });

  it("renders standalone sub-panels cleanly", () => {
    const intHtml = markup(
      <IntegrationsPanel integrations={SNAPSHOT.integrations} busyId={null} onToggle={() => {}} />,
    );
    expect(intHtml).toContain("Spot Aggregators");
    expect(intHtml).toContain("Perps Venues");
    expect(intHtml).toContain("Infrastructure");

    const sysHtml = markup(
      <SystemHealthPanel
        system={SNAPSHOT.system}
        uptimeSec={SNAPSHOT.uptimeSec}
        generatedAt={SNAPSHOT.generatedAt}
        rules={SNAPSHOT.rules}
        defaults={SNAPSHOT.defaults}
        overrides={SNAPSHOT.overrides}
      />,
    );
    expect(sysHtml).toContain("1d 1h 1m");
    expect(formatUptime(45)).toBe("45s");

    const rulesStandalone = markup(
      <RulesPanel
        rules={SNAPSHOT.rules}
        defaults={SNAPSHOT.defaults}
        overrides={SNAPSHOT.overrides}
        perpsVenueIds={["pacifica"]}
        saving={false}
        serverError="Test rejection"
        onSave={async () => {}}
      />,
    );
    expect(rulesStandalone).toContain("Test rejection");

    const auditEmpty = markup(<AuditLogPanel audit={[]} />);
    expect(auditEmpty).toContain("No operator changes recorded yet");
  });
});

describe("Integrations filter and Rules form validation", () => {
  it("filters integrations by category and search query", () => {
    expect(filterIntegrations(SNAPSHOT.integrations, "all", "")).toHaveLength(4);
    expect(filterIntegrations(SNAPSHOT.integrations, "perps_venue", "")).toHaveLength(1);
    expect(filterIntegrations(SNAPSHOT.integrations, "all", "HELIUS_SENDER_URL")).toHaveLength(1);
    expect(filterIntegrations(SNAPSHOT.integrations, "spot_aggregator", "raydium")).toHaveLength(0);
  });

  it("rejects maxProtocolFeeBps > 1.00% (100 bps) and bad caps, and computes minimal dirty patch", () => {
    const baseDraft = rulesToDraft(SNAPSHOT.rules);
    expect(validateAndDiffRules(baseDraft, SNAPSHOT.rules).dirtyFields).toEqual([]);

    const badFee = validateAndDiffRules(
      { ...baseDraft, maxProtocolFeePct: "1.25", maxSlippagePct: "12", koraMaxLamports: "-5" },
      SNAPSHOT.rules,
    );
    expect(badFee.errors.maxProtocolFeeBps).toBeDefined();
    expect(badFee.errors.maxSlippageBps).toBeDefined();
    expect(badFee.errors.koraMaxLamports).toBeDefined();

    const validEdit = validateAndDiffRules(
      { ...baseDraft, maxProtocolFeePct: "0.40", maxOrderUsd: "", maintenanceBanner: "  " },
      SNAPSHOT.rules,
    );
    expect(Object.keys(validEdit.errors)).toEqual([]);
    expect(validEdit.patch).toEqual({
      maxProtocolFeeBps: 40,
      maxOrderUsd: null,
      maintenanceBanner: null,
    });
  });

  it("does not expose any public /admin link on /explore?tab=providers", () => {
    const html = markup(
      <ApiProvider>
        <ExplorePageView initialSection="providers" />
      </ApiProvider>,
    );
    expect(html).not.toContain("Admin Console");
    expect(html).not.toContain('href="/admin"');
    expect(html).not.toMatch(/ style\s*=/);
  });
});
