import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TRADES_TTL_MS } from "../packages/coingecko/src/endpoints/trades";
import { PLAN_PROFILES, reportShare } from "../packages/coingecko/src/plan";
import { RECENT_TTL_MS } from "../packages/coingecko/src/reference/finality";
import { INDEX_LAG_MS, MAX_AGE_MS } from "../packages/core/src/model/observed";
import {
  BAND_FLOOR_CENTI_BPS,
  DUST_USD,
  IMPLAUSIBLE_BAND_FACTOR,
  IMPLAUSIBLE_FLOOR_CENTI_BPS,
  MAX_BAND_CENTI_BPS,
  MIN_FLAT_POINTS,
  MIN_REFERENCE_RESERVE_USD,
} from "../packages/core/src/report-math";
import { REVIEWED_TOKENS } from "../packages/core/src/tokens/reviewed";
import { DECLARED_EVENTS } from "../packages/server/src/infra/log";
import { ORDER_TTL_MS } from "../packages/server/src/services/orders/store";
import { PLANNED_CALLS_PER_SWAP } from "../packages/server/src/services/report/estimate";
import { REPORT_LIMITS } from "../packages/server/src/services/report/request";
import { REPORT_TTL_MS, REUSE_MS } from "../packages/server/src/services/report/store";
import { MAX_BATCH } from "../packages/solana/src/rpc/batch";
import {
  PUBLIC_MAINNET_LIMITS,
  PUBLIC_MAINNET_ORIGIN,
  PUBLIC_RPC_LIMITS,
} from "../packages/solana/src/rpc/pace";
import { REPO_ROOT } from "./repo";

const README = readFileSync(`${REPO_ROOT}README.md`, "utf8");
const ENV_EXAMPLE = readFileSync(`${REPO_ROOT}.env.example`, "utf8");

/** The README's `## <title>` section, up to the next one. */
function section(title: string): string {
  const start = README.indexOf(`\n## ${title}\n`);
  if (start < 0) throw new Error(`README has no "## ${title}" section`);
  const end = README.indexOf("\n## ", start + 1);
  return README.slice(start, end < 0 ? undefined : end);
}

/** First column → second column of every body row of the section's table. */
function valuesOf(text: string): Map<string, string> {
  const rows = text
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("|---"))
    .slice(1)
    .map((line) => line.split("|").map((cell) => cell.trim()));
  return new Map(rows.map((cells) => [cells[1] ?? "", cells[2] ?? ""]));
}

const CENTI_BPS_PER_BPS = 100n;
const CENTI_BPS_PER_PERCENT = 10_000n;
const USD = 10n ** 18n;

function whole(value: bigint, unit: bigint): bigint {
  expect(value % unit).toBe(0n);
  return value / unit;
}
const bps = (centi: bigint) => `${whole(centi, CENTI_BPS_PER_BPS)} bps`;
const percent = (centi: bigint) => `${whole(centi, CENTI_BPS_PER_PERCENT)}%`;
const usd = (e18: bigint) =>
  `$${whole(e18, USD)
    .toString()
    .replace(/\B(?=(\d{3})+$)/g, ",")}`;
const seconds = (ms: number) => {
  expect(ms % 1000).toBe(0);
  return `${ms / 1000} s`;
};
const methods = (list: readonly string[]) => list.map((m) => `\`${m}\``).join(" → ");

