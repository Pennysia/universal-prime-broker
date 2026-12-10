import type { Address } from "@solana/kit";
import { lamports } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { addr } from "../balance/test-helpers";
import { TOKEN_2022_PROGRAM, WSOL_MINT } from "../constants";
import type { SimResult } from "../types";
import { checkEffects, type EffectsContext } from "./effects";
import { reasonOf } from "./refuse";
import { normaliseSim } from "./sim";
import {
  AMOUNT,
  ATTACKER,
  type Case,
  FLOOR,
  systemAccount,
  TIP_LAMPORTS,
  VAULT_B,
  WALLET,
} from "./testing";
import {
  addLamports,
  DELIVERED,
  editToken,
  type Simulated,
  SPL_RENT,
  setToken,
  simResult,
  simulated,
  T22_RENT,
} from "./testing-sim";

function ctxFor(s: Simulated): EffectsContext {
  const t22 = s.c.accounts.buy.program === TOKEN_2022_PROGRAM;
  return {
    accounts: s.c.accounts,
    amount: AMOUNT,
    floor: FLOOR,
    tip: TIP_LAMPORTS,
    outputRent: lamports(t22 ? T22_RENT : SPL_RENT),
    instructions: s.c.instructions,
  };
}

function effects(s: Simulated, sim: SimResult = simResult(s)) {
  const n = normaliseSim(sim, s.info.writable, s.pre, s.info.values.limit, WALLET);
  return checkEffects(n, ctxFor(s));
}

function reason(s: Simulated, sim?: SimResult): string | null {
  try {
    effects(s, sim);
    return null;
  } catch (error) {
    return reasonOf(error);
  }
}

/** The same simulation with one more writable account in the swap. */
function withAccount(s: Simulated, address: Address): Simulated {
  const key = { address, static: true, signer: false, writable: true };
  const info = {
    ...s.info,
    writable: [...s.info.writable, address],
    decoded: { ...s.info.decoded, keys: [...s.info.decoded.keys, key] },
  };
  if (!s.pre.has(address)) s.pre.set(address, null);
  if (!s.post.has(address)) s.post.set(address, null);
  return { ...s, info };
}

describe("effects: honest swaps", () => {
  it.each([
    ["token_token", -T22_RENT],
    ["sol_token", -SPL_RENT - AMOUNT],
    ["token_sol", DELIVERED],
  ] as const)("%s", async (kind: Case, solDelta) => {
    const s = await simulated(kind);
    const e = effects(s);
    expect(e.delivered).toBe(DELIVERED);
    expect(e.fee).toBe(s.fee);
    expect(e.outputDelta).toBe(kind === "token_sol" ? null : DELIVERED);
    expect(e.solSpent).toBe(s.fee + TIP_LAMPORTS - solDelta);
    expect(e.solSpent).toBeLessThanOrEqual(e.solBound);
  });

  it("delivery exactly at the floor passes", async () => {
    const s = await simulated("token_token");
    editToken(s.post, s.c.accounts.output, (t) => ({ ...t, amount: FLOOR }));
    expect(effects(s).delivered).toBe(FLOOR);
  });
});

describe("effects: a pre-funded output address", () => {
  // Anyone can send lamports to a wallet's ATA address before it exists; CreateIdempotent
  // then tops it up to rent, allocates it and assigns it to the token program.
  const PREFUND = 890_880n;

  it("a token output opened over a System account passes, with the top-up as rent", async () => {
    const s = await simulated("token_token");
    const { output } = s.c.accounts;
    s.pre.set(output, systemAccount(output, PREFUND));
    addLamports(s.post, WALLET, PREFUND);
    const e = effects(s);
    expect(e.delivered).toBe(DELIVERED);
    expect(e.solSpent).toBe(s.fee + TIP_LAMPORTS + T22_RENT - PREFUND);
    expect(e.solBound).toBe(s.fee + TIP_LAMPORTS + T22_RENT - PREFUND);
  });

  it("the wSOL account opened over a System account passes when buying SOL", async () => {
    const s = await simulated("token_sol");
    const wsol = s.c.accounts.wsol;
    if (wsol === null) throw new Error("wsol");
    s.pre.set(wsol, systemAccount(wsol, PREFUND));
    addLamports(s.post, WALLET, PREFUND);
    expect(effects(s).delivered).toBe(DELIVERED);
  });

  it("a System account with data at the output is still an owner change", async () => {
    const s = await simulated("token_token");
    const { output } = s.c.accounts;
    s.pre.set(output, systemAccount(output, PREFUND, new Uint8Array(8)));
    addLamports(s.post, WALLET, PREFUND);
    expect(reason(s)).toBe("owner_changed");
  });
});

