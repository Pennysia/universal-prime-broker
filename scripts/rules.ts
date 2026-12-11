/**
 * The repository rules as code (design 7.2). Each rule takes one file and returns violations;
 * scripts/check-rules.test.ts runs every rule over the tree and over seeded violations.
 */
import { posix } from "node:path";

export interface SourceFile {
  /** Repo-relative, forward slashes. */
  path: string;
  text: string;
}

export interface Rule {
  id: string;
  check(file: SourceFile): string[];
}

const CODE = /\.(ts|tsx|mts|js|mjs)$/;
const TEST = /\.test\.(ts|tsx)$/;
const FIXTURE = /(^|\/)fixtures\//;
/** The rules and their seeded violations: only file-length applies to them. */
export const SELF = /^scripts\/(rules\.ts|check-rules\.test\.ts)$/;

const isCode = (f: SourceFile) => CODE.test(f.path) && !FIXTURE.test(f.path);
const isTest = (f: SourceFile) => TEST.test(f.path);
const lines = (f: SourceFile) => f.text.split("\n");

function matching(f: SourceFile, pattern: RegExp, message: string): string[] {
  return lines(f).flatMap((line, i) =>
    pattern.test(line) ? [`${f.path}:${i + 1}: ${message}`] : [],
  );
}

/* ---------------------------------- imports and layering ---------------------------------- */

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g;

export function importsOf(text: string): string[] {
  return Array.from(text.matchAll(IMPORT), (m) => m[1] ?? "");
}

/** The workspace unit a file belongs to: "core", "server", "apps/web", ... or null. */
export function unitOf(path: string): string | null {
  const pkg = /^packages\/([^/]+)\//.exec(path);
  if (pkg) return pkg[1] ?? null;
  const app = /^apps\/([^/]+)\//.exec(path);
  return app ? `apps/${app[1]}` : null;
}

function unitRoot(unit: string): string {
  return unit.startsWith("apps/") ? `${unit}/` : `packages/${unit}/`;
}

/** Workspace packages each unit may import (design 2.3). */
export const LAYERS: Readonly<Record<string, readonly string[]>> = {
  core: [],
  config: ["core"],
  testkit: ["core"],
  solana: ["core"],
  coingecko: ["core"],
  sources: ["core", "solana"],
  server: ["core", "config", "solana", "coingecko", "sources"],
  "apps/server": ["core", "config", "server"],
  "apps/web": ["core"],
};

function layering(f: SourceFile): string[] {
  const unit = unitOf(f.path);
  if (unit === null || !isCode(f)) return [];
  const allowed = LAYERS[unit];
  if (allowed === undefined) return [`${f.path}: unknown workspace unit ${unit}`];
  const out: string[] = [];
  for (const spec of importsOf(f.text)) {
    if (spec.startsWith("@upb/")) {
      const target = spec.slice(5).split("/")[0] ?? "";
      const testkitOk = target === "testkit" && isTest(f) && unit !== "core" && unit !== "testkit";
      if (!allowed.includes(target) && !testkitOk)
        out.push(`${f.path}: ${unit} may not import ${spec}`);
      if (spec === `@upb/${target}`) out.push(`${f.path}: import a subpath, not ${spec}`);
      continue;
    }
    if (!spec.startsWith(".")) continue;
    const resolved = posix.normalize(posix.join(posix.dirname(f.path), spec));
    if (!resolved.startsWith(unitRoot(unit))) {
      out.push(`${f.path}: relative import ${spec} leaves ${unit}`);
      continue;
    }
    if (unit === "server") out.push(...serverLayers(f.path, resolved, spec));
    if (/^packages\/core\/src\/contract\/examples\//.test(resolved) && !isTest(f)) {
      out.push(`${f.path}: contract examples are for tests only (${spec})`);
    }
  }
  for (const spec of importsOf(f.text)) {
    if (/^@upb\/core\/contract\/examples\//.test(spec) && !isTest(f)) {
      out.push(`${f.path}: contract examples are for tests only (${spec})`);
    }
  }
  return out;
}

function serverLayers(from: string, to: string, spec: string): string[] {
  const src = "packages/server/src/";
  const area = (p: string) => p.slice(src.length).split("/")[0] ?? "";
  const service = (p: string) => /^packages\/server\/src\/services\/([^/]+)\//.exec(p)?.[1] ?? null;
  if ((area(from) === "http" || area(from) === "infra") && area(to) === "services") {
    return [`${from}: http/ and infra/ never import services/ (${spec})`];
  }
  const a = service(from);
  const b = service(to);
  if (a !== null && b !== null && a !== b) {
    return [`${from}: services reach each other only through apis.ts (${spec})`];
  }
  return [];
}

/* ---------------------------------------- the rules ---------------------------------------- */

const ENV_ALLOWED = [
  /^packages\/config\/src\/[^/]+\.ts$/,
  /^apps\/web\/next\.config\.ts$/,
  /^apps\/web\/lib\/wallet\/privy-config\.ts$/,
  /^packages\/testkit\/src\/live\.ts$/,
];

