/**
 * Re-checks the committed stand-ins on mainnet (UPB_LIVE=1): each is still an on-curve System
 * wallet with SOL for fees whose ATA holds the token, initialised, not frozen, with no
 * delegate. Keyless and read-only: one getMultipleAccounts per stand-in.
 */
import { unixMs } from "@upb/core/model/amount";
import type { Timers } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { createRpc } from "@upb/solana/rpc/client";
import { live } from "@upb/testkit/live";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { standInsFor } from "./standins";
import { verifyStandIn } from "./verify";

const PUBLIC_RPC = new URL("https://api.mainnet-beta.solana.com");
const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};

describe.skipIf(!live())("committed stand-ins (live)", () => {
  it("still qualify on mainnet", { timeout: 120_000 }, async () => {
    const rpc = createRpc({
      url: {
        reveal: () => PUBLIC_RPC,
        origin: PUBLIC_RPC.origin,
        toString: () => PUBLIC_RPC.origin,
        toJSON: () => PUBLIC_RPC.origin,
      },
      fetch,
      clock: { now: () => unixMs(Date.now()) },
      log: captureLog(),
      timers: realTimers,
    });
    const verdicts: Record<string, string> = {};
    for (const token of REVIEWED_TOKENS) {
      for (const wallet of standInsFor(token.mint)) {
        verdicts[`${token.symbol} ${wallet}`] = (await verifyStandIn(rpc, wallet, token)) ?? "ok";
      }
    }
    const usable = REVIEWED_TOKENS.filter((t) =>
      standInsFor(t.mint).some((w) => verdicts[`${t.symbol} ${w}`] === "ok"),
    );
    // Stand-ins are traders' public wallets: balances move. One usable per listed token.
    for (const token of REVIEWED_TOKENS) {
      if (standInsFor(token.mint).length > 0)
        expect(usable, JSON.stringify(verdicts)).toContain(token);
    }
  });
});
