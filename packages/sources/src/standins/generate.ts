/**
 * Generates standins.json: up to three stand-in takers per reviewed token, found in recent
 * swaps through the token's reference pool and checked on chain (discover.ts). Keyless and
 * read-only: getSignaturesForAddress, getTransaction and getMultipleAccounts through our RPC
 * client and its public-endpoint pacing. Nothing is signed or sent.
 *
 *   pnpm --filter @upb/server-app exec tsx ../../packages/sources/src/standins/generate.ts \
 *     [--rpc https://api.mainnet-beta.solana.com] [--dry-run]
 *
 * The output is reviewed and committed; at runtime only the committed list is used, so nobody
 * can become the stand-in that decides a ranking by buying into a holder list.
 */
import { writeFileSync } from "node:fs";
import { type Address, address } from "@solana/kit";
import { type Mint, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Logger, SecretUrl, Timers } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { WSOL_MINT } from "@upb/solana/constants";
import { createRpc } from "@upb/solana/rpc/client";
import { candidatesFrom } from "./discover";
import { STAND_IN_FILE, STAND_INS_PER_TOKEN, type StandInFile } from "./standins";
import { verifyStandIn } from "./verify";

const OUT = new URL("./standins.json", import.meta.url);
const SIGNATURES = 25;
const TRANSACTIONS = 8;
const CHECKED_PER_TOKEN = 8;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const say = (line: string) => process.stderr.write(`${line}\n`);
const quiet = () => undefined;
const warn: Logger["warn"] = (event, fields) => say(`${event} ${JSON.stringify(fields ?? {})}`);
const log: Logger = { debug: quiet, info: quiet, warn, error: warn };
const timers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
};

/** Scripts only: wait out a public-endpoint 429 (up to four times, 20 s each). */
async function patient<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      const reason = (error as { detail?: { reason?: unknown } }).detail?.reason;
      if (attempt >= 4 || (reason !== "rate_limited" && reason !== "backing_off")) throw error;
      say("  rate limited; waiting 20 s");
      await new Promise((resolve) => setTimeout(resolve, 20_000));
    }
  }
}

function publicUrl(text: string): SecretUrl {
  const url = new URL(text);
  return {
    reveal: () => url,
    origin: url.origin,
    toString: () => url.origin,
    toJSON: () => url.origin,
  };
}

async function main(): Promise<void> {
  const rpc = createRpc({
    url: publicUrl(arg("--rpc") ?? "https://api.mainnet-beta.solana.com"),
    fetch,
    clock: { now: (): UnixMs => unixMs(Date.now()) },
    log,
    timers,
  });
  // --only SYMBOL re-runs one token and keeps the rest of the committed list.
  const only = arg("--only");
  const chosen = REVIEWED_TOKENS.filter((t) => only === undefined || t.symbol === only);
  const tokens = chosen.filter((t) => t.referencePool !== null);
  const found = new Map<Mint, Address[]>();
  for (const token of tokens) {
    const pool = address(token.referencePool ?? "");
    const signatures = await patient(() =>
      rpc.getSignaturesForAddress(pool, { limit: SIGNATURES }),
    );
    const ok = signatures.filter((s) => !s.failed).slice(0, TRANSACTIONS);
    const txs = [];
    for (let i = 0; i < ok.length; i += 2) {
      const page = ok.slice(i, i + 2).map((s) => s.signature);
      txs.push(...(await patient(() => rpc.getTransactions(page))));
    }
    const holding = candidatesFrom(txs, token.mint);
    const signers = txs.flatMap((tx) => (tx === null || tx.failed ? [] : [tx.feePayer]));
    found.set(
      token.mint,
      token.mint === WSOL_MINT ? [...new Set([...holding, ...signers])] : holding,
    );
    say(`${token.symbol}: ${holding.length} holders in ${txs.length} swaps`);
  }

  const wallets: Record<string, string[]> = only === undefined ? {} : { ...STAND_IN_FILE.wallets };
  for (const token of chosen) {
    const kept: string[] = [];
    for (const wallet of (found.get(token.mint) ?? []).slice(0, CHECKED_PER_TOKEN)) {
      if (kept.length >= STAND_INS_PER_TOKEN) break;
      const refused = await patient(() => verifyStandIn(rpc, wallet, token));
      say(`  ${token.symbol} ${wallet}: ${refused ?? "kept"}`);
      if (refused === null) kept.push(wallet);
    }
    wallets[token.mint] = kept;
  }

  const file: StandInFile = {
    generatedAt: new Date().toISOString().slice(0, 10),
    method:
      "Signers of recent swaps through each reviewed token's reference pool, checked on mainnet: on-curve System wallet with >= 0.05 SOL, canonical ATA initialised, not frozen, no delegate, >= 0.01 token (SOL: >= 0.06 SOL); no frozen ATA for another reviewed mint.",
    wallets,
  };
  if (process.argv.includes("--dry-run")) {
    process.stdout.write(`${JSON.stringify(file, null, 2)}\n`);
    return;
  }
  writeFileSync(OUT, `${JSON.stringify(file, null, 2)}\n`);
  say(`wrote ${OUT.pathname}`);
}

main().catch((error: unknown) => {
  const detail = (error as { detail?: unknown }).detail;
  say(
    error instanceof Error
      ? `${error.name}: ${error.message} ${JSON.stringify(detail ?? {})}`
      : "failed",
  );
  process.exitCode = 1;
});
