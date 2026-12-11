/**
 * Keyed live smoke for LiquidMesh (UPB_LIVE=1 + LIQUIDMESH_API_KEY + LIQUIDMESH_PRIVATE_KEY +
 * LIQUIDMESH_TEST_WALLET): quotes 0.1 wSOL -> USDC and builds one allowlisted router swap
 * instruction for the operator's explicitly configured Portal-whitelisted wallet (NEVER a
 * stand-in), resolves lookup tables read-only on chain, composes the guarded v0 transaction,
 * and verifies checkPolicy accepts it. Never signs, never sends, and never prints a key,
 * private key, JWT, or signed header.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import { lamports, microLamportsPerCu, mint, raw, unixMs, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Secret, Timers } from "@upb/core/model/runtime";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import { fetchLookupTables } from "@upb/solana/rpc/alt";
import { createRpc } from "@upb/solana/rpc/client";
import { testUrl } from "@upb/solana/rpc/test-helpers";
import { compileV0, type ResolvedTable, staticPolicyKeys } from "@upb/solana/tx/compile";
import { compose } from "@upb/solana/tx/compose";
import { checkPolicy, writableAccounts } from "@upb/solana/tx/policy/check";
import type { AccountInfo, Rpc } from "@upb/solana/types";
import { liveKey } from "@upb/testkit/live";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { startsWith } from "../instruction";
import { buildRegistry } from "../registry";
import { MAX_LOOKUP_TABLES } from "../route";
import type { ProviderContext } from "../types";
import { LIQUIDMESH_ENTRY } from "./entry";
import { LIQUIDMESH_RULES } from "./rules";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const PUBLIC_RPC = "https://api.mainnet-beta.solana.com";
const DUMMY_BLOCKHASH = "11111111111111111111111111111111";

const apiKey = liveKey("LIQUIDMESH_API_KEY");
const privateKey = liveKey("LIQUIDMESH_PRIVATE_KEY");
// LiquidMesh requires the real end-user address (never a stand-in).
const testWallet = liveKey("LIQUIDMESH_TEST_WALLET");

const hasLiveConfig = apiKey !== null && privateKey !== null && testWallet !== null;

const wrapSecret = (value: string): Secret => ({
  reveal: () => value,
  toString: () => "***",
  toJSON: () => "***",
});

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
        throw new Error(`live smoke reads accounts only, but rpc.${String(method)} was called`);
      };
    },
  });
}

describe.skipIf(!hasLiveConfig)("LiquidMesh (live)", () => {
  it("quotes wSOL -> USDC, builds one swap instruction for the configured wallet, and passes policy", {
    timeout: 45_000,
  }, async () => {
    if (apiKey === null || privateKey === null || testWallet === null) {
      throw new Error("missing LiquidMesh live credentials or LIQUIDMESH_TEST_WALLET");
    }
    const taker = wallet(testWallet);
    const rpc = readOnlyRpc();
    const log = captureLog();
    const registry = buildRegistry(
      {
        liquidmesh: {
          key: wrapSecret(apiKey),
          secret: wrapSecret(privateKey),
          passphrase: null,
          project: null,
        },
      },
      { clock, timers: realTimers, rpc },
      [LIQUIDMESH_ENTRY],
    );
    const provider = registry.get("liquidmesh");
    expect(provider).not.toBeNull();
    if (provider === null) return;

    const request: QuoteRequest = {
      sell: SOL,
      buy: USDC,
      amount: raw(100_000_000n),
      slippageBps: 50,
      taker,
    };
    const ctx = (): ProviderContext => ({
      fetch: globalThis.fetch,
      clock,
      log,
      signal: AbortSignal.timeout(15_000),
    });

    const quoted = await provider.quote(request, ctx());
    if (!quoted.ok) throw new Error(`quote failed: ${quoted.status}`);
    expect(quoted.quote.out).toBeGreaterThan(0n);
    expect(quoted.quote.providerMin).toBeGreaterThanOrEqual(
      floorAfterSlippage(quoted.quote.out, 50),
    );
    expect(quoted.quote.route.length).toBeGreaterThan(0);

    const built = await provider.build(quoted.quote, taker, ctx());
    if (!built.ok) throw new Error(`build failed: ${built.status}`);
    const { parts } = built;

    const accounts = await takerAccounts(taker, SOL, USDC);
    expect(parts.sourceAccount).toBe(accounts?.source);
    expect(parts.destinationAccount).toBe(accounts?.destination);
    expect(parts.providerMin).toBeGreaterThanOrEqual(floorAfterSlippage(parts.quotedOut, 50));
    expect(parts.lookupTables.length).toBeLessThanOrEqual(MAX_LOOKUP_TABLES);

    const rule = LIQUIDMESH_RULES.find((r) => r.program === parts.swap.programAddress);
    expect(rule).toBeDefined();
    expect(rule?.discriminators.some((d) => startsWith(parts.swap.data, d.bytes))).toBe(true);

    const resolvedTables: ResolvedTable[] =
      parts.lookupTables.length === 0
        ? []
        : (await fetchLookupTables(rpc, parts.lookupTables))
            .filter((t) => t !== null)
            .map((t) => ({
              address: t.address,
              addresses: t.addresses,
              deactivated: t.deactivated,
            }));

    const composed = await compose({
      wallet: accounts?.taker as Address,
      sell: { mint: SOL, program: TOKEN_PROGRAM },
      buy: { mint: USDC, program: TOKEN_PROGRAM },
      amount: request.amount,
      floor: parts.providerMin,
      parts,
      budget: {
        limit: 600_000,
        price: microLamportsPerCu(1_000n),
        priority: lamports(600n),
      },
      tip: null,
    });
    const compiled = compileV0({
      payer: composed.accounts.wallet,
      instructions: composed.instructions,
      blockhash: DUMMY_BLOCKHASH,
      tables: resolvedTables,
      keepStatic: staticPolicyKeys(composed.instructions, parts.swap),
    });
    const writable = writableAccounts(composed.instructions);
    const fetched = await rpc.getMultipleAccounts(writable);
    const preState = new Map<Address, AccountInfo | null>(
      writable.map((addr, i) => [addr, fetched[i] ?? null]),
    );

    const info = checkPolicy({
      message: compiled.message,
      tables: resolvedTables,
      rules: LIQUIDMESH_RULES,
      preState,
      accounts: composed.accounts,
      amount: request.amount,
      floor: parts.providerMin,
      tip: "off",
    });
    expect(info.swap.program).toBe(parts.swap.programAddress);

    const serialized = JSON.stringify(log.entries);
    expect(serialized).not.toContain(apiKey);
    expect(serialized).not.toContain(privateKey);
    expect(serialized).not.toContain("Bearer ");
  });
});