export const SECRET_SHAPE = new RegExp(
  [
    "CG-[A-Za-z0-9]{20,}",
    "api-key=[A-Za-z0-9-]{16,}",
    "x_cg_(?:pro|demo)_api_key=[A-Za-z0-9-]{8,}",
    String.raw`(?:https?|wss?):\/\/[A-Za-z0-9.-]+\.alchemy\.com\/v\d+\/[A-Za-z0-9_-]{16,}`,
    String.raw`(?:https?|wss?):\/\/[A-Za-z0-9.-]+\.quiknode\.pro\/[A-Za-z0-9_-]{16,}`,
    String.raw`(?:https?|wss?):\/\/[A-Za-z0-9.-]+\.helius-rpc\.com(?:\/[^\s"'\x60?#);}\]>]*)?\?(?:[^\s"'\x60#);}\]>]*&)?(?:api[-_]?key|token|key)=[A-Za-z0-9_-]{16,}`,
    String.raw`(?:https?|wss?):\/\/[A-Za-z0-9.-]+\.helius-rpc\.com\/(?:[^/\s"'\x60?#),;}\]>]+\/)*[A-Za-z0-9_-]{16,}(?=[/?#\s"'\x60),;}\]>]|$)`,
    String.raw`\b(?:sk_live_|pk_live_)[A-Za-z0-9_]{16,}`,
    String.raw`\bghp_[A-Za-z0-9]{20,}`,
    String.raw`\bgithub_pat_[A-Za-z0-9_]{20,}`,
  ].join("|"),
);

export const RULES: readonly Rule[] = [
  {
    id: "process-env",
    check: (f) =>
      !isCode(f) || ENV_ALLOWED.some((p) => p.test(f.path))
        ? []
        : matching(
            // proxy.ts may branch on NODE_ENV, a build-time constant (ADR 0002).
            f.path === "apps/web/proxy.ts"
              ? { ...f, text: f.text.replaceAll("process.env.NODE_ENV", "NODE_ENV") }
              : f,
            /\bprocess\.env\b/,
            "process.env is read only in packages/config",
          ),
  },
  {
    id: "server-entry",
    check: (f) =>
      !isCode(f) || f.path === "apps/server/src/main.ts"
        ? []
        : matching(f, /\bserve\(|\bprocess\.on\(/, "serve() and process.on only in main.ts"),
  },
  {
    id: "no-inline-styles",
    check: (f) =>
      f.path.startsWith("apps/web/") && isCode(f)
        ? matching(f, /\bstyle\s*=|\bstyle\s*:/, "no inline styles (use CSS Modules)")
        : [],
  },
  {
    id: "pinned-versions",
    check: (f) => {
      if (!/(^|\/)package\.json$/.test(f.path)) return [];
      const pkg = JSON.parse(f.text) as Record<string, unknown>;
      const out: string[] = [];
      for (const field of [
        "dependencies",
        "devDependencies",
        "peerDependencies",
        "optionalDependencies",
      ]) {
        const deps = (pkg[field] ?? {}) as Record<string, string>;
        for (const [name, version] of Object.entries(deps)) {
          if (version.startsWith("workspace:")) continue;
          if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
            out.push(`${f.path}: ${name}@${version} is not an exact version`);
          }
        }
      }
      return out;
    },
  },
  {
    id: "no-real-sleeps",
    check: (f) =>
      isTest(f) && !SELF.test(f.path)
        ? matching(
            f,
            /(?<![.\w])setTimeout\([^;]*,\s*[1-9][\d_]*\s*\)|\bsleep\(/,
            "no real sleeps in tests",
          )
        : [],
  },
  {
    id: "pure-core",
    check: (f) =>
      f.path.startsWith("packages/core/src/") && isCode(f) && !isTest(f)
        ? matching(
            f,
            /["']node:|\bDate\.now\(|\bMath\.random\(/,
            "core is pure: no node:, Date.now, Math.random",
          )
        : [],
  },
  {
    id: "number-in-core",
    check: (f) =>
      f.path.startsWith("packages/core/src/") &&
      isCode(f) &&
      !isTest(f) &&
      !f.path.endsWith("/format.ts")
        ? matching(f, /\bNumber\(/, "Number( in core only in format.ts")
        : [],
  },
  { id: "layering", check: layering },
  {
    id: "tx-no-io",
    check: (f) =>
      f.path.startsWith("packages/solana/src/tx/") && isCode(f) && !isTest(f)
        ? matching(
            f,
            /\bfetch\(|["']node:|["']\.\.\/(rpc|send)\//,
            "tx/ does no I/O: it receives data and an Rpc interface",
          )
        : [],
  },
  {
    id: "no-barrels",
    check: (f) =>
      /(^|\/)index\.(ts|tsx)$/.test(f.path) && !f.path.includes("node_modules")
        ? [`${f.path}: no index.ts barrels; use subpath exports`]
        : [],
  },
  {
    id: "wallet-trade-usd-prices",
    check: (f) =>
      !isCode(f) ||
      SELF.test(f.path) ||
      /^packages\/coingecko\/src\/.*wallet-trades[^/]*\.ts$/.test(f.path)
        ? []
        : matching(
            f,
            /price_(from|to)_in_usd/,
            "wallet-trade USD prices only in their parser, which drops them",
          ),
  },
  {
    id: "attribution-wording",
    check: (f) =>
      f.path.startsWith("apps/web/") && isCode(f)
        ? matching(
            f,
            /(coingecko|geckoterminal).{0,80}\b(partner|official)|\b(partner|official)\b.{0,80}(coingecko|geckoterminal)/i,
            "no partner or official wording near CoinGecko",
          )
        : [],
  },
  {
    id: "secret-shapes",
    check: (f) => (SELF.test(f.path) ? [] : matching(f, SECRET_SHAPE, "looks like a secret")),
  },
  {
    id: "file-length",
    check: (f) => {
      if (!isCode(f) || f.path.endsWith(".d.ts")) return [];
      const max = isTest(f) ? 500 : 300;
      const count = lines(f).length - (f.text.endsWith("\n") ? 1 : 0);
      return count > max ? [`${f.path}: ${count} lines (max ${max})`] : [];
    },
  },
];
