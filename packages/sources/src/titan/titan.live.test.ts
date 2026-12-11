/**
 * Keyed live smoke for Titan (UPB_LIVE=1 TITAN_API_KEY=...): quotes 0.1 SOL -> USDC without a
 * wallet (using a committed SOL stand-in), builds for that stand-in, resolves any lookup tables
 * and writable pre-state via read-only `getMultipleAccounts`, composes the guarded v0 message,
 * and checks that it passes `@upb/solana/tx/policy/check`. Never signs, sends, creates accounts,
 * or prints any key or header.
 */
import { type Address, address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { type Mint, mint, raw, unixMs, type Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Secret, Timers } from "@upb/core/model/runtime";
import { SENDER_MIN_TIP_LAMPORTS, SENDER_TIP_ACCOUNTS, TOKEN_PROGRAM } from "@upb/solana/constants";
import { fetchLookupTables } from "@upb/solana/rpc/alt";
import { createRpc } from "@upb/solana/rpc/client";
import { testUrl } from "@upb/solana/rpc/test-helpers";
import { compileV0, type ResolvedTable, staticPolicyKeys } from "@upb/solana/tx/compile";
import { compose } from "@upb/solana/tx/compose";
import { computeBudget } from "@upb/solana/tx/compute";
import { checkPolicy, writableAccounts } from "@upb/solana/tx/policy/check";
import type { AccountInfo } from "@upb/solana/types";
import { liveKey } from "@upb/testkit/live";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { MAX_LOOKUP_TABLES } from "../route";
import { standInsFor } from "../standins/standins";
import type { ProviderContext } from "../types";
import { TITAN_PROGRAM } from "./program";
import { createTitanProvider } from "./provider";
import { TITAN_RULES } from "./rules";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const PUBLIC_RPC = "https://api.mainnet-beta.solana.com";
const DUMMY_BLOCKHASH = "11111111111111111111111111111111";

const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};
const clock = { now: () => unixMs(Date.now()) };

function secretOf(value: string): Secret {
  return { reveal: () => value, toString: () => "***", toJSON: () => "***" };
}

function ctx(): ProviderContext {
  return { fetch: globalThis.fetch, clock, log: captureLog(), signal: AbortSignal.timeout(15_000) };
}

const apiKey = liveKey("TITAN_API_KEY");

describe.skipIf(apiKey === null)("titan provider (live)", () => {
  it("quotes SOL -> USDC, builds for a stand-in, and passes checkPolicy", {
    timeout: 45_000,
  }, async () => {
    if (apiKey === null) return;
    const standIn = standInsFor(SOL as Mint)[0] as Wallet | undefined;
    if (standIn === undefined) throw new Error("no SOL stand-in");
    const tipAccount = SENDER_TIP_ACCOUNTS[0];
    if (tipAccount === undefined) throw new Error("no tip account");

    const provider = createTitanProvider({
      key: secretOf(apiKey),
      clock,
      timers: realTimers,
      rules: TITAN_RULES,
    });
    const request: QuoteRequest = {
      sell: SOL,
      buy: USDC,
      amount: raw(100_000_000n),
      slippageBps: 50,
      taker: null,
    };

    const quoted = await provider.quote(request, ctx());
    if (!quoted.ok) throw new Error(`quote failed: ${quoted.status}`);
    expect(quoted.quote.out).toBeGreaterThan(0n);
    expect(quoted.quote.providerMin).toBeGreaterThanOrEqual(
      floorAfterSlippage(quoted.quote.out, 50),
    );
    expect(quoted.quote.route.length).toBeGreaterThan(0);

    const built = await provider.build(quoted.quote, standIn, ctx());
    if (!built.ok) throw new Error(`build failed: ${built.status}`);
    const { parts } = built;
    const mine = await takerAccounts(standIn, SOL, USDC);
    expect(parts.sourceAccount).toBe(mine?.source);
    expect(parts.destinationAccount).toBe(mine?.destination);
    expect(parts.lookupTables.length).toBeLessThanOrEqual(MAX_LOOKUP_TABLES);
    expect(parts.swap.programAddress).toBe(TITAN_PROGRAM);

    const rpc = createRpc({
      url: testUrl(PUBLIC_RPC),
      fetch: globalThis.fetch,
      clock,
      timers: realTimers,
      log: captureLog(),
      timeoutMs: 15_000,
    });
    const tables: ResolvedTable[] = [];
    if (parts.lookupTables.length > 0) {
      const fetched = await fetchLookupTables(rpc, parts.lookupTables);
      for (const table of fetched) {
        if (table !== null) tables.push(table);
      }
    }
    const composed = await compose({
      wallet: address(standIn),
      sell: { mint: SOL, program: TOKEN_PROGRAM },
      buy: { mint: USDC, program: TOKEN_PROGRAM },
      amount: request.amount,
      floor: parts.providerMin,
      parts,
      budget: computeBudget(parts.cuHint, [5_000n]),
      tip: { account: tipAccount, lamports: SENDER_MIN_TIP_LAMPORTS },
    });
    const compiled = compileV0({
      payer: address(standIn),
      instructions: composed.instructions,
      blockhash: DUMMY_BLOCKHASH,
      tables,
      keepStatic: staticPolicyKeys(composed.instructions, parts.swap),
    });
    const writable = writableAccounts(composed.instructions);
    const infos = await rpc.getMultipleAccounts(writable);
    const preState = new Map<Address, AccountInfo | null>();
    for (const [i, key] of writable.entries()) {
      preState.set(key, infos[i] ?? null);
    }

    const info = checkPolicy({
      message: compiled.message,
      tables,
      rules: TITAN_RULES,
      preState,
      accounts: composed.accounts,
      amount: request.amount,
      floor: parts.providerMin,
      tip: "required",
    });
    expect(info.swap.program).toBe(TITAN_PROGRAM);
    expect(info.swap.discriminator.name).toBe("swap_route_v3");
  });
});
