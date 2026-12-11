import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "./repo";
import { importsOf, RULES, SELF, type SourceFile, unitOf } from "./rules";

const TEXT = /\.(ts|tsx|mts|js|mjs|json|md|css|yml|yaml|example|txt)$|(^|\/)\.env\.example$/;

/** Every tracked or new, not ignored, text file in the repository. */
function tree(): SourceFile[] {
  const out = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  return out
    .split("\n")
    .filter((path) => path !== "" && TEXT.test(path) && path !== "pnpm-lock.yaml")
    .filter((path) => existsSync(`${REPO_ROOT}${path}`))
    .map((path) => ({ path, text: readFileSync(`${REPO_ROOT}${path}`, "utf8") }));
}

function violations(id: string, file: SourceFile): string[] {
  const rule = RULES.find((r) => r.id === id);
  if (rule === undefined) throw new Error(`no rule ${id}`);
  return rule.check(file);
}

const f = (path: string, text: string): SourceFile => ({ path, text });

// Seeds are assembled at run time so this file does not contain the patterns it hunts.
const ENV = ["process", "env"].join(".");
const STYLE = ["sty", "le={{ color: 'red' }}"].join("");
const SLEEP = ["setTime", "out(resolve, 50)"].join("");
const NOW = ["Date", "now()"].join(".");
const NUM = ["Num", "ber(x)"].join("");
const CG_KEY = `CG-${"a1".repeat(12)}`;
const ALCHEMY_URL = ["https://solana-mainnet.g.alchemy.com/v2/", "a1".repeat(12)].join("");
const QUIKNODE_URL = ["https://ep.solana-mainnet.quiknode.pro/", "f0".repeat(16), "/"].join("");
const HELIUS_PATH_URL = ["https://mainnet.helius-rpc.com/v0/", "b2".repeat(12)].join("");
const HELIUS_TOKEN_URL = ["https://mainnet.helius-rpc.com/?token=", "c3".repeat(12)].join("");
const HELIUS_SLASHLESS_TOKEN_URL = ["https://mainnet.helius-rpc.com?token=", "c3".repeat(12)].join(
  "",
);
const STRIPE_SK = ["sk", "live", "d4".repeat(12)].join("_");
const STRIPE_PK = ["pk", "live", "e5".repeat(12)].join("_");
const GH_CLASSIC = ["ghp", "f6".repeat(16)].join("_");
const GH_FINE = ["github", "pat", "11a2b3c4d5e6f7g8h9i0j1"].join("_");
const USD_FIELD = ["price", "from", "in", "usd"].join("_");

