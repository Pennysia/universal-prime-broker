import { describe, expect, it } from "vitest";
import {
  addScreenerAlert,
  formatAlertCondition,
  formatDefaultAlertTarget,
  isAlertTriggered,
  parsePositiveTarget,
  readScreenerAlerts,
  removeScreenerAlert,
  type ScreenerAlertRule,
} from "../../lib/market/screener-alerts";
import type { TokenIntelPayload } from "../../lib/market/token-intel";
import { markup } from "../../lib/ui/testing";
import {
  buildDecisionLogCsv,
  buildDecisionLogJson,
  buildObservedByMint,
  buildRiskCheckLogEntry,
  buildScreenLogEntries,
  countDecisionVerdicts,
  evaluatePoolWithIntel,
  filterDecisionLog,
} from "./decision-log";
import { alertTradeHref, ScreenerAlertsPanel } from "./ScreenerAlertsPanel";
import { ScreenerDecisionLogRow } from "./ScreenerDecisionLogRow";
import { ScreenerRiskDrawer } from "./ScreenerRiskDrawer";
import { ScreenerTerminal } from "./ScreenerTerminal";
import type { ScreenedPoolWire } from "./screener-types";

const NOW = 1_797_100_000_000;
const SOL_MINT = "So11111111111111111111111111111111111111112";
const LONG_TAIL_MINT = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

const ACTIONABLE_SOL_POOL: ScreenedPoolWire = {
  poolAddress: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
  name: "SOL / USDC",
  dex: "orca",
  priceUsd: 185.4,
  change5mPct: 0.3,
  change1hPct: 2.1,
  change6hPct: 3.0,
  change24hPct: 6.5,
  volume24hUsd: 45_000_000,
  reserveUsd: 15_000_000,
  fdvUsd: 88_000_000_000,
  marketCapUsd: 82_000_000_000,
  buys24h: 6400,
  sells24h: 3600,
  buyers24h: 2800,
  sellers24h: 1900,
  poolCreatedAt: "2024-01-01T00:00:00Z",
  baseTokenMint: SOL_MINT,
  quoteTokenMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  reviewedSymbol: "SOL",
  assetProfile: "reviewed",
  buyPressurePct: 64,
  turnoverRatio: 3,
  ageHours: 5000,
  signals: [{ code: "buy_flow", label: "Buy flow", tone: "positive" }],
};

const AVOID_THIN_POOL: ScreenedPoolWire = {
  ...ACTIONABLE_SOL_POOL,
  poolAddress: "ThinPool11111111111111111111111111111111111",
  name: "MICRO,COIN / SOL",
  dex: "pump-fun",
  priceUsd: 0.00042,
  change1hPct: -12,
  change24hPct: -52,
  volume24hUsd: 4_000,
  reserveUsd: 8_000,
  buys24h: 15,
  sells24h: 85,
  buyers24h: 10,
  sellers24h: 40,
  baseTokenMint: LONG_TAIL_MINT,
  reviewedSymbol: null,
  assetProfile: "long_tail",
  buyPressurePct: 15,
  turnoverRatio: 0.5,
  ageHours: 1.2,
  signals: [{ code: "thin_liq", label: "Thin liq", tone: "negative" }],
};

const HEALTHY_LONG_TAIL_POOL: ScreenedPoolWire = {
  ...ACTIONABLE_SOL_POOL,
  poolAddress: "LongTailPool1111111111111111111111111111111",
  name: "ALPHA / SOL",
  dex: "raydium",
  baseTokenMint: LONG_TAIL_MINT,
  reviewedSymbol: null,
  assetProfile: "long_tail",
  reserveUsd: 1_200_000,
  volume24hUsd: 2_500_000,
  turnoverRatio: 2.08,
  ageHours: 800,
};

