import { FILL_ROW_EXAMPLE } from "@upb/core/contract/examples/report";
import { type Mint, priceE18, type Raw, unixMs } from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";
import type { FillRow } from "@upb/core/model/report";
import { describe, expect, it } from "vitest";
import { keyedFees, ladder } from "../../lib/report/ladder";
import { decodeRow, guardedRow, unpricedRow } from "../../lib/report/testing";
import { structure } from "../../lib/ui/testing";
import { FillDrawer } from "./FillDrawer";

const upb = decodeRow(FILL_ROW_EXAMPLE);
const external = unpricedRow(upb, base58Encode(new Uint8Array(64).fill(2)), "no_pool");
const POOL = "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj";

const item = (label: string, value: string) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;

describe("ladder", () => {
  it("is the full gross ladder for a upb row and market → landed for an external row", () => {
    expect(ladder(upb).map((s) => [s.label, s.raw])).toEqual([
      ["Quoted", 149_880_000n],
      ["Minimum", 149_130_600n],
      ["Simulated", 149_875_000n],
      ["Market before fill", 150_000_000n],
      ["Landed", 149_870_000n],
    ]);
    expect(ladder(external).map((s) => [s.label, s.raw])).toEqual([
      ["Market before fill", null],
      ["Landed", 149_870_000n],
    ]);
  });

  it("keys repeated fee lines apart", () => {
    const fee = upb.fees[0];
    if (fee === undefined) throw new Error("the example has a fee");
    const keys = keyedFees([fee, fee]).map((k) => k.key);
    expect(new Set(keys).size).toBe(2);
  });
});

describe("FillDrawer, a fill made through us", () => {
  const html = structure(<FillDrawer row={upb} onClose={() => {}} />);

  it("shows the pair, the via badge, the time, the venue and the transaction link", () => {
    expect(html).toContain("<h2>SOL → USDC</h2><span>UPB</span>");
    expect(html).toContain(`href="https://solscan.io/tx/${upb.signature}"`);
    expect(html).toContain(">Transaction</a>");
  });

  it("renders as a modal dialog with a dismissible backdrop", () => {
    expect(html).toContain(
      '<button type="button" aria-label="Close fill details" tabindex="-1"></button>',
    );
    expect(html).toContain('<div role="dialog" aria-modal="true" aria-label="Fill">');
  });

  it("shows the gross ladder in buy-token units", () => {
    expect(html).toContain(
      item("Quoted", '<data value="149880000">149.88<span>USDC</span></data>'),
    );
    expect(html).toContain(
      item("Minimum", '<data value="149130600">149.1306<span>USDC</span></data>'),
    );
    expect(html).toContain(
      item("Market before fill", '<data value="150000000">150<span>USDC</span></data>'),
    );
    expect(html).toContain(
      item("Landed", '<data value="149870000">149.87<span>USDC</span></data>'),
    );
  });

  it("shows fees apart, then the net", () => {
    expect(html).toContain(item("Network fee", '<data value="5000">0.0₅5<span>SOL</span></data>'));
    expect(html).toContain(
      item("Fees in USD", '<span title="A fee could not be valued in dollars">—</span>'),
    );
    expect(html).toContain(
      item("Net", '<data value="149869250">149.86925<span>USDC</span></data>'),
    );
  });

  it("shows the reference: method, pool link, age bound, band, source note, attribution", () => {
    expect(html).toContain(item("Method", "Pair candle, 1 m"));
    expect(html).toContain(`href="https://www.geckoterminal.com/solana/pools/${POOL}"`);
    expect(html).toContain(">8sLb…Lwxj</a>");
    expect(html).toContain(">≤ 64 s</span>");
    expect(html).toContain(">± 15.0 bps</data>");
    expect(html).toContain("<li>GeckoTerminal · GT pool OHLCV minute</li>");
    expect(html).toContain(">Source: GeckoTerminal</a>");
  });
});

describe("FillDrawer, a fill found on chain", () => {
  const html = structure(<FillDrawer row={external} onClose={() => {}} />);

  it("has no quote stages, and an unknown market with its reason", () => {
    expect(html).toContain("<span>External</span>");
    expect(html).not.toContain("Quoted");
    expect(html).not.toContain("Minimum");
    expect(html).toContain(
      item("Market before fill", '<span title="No GeckoTerminal pool for this pair">—</span>'),
    );
    expect(html).toContain('<p title="No GeckoTerminal pool for this pair">No pool</p>');
    expect(html).not.toContain("Source: GeckoTerminal");
  });

  it("marks recoverable and other-paid fees, and an unknown mint's decimals", () => {
    const other = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    const odd = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" as Mint;
    const row: FillRow = {
      ...external,
      fees: [
        {
          kind: "account_rent",
          amount: {
            mint: "So11111111111111111111111111111111111111112" as Mint,
            raw: 2_039_280n as Raw,
          },
          basis: "exact",
          payer: "wallet",
          recoverable: true,
          to: null,
        },
        {
          kind: "third_party",
          amount: { mint: odd, raw: 7n as Raw },
          basis: "exact",
          payer: "other",
          recoverable: false,
          to: other,
        },
      ],
    };
    const h = structure(<FillDrawer row={row} onClose={() => {}} />);
    expect(h).toContain("<dt>Account rent<span> recoverable</span></dt>");
    expect(h).toContain("<dt>Third-party fee<span> paid by another account</span></dt>");
    expect(h).toContain('<span title="Unknown decimals for this mint">—</span>');
  });
});