describe("effects: attack list, part 2", () => {
  it("a CPI approve: the input gains a delegate", async () => {
    const s = await simulated("token_token");
    editToken(s.post, s.c.accounts.input, (t) => ({
      ...t,
      delegate: ATTACKER,
      delegatedAmount: 1n,
    }));
    expect(reason(s)).toBe("delegate");
  });

  it("an existing delegate's allowance is raised", async () => {
    const s = await simulated("token_token");
    const approve = { delegate: ATTACKER, delegatedAmount: 10n };
    editToken(s.pre, s.c.accounts.input, (t) => ({ ...t, ...approve }));
    editToken(s.post, s.c.accounts.input, (t) => ({ ...t, ...approve, delegatedAmount: 11n }));
    expect(reason(s)).toBe("delegate");
    // Unchanged (or spent down) is not an approval.
    editToken(s.post, s.c.accounts.input, (t) => ({ ...t, ...approve, delegatedAmount: 9n }));
    expect(reason(s)).toBeNull();
  });

  it("a pool vault gains a delegate", async () => {
    const s = await simulated("sol_token");
    editToken(s.post, VAULT_B, (t) => ({ ...t, delegate: ATTACKER, delegatedAmount: 1n }));
    expect(reason(s)).toBe("delegate");
  });

  it("close authority set to the attacker", async () => {
    const s = await simulated("token_token");
    editToken(s.post, s.c.accounts.output, (t) => ({ ...t, closeAuthority: ATTACKER }));
    expect(reason(s)).toBe("close_authority");
    editToken(s.post, s.c.accounts.output, (t) => ({ ...t, closeAuthority: WALLET }));
    expect(reason(s)).toBeNull();
  });

  it("owner change on the input, or on the new output", async () => {
    const s = await simulated("token_token");
    editToken(s.post, s.c.accounts.input, (t) => ({ ...t, owner: ATTACKER }));
    expect(reason(s)).toBe("owner_changed");
    const o = await simulated("token_token");
    editToken(o.post, o.c.accounts.output, (t) => ({ ...t, owner: ATTACKER }));
    expect(reason(o)).toBe("owner_changed");
  });

  it("Allocate or Assign on the wallet", async () => {
    const s = await simulated("token_token");
    const w = s.post.get(WALLET);
    if (!w) throw new Error("wallet");
    s.post.set(WALLET, { ...w, data: new Uint8Array(10), space: 10n });
    expect(reason(s)).toBe("wallet_allocated");
    s.post.set(WALLET, { ...w, owner: ATTACKER });
    expect(reason(s)).toBe("owner_changed");
  });

  it("delivery to a new wallet-owned account left open", async () => {
    const side = addr(70);
    const s = withAccount(await simulated("token_token"), side);
    editToken(s.post, s.c.accounts.output, (t) => ({ ...t, amount: FLOOR }));
    setToken(s.post, side, { mint: s.c.accounts.buy.mint, owner: WALLET, amount: 1n, t22: true });
    expect(reason(s)).toBe("delivery_outside_guard");
  });

  it("part of the delivery to another existing wallet account", async () => {
    const side = addr(71);
    const s = withAccount(await simulated("token_token"), side);
    const spec = { mint: s.c.accounts.buy.mint, owner: WALLET, amount: 0n, t22: true };
    setToken(s.pre, side, spec);
    setToken(s.post, side, { ...spec, amount: 5n });
    expect(reason(s)).toBe("delivery_outside_guard");
  });

  it("output below the reviewed floor", async () => {
    const s = await simulated("token_token");
    editToken(s.post, s.c.accounts.output, (t) => ({ ...t, amount: FLOOR - 1n }));
    expect(reason(s)).toBe("below_floor");
    const sol = await simulated("token_sol");
    addLamports(sol.post, WALLET, -(DELIVERED - FLOOR + 1n));
    expect(reason(sol)).toBe("below_floor");
  });

  it("missing simulation fee", async () => {
    const s = await simulated("token_token");
    const sim = simResult(s);
    const n = normaliseSim(sim, s.info.writable, s.pre, s.info.values.limit, WALLET);
    const noFee = { ...n, sim: { ...sim, balances: { ...sim.balances, fee: null } } };
    expect(() => checkEffects(noFee, ctxFor(s))).toThrow(
      expect.objectContaining({ code: "simulation_unavailable" }),
    );
  });

  it("another wallet-owned token account decreases or is closed", async () => {
    const side = addr(72);
    const s = withAccount(await simulated("token_token"), side);
    const spec = { mint: s.c.accounts.sell.mint, owner: WALLET, amount: 100n };
    setToken(s.pre, side, spec);
    setToken(s.post, side, { ...spec, amount: 99n });
    expect(reason(s)).toBe("wallet_account_decreased");
    s.post.set(side, null);
    expect(reason(s)).toBe("wallet_account_closed");
  });

  it("the input loses more than the amount, or is closed", async () => {
    const s = await simulated("token_token");
    editToken(s.pre, s.c.accounts.input, (t) => ({ ...t, amount: AMOUNT + 10n }));
    editToken(s.post, s.c.accounts.input, (t) => ({ ...t, amount: 9n }));
    expect(reason(s)).toBe("input_overspent");
    s.post.set(s.c.accounts.input, null);
    expect(reason(s)).toBe("wallet_account_closed");
  });

  it("SOL spent beyond amount + fee + tip + rent", async () => {
    const s = await simulated("sol_token");
    addLamports(s.post, WALLET, -1n);
    addLamports(s.post, ATTACKER, 1n);
    expect(reason(s)).toBe("sol_spend");
  });

  it("the wSOL account left open", async () => {
    const s = await simulated("token_sol");
    const wsol = s.c.accounts.wsol;
    if (wsol === null) throw new Error("wsol");
    addLamports(s.post, WALLET, -SPL_RENT);
    setToken(
      s.post,
      wsol,
      { mint: WSOL_MINT, owner: WALLET, amount: 0n, native: SPL_RENT },
      SPL_RENT,
    );
    expect(reason(s)).toBe("wsol_left_open");
  });
});