/** [rule id, a file that must violate it, a similar file that must not]. */
const SEEDS: [string, SourceFile, SourceFile][] = [
  [
    "process-env",
    f("packages/server/src/app.ts", `const a = ${ENV}.X;`),
    f("packages/config/src/load.ts", `const a = ${ENV}.X;`),
  ],
  [
    "process-env",
    f("apps/web/proxy.ts", `const a = ${ENV}.API_ORIGIN;`),
    f("apps/web/proxy.ts", `const dev = ${ENV}.NODE_ENV === "development";`),
  ],
  [
    "server-entry",
    f("packages/server/src/app.ts", "serve({ fetch });"),
    f("apps/server/src/main.ts", "serve({ fetch });"),
  ],
  [
    "no-inline-styles",
    f("apps/web/components/ui/Card.tsx", `<div ${STYLE} />`),
    f("apps/web/components/ui/Card.tsx", "<div className={styles.card} />"),
  ],
  [
    "pinned-versions",
    f("packages/core/package.json", '{"dependencies": {"valibot": "^1.6.0"}}'),
    f(
      "packages/core/package.json",
      '{"dependencies": {"valibot": "1.6.0", "@upb/x": "workspace:*"}}',
    ),
  ],
  [
    "no-real-sleeps",
    f("packages/server/src/app.test.ts", `await new Promise((resolve) => ${SLEEP});`),
    f("packages/server/src/app.test.ts", "timers.tick(50);"),
  ],
  [
    "pure-core",
    f("packages/core/src/bps.ts", `const t = ${NOW};`),
    f("packages/server/src/app.ts", `const t = ${NOW};`),
  ],
  [
    "number-in-core",
    f("packages/core/src/bps.ts", `const n = ${NUM};`),
    f("packages/core/src/format.ts", `const n = ${NUM};`),
  ],
  [
    "layering",
    f("packages/solana/src/read/x.ts", 'import { a } from "@upb/coingecko/types";'),
    f("packages/sources/src/jupiter/x.ts", 'import type { Ix } from "@upb/solana/types";'),
  ],
  [
    "layering",
    f("packages/server/src/http/router.ts", 'import { x } from "../services/quote/module";'),
    f("packages/server/src/http/router.ts", 'import type { Route } from "./types";'),
  ],
  [
    "layering",
    f("packages/server/src/services/orders/build.ts", 'import { q } from "../quote/cache";'),
    f(
      "packages/server/src/services/orders/build.ts",
      'import type { QuoteApi } from "../../apis";',
    ),
  ],
  [
    "layering",
    f("packages/solana/src/tx/policy.ts", 'import { x } from "../../../core/src/bps";'),
    f("packages/solana/src/tx/policy.ts", 'import { x } from "../balance/delta";'),
  ],
  [
    "layering",
    f("apps/web/lib/api/client.ts", 'import { x } from "@upb/core/contract/examples/quote";'),
    f("apps/web/lib/api/client.test.ts", 'import { x } from "@upb/core/contract/examples/quote";'),
  ],
  [
    "layering",
    f("packages/core/src/bps.test.ts", 'import { fixedClock } from "@upb/testkit/clock";'),
    f("packages/solana/src/rpc/client.test.ts", 'import { fixedClock } from "@upb/testkit/clock";'),
  ],
  [
    "tx-no-io",
    f("packages/solana/src/tx/compose.ts", 'import { createRpc } from "../rpc/client";'),
    f("packages/solana/src/tx/compose.ts", 'import type { Rpc } from "../types";'),
  ],
  [
    "no-barrels",
    f("packages/core/src/model/index.ts", 'export * from "./amount";'),
    f("packages/core/src/model/amount.ts", "export type Raw = bigint;"),
  ],
  [
    "wallet-trade-usd-prices",
    f("packages/server/src/services/report/job.ts", `row.${USD_FIELD}`),
    f("packages/coingecko/src/endpoints/wallet-trades.ts", `delete row.${USD_FIELD};`),
  ],
  [
    "attribution-wording",
    f("apps/web/components/shell/Footer.tsx", "<a>Official CoinGecko partner</a>"),
    f("apps/web/components/shell/Footer.tsx", "<a>Powered by CoinGecko API</a>"),
  ],
  [
    "secret-shapes",
    f("packages/coingecko/src/fixtures/x.constructed.json", `{"key": "${CG_KEY}"}`),
    f("packages/coingecko/src/fixtures/x.constructed.json", '{"key": null}'),
  ],
  [
    "secret-shapes",
    f("docs/example.md", `RPC=${ALCHEMY_URL}`),
    f("docs/example.md", "RPC=https://solana-mainnet.g.alchemy.com/v2/<your-key>"),
  ],
  [
    "secret-shapes",
    f("docs/example.md", `RPC=${QUIKNODE_URL}`),
    f("docs/example.md", "RPC=https://ep.solana-mainnet.quiknode.pro/<your-key>/"),
  ],
  [
    "secret-shapes",
    f("docs/example.md", `RPC=${HELIUS_PATH_URL}`),
    f("docs/example.md", "RPC=https://sender.helius-rpc.com/fast?swqos_only=true"),
  ],
  [
    "secret-shapes",
    f("docs/example.md", `[rpc](${HELIUS_PATH_URL})`),
    f("docs/example.md", "[rpc](https://mainnet.helius-rpc.com/v0/some-long-document.html)"),
  ],
  [
    "secret-shapes",
    f("docs/example.md", `RPC=${HELIUS_TOKEN_URL}`),
    f("docs/example.md", "RPC=https://mainnet.helius-rpc.com/?api-key=<your Helius API key>"),
  ],
  [
    "secret-shapes",
    f("docs/example.md", `RPC=${HELIUS_SLASHLESS_TOKEN_URL}`),
    f("docs/example.md", "RPC=https://mainnet.helius-rpc.com?api-key=<your Helius API key>"),
  ],
  [
    "secret-shapes",
    f("packages/server/src/x.ts", `const k = "${STRIPE_SK}";`),
    f("packages/server/src/x.ts", 'const label = "sk_live_";'),
  ],
  [
    "secret-shapes",
    f("packages/server/src/x.ts", `const k = "${STRIPE_PK}";`),
    f("packages/server/src/x.ts", 'const label = "pk_live_";'),
  ],
  [
    "secret-shapes",
    f("packages/server/src/x.ts", `const k = "${GH_CLASSIC}";`),
    f("packages/server/src/x.ts", 'const label = "ghp_";'),
  ],
  [
    "secret-shapes",
    f("packages/server/src/x.ts", `const k = "${GH_FINE}";`),
    f("packages/server/src/x.ts", 'const label = "github_pat_";'),
  ],
  [
    "file-length",
    f("packages/core/src/bps.ts", "x\n".repeat(301)),
    f("packages/core/src/bps.test.ts", "x\n".repeat(301)),
  ],
];

describe("repository rules", () => {
  const files = tree();

  it("sees the tree", () => {
    expect(files.some((file) => file.path === "package.json")).toBe(true);
    expect(files.some((file) => file.path.includes("node_modules"))).toBe(false);
  });

  it.each(RULES.map((rule) => [rule.id]))("%s holds across the repository", (id) => {
    const found = files
      .filter((file) => id === "file-length" || !SELF.test(file.path))
      .flatMap((file) => violations(id, file));
    expect(found).toEqual([]);
  });

  it.each(SEEDS.map(([id, bad, good], i) => [`${id} #${i}`, id, bad, good] as const))(
    "%s catches its seeded violation",
    (_name, id, bad, good) => {
      expect(violations(id, bad)).not.toEqual([]);
      expect(violations(id, good)).toEqual([]);
    },
  );

  it("seeds every rule", () => {
    const seeded = new Set(SEEDS.map(([id]) => id));
    expect(RULES.map((rule) => rule.id).filter((id) => !seeded.has(id))).toEqual([]);
  });

  it("parses imports and units", () => {
    expect(
      importsOf('import a from "x";\nimport type { B } from "./b";\nawait import("c");'),
    ).toEqual(["x", "./b", "c"]);
    expect(unitOf("packages/core/src/bps.ts")).toBe("core");
    expect(unitOf("apps/web/proxy.ts")).toBe("apps/web");
    expect(unitOf("scripts/repo.ts")).toBeNull();
  });
});
