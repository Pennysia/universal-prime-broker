/**
 * The live-test gate: `*.live.test.ts` files call `describe.skipIf(!live())`. The one place
 * outside packages/config that reads the environment (design 2.3).
 */
export function live(): boolean {
  return process.env["UPB_LIVE"] === "1";
}

/**
 * A key for a keyed live variant (e.g. the CoinGecko Demo or Analyst path): the key when live
 * tests are on and the variable holds a non-blank value, else null, so the variant skips:
 * `describe.skipIf(liveKey("COINGECKO_API_KEY") === null)`. The value is never logged.
 */
export function liveKey(name: string): string | null {
  if (!live()) return null;
  const value = process.env[name]?.trim();
  return value ? value : null;
}
