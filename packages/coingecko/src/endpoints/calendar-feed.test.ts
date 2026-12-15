import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { CgCall } from "../call";
import {
  createCoinNewsLoader,
  createMarketNewsFeedLoader,
  createNewCoinsListLoader,
  parseNewCoinsList,
  parseNewsBatch,
} from "./calendar-feed";

describe("CoinGecko calendar-feed loaders", () => {
  it("parses news batches, validates https/CDN URLs, and parses new coins list with activated_at", () => {
    const articles = parseNewsBatch({
      data: [
        {
          title: "Solana Firedancer milestone",
          url: "https://example.com/solana-firedancer",
          image: "https://assets.coingecko.com/articles/images/1/large/pic.png",
          source_name: "CoinDesk",
          author: "Alice",
          posted_at: "2026-12-15T12:00:00Z",
          related_coin_ids: ["solana", "jito-governance-token"],
        },
        {
          title: "Blocked javascript link",
          url: "javascript:alert(1)",
          posted_at: "2026-12-15T11:00:00Z",
        },
        {
          title: "Untrusted image host stripped",
          url: "https://example.com/ok",
          image: "https://evil.example/img.png",
          source_name: "Blockworks",
          posted_at: "2026-12-15T10:00:00Z",
          related_coin_ids: [],
        },
      ],
    });
    expect(articles).toHaveLength(2);
    expect(articles?.[0]).toMatchObject({
      title: "Solana Firedancer milestone",
      imageUrl: "https://assets.coingecko.com/articles/images/1/large/pic.png",
      sourceName: "CoinDesk",
      relatedCoinIds: ["solana", "jito-governance-token"],
    });
    expect(articles?.[1]?.imageUrl).toBeNull();

    const listings = parseNewCoinsList([
      { id: "new-sol", symbol: "nsol", name: "New Sol", activated_at: 1_797_300_000 },
      { id: "bad-ts", symbol: "bad", name: "Bad", activated_at: 0 },
    ]);
    expect(listings).toEqual([
      {
        id: "new-sol",
        symbol: "NSOL",
        name: "New Sol",
        activatedAt: unixMs(1_797_300_000_000),
      },
    ]);
  });

  it("caches per-coin news, rejects invalid coin ids, and deduplicates market news pages", async () => {
    const clock = fixedClock(unixMs(1_797_342_000_000));
    const calls: string[] = [];
    const call: CgCall = async (req) => {
      calls.push(`${req.path}?${new URLSearchParams(req.query).toString()}`);
      if (req.path === "/coins/list/new") {
        return {
          ok: true,
          fetchedAt: clock.now(),
          json: [{ id: "tok-a", symbol: "toka", name: "Token A", activated_at: 1_797_300_000 }],
        };
      }
      const page = req.query["page"] ?? "1";
      return {
        ok: true,
        fetchedAt: clock.now(),
        json: {
          data: [
            {
              title: `Headline ${page}`,
              url: page === "2" ? "https://example.com/dup" : "https://example.com/dup",
              source_name: "Decrypt",
              posted_at: "2026-12-15T12:00:00Z",
              related_coin_ids: ["solana"],
            },
            {
              title: `Unique ${page}`,
              url: `https://example.com/u-${page}`,
              source_name: "The Block",
              posted_at: "2026-12-14T09:00:00Z",
              related_coin_ids: ["bitcoin"],
            },
          ],
        },
      };
    };

    const coinNews = createCoinNewsLoader(call, clock);
    expect(await coinNews("bad id!", "interactive")).toEqual({
      ok: false,
      reason: "not_found",
      retryAt: null,
    });
    const r1 = await coinNews("solana", "interactive");
    const r2 = await coinNews("solana", "interactive");
    expect(r1.ok && r2.ok).toBe(true);
    expect(calls.filter((c) => c.includes("coin_id=solana"))).toHaveLength(1);

    const marketFeed = createMarketNewsFeedLoader(call, clock);
    const mf = await marketFeed("interactive");
    expect(mf.ok).toBe(true);
    if (mf.ok) {
      expect(mf.value).toHaveLength(3); // 1 deduped + 2 unique
    }

    const newCoins = createNewCoinsListLoader(call, clock);
    const nc = await newCoins("interactive");
    expect(nc.ok && nc.value[0]?.symbol).toBe("TOKA");
  });
});
