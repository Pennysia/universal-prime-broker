import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const WEB = join(import.meta.dirname, "..");
const SKIP = new Set(["node_modules", ".next"]);

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return cssFiles(path);
    return name.endsWith(".css") ? [path] : [];
  });
}

const tokens = readFileSync(join(WEB, "styles/tokens.css"), "utf8");
const defined = new Set([
  ...Array.from(tokens.matchAll(/^\s*(--[\w-]+)\s*:/gm), (m) => m[1]),
  "--font-geist-sans",
  "--font-geist-mono",
]);

describe("design tokens", () => {
  it("define neutral surfaces, primary actions, meaning tones, and both light and dark schemes", () => {
    for (const name of [
      "--bg",
      "--surface",
      "--well",
      "--border",
      "--text",
      "--text-muted",
      "--primary",
      "--on-primary",
      "--accent",
      "--chart-price",
      "--chart-volume",
    ]) {
      expect(defined.has(name), name).toBe(true);
    }
    expect(tokens).toContain("color-scheme: light dark");
    expect(tokens).toContain("color-scheme: dark");
    expect(tokens).toContain(':root[data-theme="dark"]');
    expect(tokens).toContain(':root[data-theme="light"]');
    // Standardized CoinMarketCap green/red and golden-amber bookmark tokens across both light and dark modes.
    expect((tokens.match(/--positive:\s*#16c784;/g) ?? []).length).toBe(3);
    expect((tokens.match(/--negative:\s*#ea3943;/g) ?? []).length).toBe(3);
    expect((tokens.match(/--bookmark:\s*#f59e0b;/g) ?? []).length).toBe(3);
  });

  it("every var() in the web's CSS is a defined token", () => {
    const missing: string[] = [];
    for (const file of cssFiles(WEB)) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/var\((--[\w-]+)/g)) {
        if (!defined.has(m[1])) missing.push(`${relative(WEB, file)}: ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("tabular numerals apply to tables and figures", () => {
    const globals = readFileSync(join(WEB, "app/globals.css"), "utf8");
    expect(globals).toMatch(/table,[\s\S]*font-variant-numeric: tabular-nums/);
  });

  it("locks root html scroll via CSS when a modal dialog is open without breaking sticky header", () => {
    const globals = readFileSync(join(WEB, "app/globals.css"), "utf8");
    expect(globals).toMatch(
      /html:has\(\[role="dialog"\]\[aria-modal="true"\]\)[\s\S]*overflow: hidden/,
    );
    expect(globals).not.toMatch(
      /body:has\(\[role="dialog"\]\[aria-modal="true"\]\)[\s\S]*overflow: hidden/,
    );
    expect(globals).toContain("scrollbar-gutter: stable");
  });

  it("defines unified open and close animations for all dropdown modals across viewports", () => {
    const globals = readFileSync(join(WEB, "app/globals.css"), "utf8");
    for (const token of [
      "@keyframes upbDropdownIn",
      "@keyframes upbDropdownOut",
      "@keyframes upbDropdownUpIn",
      "@keyframes upbDropdownUpOut",
      '[data-dropdown="down"][data-state="open"]',
      '[data-dropdown="down"][data-state="closing"]',
      '[data-dropdown="up"][data-state="open"]',
      '[data-dropdown="up"][data-state="closing"]',
      '[data-dropdown-mobile="down"][data-state="open"]',
      '[data-dropdown-mobile="down"][data-state="closing"]',
    ]) {
      expect(globals).toContain(token);
    }
  });
});
