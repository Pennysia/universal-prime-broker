/**
 * Pre-commit check (scripts/hooks/pre-commit): nothing secret enters a commit of this public
 * repository. It refuses the commit when a staged path is an env file other than .env.example,
 * when a staged change contains a value from the local .env that may be secret (every key,
 * token and URL with a query string), or when it contains a secret-shaped string (the
 * repository's secret-shapes rule). It prints the file only, never the value.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

/** .env values that may be secret: keys, tokens, and URLs that can carry an api-key. */
const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|_URL$/;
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

export function envFile(path: string): boolean {
  const name = path.split("/").pop() ?? "";
  return /^\.env(\..+)?$/.test(name) && name !== ".env.example";
}

/** Secret values from .env text: only names that may hold one, only values long enough to matter. */
export function secretValues(envText: string): string[] {
  const values: string[] = [];
  for (const line of envText.split("\n")) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match === null) continue;
    const [, name = "", raw = ""] = match;
    const value = raw.replace(/^["']|["']$/g, "");
    if (!SECRET_NAME.test(name) || value.length < 8) continue;
    // A URL's host is public; extract query strings, embedded path keys, and userinfo passwords.
    if (name.endsWith("_URL")) {
      const query = value.split("?")[1];
      if (query !== undefined && query.length >= 8) values.push(query);
      if (URL.canParse(value)) {
        const parsed = new URL(value);
        if (parsed.password.length >= 8) values.push(parsed.password);
        for (const seg of parsed.pathname.split("/")) {
          if (/^[A-Za-z0-9_-]{16,}$/.test(seg)) values.push(seg);
        }
      }
      continue;
    }
    values.push(value);
  }
  return values;
}

/** The reasons a staged file may not be committed (empty = fine). */
export function problems(path: string, added: string, secrets: readonly string[]): string[] {
  const out: string[] = [];
  if (envFile(path)) out.push(`${path}: env files are never committed (only .env.example)`);
  if (secrets.some((secret) => added.includes(secret))) {
    out.push(`${path}: contains a value from your .env`);
  }
  if (SECRET_SHAPE.test(added)) out.push(`${path}: contains something shaped like a key`);
  return out;
}

function git(args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function main(): number {
  const root = git(["rev-parse", "--show-toplevel"]).trim();
  const env = `${root}/.env`;
  const secrets = existsSync(env) ? secretValues(readFileSync(env, "utf8")) : [];
  const staged = git(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"])
    .split("\0")
    .filter((path) => path !== "");
  const found: string[] = [];
  for (const path of staged) {
    const added = git(["diff", "--cached", "--no-color", "-U0", "--", path])
      .split("\n")
      .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
      .join("\n");
    found.push(...problems(path, added, secrets));
  }
  if (found.length === 0) return 0;
  process.stderr.write(`Commit refused, nothing was committed:\n  ${found.join("\n  ")}\n`);
  return 1;
}

if (process.argv[1]?.endsWith("check-staged.ts")) process.exit(main());
