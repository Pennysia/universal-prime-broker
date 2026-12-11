/**
 * Live smoke for the Hashflow RFQ provider (UPB_LIVE=1 with HASHFLOW_API_KEY and HASHFLOW_SOURCE).
 * Read-only: quotes SOL → USDC indicatively (price levels) without a wallet, and only when
 * HASHFLOW_TEST_WALLET is explicitly configured builds a firm /rfq trade instruction for that
 * wallet, composes it, and verifies checkPolicy accepts it. Never uses a stand-in, never signs,
 * never sends, and never prints a key or Authorization header.
 */
import type { Address } from "@solana/kit";
import { floorAfterSlippage } from "@upb/core/bps";
import {
  lamports,
  microLamportsPerCu,
  mint,
  raw,
  unixMs,
  type Wallet,
  wallet,
} from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Secret, Timers } from "@upb/core/model/runtime";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import { compileV0, staticPolicyKeys } from "@upb/solana/tx/compile";
import { compose } from "@upb/solana/tx/compose";
import { checkPolicy, writableAccounts } from "@upb/solana/tx/policy/check";
import type { AccountInfo, Rpc } from "@upb/solana/types";
import { liveKey } from "@upb/testkit/live";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { buildRegistry } from "../registry";
import type { ProviderContext } from "../types";
import { HASHFLOW_ENTRY } from "./entry";
import { HASHFLOW_RULES } from "./rules";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BLOCKHASH = "11111111111111111111111111111111";

const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};
const clock = { now: () => unixMs(Date.now()) };
const noRpc = new Proxy({} as Rpc, {
  get: (_target, method) => () => {
    throw new Error(`hashflow live test makes no RPC calls, got rpc.${String(method)}`);
  },
});

const wrapSecret = (value: string): Secret => ({
  reveal: () => value,
  toString: () => "***",
  toJSON: () => "***",
});

const indicativeRequest: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: null,
};

function createLiveProvider(key: string, src: string) {
  const registry = buildRegistry(
    {
      hashflow: {
        key: wrapSecret(key),
        secret: null,
        passphrase: null,
        project: src,
      },
    },
    { clock, timers: realTimers, rpc: noRpc },
    [HASHFLOW_ENTRY],
  );
  const provider = registry.get("hashflow");
  if (provider === null) throw new Error("hashflow not enabled in registry");
  return provider;
}

function createLiveCtx(): ProviderContext {
  return {
    fetch,
    clock,
    log: captureLog(),
    signal: AbortSignal.timeout(20_000),
  };
}

const apiKey = liveKey("HASHFLOW_API_KEY");
const source = liveKey("HASHFLOW_SOURCE");
const configuredWallet = liveKey("HASHFLOW_TEST_WALLET");

describe.skipIf(apiKey === null || source === null)("hashflow provider (live)", () => {
  it("quotes SOL → USDC indicatively from /price-levels without a wallet", {
    timeout: 30_000,
  }, async () => {
    if (apiKey === null || source === null) return;
    const provider = createLiveProvider(apiKey, source);
    const quoted = await provider.quote(indicativeRequest, createLiveCtx());
    if (!quoted.ok) throw new Error(`quote failed: ${quoted.status}`);
    expect(quoted.quote.out).toBeGreaterThan(0n);
    expect(quoted.quote.expiresAt).toBeNull();
  });

  it.skipIf(configuredWallet === null)(
    "builds a firm /rfq trade for HASHFLOW_TEST_WALLET and passes checkPolicy",
    { timeout: 45_000 },
    async () => {
      if (apiKey === null || source === null || configuredWallet === null) return;
      const provider = createLiveProvider(apiKey, source);
      const taker: Wallet = wallet(configuredWallet);
      const ctx = createLiveCtx();

      const quoted = await provider.quote(indicativeRequest, ctx);
      if (!quoted.ok) throw new Error(`quote failed: ${quoted.status}`);
      expect(quoted.quote.out).toBeGreaterThan(0n);

      const built = await provider.build(quoted.quote, taker, ctx);
      if (!built.ok) throw new Error(`build failed: ${built.status}`);
      const { parts } = built;
      const accounts = await takerAccounts(taker, SOL, USDC);
      if (accounts === null) throw new Error("reviewed mints");
      expect(parts.sourceAccount).toBe(accounts.source);
      expect(parts.destinationAccount).toBe(accounts.destination);

      const floor = floorAfterSlippage(quoted.quote.out, indicativeRequest.slippageBps);
      const composed = await compose({
        wallet: accounts.taker,
        sell: { mint: SOL, program: TOKEN_PROGRAM },
        buy: { mint: USDC, program: TOKEN_PROGRAM },
        amount: indicativeRequest.amount,
        floor,
        parts,
        budget: {
          limit: 600_000,
          price: microLamportsPerCu(1_000n),
          priority: lamports(600n),
        },
        tip: null,
      });
      const compiled = compileV0({
        payer: accounts.taker,
        instructions: composed.instructions,
        blockhash: BLOCKHASH,
        tables: [],
        keepStatic: staticPolicyKeys(composed.instructions, parts.swap),
      });
      const preState = new Map<Address, AccountInfo | null>();
      for (const key of writableAccounts(composed.instructions)) preState.set(key, null);

      const info = checkPolicy({
        message: compiled.message,
        tables: [],
        rules: HASHFLOW_RULES,
        preState,
        accounts: composed.accounts,
        amount: indicativeRequest.amount,
        floor,
        tip: "off",
      });
      expect(info.swap.discriminator.name).toBe("trade");
    },
  );
});