describe("README Assumptions table", () => {
  const values = valuesOf(section("Assumptions"));

  it("keyless and Demo share one method order", () => {
    expect(PLAN_PROFILES.demo.reportMethods).toEqual(PLAN_PROFILES.keyless.reportMethods);
  });

  it.each<[string, string]>([
    ["Reference method order, Keyless and Demo", methods(PLAN_PROFILES.keyless.reportMethods)],
    ["Reference method order, Analyst", methods(PLAN_PROFILES.analyst.reportMethods)],
    ["Band floor, candles", bps(BAND_FLOOR_CENTI_BPS.candles)],
    ["Band floor, prior trade", bps(BAND_FLOOR_CENTI_BPS.prior_trade)],
    ["Index lag (a candle counts once final)", seconds(INDEX_LAG_MS)],
    ["Maximum reference age, 1-second candles", seconds(MAX_AGE_MS.report1s)],
    ["Maximum reference age, minute candles", seconds(MAX_AGE_MS.report1m)],
    ["Maximum reference age, prior trade", seconds(MAX_AGE_MS.reportTrade)],
    ["Guard 1: minimum pool reserve (unknown fails)", usd(MIN_REFERENCE_RESERVE_USD)],
    ["Guard 2: band cap", percent(MAX_BAND_CENTI_BPS)],
    ["Guard 3: dust (sell side at the reference)", usd(DUST_USD)],
    [
      "Guard 4: implausible gap to the market",
      `max(${IMPLAUSIBLE_BAND_FACTOR} × band, ${percent(IMPLAUSIBLE_FLOOR_CENTI_BPS)})`,
    ],
    ["Flat window in a deep pool: candles needed for the floor band", String(MIN_FLAT_POINTS)],
  ])("%s matches the code", (assumption, value) => {
    expect(values.get(assumption)).toBe(value);
  });

  it("lists nothing the code does not define", () => {
    expect(values.size).toBe(13);
  });
});

/** Prose may wrap anywhere: compare with every run of whitespace made one space. */
const flat = (text: string) => text.replace(/\s+/g, " ");
const thousands = (n: number) => n.toLocaleString("en-US");

describe("README and .env.example timing claims", () => {
  const runIt = flat(section("Run it"));
  const spacingMs = PUBLIC_MAINNET_LIMITS.spacingMs?.["getTransaction"] ?? 0;
  const perSecond = PUBLIC_RPC_LIMITS.perMethod / (PUBLIC_RPC_LIMITS.windowMs / 1000);

  it("claims no report duration the default RPC cannot meet", () => {
    for (const text of [README, ENV_EXAMPLE]) expect(flat(text)).not.toMatch(/about 30 s/);
  });

  it("states the public endpoint's getTransaction spacing", () => {
    expect(spacingMs).toBe(1300);
    expect(runIt).toContain(`one call at a time, ${spacingMs / 1000} s apart`);
    expect(flat(ENV_EXAMPLE)).toContain(`one every ${spacingMs / 1000} s`);
  });

  it("states the scan caps and the read time they give", () => {
    const { keyless, demo, analyst } = REPORT_LIMITS;
    expect(demo.scanCap).toBe(keyless.scanCap);
    expect(runIt).toContain(`reads up to ${keyless.scanCap} of the wallet's transactions`);
    expect(runIt).toContain(`scans up to ${thousands(analyst.scanCap)}`);
    const seconds = (keyless.scanCap * spacingMs) / 1000;
    expect(runIt).toContain(`about ${Math.floor(seconds / 60)} minutes ${seconds % 60} seconds`);
  });

  it("states the report's GeckoTerminal share and the calls a swap is planned at", () => {
    expect(runIt).toContain(
      `at most ${reportShare(PLAN_PROFILES.keyless.budget.perMinute)} a minute`,
    );
    expect(runIt).toContain(`at ${PLANNED_CALLS_PER_SWAP} calls a swap`);
  });

  it("states how other RPC URLs read: batches, per-method rate", () => {
    expect(runIt).toContain(`in batches of ${MAX_BATCH}, up to ${perSecond} a second`);
    expect(flat(ENV_EXAMPLE)).toContain(`in batches of ${MAX_BATCH} (${perSecond} a second)`);
  });
});

