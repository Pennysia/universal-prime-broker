import { lamports } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { addr } from "../balance/test-helpers";
import { TOKEN_PROGRAM } from "../constants";
import type { EscrowSettlement, SwapParts, SwapProgramRule } from "../types";
import { deriveAta } from "./ata";
import { buildChecks } from "./checks";
import { compose } from "./compose";
import { computeBudget } from "./compute";
import { checkEffects } from "./effects";
import { checkPolicy } from "./policy/check";
import { reasonOf } from "./refuse";
import { normaliseSim } from "./sim";
import {
  AMOUNT,
  ATTACKER,
  compileFor,
  FLOOR,
  PUMP,
  preStateFor,
  QUOTED_OUT,
  ROUTE_DISCRIMINATOR,
  ROUTER,
  ROUTER_RULE,
  TIP_ACCOUNT,
  TIP_LAMPORTS,
  USDC,
  WALLET,
} from "./testing";
import {
  addLamports,
  BASE_FEE,
  editToken,
  SPL_RENT,
  setToken,
  simResult,
  T22_RENT,
  type World,
} from "./testing-sim";

const ESCROW_PDA = addr(81);
const ESCROW_RENT = 2_500_000n;
const ESCROW_RULE: SwapProgramRule = {
  ...ROUTER_RULE,
  label: "Test escrow intent",
  settlement: "escrow",
};

async function buildEscrowFixture() {
  const [input, output, escrowSourceAta] = await Promise.all([
    deriveAta(WALLET, USDC.mint, USDC.program),
    deriveAta(WALLET, PUMP.mint, PUMP.program),
    deriveAta(ESCROW_PDA, USDC.mint, TOKEN_PROGRAM),
  ]);
  const settlement: EscrowSettlement = {
    kind: "escrow",
    escrowAccount: ESCROW_PDA,
    escrowSourceAta,
    orderHash: "EscrowOrderHashBase58Test11111111111111111",
    expirationTimeSec: 1_700_000_300,
    dstAssetIsNative: false,
  };
  const swap = {
    programAddress: ROUTER,
    accounts: [
      { address: WALLET, role: "ws" as const },
      { address: input, role: "w" as const },
      { address: ESCROW_PDA, role: "w" as const },
      { address: escrowSourceAta, role: "w" as const },
    ],
    data: Uint8Array.from([...ROUTE_DISCRIMINATOR, 1, 2, 3]),
  };
  const parts: SwapParts = {
    swap,
    lookupTables: [],
    quotedOut: QUOTED_OUT,
    providerMin: FLOOR,
    cuHint: 200_000,
    sourceAccount: input,
    destinationAccount: output,
    settlement,
  };
  const composeInput = {
    wallet: WALLET,
    sell: USDC,
    buy: PUMP,
    amount: AMOUNT,
    floor: FLOOR,
    parts,
    budget: computeBudget(parts.cuHint, [10_000n, 20_000n, 30_000n]),
    tip: { account: TIP_ACCOUNT, lamports: TIP_LAMPORTS },
  };
  const c = { ...(await compose(composeInput)), input: composeInput };
  const pre = preStateFor(c);
  pre.set(ESCROW_PDA, null);
  pre.set(escrowSourceAta, null);
  const message = compileFor(c.instructions, swap);
  const info = checkPolicy({
    message,
    tables: [],
    rules: [ESCROW_RULE],
    preState: pre,
    accounts: c.accounts,
    amount: AMOUNT,
    floor: FLOOR,
    tip: "required",
    settlement,
  });

  const fee = BASE_FEE + info.values.priority;
  const post: World = new Map(pre);
  addLamports(post, WALLET, -fee - TIP_LAMPORTS - T22_RENT - ESCROW_RENT - SPL_RENT);
  addLamports(post, TIP_ACCOUNT, TIP_LAMPORTS);
  editToken(post, input, (s) => ({ ...s, amount: s.amount - AMOUNT }));
  setToken(post, output, { mint: PUMP.mint, owner: WALLET, amount: 0n, t22: true }, T22_RENT);
  post.set(ESCROW_PDA, {
    address: ESCROW_PDA,
    lamports: lamports(ESCROW_RENT),
    owner: ROUTER,
    data: new Uint8Array(128),
    executable: false,
    space: 128n,
  });
  setToken(post, escrowSourceAta, { mint: USDC.mint, owner: ESCROW_PDA, amount: AMOUNT }, SPL_RENT);
  return { c, pre, post, info, message, settlement, fee };
}

