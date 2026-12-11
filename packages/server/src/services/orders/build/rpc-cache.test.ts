import { TOKEN_ACCOUNT_SIZE } from "@upb/core/fees";
import { lamports, mint, raw, unixMs } from "@upb/core/model/amount";
import { TOKEN_2022_PROGRAM } from "@upb/solana/constants";
import type { Blockhash } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { AMOUNT, FLOOR, ROUTER_RULE, routerParts, USDC_LEG } from "../testing";
import { fakeChain } from "../testing-chain";
import { asAddress } from "../testing-world";
import { legOf } from "./order";
import { prepare } from "./pipeline";
import {
  BLOCKHASH_CACHE_TTL_MS,
  createBlockhashCache,
  createRentCache,
  RENT_CACHE_TTL_MS,
} from "./rpc-cache";

const TAKER = testKeypair().wallet;
/** PUMP is a reviewed Token-2022 mint. */
const PUMP_MINT = mint("pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn");

describe("orders/build/rpc-cache", () => {
  it("deduplicates concurrent rent reads and caches per account size for 1 h", async () => {
    const clock = fixedClock(unixMs(1_796_900_000_000));
    let calls = 0;
    let fail = true;
    const rpc = {
      async getMinimumBalanceForRentExemption(size: number) {
        calls += 1;
        if (fail) throw new Error("rpc down");
        return lamports(size === 170 ? 2_074_080n : 2_039_280n);
      },
    };
    const rent = createRentCache(rpc, clock);

    // Failures are never cached.
    await expect(rent(165)).rejects.toThrow("rpc down");
    expect(calls).toBe(1);

    fail = false;
    const [a, b, c] = await Promise.all([rent(165), rent(165), rent(170)]);
    expect(a).toBe(2_039_280n);
    expect(b).toBe(2_039_280n);
    expect(c).toBe(2_074_080n);
    expect(calls).toBe(3);

    // Within 1 h TTL, no additional RPC calls.
    clock.advance(RENT_CACHE_TTL_MS - 1);
    expect(await rent(165)).toBe(2_039_280n);
    expect(calls).toBe(3);

    // After 1 h TTL, refreshes.
    clock.advance(2);
    expect(await rent(165)).toBe(2_039_280n);
    expect(calls).toBe(4);
  });

  it("deduplicates concurrent getLatestBlockhash calls with 8 s TTL and preserves fetchedAt", async () => {
    const clock = fixedClock(unixMs(1_796_900_000_000));
    let calls = 0;
    let fail = true;
    const rpc = {
      async getLatestBlockhash(): Promise<Blockhash> {
        calls += 1;
        if (fail) throw new Error("rpc down");
        return {
          blockhash: `bh-${calls}`,
          lastValidBlockHeight: BigInt(100 + calls),
          contextSlot: BigInt(500 + calls),
        };
      },
    };
    const latestBlockhash = createBlockhashCache(rpc, clock);

    await expect(latestBlockhash()).rejects.toThrow("rpc down");
    expect(calls).toBe(1);

    fail = false;
    const t0 = clock.now();
    const [first, second] = await Promise.all([latestBlockhash(), latestBlockhash()]);
    expect(calls).toBe(2);
    expect(first.blockhash.blockhash).toBe("bh-2");
    expect(second.blockhash.blockhash).toBe("bh-2");
    expect(first.fetchedAt).toBe(t0);

    // 5 s later: still cached, and fetchedAt remains t0 (conservative ticket expiry).
    clock.advance(5_000);
    const cached = await latestBlockhash();
    expect(calls).toBe(2);
    expect(cached.fetchedAt).toBe(t0);

    // Past 8 s TTL: refreshes.
    clock.advance(BLOCKHASH_CACHE_TTL_MS);
    const refreshed = await latestBlockhash();
    expect(calls).toBe(3);
    expect(refreshed.blockhash.blockhash).toBe("bh-3");
    expect(refreshed.fetchedAt).toBe(clock.now());
  });

  it("builds, checks policy, and simulates a Token-2022 output leg (USDC -> PUMP) with cached RPC", async () => {
    const pumpLeg = legOf(PUMP_MINT);
    expect(pumpLeg.program).toBe(TOKEN_2022_PROGRAM);

    const clock = fixedClock(unixMs(1_796_900_000_000));
    const chain = await fakeChain({
      wallet: asAddress(TAKER),
      sell: USDC_LEG,
      buy: pumpLeg,
      amount: AMOUNT,
    });
    const rent = createRentCache(chain, clock);
    const latestBlockhash = createBlockhashCache(chain, clock);
    const parts = await routerParts(TAKER, USDC_LEG, pumpLeg);
    const input = {
      taker: TAKER,
      sell: USDC_LEG,
      buy: pumpLeg,
      amount: AMOUNT,
      floor: raw(FLOOR),
      parts,
      rules: [ROUTER_RULE],
    };

    const deps = {
      rpc: chain,
      clock,
      random: (n: number) => new Uint8Array(n).fill(7),
      senderOn: false,
      rent,
      latestBlockhash,
    };

    const first = await prepare(deps, input);
    expect(first.composed.accounts.buy.program).toBe(TOKEN_2022_PROGRAM);
    expect(chain.count("getMinimumBalanceForRentExemption")).toBe(1);
    expect(chain.calls.find((c) => c.method === "getMinimumBalanceForRentExemption")?.args[0]).toBe(
      TOKEN_ACCOUNT_SIZE["token-2022"],
    );
    expect(chain.count("getLatestBlockhash")).toBe(1);

    // Second build 2 s later reuses both cached rent and cached blockhash (0 extra RPC calls).
    clock.advance(2_000);
    const second = await prepare(deps, input);
    expect(second.blockhashAt).toBe(first.blockhashAt);
    expect(chain.count("getMinimumBalanceForRentExemption")).toBe(1);
    expect(chain.count("getLatestBlockhash")).toBe(1);
  });
});
