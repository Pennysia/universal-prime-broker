import { readFileSync } from "node:fs";
import { address, getAddressEncoder } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import {
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from "@upb/solana/constants";
import { describe, expect, it } from "vitest";
import { type TakerAccounts, takerAccounts } from "../accounts";
import { parseZeroxIx, parseZeroxResponse, parseZeroxText } from "./parse";
import { ZEROX_SETTLER_PROGRAM } from "./program";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const OTHER_SIGNER = address("EPLJ3CRxz887UcMPwJL9GSnYPmg42TZSBVvAJ2tzqd44");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

const encoder = getAddressEncoder();
const keyBytes = (key: string) => [...encoder.encode(address(key))];

function readFixtureText(name: string): string {
  return readFileSync(new URL(name, FIXTURES), "utf8");
}

type RawIx = {
  program_id: number[];
  accounts: { pubkey: number[]; is_signer: boolean; is_writable: boolean }[];
  data: number[];
};

type FixtureObj = Record<string, unknown> & {
  instructions: RawIx[];
};

const fixtureObj = () =>
  JSON.parse(readFixtureText("swap-instructions-sol-usdc.constructed.json")) as FixtureObj;

async function accounts(): Promise<TakerAccounts> {
  const found = await takerAccounts(TAKER, SOL, USDC);
  if (found === null) throw new Error("reviewed mints");
  return found;
}

describe("parseZeroxText & parseZeroxResponse", () => {
  it("parses the constructed fixture, drops setup/foreign ATA create/cleanup, and keeps one Settler swap", async () => {
    const mine = await accounts();
    const text = readFixtureText("swap-instructions-sol-usdc.constructed.json");
    const parsed = parseZeroxText(text, request, mine);
    if (!parsed.ok) throw new Error(parsed.reason);
    const { build } = parsed;
    expect(build.out).toBe(14_850_000n);
    expect(build.providerMin).toBe(14_775_750n);
    expect(build.zid).toBe("9d3f3322c8744de01e23dc68");
    expect(build.lookupTables).toEqual([address("8BNMiq1CM4g3zZbhbWQHn27631FPAJLGMF2c52y3Vs5i")]);
    expect(build.route).toEqual([
      { venue: "Orca Whirlpools", inMint: SOL, outMint: USDC, shareBps: 10_000 },
    ]);
    expect(build.routeHash).toMatch(/^[0-9a-f]{16}$/);
    expect(build.swap.programAddress).toBe(ZEROX_SETTLER_PROGRAM);
    // Foreign ATA create (index 0) and cleanup (index 2) were discarded: only Settler remains.
    expect(build.swap.accounts.some((a) => a.address === OTHER_SIGNER)).toBe(false);
    expect(build.swap.accounts[0]).toEqual({ address: mine.source, role: "w" });
    expect(build.swap.accounts[1]).toEqual({ address: mine.destination, role: "w" });
    const signers = build.swap.accounts.filter((a) => a.role.endsWith("s"));
    expect(signers.map((a) => a.address)).toEqual([mine.taker]);
  });

  it("reads u64 amounts above 2^53 - 1 as exact bigint from JSON source text", async () => {
    const mine = await accounts();
    const text = readFixtureText("swap-instructions-large-amount.constructed.json");
    const parsed = parseZeroxText(text, request, mine);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.build.out).toBe(9_007_199_254_740_993n);
    expect(parsed.build.providerMin).toBe(8_962_163_258_467_289n);
  });

  it("fails closed when an amount above 2^53 - 1 is parsed without JSON source access", async () => {
    const mine = await accounts();
    const text = readFixtureText("swap-instructions-large-amount.constructed.json");
    const parsed = parseZeroxText(text, request, mine, { source: false });
    expect(parsed).toEqual({ ok: false, status: "invalid_response", reason: "amount_unsafe" });
  });

  it("accepts a 0x-prefixed 12-byte hex zid matching live 0x Solana responses", async () => {
    const mine = await accounts();
    const obj = { ...fixtureObj(), zid: "0x9d3f3322c8744de01e23dc68" };
    const parsed = parseZeroxResponse(obj, request, mine);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.build.out).toBe(14_850_000n);
  });

  it("reports zero output as no_route", async () => {
    const mine = await accounts();
    const obj = { ...fixtureObj(), amount_out: 0, min_amount_out: 0 };
    expect(parseZeroxResponse(obj, request, mine)).toEqual({
      ok: false,
      status: "no_route",
      reason: "zero_out",
    });
  });

  const refusals: [string, (obj: FixtureObj) => FixtureObj, string][] = [
    ["a sponsor field", (o) => ({ ...o, sponsor: OTHER_SIGNER }), "unexpected_sponsor"],
    ["a swap_fee_ppm field", (o) => ({ ...o, swap_fee_ppm: "1000" }), "unexpected_fee"],
    ["a platform_fee field", (o) => ({ ...o, platform_fee: 10 }), "unexpected_fee"],
    [
      "a trade_surplus_recipient field",
      (o) => ({ ...o, trade_surplus_recipient: OTHER_SIGNER }),
      "unexpected_fee",
    ],
    ["a missing zid", (o) => ({ ...o, zid: "" }), "zid"],
    ["a non-12-byte hex zid", (o) => ({ ...o, zid: "not-a-12-byte-hex-zid!!!" }), "zid"],
    ["a string amount_out", (o) => ({ ...o, amount_out: "14850000" }), "amounts"],
    ["a float amount_out", (o) => ({ ...o, amount_out: 14850000.5 }), "amounts"],
    [
      "min_amount_out above amount_out",
      (o) => ({ ...o, min_amount_out: 14850001 }),
      "min_above_out",
    ],
    ["zero min_amount_out", (o) => ({ ...o, min_amount_out: 0 }), "min_above_out"],
    [
      "zero Settler instructions",
      (o) => ({ ...o, instructions: [o.instructions[0] as RawIx] }),
      "swap_instruction_count",
    ],
    [
      "two Settler instructions",
      (o) => ({
        ...o,
        instructions: [o.instructions[1] as RawIx, o.instructions[1] as RawIx],
      }),
      "swap_instruction_count",
    ],
    [
      "a non-swap Settler discriminator",
      (o) => {
        const swap = o.instructions[1] as RawIx;
        swap.data[0] = 0x01;
        return o;
      },
      "swap_discriminator",
    ],
    [
      "a truncated Settler data payload (< 29 bytes)",
      (o) => {
        const swap = o.instructions[1] as RawIx;
        swap.data = swap.data.slice(0, 28);
        return o;
      },
      "swap_data_length",
    ],
    [
      "a Settler header zid mismatching the JSON zid",
      (o) => {
        const swap = o.instructions[1] as RawIx;
        swap.data[1] = (swap.data[1] ?? 0) ^ 0xff;
        return o;
      },
      "swap_zid",
    ],
    [
      "a Settler header amount_in mismatching request.amount",
      (o) => {
        const swap = o.instructions[1] as RawIx;
        swap.data[13] = (swap.data[13] ?? 0) + 1;
        return o;
      },
      "swap_amount",
    ],
    [
      "a Settler header min_amount_out looser than JSON min_amount_out",
      (o) => {
        const swap = o.instructions[1] as RawIx;
        swap.data.splice(21, 8, 1, 0, 0, 0, 0, 0, 0, 0);
        return o;
      },
      "swap_minimum",
    ],
    [
      "a foreign signer in the Settler swap",
      (o) => {
        const swap = o.instructions[1] as RawIx;
        swap.accounts.push({ pubkey: keyBytes(OTHER_SIGNER), is_signer: true, is_writable: false });
        return o;
      },
      "foreign_signer",
    ],
    [
      "a foreign signer in a setup instruction",
      (o) => {
        const setup = o.instructions[0] as RawIx;
        setup.accounts.push({
          pubkey: keyBytes(OTHER_SIGNER),
          is_signer: true,
          is_writable: false,
        });
        return o;
      },
      "foreign_signer",
    ],
    [
      "a Settler swap where the taker does not sign",
      (o) => {
        const swap = o.instructions[1] as RawIx;
        for (const a of swap.accounts) a.is_signer = false;
        return o;
      },
      "swap_signer",
    ],
    [
      "a Settler swap missing the taker's writable source ATA",
      (o) => {
        const swap = o.instructions[1] as RawIx;
        if (swap.accounts[0]) swap.accounts[0].is_writable = false;
        return o;
      },
      "swap_source",
    ],
    [
      "a native-SOL-mode Settler swap putting taker at accounts[0] with wSOL ATA later",
      (o) => {
        const swap = o.instructions[1] as RawIx;
        const wsol = swap.accounts[0];
        if (!wsol) return o;
        swap.accounts[0] = { pubkey: keyBytes(TAKER), is_signer: true, is_writable: true };
        swap.accounts.push({ ...wsol });
        return o;
      },
      "swap_source",
    ],
    [
      "a Settler swap missing the taker's writable destination ATA",
      (o) => {
        const swap = o.instructions[1] as RawIx;
        if (swap.accounts[1]) swap.accounts[1].pubkey = keyBytes(OTHER_SIGNER);
        return o;
      },
      "swap_destination",
    ],
    [
      "a Settler swap putting another account at accounts[1] with destination ATA appended later",
      (o) => {
        const swap = o.instructions[1] as RawIx;
        const dest = swap.accounts[1];
        if (!dest) return o;
        swap.accounts[1] = { pubkey: keyBytes(OTHER_SIGNER), is_signer: false, is_writable: true };
        swap.accounts.push({ ...dest });
        return o;
      },
      "swap_destination",
    ],
    [
      "a malformed instruction byte (> 255)",
      (o) => {
        const swap = o.instructions[1] as RawIx;
        swap.data.push(256);
        return o;
      },
      "instruction_malformed",
    ],
    [
      "a SystemProgram.Transfer wrap instruction outside Settler",
      (o) => {
        o.instructions.unshift({
          program_id: keyBytes(SYSTEM_PROGRAM),
          accounts: [{ pubkey: keyBytes(TAKER), is_signer: true, is_writable: true }],
          data: [2, 0, 0, 0, 0, 225, 245, 5, 0, 0, 0, 0],
        });
        return o;
      },
      "unexpected_instruction",
    ],
    [
      "a second DEX swap instruction outside Settler",
      (o) => {
        o.instructions.push({
          program_id: keyBytes("whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc"),
          accounts: [],
          data: [0xf8, 0xc6, 0x9e, 0x91],
        });
        return o;
      },
      "unexpected_instruction",
    ],
    [
      "an SPL Token Transfer instruction outside Settler",
      (o) => {
        o.instructions.push({
          program_id: keyBytes(TOKEN_PROGRAM),
          accounts: [],
          data: [3, 1, 0, 0, 0, 0, 0, 0, 0],
        });
        return o;
      },
      "unexpected_instruction",
    ],
    [
      "an invalid lookup table address",
      (o) => ({ ...o, address_lookup_tables: ["not-a-pubkey"] }),
      "lookup_tables",
    ],
  ];

  it.each(refusals)("refuses %s", async (_, mutate, reason) => {
    const mine = await accounts();
    expect(parseZeroxResponse(mutate(fixtureObj()), request, mine)).toEqual({
      ok: false,
      status: "invalid_response",
      reason,
    });
  });

  it("refuses malformed JSON and non-object bodies", async () => {
    const mine = await accounts();
    expect(parseZeroxText("", request, mine)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "invalid_json",
    });
    expect(parseZeroxText("{not json", request, mine)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "invalid_json",
    });
    expect(parseZeroxResponse([], request, mine)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "not_an_object",
    });
    expect(parseZeroxIx({ program_id: [1], accounts: [], data: [] })).toBeNull();
  });

  it("discards ComputeBudget and Token-2022 CloseAccount setup/cleanup instructions", async () => {
    const mine = await accounts();
    const obj = fixtureObj();
    obj.instructions.unshift({
      program_id: keyBytes(COMPUTE_BUDGET_PROGRAM),
      accounts: [],
      data: [2, 0, 0, 0, 0],
    });
    obj.instructions.push({
      program_id: keyBytes(TOKEN_2022_PROGRAM),
      accounts: [],
      data: [9],
    });
    const parsed = parseZeroxResponse(obj, request, mine);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.build.swap.programAddress).toBe(ZEROX_SETTLER_PROGRAM);
  });
});
