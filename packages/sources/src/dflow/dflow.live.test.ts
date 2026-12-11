/**
 * Keyed live test for DFlow (`UPB_LIVE=1` and `DFLOW_API_KEY` set; self-skips otherwise).
 * Quotes 0.1 SOL → USDC without a wallet, re-quotes and builds swap-instructions for a
 * reviewed SOL stand-in, resolves any lookup tables and writable pre-state read-only from the
 * public RPC, composes the guarded v0 message, and verifies it passes `checkPolicy` with
 * `DFLOW_RULES`. Never signs, sends, creates accounts, or prints the API key or headers.
 */
import { type Address, address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { lamports, mint, raw, unixMs, type Wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Secret, Timers } from "@upb/core/model/runtime";
import { SENDER_TIP_ACCOUNTS, TOKEN_PROGRAM } from "@upb/solana/constants";
import { fetchLookupTables } from "@upb/solana/rpc/alt";
import { createRpc } from "@upb/solana/rpc/client";
import { testUrl } from "@upb/solana/rpc/test-helpers";
import { compileV0, type ResolvedTable, staticPolicyKeys } from "@upb/solana/tx/compile";
import { compose } from "@upb/solana/tx/compose";
import { computeBudget } from "@upb/solana/tx/compute";
import { checkPolicy, writableAccounts } from "@upb/solana/tx/policy/check";
import type { AccountInfo, Rpc } from "@upb/solana/types";
import { liveKey } from "@upb/testkit/live";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { MAX_LOOKUP_TABLES } from "../route";
import { standInsFor } from "../standins/standins";
import type { ProviderContext } from "../types";
import { createDflowProvider } from "./provider";
import { DFLOW_RULES } from "./rules";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const PUBLIC_RPC = "https://api.mainnet-beta.solana.com";
const DUMMY_BLOCKHASH = address("11111111111111111111111111111112");
const TIP_ACCOUNT = SENDER_TIP_ACCOUNTS[0] as Address;
const AMOUNT = raw(100_000_000n);

const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};
const clock = { now: () => unixMs(Date.now()) };

function readOnlyRpc(): Rpc {
  const client = createRpc({
    url: testUrl(PUBLIC_RPC),
    fetch: globalThis.fetch,
    clock,
    timers: realTimers,
    log: captureLog(),
    timeoutMs: 15_000,
  });
  return new Proxy({} as Rpc, {
    get: (_target, method) => {
      if (method === "getMultipleAccounts") return client.getMultipleAccounts;
      return () => {
        throw new Error(`live test reads accounts only, but rpc.${String(method)} was called`);
      };
    },
  });
}

function wrapKey(rawKey: string): Secret {
  return {
    reveal: () => rawKey,
    toString: () => "***",
    toJSON: () => "***",
  };
}

describe.skipIf(liveKey("DFLOW_API_KEY") === null)("dflow (live)", () => {
  it("quotes SOL → USDC, builds for a stand-in, and passes policy", {
    timeout: 45_000,
  }, async () => {
    const rawKey = liveKey("DFLOW_API_KEY");
    if (rawKey === null) throw new Error("DFLOW_API_KEY missing");
    const standIn = standInsFor(SOL)[0] as Wallet | undefined;
    if (standIn === undefined) throw new Error("no SOL stand-in");

    const provider = createDflowProvider({
      key: wrapKey(rawKey),
      clock,
      timers: realTimers,
      rules: DFLOW_RULES,
    });
    const log = captureLog();
    const ctx = (): ProviderContext => ({
      fetch: globalThis.fetch,
      clock,
      log,
      signal: AbortSignal.timeout(15_000),
    });

    const request: QuoteRequest = {
      sell: SOL,
      buy: USDC,
      amount: AMOUNT,
      slippageBps: 50,
      taker: null,
    };
    const quoted = await provider.quote(request, ctx());
    if (!quoted.ok) throw new Error(`quote failed: ${quoted.status}`);
    expect(quoted.quote.out).toBeGreaterThan(0n);
    expect(quoted.quote.providerMin).toBeGreaterThanOrEqual(
      floorAfterSlippage(quoted.quote.out, 50),
    );
    expect(quoted.quote.providerMin).toBeLessThanOrEqual(quoted.quote.out);
    expect(quoted.quote.route.length).toBeGreaterThan(0);

    const built = await provider.build(quoted.quote, standIn, ctx());
    if (!built.ok) throw new Error(`build failed: ${built.status}`);
    const { parts } = built;
    const accounts = await takerAccounts(standIn, SOL, USDC);
    expect(parts.sourceAccount).toBe(accounts?.source);
    expect(parts.destinationAccount).toBe(accounts?.destination);
    expect(parts.lookupTables.length).toBeLessThanOrEqual(MAX_LOOKUP_TABLES);

    const floor = floorAfterSlippage(parts.quotedOut, 50);
    const composed = await compose({
      wallet: address(standIn),
      sell: { mint: SOL, program: TOKEN_PROGRAM },
      buy: { mint: USDC, program: TOKEN_PROGRAM },
      amount: AMOUNT,
      floor,
      parts,
      budget: computeBudget(parts.cuHint, [10_000n]),
      tip: { account: TIP_ACCOUNT, lamports: lamports(5_000n) },
    });

    const rpc = readOnlyRpc();
    const resolvedTables: ResolvedTable[] = [];
    if (parts.lookupTables.length > 0) {
      const fetched = await fetchLookupTables(rpc, parts.lookupTables);
      for (const table of fetched) {
        if (table !== null) resolvedTables.push(table);
      }
    }
    const message = compileV0({
      payer: address(standIn),
      instructions: composed.instructions,
      blockhash: DUMMY_BLOCKHASH,
      tables: resolvedTables,
      keepStatic: staticPolicyKeys(composed.instructions, parts.swap),
    }).message;

    const writable = writableAccounts(composed.instructions);
    const infos = writable.length > 0 ? await rpc.getMultipleAccounts(writable) : [];
    const preState = new Map<Address, AccountInfo | null>(
      writable.map((addr, i) => [addr, infos[i] ?? null]),
    );

    const policy = checkPolicy({
      message,
      tables: resolvedTables,
      rules: DFLOW_RULES,
      preState,
      accounts: composed.accounts,
      amount: AMOUNT,
      floor,
      tip: "required",
    });
    expect(policy.swap.program).toBe(DFLOW_RULES[0]?.program);
    expect(JSON.stringify(log.entries)).not.toContain(rawKey);
  });
});
