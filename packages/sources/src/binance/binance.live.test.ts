/**
 * Keyed live smoke for Binance Wallet Web3 Trading API (UPB_LIVE=1 + BINANCE_API_KEY +
 * BINANCE_API_SECRET): quotes 0.1 wSOL → USDC without a wallet, builds swap parts for a
 * committed stand-in that holds SOL, resolves its lookup tables read-only on chain, composes
 * the guarded v0 transaction and verifies it passes checkPolicy. Never signs, sends, or prints
 * any key, secret, signature, or signed header.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import {
  lamports,
  type Mint,
  microLamportsPerCu,
  mint,
  raw,
  unixMs,
  type Wallet,
} from "@upb/core/model/amount";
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
import { standInsFor } from "../standins/standins";
import type { ProviderContext } from "../types";
import { BINANCE_ENTRY } from "./entry";
import { BINANCE_RULES } from "./rules";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const PUBLIC_RPC = "https://api.mainnet-beta.solana.com";
const DUMMY_BLOCKHASH = "11111111111111111111111111111111";

const apiKey = liveKey("BINANCE_API_KEY");
const apiSecret = liveKey("BINANCE_API_SECRET");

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

describe.skipIf(liveKey("BINANCE_API_KEY") === null || liveKey("BINANCE_API_SECRET") === null)(
  "Binance Wallet (live)",
  () => {
    const standIn = standInsFor(SOL as Mint)[0] as Wallet | undefined;

    it("quotes wSOL → USDC, builds one swap instruction for a stand-in, and passes policy", {
      timeout: 45_000,
    }, async () => {
      if (apiKey === null || apiSecret === null) {
        throw new Error("missing Binance credentials");
      }
      expect(standIn).toBeDefined();
      const taker = standIn as Wallet;
      const rpc = readOnlyRpc();
      const log = captureLog();
      const registry = buildRegistry(
        {
          binance: {
            key: wrapSecret(apiKey),
            secret: wrapSecret(apiSecret),
            passphrase: null,
            project: null,
          },
        },
        { clock, timers: realTimers, rpc },
        [BINANCE_ENTRY],
      );
      const provider = registry.get("binance");
      expect(provider).not.toBeNull();
      if (provider === null) return;

      const request: QuoteRequest = {
        sell: SOL,
        buy: USDC,
        amount: raw(100_000_000n),
        slippageBps: 50,
        taker: null,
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

      const rule = BINANCE_RULES.find((r) => r.program === parts.swap.programAddress);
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
        rules: BINANCE_RULES,
        preState,
        accounts: composed.accounts,
        amount: request.amount,
        floor: parts.providerMin,
        tip: "off",
      });
      expect(info.swap.program).toBe(parts.swap.programAddress);

      const serialized = JSON.stringify(log.entries);
      expect(serialized).not.toContain(apiKey);
      expect(serialized).not.toContain(apiSecret);
    });
  },
);
