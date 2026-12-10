import { readFileSync } from "node:fs";

/**
 * Fixture names state their provenance (design 7.1):
 * - `*.constructed.json`: hand-made or altered from a capture;
 * - `*.docs.json`: copied from vendor docs;
 * - `*.capture-YYYY-MM-DD.json`: a real response, never for CoinGecko or GeckoTerminal data.
 */
const PROVENANCE = /\.(constructed|docs|capture-\d{4}-\d{2}-\d{2})\.json$/;
const NO_CAPTURE = /^(coingecko|geckoterminal|gt|cg)[-_.]/i;

export function checkFixtureName(name: string): void {
  if (name.includes("/") || name.includes("\\")) throw new Error(`fixture ${name}: no paths`);
  const match = PROVENANCE.exec(name);
  if (match === null) {
    throw new Error(
      `fixture ${name}: name must end .constructed.json, .docs.json or .capture-<date>.json`,
    );
  }
  if (match[1]?.startsWith("capture") && NO_CAPTURE.test(name)) {
    throw new Error(`fixture ${name}: CoinGecko data is never captured; use .constructed.json`);
  }
}

/** Reads `<dir>/<name>` (dir as a file URL, e.g. new URL("./fixtures/", import.meta.url)). */
export function loadFixture(dir: URL, name: string): unknown {
  checkFixtureName(name);
  return JSON.parse(readFileSync(new URL(name, dir), "utf8"));
}
