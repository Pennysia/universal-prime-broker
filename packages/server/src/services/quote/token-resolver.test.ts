import { lamports, mint, unixMs } from "@upb/core/model/amount";
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import type { AccountInfo, Address } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { createTokenResolver, parseSafeMintAccount, TOKEN_RESOLVER_TTL_MS } from "./token-resolver";

const NOW = unixMs(1_797_000_000_000);
const SOL_MINT = mint("So11111111111111111111111111111111111111112");
const LINK_MINT = mint("LinkhB3afbBKb2EQQu7s7umdZceV3wcvAUJhQAfQ23L");
const HOOK_MINT = mint("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

function makeMintAccount(opts: {
  address: string;
  owner: Address;
  decimals: number;
  initialized?: boolean;
  t22ExtensionType?: number;
}): AccountInfo {
  const len = opts.t22ExtensionType !== undefined ? 174 : 82;
  const data = new Uint8Array(len);
  data[44] = opts.decimals;
  data[45] = opts.initialized === false ? 0 : 1;
  if (opts.t22ExtensionType !== undefined) {
    data[165] = 1; // Mint AccountType
    const view = new DataView(data.buffer);
    view.setUint16(166, opts.t22ExtensionType, true);
    view.setUint16(168, 4, true);
  }
  return {
    address: opts.address as Address,
    owner: opts.owner,
    lamports: lamports(1_461_600n),
    executable: false,
    data,
    space: BigInt(len),
  };
}

describe("quote/token-resolver", () => {
  it("parses safe SPL and Token-2022 mints and refuses uninitialized or dangerous Token-2022 extensions", () => {
    expect(
      parseSafeMintAccount(
        makeMintAccount({ address: LINK_MINT, owner: TOKEN_PROGRAM, decimals: 8 }),
      ),
    ).toEqual({ decimals: 8, program: "spl-token" });

    // Safe Token-2022 extension (e.g. MetadataPointer = 18) is allowed.
    expect(
      parseSafeMintAccount(
        makeMintAccount({
          address: HOOK_MINT,
          owner: TOKEN_2022_PROGRAM,
          decimals: 6,
          t22ExtensionType: 18,
        }),
      ),
    ).toEqual({ decimals: 6, program: "token-2022" });

    // Dangerous extensions refused: PermanentDelegate (12), TransferHook (14), NonTransferable (9).
    for (const badExt of [9, 12, 14]) {
      expect(
        parseSafeMintAccount(
          makeMintAccount({
            address: HOOK_MINT,
            owner: TOKEN_2022_PROGRAM,
            decimals: 6,
            t22ExtensionType: badExt,
          }),
        ),
      ).toBeNull();
    }

    // Uninitialized mint refused.
    expect(
      parseSafeMintAccount(
        makeMintAccount({
          address: LINK_MINT,
          owner: TOKEN_PROGRAM,
          decimals: 8,
          initialized: false,
        }),
      ),
    ).toBeNull();
  });

  it("resolves reviewed tokens synchronously with 0 RPC calls and caches verified ecosystem mints for 1h", async () => {
    const clock = fixedClock(NOW);
    let rpcCalls = 0;
    const resolver = createTokenResolver({
      clock,
      rpc: {
        async getMultipleAccounts(addrs) {
          rpcCalls += 1;
          return addrs.map((a) =>
            a === (LINK_MINT as string as Address)
              ? makeMintAccount({ address: LINK_MINT, owner: TOKEN_PROGRAM, decimals: 8 })
              : null,
          );
        },
      },
      coingecko: {
        solanaPlatformIndex: async () => ({
          ok: true,
          value: {
            byCoinId: new Map([["chainlink", LINK_MINT]]),
            byMint: new Map([[LINK_MINT, { id: "chainlink", symbol: "LINK", name: "Chainlink" }]]),
            observedAt: NOW,
          },
        }),
      },
    });

    // Reviewed token: 0 RPC calls
    const sol = await resolver.resolve(SOL_MINT);
    expect(sol?.symbol).toBe("SOL");
    expect(rpcCalls).toBe(0);

    // Dynamic ecosystem token: single-flight & 1h cached
    const [a, b] = await Promise.all([resolver.resolve(LINK_MINT), resolver.resolve(LINK_MINT)]);
    expect(a).toMatchObject({
      mint: LINK_MINT,
      symbol: "LINK",
      decimals: 8,
      program: "spl-token",
      coingeckoId: "chainlink",
    });
    expect(b).toEqual(a);
    expect(rpcCalls).toBe(1);

    clock.advance(TOKEN_RESOLVER_TTL_MS - 1);
    expect((await resolver.resolve(LINK_MINT))?.symbol).toBe("LINK");
    expect(rpcCalls).toBe(1);

    // Unlisted unknown mint fails closed with null without calling RPC
    expect(await resolver.resolve(HOOK_MINT)).toBeNull();
    expect(rpcCalls).toBe(1);
  });
});
