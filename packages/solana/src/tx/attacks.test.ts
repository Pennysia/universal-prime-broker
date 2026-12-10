/**
 * The attack list of design 7.1, in one place: every attack that reaches the transaction
 * core, each run through the real pipeline (compose → compile → checkPolicy → simulation →
 * normaliseSim → checkEffects, or verifySigned on submit) and refused with its code and
 * reason. Two items of 7.1 live in other lanes: a non-zero platform fee is refused by the
 * provider parsers (sources), and a spoofed X-Forwarded-For by the router (http).
 */
import { type Address, address } from "@solana/kit";
import { lamports, raw } from "@upb/core/model/amount";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { ixToParsed } from "../balance/known-ix";
import { addr } from "../balance/test-helpers";
import { JITO_TIP_ACCOUNTS, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../constants";
import type { Ix, ParsedIx } from "../types";
import { systemTransfer, u64le } from "./builders";
import { compileV0, type ResolvedTable, staticPolicyKeys } from "./compile";
import { compose } from "./compose";
import { checkEffects } from "./effects";
import { assertTokenDelta } from "./lighthouse";
import { checkPolicy } from "./policy/check";
import { normaliseSim } from "./sim";
import {
  AMOUNT,
  ATTACKER,
  BLOCKHASH,
  type Case,
  composed,
  composeInput,
  FLOOR,
  preStateFor,
  ROUTER_RULE,
  TIP_ACCOUNT,
  TIP_LAMPORTS,
  tokenAccount,
  WALLET,
} from "./testing";
import {
  addLamports,
  editToken,
  type Simulated,
  SPL_RENT,
  setToken,
  simResult,
  simulated,
  T22_RENT,
} from "./testing-sim";
import { verifySigned } from "./verify-signed";

type Composed = Awaited<ReturnType<typeof composed>>;

interface PolicyAttack {
  mutate?: (list: Ix[], c: Composed) => Ix[];
  tables?: ResolvedTable[];
  unpin?: (c: Composed) => Address[];
  payer?: Address;
  swapAccounts?: Ix["accounts"];
  extraPreState?: (c: Composed) => [Address, ReturnType<typeof tokenAccount>][];
}

/** compose → compile → checkPolicy, with the attack applied to the instruction list. */
async function policy(kind: Case, attack: PolicyAttack = {}) {
  const c = await composed(kind);
  let list = attack.mutate ? attack.mutate([...c.instructions], c) : [...c.instructions];
  if (attack.swapAccounts) {
    const extra = attack.swapAccounts;
    list = list.map((ix) =>
      ix === c.input.parts.swap ? { ...ix, accounts: [...ix.accounts, ...extra] } : ix,
    );
  }
  const swap = list.find((ix) => ix.programAddress === ROUTER_RULE.program) ?? c.input.parts.swap;
  const keep = staticPolicyKeys(list, swap);
  for (const key of attack.unpin?.(c) ?? []) keep.delete(key);
  const tables = attack.tables ?? [];
  const message = compileV0({
    payer: attack.payer ?? WALLET,
    instructions: list,
    blockhash: BLOCKHASH,
    tables,
    keepStatic: keep,
  }).message;
  const preState = preStateFor(c);
  for (const ix of list) {
    for (const a of ix.accounts) if (!preState.has(a.address)) preState.set(a.address, null);
  }
  for (const [a, info] of attack.extraPreState?.(c) ?? []) preState.set(a, info);
  return checkPolicy({
    message,
    tables,
    rules: [ROUTER_RULE],
    preState,
    accounts: c.accounts,
    amount: AMOUNT,
    floor: FLOOR,
    tip: "required",
  });
}

/** The honest simulation of `kind`, edited by the attack, through normaliseSim and effects. */
async function effects(kind: Case, edit: (s: Simulated) => Simulated, dropFee = false) {
  const base = await simulated(kind);
  const s = edit(base);
  const sim = simResult(s);
  const n = normaliseSim(
    dropFee ? { ...sim, balances: { ...sim.balances, fee: null } } : sim,
    s.info.writable,
    s.pre,
    s.info.values.limit,
    WALLET,
  );
  const t22 = s.c.accounts.buy.program === TOKEN_2022_PROGRAM;
  return checkEffects(n, {
    accounts: s.c.accounts,
    amount: AMOUNT,
    floor: FLOOR,
    tip: TIP_LAMPORTS,
    outputRent: lamports(t22 ? T22_RENT : SPL_RENT),
    instructions: s.c.instructions,
  });
}

/** One more writable account in the simulated swap (pre-state absent unless set). */
function withAccount(s: Simulated, a: Address): Simulated {
  const key = { address: a, static: true, signer: false, writable: true };
  if (!s.pre.has(a)) s.pre.set(a, null);
  const decoded = { ...s.info.decoded, keys: [...s.info.decoded.keys, key] };
  return { ...s, info: { ...s.info, decoded, writable: [...s.info.writable, a] } };
}

const TAKEN = 100_000_000n;

/**
 * Buying SOL, the swap moves TAKEN of the wallet's own lamports out inside itself, as an inner
 * instruction that the delivery function would otherwise add back (a tip, or rent).
 */
function drainedInsideSwap(s: Simulated, to: Address, inner: ParsedIx): Simulated {
  const at = s.c.instructions.indexOf(s.c.input.parts.swap);
  addLamports(s.post, WALLET, -TAKEN);
  addLamports(s.post, to, TAKEN);
  return { ...s, inner: [{ index: at, instructions: [inner] }] };
}

const JITO_TIP = JITO_TIP_ACCOUNTS[0] ?? addr(98);
const ROUTER_PDA = addr(97);

const KEY = testKeypair();
const SIGNER = address(KEY.wallet);
const STORED = compileV0({
  payer: SIGNER,
  instructions: [systemTransfer(SIGNER, addr(5), 1_000n)],
  blockhash: BLOCKHASH,
  tables: [],
  keepStatic: [],
}).message;
const signedWire = (message: Uint8Array, signature = KEY.sign(message)) =>
  Uint8Array.from([1, ...signature, ...message]);

const isAssert = (ix: Ix) => ix.data[0] === 4 && ix.accounts.length === 2;
const at = (list: Ix[], pick: (ix: Ix) => boolean) => list.findIndex(pick);
const insertAt = (list: Ix[], index: number, ix: Ix) => [
  ...list.slice(0, index),
  ix,
  ...list.slice(index),
];
const ix = (programAddress: Address, data: number[], accounts: Ix["accounts"]): Ix => ({
  programAddress,
  accounts,
  data: Uint8Array.from(data),
});
const hidden = (pick: (c: Composed) => Address) => ({
  unpin: (c: Composed) => [pick(c)],
  tablesFor: (c: Composed) => [{ address: addr(80), addresses: [pick(c)], deactivated: false }],
});

interface Attack {
  name: string;
  run: () => Promise<unknown>;
  code: string;
  reason: string;
}

const ATTACKS: Attack[] = [
  {
    name: "trailing bytes after the signature",
    run: () => verifySigned(Uint8Array.from([...signedWire(STORED), 0]), STORED, SIGNER),
    code: "message_mismatch",
    reason: "length",
  },
  {
    name: "one changed message byte (re-signed)",
    run: () => {
      const changed = STORED.slice();
      changed[STORED.length - 1] = (changed[STORED.length - 1] ?? 0) ^ 1;
      return verifySigned(signedWire(changed), STORED, SIGNER);
    },
    code: "message_mismatch",
    reason: "message",
  },
  {
    name: "a signature by another key",
    run: () => verifySigned(signedWire(STORED, testKeypair(8).sign(STORED)), STORED, SIGNER),
    code: "signature_invalid",
    reason: "signature",
  },
  {
    name: "a second signer",
    run: () => policy("token_token", { swapAccounts: [{ address: ATTACKER, role: "rs" }] }),
    code: "policy_refused",
    reason: "signers",
  },
  {
    name: "top-level Approve",
    run: () =>
      policy("token_token", {
        mutate: (list, c) =>
          insertAt(
            list,
            3,
            ix(
              TOKEN_PROGRAM,
              [4, ...u64le(1n)],
              [
                { address: c.accounts.input, role: "w" },
                { address: ATTACKER, role: "r" },
                { address: WALLET, role: "ws" },
              ],
            ),
          ),
      }),
    code: "policy_refused",
    reason: "unknown_instruction",
  },
  {
    name: "top-level Allocate on the wallet",
    run: () =>
      policy("token_token", {
        mutate: (list) =>
          insertAt(
            list,
            3,
            ix(SYSTEM_PROGRAM, [8, 0, 0, 0, ...u64le(64n)], [{ address: WALLET, role: "ws" }]),
          ),
      }),
    code: "policy_refused",
    reason: "unknown_instruction",
  },
  {
    name: "a CPI approve: new delegate",
    run: () =>
      effects("token_token", (s) => {
        editToken(s.post, s.c.accounts.input, (t) => ({
          ...t,
          delegate: ATTACKER,
          delegatedAmount: 1n,
        }));
        return s;
      }),
    code: "simulation_failed",
    reason: "delegate",
  },
  {
    name: "a CPI approve: raised delegatedAmount",
    run: () =>
      effects("token_token", (s) => {
        const d = { delegate: ATTACKER, delegatedAmount: 1n };
        editToken(s.pre, s.c.accounts.input, (t) => ({ ...t, ...d }));
        editToken(s.post, s.c.accounts.input, (t) => ({ ...t, ...d, delegatedAmount: 2n }));
        return s;
      }),
    code: "simulation_failed",
    reason: "delegate",
  },
  {
    name: "close authority to an attacker",
    run: () =>
      effects("token_token", (s) => {
        editToken(s.post, s.c.accounts.output, (t) => ({ ...t, closeAuthority: ATTACKER }));
        return s;
      }),
    code: "simulation_failed",
    reason: "close_authority",
  },
  {
    name: "owner change",
    run: () =>
      effects("token_token", (s) => {
        editToken(s.post, s.c.accounts.input, (t) => ({ ...t, owner: ATTACKER }));
        return s;
      }),
    code: "simulation_failed",
    reason: "owner_changed",
  },
  {
    name: "Allocate on the wallet (inside the swap)",
    run: () =>
      effects("token_token", (s) => {
        const w = s.post.get(WALLET);
        if (w) s.post.set(WALLET, { ...w, data: new Uint8Array(8), space: 8n });
        return s;
      }),
    code: "simulation_failed",
    reason: "wallet_allocated",
  },
  {
    name: "a transfer after the assert",
    run: () =>
      policy("token_token", {
        mutate: (list) =>
          insertAt(list, at(list, isAssert) + 2, systemTransfer(WALLET, ATTACKER, 1n)),
      }),
    code: "policy_refused",
    reason: "grammar",
  },
  {
    name: "tip above 10,000 lamports",
    run: () =>
      policy("token_token", {
        mutate: (list) => [...list.slice(0, -1), systemTransfer(WALLET, TIP_ACCOUNT, 10_001n)],
      }),
    code: "policy_refused",
    reason: "tip_amount",
  },
  {
    name: "tip to a non-tip account",
    run: () =>
      policy("token_token", {
        mutate: (list) => [...list.slice(0, -1), systemTransfer(WALLET, ATTACKER, 5_000n)],
      }),
    code: "policy_refused",
    reason: "tip_account",
  },
  {
    name: "a policy-relevant key hidden in a lookup table",
    run: async () => {
      const h = hidden((c) => c.accounts.input);
      const c = await composed("token_token");
      return policy("token_token", { unpin: h.unpin, tables: h.tablesFor(c) });
    },
    code: "policy_refused",
    reason: "guard_write",
  },
  {
    name: "two swap instructions",
    run: () =>
      policy("token_token", {
        mutate: (list, c) => insertAt(list, at(list, isAssert), c.input.parts.swap),
      }),
    code: "policy_refused",
    reason: "grammar",
  },
  {
    name: "a non-allowlisted program",
    run: () =>
      policy("token_token", {
        mutate: (list, c) =>
          list.map((x) => (x === c.input.parts.swap ? { ...x, programAddress: addr(93) } : x)),
      }),
    code: "policy_refused",
    reason: "unknown_instruction",
  },
  {
    name: "an allowlisted program with a non-swap discriminator",
    run: () =>
      policy("token_token", {
        mutate: (list, c) =>
          list.map((x) =>
            x === c.input.parts.swap ? { ...x, data: Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8) } : x,
          ),
      }),
    code: "policy_refused",
    reason: "swap_discriminator",
  },
  {
    name: "an extra wallet-owned writable token account in the swap",
    run: () => {
      const other = addr(94);
      return policy("token_token", {
        swapAccounts: [{ address: other, role: "w" }],
        extraPreState: (c) => [
          [other, tokenAccount(other, { mint: c.accounts.sell.mint, owner: WALLET, amount: 5n })],
        ],
      });
    },
    code: "policy_refused",
    reason: "extra_wallet_account",
  },
  {
    name: "delivery outside the guarded account",
    run: () =>
      effects("token_token", (base) => {
        const side = addr(95);
        const s = withAccount(base, side);
        const spec = { mint: s.c.accounts.buy.mint, owner: WALLET, amount: 0n, t22: true };
        setToken(s.pre, side, spec);
        setToken(s.post, side, { ...spec, amount: 1_000n });
        return s;
      }),
    code: "simulation_failed",
    reason: "delivery_outside_guard",
  },
  {
    name: "output guard below the reviewed floor",
    run: () =>
      policy("token_token", {
        mutate: (list, c) =>
          list.map((x, i) =>
            i === at(list, isAssert)
              ? assertTokenDelta(c.accounts.memory[1].address, c.accounts.output, FLOOR - 1n)
              : x,
          ),
      }),
    code: "policy_refused",
    reason: "output_guard",
  },
  {
    name: "missing input guard",
    run: () =>
      policy("token_token", {
        mutate: (list) => list.filter((_, i) => i !== at(list, isAssert) + 1),
      }),
    code: "policy_refused",
    reason: "grammar",
  },
  {
    name: "missing simulation fee",
    run: () => effects("token_token", (s) => s, true),
    code: "simulation_unavailable",
    reason: "fee_missing",
  },
  {
    name: "provider minimum below our floor",
    run: async () => {
      const input = await composeInput("token_token");
      return compose({ ...input, parts: { ...input.parts, providerMin: raw(FLOOR - 1n) } });
    },
    code: "offer_unavailable",
    reason: "provider_min_below_floor",
  },
  {
    name: "SOL drained beyond amount + fee + tip + rent",
    run: () =>
      effects("sol_token", (s) => {
        addLamports(s.post, WALLET, -1n);
        addLamports(s.post, ATTACKER, 1n);
        return s;
      }),
    code: "simulation_failed",
    reason: "sol_spend",
  },
  {
    name: "buying SOL, an inner tip from the wallet inside the swap",
    run: () =>
      effects("token_sol", (base) => {
        const s = withAccount(base, JITO_TIP);
        const tip = ixToParsed(systemTransfer(WALLET, JITO_TIP, TAKEN), 2);
        return drainedInsideSwap(s, JITO_TIP, tip);
      }),
    code: "simulation_failed",
    reason: "below_floor",
  },
  {
    name: "buying SOL, an inner account opened with the wallet's SOL inside the swap",
    run: () =>
      effects("token_sol", (base) => {
        const s = withAccount(base, ROUTER_PDA);
        const create: ParsedIx = {
          programId: SYSTEM_PROGRAM,
          accounts: [WALLET, ROUTER_PDA],
          parsed: {
            type: "createAccount",
            info: { source: WALLET, newAccount: ROUTER_PDA, lamports: TAKEN },
          },
          data: null,
          stackHeight: 2,
        };
        return drainedInsideSwap(s, ROUTER_PDA, create);
      }),
    code: "simulation_failed",
    reason: "below_floor",
  },
];

describe("attack list (design 7.1)", () => {
  it.each(ATTACKS)("$name → $code ($reason)", async ({ run, code, reason }) => {
    await expect(run()).rejects.toMatchObject({
      code,
      detail: expect.objectContaining({ reason }),
    });
  });

  it("the honest pipeline passes for every case", async () => {
    for (const kind of ["token_token", "sol_token", "token_sol"] as const) {
      await expect(policy(kind)).resolves.toBeDefined();
      await expect(effects(kind, (s) => s)).resolves.toBeDefined();
    }
    const signature = await verifySigned(signedWire(STORED), STORED, SIGNER);
    expect(signature).toHaveLength(64);
  });
});
