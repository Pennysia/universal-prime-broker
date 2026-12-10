import { createHash } from "node:crypto";
import { getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { parseIx, startsWith } from "./instruction";
import { JUPITER_RULES } from "./jupiter/rules";
import { RAPTOR_RULES } from "./raptor/rules";
import { RAYDIUM_ROUTER } from "./raydium/program";
import { RAYDIUM_RULES } from "./raydium/rules";

const anchor = (name: string) =>
  new Uint8Array(createHash("sha256").update(`global:${name}`).digest().subarray(0, 8));

function captured(dir: string, name: string) {
  const json = loadFixture(new URL(`./${dir}/fixtures/`, import.meta.url), name) as {
    swapInstruction: unknown;
  };
  const ix = parseIx(json.swapInstruction);
  if (ix === null) throw new Error("fixture swap instruction");
  return ix;
}

const cases = [
  {
    provider: "jupiter",
    rules: JUPITER_RULES,
    swap: () => captured("jupiter", "build-sol-usdc.constructed.json"),
    allowed: ["route_v2"],
    refused: [
      "route",
      "shared_accounts_route_v2",
      "exact_out_route_v2",
      "route_with_token_ledger",
      "claim",
      "close_token",
    ],
  },
  {
    provider: "raptor",
    rules: RAPTOR_RULES,
    swap: () => captured("raptor", "swap-instructions-sol-usdc.capture-2026-12-11.json"),
    allowed: ["swap"],
    refused: ["jit_swap", "claim", "create_token_account"],
  },
];

describe.each(cases)("$provider swap rules", ({ rules, swap, allowed, refused }) => {
  it("allow exactly the captured swap instruction, with its provenance", () => {
    expect(rules).toHaveLength(1);
    const [rule] = rules;
    const ix = swap();
    expect(ix.programAddress).toBe(rule?.program);
    expect(rule?.discriminators.map((d) => d.name)).toEqual(allowed);
    for (const d of rule?.discriminators ?? []) {
      expect(d.bytes).toEqual(anchor(d.name));
      expect(startsWith(ix.data, d.bytes)).toBe(true);
      expect(d.source).toMatch(/IDL.*2026-12-11/);
    }
  });

  it("leave out every other instruction of the program", () => {
    const listed = (rules[0]?.discriminators ?? []).map((d) =>
      Buffer.from(d.bytes).toString("hex"),
    );
    for (const name of refused) {
      expect(listed).not.toContain(Buffer.from(anchor(name)).toString("hex"));
    }
  });
});

describe("raydium swap rules", () => {
  it("allow the router's swap base in (tag 0) only, matching the captured transaction", () => {
    expect(RAYDIUM_RULES).toHaveLength(1);
    const [rule] = RAYDIUM_RULES;
    expect(rule?.program).toBe(RAYDIUM_ROUTER);
    expect(rule?.discriminators.map((d) => [d.name, [...d.bytes]])).toEqual([
      ["swap_base_in", [0]],
    ]);
    expect(rule?.discriminators[0]?.source).toMatch(/raydium-sdk-V2.*2026-12-11/);

    const fixtures = new URL("./raydium/fixtures/", import.meta.url);
    const json = loadFixture(fixtures, "transaction-sol-usdc.capture-2026-12-11.json") as {
      data: { transaction: string }[];
    };
    const tx = getTransactionDecoder().decode(
      Buffer.from(json.data[0]?.transaction ?? "", "base64"),
    );
    const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
    if (message.version !== 0) throw new Error("fixture is v0");
    const swaps = message.instructions.filter(
      (ix) => message.staticAccounts[ix.programAddressIndex] === RAYDIUM_ROUTER,
    );
    expect(swaps).toHaveLength(1);
    const data = new Uint8Array(swaps[0]?.data ?? []);
    expect(rule?.discriminators.some((d) => startsWith(data, d.bytes))).toBe(true);
  });

  it("leave out the two-step route tags", () => {
    const tags = (RAYDIUM_RULES[0]?.discriminators ?? []).map((d) => d.bytes[0]);
    expect(tags).not.toContain(4);
    expect(tags).not.toContain(5);
  });
});
