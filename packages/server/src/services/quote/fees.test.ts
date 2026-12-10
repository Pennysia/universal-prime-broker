import { SOL_MINT } from "@upb/core/fees";
import { type Lamports, type MicroLamportsPerCu, type Mint, unixMs } from "@upb/core/model/amount";
import type { FeeLine } from "@upb/core/model/fees";
import { describe, expect, it } from "vitest";
import { PRIORITY_SAMPLE_MAX_AGE_MS, priorityPrice, quoteFees } from "./fees";
import type { RentByProgram } from "./rent";

const NOW = unixMs(Date.UTC(2026, 11, 10, 12));
const USDC = {
  mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" as Mint,
  program: "spl-token" as const,
};
const PUMP = {
  mint: "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv" as Mint,
  program: "token-2022" as const,
};
const SOL = { mint: SOL_MINT, program: "spl-token" as const };
const RENT: RentByProgram = {
  "spl-token": 2_039_280n as Lamports,
  "token-2022": 2_074_080n as Lamports,
};
const TIP_TO = "4ACfpUFoaSD9bfPdeu6DBt89gB6ENTeHBXCAi87NhDEE";

const sol = (lamports: bigint) => ({ mint: SOL_MINT, raw: lamports });
const line = (
  kind: FeeLine["kind"],
  lamports: bigint,
  basis: FeeLine["basis"],
  recoverable = false,
  to: string | null = null,
) => ({ kind, amount: sol(lamports), basis, payer: "wallet", recoverable, to });

const sample = (price: bigint, ageMs: number) => ({
  microLamportsPerCu: price as MicroLamportsPerCu,
  at: unixMs(NOW - ageMs),
});

describe("quoteFees", () => {
  it("SOL → USDC with Sender, no sample: base, floor priority, tip, SPL rent", () => {
    expect(quoteFees({ buy: USDC, senderOn: true, sample: null, rent: RENT, now: NOW })).toEqual([
      line("base", 5_000n, "exact"),
      line("priority", 600n, "estimated"), // 600,000 CU × 1,000 µL / 10^6
      line("tip", 5_000n, "estimated", false, TIP_TO),
      line("account_rent", 2_039_280n, "estimated", true),
    ]);
  });

  it("buying a Token-2022 mint takes its program's rent", () => {
    const lines = quoteFees({ buy: PUMP, senderOn: true, sample: null, rent: RENT, now: NOW });
    expect(lines.at(-1)).toEqual(line("account_rent", 2_074_080n, "estimated", true));
  });

  it("buying SOL opens no lasting account; Sender off adds no tip", () => {
    expect(quoteFees({ buy: SOL, senderOn: false, sample: null, rent: RENT, now: NOW })).toEqual([
      line("base", 5_000n, "exact"),
      line("priority", 600n, "estimated"),
    ]);
  });

  it("omits the rent line while the rent is unread", () => {
    const lines = quoteFees({
      buy: USDC,
      senderOn: false,
      sample: null,
      rent: { "spl-token": null, "token-2022": null },
      now: NOW,
    });
    expect(lines.map((l) => l.kind)).toEqual(["base", "priority"]);
  });

  it("prices priority from a fresh sample and caps it at 0.001 SOL", () => {
    const at = (price: bigint) =>
      quoteFees({ buy: SOL, senderOn: false, sample: sample(price, 0), rent: RENT, now: NOW })[1];
    expect(at(50_000n)).toEqual(line("priority", 30_000n, "estimated"));
    expect(at(1_234n)).toEqual(line("priority", 741n, "estimated")); // ⌈740.4⌉
    expect(at(10_000_000n)).toEqual(line("priority", 1_000_000n, "estimated"));
  });
});

describe("priorityPrice", () => {
  const cases: [string, ReturnType<typeof sample> | null, bigint][] = [
    ["no sample", null, 1_000n],
    ["fresh", sample(7_000n, 0), 7_000n],
    ["at the limit", sample(7_000n, PRIORITY_SAMPLE_MAX_AGE_MS), 7_000n],
    ["too old", sample(7_000n, PRIORITY_SAMPLE_MAX_AGE_MS + 1), 1_000n],
    ["from the future", sample(7_000n, -1), 1_000n],
    ["below the floor", sample(10n, 0), 1_000n],
  ];

  it.each(cases)("%s", (_name, s, price) => {
    expect(priorityPrice(s, NOW)).toBe(price);
  });
});
