import { describe, expect, it } from "vitest";
import { WSOL_MINT } from "../constants";
import type { SimResult } from "../types";
import { reasonOf } from "./refuse";
import { normaliseSim, present } from "./sim";
import { ATTACKER, systemAccount, tokenAccount, WALLET } from "./testing";
import { DELIVERED, type Simulated, simResult, simulated } from "./testing-sim";

function normalise(s: Simulated, sim: SimResult = simResult(s), pre = s.pre) {
  return normaliseSim(sim, s.info.writable, pre, s.info.values.limit, WALLET);
}

function reason(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    return reasonOf(error);
  }
}

describe("normaliseSim: pairing and decoding", () => {
  it("token → token: the output appears, the input is spent", async () => {
    const s = await simulated("token_token");
    const n = normalise(s);
    expect(n.fee).toBe(s.fee);
    expect(n.changes.map((ch) => ch.address)).toEqual(s.info.writable);
    const output = n.changes.find((ch) => ch.address === s.c.accounts.output);
    expect(output?.pre).toBeNull();
    expect(output?.postToken).toMatchObject({ owner: WALLET, amount: DELIVERED, delegate: null });
    const input = n.changes.find((ch) => ch.address === s.c.accounts.input);
    expect(input?.preToken?.amount).toBe(s.c.input.amount);
    expect(input?.postToken?.amount).toBe(0n);
    for (const mem of s.c.accounts.memory) {
      const ch = n.changes.find((x) => x.address === mem.address);
      expect(ch?.pre).toBeNull();
      expect(ch?.post).toBeNull();
    }
  });

  it.each(["sol_token", "token_sol"] as const)("%s: the wSOL account is closed", async (kind) => {
    const s = await simulated(kind);
    const n = normalise(s);
    const wsol = n.changes.find((ch) => ch.address === s.c.accounts.wsol);
    expect(wsol?.pre).toBeNull();
    expect(wsol?.post).toBeNull();
    expect(wsol?.postToken).toBeNull();
    expect(s.c.accounts.sell.mint === WSOL_MINT || s.c.accounts.buy.mint === WSOL_MINT).toBe(true);
  });

  it("delegate, delegated amount, owner and close authority come from post-state", async () => {
    const s = await simulated("token_token");
    const sim = simResult(s);
    const at = s.info.writable.indexOf(s.c.accounts.input);
    const tampered = tokenAccount(s.c.accounts.input, {
      mint: s.c.accounts.sell.mint,
      owner: ATTACKER,
      amount: 0n,
      delegate: ATTACKER,
      delegatedAmount: 99n,
      closeAuthority: ATTACKER,
    });
    const accounts = sim.accounts.map((a, i) => (i === at ? tampered : a));
    const change = normalise(s, { ...sim, accounts }).changes[at];
    expect(change?.postToken).toMatchObject({
      owner: ATTACKER,
      delegate: ATTACKER,
      delegatedAmount: 99n,
      closeAuthority: ATTACKER,
    });
    expect(change?.preToken).toMatchObject({ owner: WALLET, delegate: null, closeAuthority: null });
  });

  it("closed means absent", () => {
    expect(present(systemAccount(WALLET, 0n))).toBeNull();
    expect(present(systemAccount(WALLET, 1n))).not.toBeNull();
    expect(present(systemAccount(WALLET, 0n, new Uint8Array(1)))).not.toBeNull();
  });
});

describe("normaliseSim: refusals", () => {
  it("a failed simulation (all accounts null) is simulation_failed", async () => {
    const s = await simulated("token_token");
    const sim = simResult(s, {
      err: { instructionIndex: 7, custom: 6001, raw: "{}" },
      accounts: s.info.writable.map(() => null),
    });
    expect(reason(() => normalise(s, sim))).toBe("simulation_error");
  });

  it("a missing fee is simulation_unavailable", async () => {
    const s = await simulated("token_token");
    const sim = simResult(s);
    const r = reason(() => normalise(s, { ...sim, balances: { ...sim.balances, fee: null } }));
    expect(r).toBe("fee_missing");
  });

  it("missing units consumed is simulation_unavailable", async () => {
    const s = await simulated("token_token");
    const sim = simResult(s, { unitsConsumed: null });
    expect(() => normalise(s, sim)).toThrow(
      expect.objectContaining({ code: "simulation_unavailable" }),
    );
    expect(reason(() => normalise(s, sim))).toBe("units_missing");
  });

  it("units above our limit", async () => {
    const s = await simulated("token_token");
    const sim = simResult(s, { unitsConsumed: BigInt(s.info.values.limit) + 1n });
    expect(reason(() => normalise(s, sim))).toBe("compute_exceeded");
    const ok = simResult(s, { unitsConsumed: BigInt(s.info.values.limit) });
    expect(reason(() => normalise(s, ok))).toBeNull();
  });

  it("post-state missing for some accounts, or for the wallet", async () => {
    const s = await simulated("token_token");
    const sim = simResult(s);
    expect(reason(() => normalise(s, { ...sim, accounts: sim.accounts.slice(1) }))).toBe(
      "accounts_missing",
    );
    const noWallet = sim.accounts.map((a) => (a?.address === WALLET ? null : a));
    expect(reason(() => normalise(s, { ...sim, accounts: noWallet }))).toBe("accounts_missing");
  });

  it("pre-state missing", async () => {
    const s = await simulated("token_token");
    const pre = new Map(s.pre);
    pre.delete(s.c.accounts.output);
    expect(reason(() => normalise(s, simResult(s), pre))).toBe("pre_state_missing");
  });

  it("uses the catalogue codes", async () => {
    const s = await simulated("token_token");
    const sim = simResult(s);
    const noFee = { ...sim, balances: { ...sim.balances, fee: null } };
    expect(() => normalise(s, noFee)).toThrow(
      expect.objectContaining({ code: "simulation_unavailable" }),
    );
    const failed = simResult(s, { err: { raw: "{}" } });
    expect(() => normalise(s, failed)).toThrow(
      expect.objectContaining({ code: "simulation_failed" }),
    );
  });
});