describe("README: how Solana is used", () => {
  const solana = flat(section("How Solana is used"));
  const architecture = flat(readFileSync(`${REPO_ROOT}ARCHITECTURE.md`, "utf8"));
  const limits = PUBLIC_RPC_LIMITS;
  const windowS = limits.windowMs / 1000;
  const spacingMs = PUBLIC_MAINNET_LIMITS.spacingMs?.["getTransaction"] ?? 0;

  it("states the pacer's window and limits", () => {
    expect(solana).toContain(`over a ${windowS} s window`);
    expect(solana).toContain(
      `at most ${limits.overall} overall and ${limits.perMethod} per method`,
    );
    expect(solana).toContain(
      `so ${limits.overall / windowS} a second and ${limits.perMethod / windowS} a second per method`,
    );
    expect(solana).toContain(`wait more than ${limits.maxWaitMs / 1000} s`);
    expect(solana).toContain(`fails at once for ${limits.backOffMs / 1000} s`);
  });

  it("states that only the default endpoint spaces getTransaction", () => {
    expect(PUBLIC_MAINNET_LIMITS.spacingMs).toEqual({ getTransaction: spacingMs });
    expect(PUBLIC_RPC_LIMITS.spacingMs).toBeUndefined();
    expect(solana).toContain(`\`${new URL(PUBLIC_MAINNET_ORIGIN).host}\``);
    expect(solana).toContain(`at least ${spacingMs / 1000} s apart`);
    expect(solana).toContain(`in batches of ${MAX_BATCH}, except on the default public endpoint`);
    expect(solana).not.toMatch(/`\) in batches of 10\. /);
    expect(architecture).toContain(`one at a time, ${spacingMs / 1000} s apart`);
  });
});

describe("README: how CoinGecko API is used", () => {
  const text = section("How CoinGecko API is used");
  const tableRows = text.split("\n").filter((line) => line.startsWith("| `/"));
  const dir = `${REPO_ROOT}packages/coingecko/src/endpoints/`;
  const modules = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));

  it("names every endpoint module in the endpoint table", () => {
    expect(modules.length).toBeGreaterThan(0);
    for (const file of modules) {
      const named = tableRows.some((row) => row.includes(`endpoints/${file}`));
      expect(named, file).toBe(true);
    }
  });

  it("lists every path an endpoint module calls", () => {
    for (const file of modules) {
      const source = readFileSync(`${dir}${file}`, "utf8");
      for (const [, template, plain] of source.matchAll(/path: (?:`([^`]+)`|"([^"]+)")/g)) {
        // "/networks/solana/pools/${query.pool}/trades" → "/networks/solana/pools/{pool}/trades"
        const shown = (template ?? plain ?? "")
          .replace(/\$\{(?:query\.)?(\w+)\}/g, "{$1}")
          .replace(/\$\{mints\.join\(","\)\}/g, "{mints}");
        expect(text, `${file}: ${shown}`).toContain(shown.replace(/\{timeframe\}$/, "minute"));
      }
    }
  });

  it("states the trade and recent-candle cache times", () => {
    const flatText = flat(text);
    expect(flatText).toContain(`pool trades for ${TRADES_TTL_MS / 1000} s`);
    expect(flatText).toContain(`a recent series for ${RECENT_TTL_MS / 60_000} minutes`);
  });
});

describe("README: how the numbers are computed", () => {
  const numbers = flat(section("How the numbers are computed"));
  const cards = readFileSync(`${REPO_ROOT}apps/web/components/report/SummaryCards.tsx`, "utf8");

  it("states the flat-window rule with the code's figures", () => {
    expect(numbers).toContain(
      `over at least ${MIN_FLAT_POINTS} candles in a pool that passed guard 1`,
    );
    expect(numbers).toContain(`so the band is the ${bps(BAND_FLOOR_CENTI_BPS.candles)} floor`);
    expect(numbers).toContain(`(${bps(BAND_FLOOR_CENTI_BPS.prior_trade)} for a prior trade)`);
  });

  it("states the four guards with the code's thresholds", () => {
    expect(numbers).toContain(`it is at least ${usd(MIN_REFERENCE_RESERVE_USD)}`);
    expect(numbers).toContain(`the band is above ${percent(MAX_BAND_CENTI_BPS)}`);
    expect(numbers).toContain(`worth under ${usd(DUST_USD)} at the reference`);
    expect(numbers).toContain(
      `above max(${IMPLAUSIBLE_BAND_FACTOR} × band, ${percent(IMPLAUSIBLE_FLOOR_CENTI_BPS)})`,
    );
  });

  it("quotes the card notes the summary cards write", () => {
    // The templates in SummaryCards.tsx that write those notes.
    expect(cards).toMatch(/`median of \$\{swaps\(/);
    expect(cards).toMatch(/`\$\{count\(valued\)\} of \$\{swaps\(rows\)\}`/);
    expect(cards).toMatch(/`worst case · \$\{share\(/);
    expect(cards).toMatch(/`for \$\{summary\.fees\.rows\} of \$\{reported\}`/);
    for (const note of ['"4 of 6 swaps"', '"median of 6 swaps"', '"worst case · 4 of 6 swaps"']) {
      expect(numbers).toContain(note);
    }
  });

  it("states that Fees cover every row and that its n is every reported row", () => {
    const summary = flat(readFileSync(`${REPO_ROOT}packages/core/src/summary.ts`, "utf8"));
    // The fee total reads every row; the other totals read only the counted ones.
    expect(summary).toContain("fees: total(rows.flatMap((r) => (r.cost.feesUsd === null");
    expect(summary).toContain("cost: total(costsOf(counted,");
    // The card's n is priced plus every unpriced reason.
    expect(flat(cards)).toContain(
      "let rows = summary.priced; for (const n of Object.values(summary.unpriced)) rows += n ?? 0;",
    );
    expect(numbers).toContain("Every card but Fees covers only the rows that are priced");
    expect(numbers).toContain("**Fees** sum every row whose fee has a dollar value, scored or not");
    expect(numbers).toContain('"for k of n", where n is every row in the report, priced or not');
    expect(numbers).toContain("left out of every total but Fees");
    // A guarded or thin row keeps its fee (fill-row.ts), so no claim may leave it out of Fees.
    const fillRow = readFileSync(`${REPO_ROOT}packages/core/src/fill-row.ts`, "utf8");
    expect(fillRow).toContain("cost: { ...(isGuardReason(reason) ? NO_COST : math), feesUsd }");
    expect(flat(README)).not.toMatch(
      /(every total|never in a total|out of the totals)(?! but Fees)/,
    );
    expect(flat(section("Try it"))).toContain("the scored rows, Fees every row with a valued fee");
  });

  it("names the derived dollar source as the code labels it", () => {
    const usdValue = readFileSync(
      `${REPO_ROOT}packages/coingecko/src/reference/usd-value.ts`,
      "utf8",
    );
    expect(numbers).toContain('"derived from the sold token"');
    expect(flat(usdValue)).toMatch(/derived from the sold token/i);
  });
});

describe("README: Try it", () => {
  const tryIt = flat(section("Try it"));
  const reasons = readFileSync(`${REPO_ROOT}apps/web/lib/report/reasons.ts`, "utf8");

  it("comes right after Run it", () => {
    const headings = [...README.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    expect(headings[headings.indexOf("Run it") + 1]).toBe("Try it");
  });

  it("keeps the founder's 'Where this comes from' section byte for byte", () => {
    const text = section("Where this comes from");
    expect(createHash("sha256").update(text).digest("hex")).toBe(
      "36911a0a1a5745851cdd10e31b938f914353ce4f358e0269b6b408905654c3c0",
    );
  });

  it("lists exactly the reviewed tokens", () => {
    const symbols = REVIEWED_TOKENS.map((t) => t.symbol);
    const listed = `${symbols.slice(0, -1).join(", ")} and ${symbols.at(-1)}`;
    expect(tryIt).toContain(`The Trade list is ${symbols.length} reviewed tokens: ${listed}.`);
  });

  it("states the keyless report size and the reuse window", () => {
    const { maxSwaps, days } = REPORT_LIMITS.keyless;
    expect(tryIt).toContain(`last ${maxSwaps} swaps in the past ${days} days`);
    expect(tryIt).toContain(`within ${REUSE_MS / 60_000} minutes`);
  });

  it("states how long reports and orders are kept", () => {
    expect(REPORT_TTL_MS).toBe(ORDER_TTL_MS);
    expect(flat(section("Run it"))).toContain(
      `kept in memory for ${REPORT_TTL_MS / 3_600_000} hours. Restarting the API forgets them`,
    );
  });

  it("names the reasons as the report labels them", () => {
    const bold = [...tryIt.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1] ?? "");
    const named = bold.filter((label) => reasons.includes(`return "${label}";`));
    for (const label of [
      "Pending",
      "No pool",
      "No candle",
      "Stale",
      "Pool too thin",
      "Market moved too much",
      "Too small to score",
      "Not a plain swap",
      "Budget reached",
      "Unsupported token",
    ]) {
      expect(named, label).toContain(label);
    }
  });

  it("puts the price age where the trade screen shows it", () => {
    const trade = `${REPO_ROOT}apps/web/components/trade/`;
    const table = readFileSync(`${trade}OfferTable.tsx`, "utf8");
    const line = readFileSync(`${trade}ReferenceLine.tsx`, "utf8");
    const screen = flat(readFileSync(`${trade}TradeScreen.tsx`, "utf8"));
    // The offer rows have no age column; the Market line under the table carries each age.
    const columns = /const COLUMNS = \[([^\]]+)\]/.exec(table)?.[1] ?? "";
    expect(columns).toContain('"vs market (gross)"');
    expect(columns).toContain('"Expires"');
    expect(columns).not.toMatch(/age/i);
    expect(line).toContain('<span className={styles["label"]}>Market</span>');
    expect(line).toContain('title="Age at quote"');
    expect(screen.indexOf("<ReferenceLine ")).toBeGreaterThan(screen.indexOf("<OfferTable "));
    expect(tryIt).not.toContain("with the price's age");
    expect(tryIt).toContain(
      "The **Market** line under the table gives the market output and each token's CoinGecko price with its age.",
    );
    expect(flat(README)).toContain(
      "The prices' ages are shown on the Market line under the offers.",
    );
  });

  it("names every label the report can show for an unscored row", () => {
    const start = reasons.indexOf("export function unpricedLabel(");
    const body = reasons.slice(start, reasons.indexOf("\n}\n", start));
    const labels = [...body.matchAll(/return "([^"]+)";/g)].map((m) => m[1] ?? "");
    expect(labels.length).toBe(14);
    const bold = [...tryIt.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1] ?? "");
    for (const label of labels) expect(bold, label).toContain(label);
  });
});

describe("README prerequisites", () => {
  const runIt = flat(section("Run it"));
  const pkg = JSON.parse(readFileSync(`${REPO_ROOT}package.json`, "utf8")) as {
    packageManager: string;
    engines: { node: string };
  };
  const nvmrc = readFileSync(`${REPO_ROOT}.nvmrc`, "utf8").trim();
  const version = (text: string) => text.split(".").map(Number) as [number, number];
  const atLeast = ([a, b]: [number, number], [c, d]: [number, number]) =>
    a > c || (a === c && b >= d);

  it("asks for a Node at least the engines minimum, on the .nvmrc major", () => {
    const engines = /^>=(\d+\.\d+)$/.exec(pkg.engines.node)?.[1];
    const readme = /Node\.js (\d+) \((\d+\.\d+) or later\)/.exec(runIt);
    expect(engines).toBeDefined();
    expect(readme?.[1]).toBe(nvmrc);
    expect(atLeast(version(readme?.[2] ?? "0.0"), version(engines ?? ""))).toBe(true);
    expect(runIt).toContain("`nvm install` reads `.nvmrc`");
  });

  it("names the pinned pnpm and the corepack fallback", () => {
    const pnpm = /^pnpm@(\d+\.\d+\.\d+)$/.exec(pkg.packageManager)?.[1];
    expect(runIt).toContain(`pinned in \`package.json\` (${pnpm})`);
    expect(runIt).toContain("`npm install -g corepack`");
    expect(section("Run it")).toContain(
      "```bash\ncorepack enable\npnpm install && cp .env.example .env && pnpm dev\n```",
    );
  });
});

describe("README Configuration table", () => {
  const envKeys = [...ENV_EXAMPLE.matchAll(/^([A-Z0-9_]+)=/gm)].map((m) => m[1] ?? "");
  const tableRows = section("Configuration")
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("|---"))
    .slice(1)
    .map((line) => line.split("|")[1]?.trim() ?? "");

  it("mentions every environment variable listed in .env.example", () => {
    expect(envKeys.length).toBeGreaterThan(0);
    const listed = tableRows.map((cell) => /^`([A-Z0-9_]+)`$/.exec(cell)?.[1] ?? "");
    expect(listed.every((key) => key !== "")).toBe(true);
    expect(new Set(listed).size).toBe(listed.length);
    for (const key of envKeys) {
      expect(listed, key).toContain(key);
    }
    expect([...listed].sort()).toEqual([...envKeys].sort());
  });
});

describe("Operations runbook drift checks", () => {
  const runbook = readFileSync(`${REPO_ROOT}docs/operations/runbook.md`, "utf8");

  it("lists only health/internal endpoints actually registered in health.ts", () => {
    const healthSrc = readFileSync(`${REPO_ROOT}packages/server/src/infra/health.ts`, "utf8");
    const registered = [...healthSrc.matchAll(/path:\s*"(\/[^"]+)"/g)].map((m) => m[1] ?? "");
    const start = runbook.indexOf("\n### Endpoints\n");
    const end = runbook.indexOf("\n### ", start + 1);
    const table = runbook.slice(start, end);
    const documented = [...table.matchAll(/^\| `GET (\/[^`]+)` \|/gm)].map((m) => m[1] ?? "");
    expect(documented.length).toBeGreaterThan(0);
    expect(documented).toEqual(registered);
  });

  it("does not claim active server-side enforcement for options not wired in app.ts", () => {
    const appSrc = readFileSync(`${REPO_ROOT}packages/server/src/app.ts`, "utf8");
    const providersDoc = readFileSync(`${REPO_ROOT}docs/operations/providers.md`, "utf8");
    if (!appSrc.includes("geoBlockedCountries")) {
      expect(flat(runbook)).toContain("Server-side geoblocking enforcement is not yet active");
      expect(flat(providersDoc)).toContain("server-side enforcement is not yet active");
    }
    if (!appSrc.includes("trustedProxyCidrs")) {
      expect(flat(runbook)).toContain("does not yet wire `config.server.trustedProxyCidrs`");
    }
    if (!appSrc.includes("rpcRps")) {
      expect(flat(runbook)).toContain("does not yet wire `config.solana.rpcRps`");
    }
  });

  it("filters upstream.call logs by a declared field (host, not provider)", () => {
    const fields: readonly string[] = DECLARED_EVENTS["upstream.call"];
    expect(fields).toContain("host");
    expect(fields).not.toContain("provider");
    expect(flat(runbook)).toContain("`upstream.call` logs filtered by `host`");
    expect(flat(runbook)).not.toContain("`upstream.call` logs filtered by `provider`");
  });

  it("has no broken internal heading anchor links", () => {
    const slug = (heading: string) =>
      heading
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, "")
        .trim()
        .replace(/\s+/g, "-");
    const headings = new Set(
      [...runbook.matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) => slug(m[1] ?? "")),
    );
    const anchors = [...runbook.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1] ?? "");
    expect(anchors.length).toBeGreaterThan(0);
    for (const anchor of anchors) {
      expect(headings.has(anchor), `#${anchor}`).toBe(true);
    }
  });

  it("documents both keyed and keyless provider live test paths", () => {
    expect(existsSync(`${REPO_ROOT}packages/sources/src/providers.live.test.ts`)).toBe(true);
    expect(flat(runbook)).toContain("packages/sources/src/<id>/<id>.live.test.ts");
    expect(flat(runbook)).toContain("packages/sources/src/providers.live.test.ts");
  });

  it("uses the compose API_PORT fallback in the /internal/status exec snippet", () => {
    const compose = readFileSync(`${REPO_ROOT}docker-compose.prod.yml`, "utf8");
    const portExpr = /\([^()]*API_PORT \|\| 4020\)/.exec(compose)?.[0];
    expect(portExpr).toBeDefined();
    expect(runbook).toContain(`'http://127.0.0.1:' + ${portExpr} + '/internal/status'`);
    expect(runbook).not.toContain("http://127.0.0.1:4020/internal/status");
  });
});