describe("escrow intent pipeline (compose + policy + effects + checks)", () => {
  it("composes 1 input guard, passes policy & effects, and produces truthful escrow checks", async () => {
    const f = await buildEscrowFixture();
    expect(f.info.shape.asserts).toHaveLength(1);
    expect(f.info.shape.asserts[0]?.value).toBe(-AMOUNT);

    const sim = simResult({ c: f.c, info: f.info, pre: f.pre, post: f.post, fee: f.fee });
    const norm = normaliseSim(sim, f.info.writable, f.pre, f.info.values.limit, WALLET);
    const effects = checkEffects(norm, {
      accounts: f.c.accounts,
      amount: AMOUNT,
      floor: FLOOR,
      tip: TIP_LAMPORTS,
      outputRent: lamports(T22_RENT),
      instructions: f.c.instructions,
      settlement: f.settlement,
    });
    expect(effects.delivered).toBe(FLOOR);
    expect(effects.solSpent).toBeLessThanOrEqual(effects.solBound);

    const checks = buildChecks({
      info: f.info,
      effects,
      accounts: f.c.accounts,
      amount: AMOUNT,
      floor: FLOOR,
      settlement: f.settlement,
    });
    expect(checks.find((ch) => ch.id === "output_guard")?.detail).toContain("escrow");
    expect(checks.find((ch) => ch.id === "simulated_delivery")?.detail).toContain("escrow");
  });

  it("fails closed when rule settlement mode and settlement metadata disagree", async () => {
    const f = await buildEscrowFixture();
    expect(() =>
      checkPolicy({
        message: f.message,
        tables: [],
        rules: [ROUTER_RULE], // atomic rule given escrow settlement
        preState: f.pre,
        accounts: f.c.accounts,
        amount: AMOUNT,
        floor: FLOOR,
        tip: "required",
        settlement: f.settlement,
      }),
    ).toThrow();

    try {
      checkPolicy({
        message: f.message,
        tables: [],
        rules: [ESCROW_RULE], // escrow rule missing escrow PDA
        preState: f.pre,
        accounts: f.c.accounts,
        amount: AMOUNT,
        floor: FLOOR,
        tip: "required",
        settlement: { ...f.settlement, escrowAccount: ATTACKER },
      });
      expect.unreachable("should refuse missing escrow account");
    } catch (err) {
      expect(reasonOf(err)).toBe("escrow_account_missing");
    }
  });

  it("refuses escrow simulations with wrong escrow ATA balance, wrong owner, or standing delegate", async () => {
    const runWith = async (mutate: (f: Awaited<ReturnType<typeof buildEscrowFixture>>) => void) => {
      const f = await buildEscrowFixture();
      mutate(f);
      const sim = simResult({ c: f.c, info: f.info, pre: f.pre, post: f.post, fee: f.fee });
      const norm = normaliseSim(sim, f.info.writable, f.pre, f.info.values.limit, WALLET);
      try {
        checkEffects(norm, {
          accounts: f.c.accounts,
          amount: AMOUNT,
          floor: FLOOR,
          tip: TIP_LAMPORTS,
          outputRent: lamports(T22_RENT),
          instructions: f.c.instructions,
          settlement: f.settlement,
        });
        return null;
      } catch (err) {
        return reasonOf(err);
      }
    };

    expect(
      await runWith((f) => {
        editToken(f.post, f.settlement.escrowSourceAta, (s) => ({ ...s, amount: AMOUNT - 1n }));
      }),
    ).toBe("escrow_amount_mismatch");

    expect(
      await runWith((f) => {
        const cur = f.post.get(f.settlement.escrowAccount);
        if (cur) f.post.set(f.settlement.escrowAccount, { ...cur, owner: ATTACKER });
      }),
    ).toBe("escrow_not_created");

    expect(
      await runWith((f) => {
        editToken(f.post, f.c.accounts.input, (s) => ({
          ...s,
          delegate: ATTACKER,
          delegatedAmount: AMOUNT,
        }));
      }),
    ).toBe("delegate");
  });
});