describe("5-stage screener pipeline, Decision Log, and Stage 5 alerts", () => {
  it("upgrades evaluation when on-chain intel loads and enforces hard-gate Avoid overrides", () => {
    const pre = evaluatePoolWithIntel(HEALTHY_LONG_TAIL_POOL, null);
    expect(pre.verdict).toBe("actionable");
    expect(pre.hardGateFailed).toBe(false);

    // Unreviewed long-tail token reveals active freeze + 74% top-10 concentration -> forced Avoid
    const riskyIntel: TokenIntelPayload = {
      mint: LONG_TAIL_MINT,
      reviewedSymbol: null,
      assetProfile: "long_tail",
      info: {
        mint: LONG_TAIL_MINT,
        name: "Alpha",
        symbol: "ALPHA",
        decimals: 6,
        coingeckoCoinId: null,
        gtScore: 84,
        gtScoreDetails: null,
        mintAuthority: "no",
        freezeAuthority: "yes",
        isHoneypot: "no",
        holdersCount: 400,
        holderDistribution: { top10Pct: 74, next10Pct: 10, next20Pct: 8, restPct: 8 },
        imageUrl: null,
        websites: [],
        twitterHandle: null,
        telegramHandle: null,
        discordUrl: null,
        description: null,
        observedAt: NOW,
      },
      top10Pct: 74,
      top20Pct: 84,
      topPoolReserveUsd: 1_200_000,
      poolCount: 2,
      alerts: [],
      riskLevel: "high",
      observedAt: NOW,
      reason: null,
    };
    const post = evaluatePoolWithIntel(HEALTHY_LONG_TAIL_POOL, riskyIntel);
    expect(post.hardGateFailed).toBe(true);
    expect(post.verdict).toBe("avoid");
    expect(post.firedRules).toEqual(
      expect.arrayContaining(["Freeze authority FAIL", "Top-10 holder cap FAIL"]),
    );

    // Reviewed SOL with 74% raw top-10 (custody/staking/treasury) stays Actionable
    const baseInfo = riskyIntel.info;
    expect(baseInfo).not.toBeNull();
    if (baseInfo === null) return;
    const solIntel: TokenIntelPayload = {
      ...riskyIntel,
      mint: SOL_MINT,
      reviewedSymbol: "SOL",
      assetProfile: "reviewed",
      info: { ...baseInfo, mint: SOL_MINT, freezeAuthority: "no", gtScore: 92 },
      riskLevel: "low",
    };
    const solPost = evaluatePoolWithIntel(ACTIONABLE_SOL_POOL, solIntel);
    expect(solPost.hardGateFailed).toBe(false);
    expect(solPost.verdict).toBe("actionable");
  });

  it("builds, filters, counts, and exports Decision Log as RFC-4180 CSV and disclosed JSON", () => {
    const entries = buildScreenLogEntries(
      [ACTIONABLE_SOL_POOL, AVOID_THIN_POOL],
      "quality_momentum",
      NOW,
    );
    const riskEntry = buildRiskCheckLogEntry(
      ACTIONABLE_SOL_POOL,
      "quality_momentum",
      evaluatePoolWithIntel(ACTIONABLE_SOL_POOL, null),
      NOW + 5_000,
    );
    const all = [riskEntry, ...entries];

    expect(countDecisionVerdicts(all)).toEqual({
      all: 3,
      actionable: 2,
      watch: 0,
      avoid: 1,
      hardGateFails: 1,
    });
    expect(filterDecisionLog(all, "actionable")).toHaveLength(2);
    expect(filterDecisionLog(all, "avoid")).toHaveLength(1);
    expect(filterDecisionLog(all, "watch")).toHaveLength(0);

    const csv = buildDecisionLogCsv(entries);
    expect(csv).toContain("Pennysia Screener Model (not a CoinGecko API field)");
    // Pool name with comma is properly quoted in CSV
    expect(csv).toContain('"MICRO,COIN / SOL"');
    expect(csv).toContain("Actionable");
    expect(csv).toContain("Avoid");

    const parsed = JSON.parse(buildDecisionLogJson(entries)) as {
      model: string;
      disclosure: string;
      count: number;
      entries: readonly { verdict: string; hardGateFailed: boolean }[];
    };
    expect(parsed.model).toBe("Pennysia Screener Model");
    expect(parsed.disclosure).toContain("not CoinGecko API fields");
    expect(parsed.count).toBe(2);
    expect(parsed.entries.map((e) => e.verdict)).toEqual(["actionable", "avoid"]);
  });

  it("parses decimal alert targets via exact bigint parser and evaluates trigger conditions accurately", () => {
    expect(parsePositiveTarget("190.5")).toBe(190.5);
    expect(parsePositiveTarget("0.0000125")).toBeCloseTo(0.0000125, 8);
    expect(parsePositiveTarget("")).toBeNull();
    expect(parsePositiveTarget("0")).toBeNull();
    expect(parsePositiveTarget("-5")).toBeNull();
    expect(parsePositiveTarget("abc")).toBeNull();

    const above: ScreenerAlertRule = {
      id: "1",
      mint: SOL_MINT,
      symbol: "SOL",
      condition: "price_above",
      targetStr: "185.4",
      createdAt: NOW,
    };
    const below: ScreenerAlertRule = {
      ...above,
      id: "2",
      condition: "price_below",
      targetStr: "180",
    };
    const move: ScreenerAlertRule = {
      ...above,
      id: "3",
      condition: "change_24h_abs",
      targetStr: "5",
    };

    expect(formatAlertCondition(above)).toBe("Price ≥ $185.4");
    expect(formatAlertCondition(below)).toBe("Price ≤ $180");
    expect(formatAlertCondition(move)).toBe("|24h move| ≥ 5%");

    expect(isAlertTriggered(above, { priceUsd: 185.4, change24hPct: 2 })).toBe(true);
    expect(isAlertTriggered(above, { priceUsd: 185.3, change24hPct: 2 })).toBe(false);
    expect(isAlertTriggered(below, { priceUsd: 179.9, change24hPct: -3 })).toBe(true);
    expect(isAlertTriggered(move, { priceUsd: 185, change24hPct: -6.2 })).toBe(true);
    expect(isAlertTriggered(above, { priceUsd: null, change24hPct: null })).toBe(false);
    expect(isAlertTriggered(above, null)).toBe(false);
  });

  it("renders 5-stage pipeline, Pennysia disclosure, Decision Log, and Risk Drawer with zero inline styles", () => {
    const html = markup(<ScreenerTerminal initialPools={[ACTIONABLE_SOL_POOL, AVOID_THIN_POOL]} />);
    for (const text of [
      "Checks (Hard Gates)",
      "Composite Score",
      "Decision Log",
      "Alert &amp; Execute",
      "Pennysia Screener Model (0–100):",
      "not CoinGecko API fields",
      "Actionable",
      "Avoid",
      "Hard gate",
      "Export JSON",
      "Export CSV",
      "Bookmark",
      "Set alert",
      "Trade →",
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toMatch(/ style\s*=/);

    const logTabHtml = markup(
      <ScreenerTerminal initialMode="log" initialPools={[ACTIONABLE_SOL_POOL, AVOID_THIN_POOL]} />,
    );
    expect(logTabHtml).toContain("All (2)");
    expect(logTabHtml).toContain("Actionable (1)");
    expect(logTabHtml).toContain("Avoid (1)");
    expect(logTabHtml).not.toMatch(/ style\s*=/);

    const drawerHtml = markup(
      <ScreenerRiskDrawer
        loading={false}
        intel={{
          mint: SOL_MINT,
          reviewedSymbol: "SOL",
          assetProfile: "reviewed",
          info: null,
          top10Pct: 68,
          top20Pct: 75,
          topPoolReserveUsd: 15_000_000,
          poolCount: 5,
          alerts: [
            {
              code: "custodial_vault_concentration",
              severity: "info",
              title: "Top-10 share 68.0% (includes custody/vaults)",
              detail:
                "CoinGecko's raw top-10 share for established reviewed tokens includes staking pools, exchange custody, and protocol treasury vaults.",
            },
          ],
          riskLevel: "low",
          observedAt: NOW,
          reason: null,
        }}
        evaluation={evaluatePoolWithIntel(ACTIONABLE_SOL_POOL, null)}
        tradeHref="/t/SOL"
      />,
    );
    expect(drawerHtml).toContain("PASS · Min liquidity");
    expect(drawerHtml).toContain("Liquidity: 30/30");
    expect(drawerHtml).toContain("includes custody/vaults");
    expect(drawerHtml).not.toMatch(/ style\s*=/);
  });

  it("hardens CSV export, micro-cap alert targets, unreviewed alert links, full rule visibility, and localStorage persistence", () => {
    // CSV formula injection neutralization for untrusted on-chain pool names
    const formulaPool: ScreenedPoolWire = {
      ...AVOID_THIN_POOL,
      poolAddress: "FormulaPool11111111111111111111111111111111",
      name: '=HYPERLINK("https://evil.example","airdrop") / SOL',
    };
    const formulaCsv = buildDecisionLogCsv(
      buildScreenLogEntries([formulaPool], "fresh_launches", NOW),
    );
    expect(formulaCsv).toContain(`"'=HYPERLINK(""https://evil.example"",""airdrop"") / SOL"`);

    // Micro-cap prices preserve precision instead of rounding to "0.0000"
    expect(formatDefaultAlertTarget(0.0000125)).toBe("0.0000125");
    expect(parsePositiveTarget(formatDefaultAlertTarget(0.0000125) ?? "")).toBeCloseTo(
      0.0000125,
      8,
    );
    expect(formatDefaultAlertTarget(185.4)).toBe("185.4");
    expect(formatDefaultAlertTarget(0)).toBeNull();
    expect(formatDefaultAlertTarget(Number.NaN)).toBeNull();

    // Stage 5 alert chips link reviewed tokens to /t/<SYMBOL> and unreviewed tokens to /t/<mint>
    expect(alertTradeHref({ mint: SOL_MINT })).toBe("/t/SOL");
    expect(alertTradeHref({ mint: LONG_TAIL_MINT })).toBe(`/t/${LONG_TAIL_MINT}`);

    // Deepest reserve pool wins in observedByMint when duplicate baseTokenMint pools exist
    const shallowSol: ScreenedPoolWire = {
      ...ACTIONABLE_SOL_POOL,
      poolAddress: "ShallowSolPool11111111111111111111111111111",
      reserveUsd: 50_000,
      priceUsd: 999.99,
    };
    const observed = buildObservedByMint([ACTIONABLE_SOL_POOL, shallowSol]);
    expect(observed.get(SOL_MINT)?.priceUsd).toBe(185.4);

    // Decision Log row renders ALL fired hard-gate failures (never truncates at 4)
    const manyFailsEval = evaluatePoolWithIntel(AVOID_THIN_POOL, {
      mint: LONG_TAIL_MINT,
      reviewedSymbol: null,
      assetProfile: "long_tail",
      info: {
        mint: LONG_TAIL_MINT,
        name: "Bad",
        symbol: "BAD",
        decimals: 6,
        coingeckoCoinId: null,
        gtScore: 20,
        gtScoreDetails: null,
        mintAuthority: "yes",
        freezeAuthority: "yes",
        isHoneypot: "yes",
        holdersCount: 10,
        holderDistribution: { top10Pct: 90, next10Pct: 5, next20Pct: 3, restPct: 2 },
        imageUrl: null,
        websites: [],
        twitterHandle: null,
        telegramHandle: null,
        discordUrl: null,
        description: null,
        observedAt: NOW,
      },
      top10Pct: 90,
      top20Pct: 95,
      topPoolReserveUsd: 8_000,
      poolCount: 1,
      alerts: [],
      riskLevel: "high",
      observedAt: NOW,
      reason: null,
    });
    expect(manyFailsEval.firedRules.length).toBeGreaterThan(5);
    const rowEntry = buildRiskCheckLogEntry(AVOID_THIN_POOL, "fresh_launches", manyFailsEval, NOW);
    const rowHtml = markup(
      <table>
        <tbody>
          <ScreenerDecisionLogRow
            entry={rowEntry}
            saved={false}
            hasAlert={false}
            onToggleBookmark={() => undefined}
            onOpenAlert={() => undefined}
          />
        </tbody>
      </table>,
    );
    expect(rowHtml).toContain("Honeypot check FAIL");
    expect(rowHtml).toContain("Top-10 holder cap FAIL");

    // ScreenerAlertsPanel uses semantic <form> submit and valid /t/<mint> link for unreviewed alerts
    const panelHtml = markup(
      <ScreenerAlertsPanel
        rules={[
          {
            id: "a1",
            mint: LONG_TAIL_MINT,
            symbol: "ALPHA",
            condition: "price_above",
            targetStr: "0.00001",
            createdAt: NOW,
          },
        ]}
        draft={{ mint: SOL_MINT, symbol: "SOL", condition: "price_above", targetStr: "190" }}
        draftError={null}
        observedByMint={new Map([[LONG_TAIL_MINT, { priceUsd: 0.00002, change24hPct: 5 }]])}
        onChangeDraft={() => undefined}
        onSubmitDraft={() => undefined}
        onCancelDraft={() => undefined}
        onRemoveRule={() => undefined}
      />,
    );
    expect(panelHtml).toContain("<form");
    expect(panelHtml).toContain('type="submit"');
    expect(panelHtml).toContain(`href="/t/${LONG_TAIL_MINT}"`);
    expect(panelHtml).toContain("Triggered");

    // localStorage alert store assigns distinct IDs in same ms, persists, and removes individually
    const store = new Map<string, string>();
    const events: string[] = [];
    const prevWin = (globalThis as Record<string, unknown>)["window"];
    (globalThis as Record<string, unknown>)["window"] = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
      },
      dispatchEvent: (e: Event) => {
        events.push(e.type);
        return true;
      },
    };
    try {
      expect(
        addScreenerAlert({
          mint: SOL_MINT,
          symbol: "SOL",
          condition: "price_above",
          targetStr: "190",
        }),
      ).toBe(true);
      expect(
        addScreenerAlert({
          mint: SOL_MINT,
          symbol: "SOL",
          condition: "price_above",
          targetStr: "200",
        }),
      ).toBe(true);
      const savedRules = readScreenerAlerts();
      expect(savedRules).toHaveLength(2);
      expect(savedRules[0]?.id).not.toBe(savedRules[1]?.id);
      removeScreenerAlert(savedRules[0]?.id as string);
      expect(readScreenerAlerts()).toHaveLength(1);
      expect(events.length).toBeGreaterThanOrEqual(3);
    } finally {
      if (prevWin === undefined) delete (globalThis as Record<string, unknown>)["window"];
      else (globalThis as Record<string, unknown>)["window"] = prevWin;
    }
  });
});