describe("FillDrawer, a fill a reference guard left unpriced (decision 0006)", () => {
  it.each([
    ["volatile", "Market moved too much", "The market moved more than 10.00 % around this fill"],
    ["dust", "Too small to score", "Worth under $1.00 at the market price"],
    [
      "not_comparable",
      "Not a plain swap",
      "More than 10 × band and 25.00 % from the market: not a plain swap",
    ],
  ] as const)("%s: the status, the reference and its band, no figure", (reason, label, title) => {
    const row = guardedRow(upb, base58Encode(new Uint8Array(64).fill(5)), reason);
    const h = structure(<FillDrawer row={row} onClose={() => {}} />);
    expect(h).toContain(item("Status", `<span title="${title}">${label}</span>`));
    expect(h).toContain(item("Method", "Pair candle, 1 m"));
    expect(h).toContain(">± 15.0 bps</data>");
    expect(h).toContain(item("Market before fill", `<span title="${title}">—</span>`));
    expect(h).toContain(item("vs market", `<span title="${title}">—</span>`));
    expect(h).toContain(item("Cost", `<span title="${title}">—</span>`));
  });

  it("a priced row has no status line", () => {
    expect(structure(<FillDrawer row={upb} onClose={() => {}} />)).not.toContain("<dt>Status</dt>");
  });
});

describe("FillDrawer, the dollar price behind Cost and Fees in USD", () => {
  const USDC = upb.buy.mint;
  const withUsd = (endpoint: string, observedAt: number | null): FillRow => {
    const ref = upb.reference;
    if (ref === null) throw new Error("the example has a reference");
    return {
      ...upb,
      reference: {
        ...ref,
        buyUsd: {
          value: { value: priceE18(999_800_000_000_000_000n), base: USDC, quote: "usd" },
          source: { id: "geckoterminal", endpoint },
          observedAt: observedAt === null ? null : unixMs(observedAt),
          fetchedAt: unixMs(upb.blockTime + 600_000),
        },
      },
    };
  };

  it("shows the bought token's own USD candle: value, source and age", () => {
    const h = structure(
      <FillDrawer
        row={withUsd("GT pool OHLCV minute", upb.blockTime - 64_000)}
        onClose={() => {}}
      />,
    );
    expect(h).toContain(
      item(
        "USD price",
        '<span><span title="GeckoTerminal · GT pool OHLCV minute">$0.9998 per USDC</span></span>',
      ),
    );
    expect(h).toContain(item("USD source", "GeckoTerminal · GT pool OHLCV minute"));
    expect(h).toContain(
      item(
        "USD age",
        '<span title="Fill time minus the start of the oldest candle used">≤ 64 s</span>',
      ),
    );
    expect(h).not.toContain("Derived");
  });

  it("marks a value derived from the sold token", () => {
    const endpoint = "GT pool OHLCV minute, derived from the sold token";
    const h = structure(
      <FillDrawer row={withUsd(endpoint, upb.blockTime - 120_000)} onClose={() => {}} />,
    );
    expect(h).toContain(
      '<span title="Sold token&#x27;s USD price divided by the reference price">Derived</span>',
    );
    expect(h).toContain(item("USD source", `GeckoTerminal · ${endpoint}`));
    expect(h).toContain(">≤ 2 min</span>");
  });

  it("says when there is none, and an unknown age, never 0", () => {
    const none = structure(<FillDrawer row={upb} onClose={() => {}} />);
    expect(none).toContain(
      item("USD price", '<span title="No dollar price for the bought token">—</span>'),
    );
    expect(none).not.toContain("USD source");
    const ageless = structure(
      <FillDrawer row={withUsd("GT pool OHLCV minute", null)} onClose={() => {}} />,
    );
    expect(ageless).toContain(
      item("USD age", '<span title="No time for the dollar price">—</span>'),
    );
  });

  it("shows Pool share % and links oversized fills (>=10%) to /t/[symbol], never 0% when missing", () => {
    const missing = structure(
      <FillDrawer row={{ ...upb, poolVolumeSharePct: null }} onClose={() => {}} />,
    );
    expect(missing).toContain(
      item("Pool share", '<span title="No pool candle volume available">—</span>'),
    );
    expect(missing).not.toContain("0%");

    const normal = structure(
      <FillDrawer row={{ ...upb, poolVolumeSharePct: 4.2 }} onClose={() => {}} />,
    );
    expect(normal).toContain('<data value="4.2">4.2%</data>');
    expect(normal).not.toContain("Oversized");
    expect(normal).not.toContain('href="/t/SOL"');

    const oversized = structure(
      <FillDrawer row={{ ...upb, poolVolumeSharePct: 18.6 }} onClose={() => {}} />,
    );
    expect(oversized).toContain('<data value="18.6">18.6%</data>');
    expect(oversized).toContain("Oversized");
    expect(oversized).toContain('href="/t/SOL"');
    expect(oversized).toContain("SOL depth ladder →");
    expect(oversized).not.toMatch(/ style\s*=/);
  });
});
