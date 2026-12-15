import { mint, unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { CgCall, CgCallResult } from "../call";
import {
  COIN_LIST_TTL_MS,
  createSolanaEcosystemLoader,
  createSolanaPlatformIndexLoader,
  ECOSYSTEM_TTL_MS,
  parseSolanaEcosystem,
  parseSolanaPlatformIndex,
} from "./solana-universe";

const NOW = unixMs(1_797_000_000_000);
const JUP_MINT = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const BONK_MINT = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");

describe("coingecko solana-universe endpoints", () => {
  it("extracts strictly valid base58 Solana mints from /coins/list?include_platform=true", () => {
    const idx = parseSolanaPlatformIndex(
      [
        {
          id: "jupiter-exchange-solana",
          symbol: "jup",
          name: "Jupiter",
          platforms: { solana: JUP_MINT },
        },
        {
          id: "bad-sol",
          symbol: "bad",
          name: "Bad",
          platforms: { solana: "not-a-solana-address" },
        },
        { id: "eth-only", symbol: "eth", name: "Eth", platforms: { ethereum: "0x1234" } },
      ],
      NOW,
    );
    expect(idx?.byCoinId.get("jupiter-exchange-solana")).toBe(JUP_MINT);
    expect(idx?.byMint.get(JUP_MINT)).toEqual({
      id: "jupiter-exchange-solana",
      symbol: "JUP",
      name: "Jupiter",
    });
    expect(idx?.byCoinId.size).toBe(1);
  });

  it("parses top 200 solana-ecosystem coins with sparklines and CSP logos", () => {
    const eco = parseSolanaEcosystem([
      {
        id: "bonk",
        symbol: "bonk",
        name: "Bonk",
        image: "https://coin-images.coingecko.com/coins/images/28600/large/bonk.jpg",
        current_price: 0.000018,
        price_change_percentage_1h_in_currency: 0.5,
        price_change_percentage_24h_in_currency: 6.2,
        price_change_percentage_7d_in_currency: -3.1,
        market_cap: 1_400_000_000,
        market_cap_rank: 52,
        total_volume: 150_000_000,
        high_24h: 0.000019,
        low_24h: 0.000017,
        sparkline_in_7d: { price: [0.000017, 0.000018] },
        last_updated: "2026-12-11T20:00:00Z",
      },
    ]);
    expect(eco).toHaveLength(1);
    expect(eco?.[0]).toMatchObject({
      id: "bonk",
      symbol: "BONK",
      marketCapRank: 52,
      change24hPct: 6.2,
      sparkline7d: [0.000017, 0.000018],
    });
  });

  it("caches platform index (6h) and ecosystem list (10m) with single-flight", async () => {
    const clock = fixedClock(NOW);
    let listCalls = 0;
    let ecoCalls = 0;
    const call: CgCall = async (req): Promise<CgCallResult> => {
      if (req.path === "/coins/list") {
        listCalls += 1;
        return {
          ok: true,
          fetchedAt: clock.now(),
          json: [{ id: "bonk", symbol: "bonk", name: "Bonk", platforms: { solana: BONK_MINT } }],
        };
      }
      ecoCalls += 1;
      return {
        ok: true,
        fetchedAt: clock.now(),
        json: [{ id: "bonk", symbol: "bonk", name: "Bonk", current_price: 0.000018 }],
      };
    };

    const loadIndex = createSolanaPlatformIndexLoader(call, clock);
    const loadEco = createSolanaEcosystemLoader(call, clock);

    await Promise.all([loadIndex("interactive"), loadIndex("interactive")]);
    await Promise.all([loadEco("interactive"), loadEco("interactive")]);
    expect(listCalls).toBe(1);
    expect(ecoCalls).toBe(1);

    clock.advance(ECOSYSTEM_TTL_MS - 1);
    await loadEco("interactive");
    expect(ecoCalls).toBe(1);

    expect(COIN_LIST_TTL_MS).toBeLessThanOrEqual(24 * 60 * 60_000);
    expect(ECOSYSTEM_TTL_MS).toBeLessThanOrEqual(24 * 60 * 60_000);
  });

  it("fetches page 2 when page 1 is full (250 coins) and deduplicates by coin id", async () => {
    const clock = fixedClock(NOW);
    const pagesRequested: string[] = [];
    const call: CgCall = async (req): Promise<CgCallResult> => {
      const page = req.query?.["page"] ?? "1";
      pagesRequested.push(page);
      if (page === "1") {
        const page1 = Array.from({ length: 250 }, (_, i) => ({
          id: `coin-${i}`,
          symbol: `c${i}`,
          name: `Coin ${i}`,
          current_price: 1 + i * 0.01,
        }));
        return { ok: true, fetchedAt: clock.now(), json: page1 };
      }
      return {
        ok: true,
        fetchedAt: clock.now(),
        json: [
          { id: "coin-0", symbol: "c0", name: "Coin 0 Duplicate", current_price: 1 },
          { id: "coin-250", symbol: "c250", name: "Coin 250", current_price: 3.5 },
          { id: "coin-251", symbol: "c251", name: "Coin 251", current_price: 4.2 },
        ],
      };
    };

    const loadEco = createSolanaEcosystemLoader(call, clock);
    const res = await loadEco("interactive");
    expect(pagesRequested).toEqual(["1", "2"]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toHaveLength(252);
      expect(res.value[250]?.id).toBe("coin-250");
      expect(res.value[251]?.id).toBe("coin-251");
    }
  });
});
