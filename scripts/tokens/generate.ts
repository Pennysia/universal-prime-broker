/**
 * Generates packages/core/src/tokens/reviewed.json from the reviewed inputs below.
 * Keyless and read-only: CoinGecko /coins/{id}, GeckoTerminal token pools, and one Solana
 * RPC getMultipleAccounts. Paced for the keyless limits (docs/spikes/2026-12-10.md F2).
 *
 *   pnpm --filter @upb/server-app exec tsx ../../scripts/tokens/generate.ts \
 *     [--rpc https://api.mainnet-beta.solana.com] [--dry-run]
 *
 * The output is committed after review; the live test re-checks it against chain.
 */
import { writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { REVIEWED } from "./inputs";
import {
  type CoinFacts,
  mintFor,
  type PoolFacts,
  parseCoin,
  parseMintAccount,
  parsePools,
  reviewedList,
  reviewToken,
} from "./transform";

const COINGECKO = "https://api.coingecko.com/api/v3";
const GECKOTERMINAL = "https://api.geckoterminal.com/api/v2";
const OUT = new URL("../../packages/core/src/tokens/reviewed.json", import.meta.url);
/** Keyless spacing per host: CoinGecko bursts 429 after ~5 calls; GeckoTerminal on the 6th in 30 s. */
const SPACING_MS = { coingecko: 15_000, geckoterminal: 8_000 };
const BACKOFF_MS = 60_000;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function getJson(url: string, init: RequestInit = {}): Promise<unknown> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
      headers: { accept: "application/json", ...init.headers },
    });
    if (response.status === 429 && attempt === 0) {
      console.warn(`429 from ${new URL(url).host}; waiting ${BACKOFF_MS / 1000} s`);
      await delay(BACKOFF_MS);
      continue;
    }
    if (!response.ok) throw new Error(`${new URL(url).host}: HTTP ${response.status}`);
    return response.json();
  }
  throw new Error(`${new URL(url).host}: still rate limited`);
}

async function main(): Promise<void> {
  const rpc = arg("--rpc") ?? "https://api.mainnet-beta.solana.com";
  const dryRun = process.argv.includes("--dry-run");

  const coins: CoinFacts[] = [];
  const pools: PoolFacts[][] = [];
  for (const [i, input] of REVIEWED.entries()) {
    if (i > 0) await delay(SPACING_MS.coingecko);
    const coin = parseCoin(
      await getJson(
        `${COINGECKO}/coins/${input.coingeckoId}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`,
      ),
    );
    coins.push(coin);
    const mint = mintFor(input, coin);
    await delay(SPACING_MS.geckoterminal);
    pools.push(
      parsePools(await getJson(`${GECKOTERMINAL}/networks/solana/tokens/${mint}/pools?page=1`)),
    );
    console.log(`${input.symbol}: ${mint}`);
  }

  const mints = REVIEWED.map((input, i) => mintFor(input, coins[i] as CoinFacts));
  const answer = await getJson(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getMultipleAccounts",
      params: [mints, { encoding: "base64", commitment: "confirmed" }],
    }),
  });
  const values = (answer as { result?: { value?: unknown[] } }).result?.value;
  if (!Array.isArray(values) || values.length !== mints.length) {
    throw new Error("RPC: unexpected getMultipleAccounts answer");
  }

  const tokens = reviewedList(
    REVIEWED.map((input, i) =>
      reviewToken(input, coins[i] as CoinFacts, parseMintAccount(values[i]), pools[i] ?? []),
    ),
  );
  const text = `${JSON.stringify(tokens, null, 2)}\n`;
  if (dryRun) console.log(text);
  else writeFileSync(OUT, text);
  console.log(`${tokens.length} tokens ${dryRun ? "checked" : `written to ${OUT.pathname}`}`);
}

await main();
