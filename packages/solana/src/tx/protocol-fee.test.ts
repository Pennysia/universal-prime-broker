import { MAX_PROTOCOL_FEE_BPS, withinProtocolFeeCap } from "@upb/core/fees";
import { raw } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { describe, expect, it } from "vitest";
import { addr } from "../balance/test-helpers";
import { TOKEN_PROGRAM, WSOL_MINT } from "../constants";
import type { ProtocolFeeTransfer, SwapParts } from "../types";
import { deriveAta } from "./ata";
import { systemTransfer, tokenTransfer } from "./builders";
import { compose } from "./compose";
import { computeBudget } from "./compute";
import { checkPolicy } from "./policy/check";
import {
  ATTACKER,
  compileFor,
  preStateFor,
  ROUTE_DISCRIMINATOR,
  ROUTER,
  ROUTER_RULE,
  USDC,
  WALLET,
} from "./testing";

const FEE_VAULT = addr(88);
const SOL_LEG = { mint: WSOL_MINT, program: TOKEN_PROGRAM };
const USDC_LEG = USDC;
const BUDGET = computeBudget(200_000, []);

function reason(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof ApiError) return String(error.detail?.["reason"] ?? error.code);
    throw error;
  }
  return "accepted";
}

async function makeParts(floor: bigint, protocolFee?: ProtocolFeeTransfer): Promise<SwapParts> {
  const input = await deriveAta(WALLET, WSOL_MINT, TOKEN_PROGRAM);
  const output = await deriveAta(WALLET, USDC.mint, TOKEN_PROGRAM);
  return {
    swap: {
      programAddress: ROUTER,
      accounts: [
        { address: WALLET, role: "ws" },
        { address: input, role: "w" },
        { address: output, role: "w" },
      ],
      data: ROUTE_DISCRIMINATOR,
    },
    lookupTables: [],
    quotedOut: raw(floor + 100_000n),
    providerMin: raw(floor),
    cuHint: 200_000,
    sourceAccount: input,
    destinationAccount: output,
    ...(protocolFee ? { protocolFee } : {}),
  };
}

describe("protocol fee 1% cap and policy enforcement", () => {
  it("enforces MAX_PROTOCOL_FEE_BPS === 100 (1.00%)", () => {
    expect(MAX_PROTOCOL_FEE_BPS).toBe(100);
    expect(withinProtocolFeeCap(1_000_000n, 100_000_000n)).toBe(true);
    expect(withinProtocolFeeCap(1_000_001n, 100_000_000n)).toBe(false);
    expect(withinProtocolFeeCap(250_000n, 100_000_000n)).toBe(true);
    expect(withinProtocolFeeCap(-1n, 100_000_000n)).toBe(false);
    expect(withinProtocolFeeCap(0n, 0n)).toBe(false);
  });

  it("accepts input_sol, input_token, and output_token protocol fees <= 1%", async () => {
    const amount = raw(100_000_000n);
    const floor = raw(5_000_000n);
    const cases: ProtocolFeeTransfer[] = [
      { kind: "input_sol", destination: FEE_VAULT, amount: raw(60_000n) },
      {
        kind: "input_token",
        destination: FEE_VAULT,
        amount: raw(250_000n),
        tokenProgram: TOKEN_PROGRAM,
        mint: WSOL_MINT,
        decimals: 9,
      },
      {
        kind: "output_token",
        destination: FEE_VAULT,
        amount: raw(8_500n),
        tokenProgram: TOKEN_PROGRAM,
      },
    ];
    for (const protocolFee of cases) {
      const parts = await makeParts(floor, protocolFee);
      const input = {
        wallet: WALLET,
        sell: SOL_LEG,
        buy: USDC_LEG,
        amount,
        floor,
        parts,
        budget: BUDGET,
        tip: null,
      };
      const composed = await compose(input);
      const message = compileFor(composed.instructions, parts.swap);
      const info = checkPolicy({
        message,
        tables: [],
        rules: [ROUTER_RULE],
        preState: preStateFor({ ...composed, input }),
        accounts: composed.accounts,
        amount,
        floor,
        tip: "off",
        protocolFee,
      });
      expect(info.values.limit).toBe(BUDGET.limit);
    }
  });

  it("refuses any protocol fee above 1% at compose", async () => {
    const amount = raw(100_000_000n);
    const floor = raw(5_000_000n);
    const overInput = await makeParts(floor, {
      kind: "input_sol",
      destination: FEE_VAULT,
      amount: raw(1_000_001n),
    });
    await expect(
      compose({
        wallet: WALLET,
        sell: SOL_LEG,
        buy: USDC_LEG,
        amount,
        floor,
        parts: overInput,
        budget: BUDGET,
        tip: null,
      }),
    ).rejects.toThrow();

    const overOutput = await makeParts(floor, {
      kind: "output_token",
      destination: FEE_VAULT,
      amount: raw(50_001n),
      tokenProgram: TOKEN_PROGRAM,
    });
    await expect(
      compose({
        wallet: WALLET,
        sell: SOL_LEG,
        buy: USDC_LEG,
        amount,
        floor,
        parts: overOutput,
        budget: BUDGET,
        tip: null,
      }),
    ).rejects.toThrow();
  });

  it("refuses tampered recipient or undeclared token transfer in checkPolicy", async () => {
    const amount = raw(100_000_000n);
    const floor = raw(5_000_000n);
    const protocolFee: ProtocolFeeTransfer = {
      kind: "input_sol",
      destination: FEE_VAULT,
      amount: raw(60_000n),
    };
    const parts = await makeParts(floor, protocolFee);
    const input = {
      wallet: WALLET,
      sell: SOL_LEG,
      buy: USDC_LEG,
      amount,
      floor,
      parts,
      budget: BUDGET,
      tip: null,
    };
    const composed = await compose(input);
    const tampered = composed.instructions.map((ix) =>
      ix.accounts.some((a) => a.address === FEE_VAULT)
        ? systemTransfer(WALLET, ATTACKER, 60_000n)
        : ix,
    );
    const message = compileFor(tampered, parts.swap);
    expect(
      reason(() =>
        checkPolicy({
          message,
          tables: [],
          rules: [ROUTER_RULE],
          preState: preStateFor({ ...composed, input }),
          accounts: composed.accounts,
          amount,
          floor,
          tip: "off",
          protocolFee,
        }),
      ),
    ).toBe("protocol_fee");

    const cleanParts = await makeParts(floor);
    const cleanInput = {
      wallet: WALLET,
      sell: SOL_LEG,
      buy: USDC_LEG,
      amount,
      floor,
      parts: cleanParts,
      budget: BUDGET,
      tip: null,
    };
    const clean = await compose(cleanInput);
    const swapIdx = clean.instructions.indexOf(cleanParts.swap);
    const injected = [
      ...clean.instructions.slice(0, swapIdx + 1),
      tokenTransfer({
        source: clean.accounts.output,
        destination: ATTACKER,
        authority: WALLET,
        amount: 100n,
      }),
      ...clean.instructions.slice(swapIdx + 1),
    ];
    const badMsg = compileFor(injected, cleanParts.swap);
    expect(
      reason(() =>
        checkPolicy({
          message: badMsg,
          tables: [],
          rules: [ROUTER_RULE],
          preState: preStateFor({ ...clean, input: cleanInput }),
          accounts: clean.accounts,
          amount,
          floor,
          tip: "off",
          protocolFee: null,
        }),
      ),
    ).toBe("protocol_fee");
  });
});
