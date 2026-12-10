/**
 * Keyless, read-only checks against the public RPC (UPB_LIVE=1). Never signs, never sends:
 * the simulated transaction is unsigned (sigVerify false) and only moves 1 lamport from a
 * public exchange wallet to itself.
 */
import { type Address, address, getBase58Encoder } from "@solana/kit";
import { unixMs } from "@upb/core/model/amount";
import type { Timers } from "@upb/core/model/runtime";
import { live } from "@upb/testkit/live";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { jsonSourceAvailable } from "../json";
import { parseWalletSwap } from "../read/wallet-swap";
import { createRpc } from "./client";
import { testUrl } from "./test-helpers";

const PUBLIC_RPC = "https://api.mainnet-beta.solana.com";
/** The captured Jupiter buy (rpc/fixtures), 2026-12-11. */
const KNOWN_SWAP =
  "3HLjuTFTn9vWt4r7VsWt886YQLn7rbaZ5dZQ7QSfp4asPhRXRapGgmmfxnFGaRjGMAsQb8zHqAzvr5LBCDFL8ov8";
/** A large public exchange wallet used as a stand-in payer (design: reviewed stand-ins). */
const STAND_IN = address("5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9");
/**
 * The probe reads the oldest transaction of one 1,000-signature page and prints its age. On
 * 2026-12-11 the pages of Lighthouse and of Saber StableSwap both spanned under a day, so this
 * checks that the node serves the oldest row, not a 30-day depth (spike F12: 22 days seen).
 */
const PROBE = address("SSwpkEEcbUqx4vtoEByFjSkhKdCT862DNVb52nZg1UZ");
const DAY_MS = 86_400_000;

const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};

function client() {
  return createRpc({
    url: testUrl(PUBLIC_RPC),
    fetch: globalThis.fetch,
    clock: { now: () => unixMs(Date.now()) },
    timers: realTimers,
    log: captureLog(),
    timeoutMs: 20_000,
  });
}

/** An unsigned v0 message: STAND_IN pays and sends itself 1 lamport. */
function selfTransfer(blockhash: string, payer: Address): Uint8Array {
  const bytes = (text: string) => Array.from(getBase58Encoder().encode(text));
  const data = [2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0];
  const message = [
    0x80,
    1,
    0,
    1,
    2,
    ...bytes(payer),
    ...new Array(32).fill(0),
    ...bytes(blockhash),
    1,
    1,
    2,
    0,
    0,
    data.length,
    ...data,
    0,
  ];
  return Uint8Array.from([1, ...new Array(64).fill(0), ...message]);
}

describe.skipIf(!live())("public RPC (keyless)", () => {
  it("passes context.source to JSON.parse revivers on this Node", () => {
    expect(jsonSourceAvailable()).toBe(true);
  });

  it("reads a known swap the same way as its capture", async () => {
    const [tx] = await client().getTransactions([KNOWN_SWAP]);
    if (!tx) throw new Error("the known swap is no longer served");
    const swap = parseWalletSwap(tx, tx.feePayer);
    expect(swap).toMatchObject({
      ok: true,
      swap: { sell: { raw: 1_207_384n }, buy: { raw: 1_355_270_571n } },
    });
  });

  it("serves the oldest transaction of a 1,000-signature page (history depth)", async () => {
    const rpc = client();
    const page = await rpc.getSignaturesForAddress(PROBE, { limit: 1000 });
    const oldest = page.at(-1);
    if (!oldest?.blockTime) throw new Error("no dated signature");
    const [tx] = await rpc.getTransactions([oldest.signature]);
    const days = Math.floor((Date.now() - oldest.blockTime) / DAY_MS);
    process.stdout.write(`history depth probe: ${days} days, served: ${tx !== null}\n`);
    expect(tx?.signature).toBe(oldest.signature);
  });

  it("simulates an unsigned message with fee, balances and post-state", async () => {
    const rpc = client();
    const { blockhash } = await rpc.getLatestBlockhash();
    const sim = await rpc.simulateTransaction(selfTransfer(blockhash, STAND_IN), [STAND_IN]);
    expect(sim.err).toBeNull();
    expect(sim.balances.fee).toBe(5_000n);
    expect(sim.balances.accountKeys).toHaveLength(2);
    expect(sim.balances.preLamports[0]).toBeGreaterThan(0n);
    expect(sim.accounts[0]?.address).toBe(STAND_IN);
    expect(sim.unitsConsumed).not.toBeNull();
  });
});
