import { WalletBalancesSchema } from "@upb/core/contract/balances";
import { decode } from "@upb/core/contract/codec";
import { lamports, mint, type TokenInfo } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import { deriveAta, tokenProgramOf } from "@upb/solana/tx/ata";
import type { AccountInfo, Address } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { errorCode, routeHarness } from "../../http/testing";
import { unwiredRpc } from "../../infra/unwired";
import { balancesRoute } from "./balances";

const OWNER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU" as Address;

function tokenAccountData(amount: bigint, length = 165): Uint8Array {
  const buf = new Uint8Array(length);
  if (length >= 72) {
    new DataView(buf.buffer).setBigUint64(64, amount, true);
  }
  return buf;
}

function account(addr: Address, owner: Address, data: Uint8Array, sols = 0n): AccountInfo {
  return {
    address: addr,
    lamports: lamports(sols),
    owner,
    data,
    executable: false,
    space: BigInt(data.length),
  };
}

function setup(
  tokens: readonly TokenInfo[],
  getMultipleAccounts: (addrs: readonly Address[]) => Promise<(AccountInfo | null)[]>,
) {
  const clock = fixedClock();
  const log = captureLog();
  const timers = fakeTimers(clock);
  const rpc = { ...unwiredRpc(), getMultipleAccounts };
  const app = routeHarness([balancesRoute({ rpc, clock, tokens })], { clock, log, timers });
  return { app, clock };
}

describe("GET /api/v1/balances", () => {
  it("reads SOL lamports and non-zero ATA balances in one getMultipleAccounts call", async () => {
    const splToken = REVIEWED_TOKENS[1] as TokenInfo; // USDC (spl-token)
    const zeroToken = REVIEWED_TOKENS[2] as TokenInfo; // USDT (zero balance)
    const token2022: TokenInfo = {
      ...splToken,
      mint: mint("2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo"),
      symbol: "PYUSD",
      name: "PayPal USD",
      program: "token-2022",
    };
    const wrongOwnerToken = REVIEWED_TOKENS[3] as TokenInfo; // JUP
    const shortDataToken = REVIEWED_TOKENS[4] as TokenInfo; // BONK
    const tokens = [splToken, zeroToken, token2022, wrongOwnerToken, shortDataToken];

    const expectedAtas = await Promise.all(
      tokens.map((t) => deriveAta(OWNER, t.mint, tokenProgramOf(t.program))),
    );
    const rpcCalls: Address[][] = [];
    const { app, clock } = setup(tokens, async (addrs) => {
      rpcCalls.push([...addrs]);
      return [
        account(OWNER, SYSTEM_PROGRAM, new Uint8Array(0), 2_500_000_000n),
        account(expectedAtas[0] as Address, TOKEN_PROGRAM, tokenAccountData(12_345_678n)),
        account(expectedAtas[1] as Address, TOKEN_PROGRAM, tokenAccountData(0n)),
        account(
          expectedAtas[2] as Address,
          TOKEN_2022_PROGRAM,
          tokenAccountData(9_007_199_254_740_993n, 170),
        ),
        // Wrong program owner (Token-2022 for an SPL token): must be ignored.
        account(expectedAtas[3] as Address, TOKEN_2022_PROGRAM, tokenAccountData(999n)),
        // Too short (< 72 bytes): must be ignored.
        account(expectedAtas[4] as Address, TOKEN_PROGRAM, new Uint8Array(71)),
      ];
    });

    const response = await app.fetch(`/api/v1/balances?owner=${OWNER}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]).toEqual([OWNER, ...expectedAtas]);

    const decoded = decode(WalletBalancesSchema, await response.text());
    if (!decoded.ok) throw new Error(decoded.issues.join("; "));
    expect(decoded.value).toEqual({
      owner: OWNER,
      lamports: 2_500_000_000n,
      tokens: {
        [splToken.mint]: 12_345_678n,
        [token2022.mint]: 9_007_199_254_740_993n,
      },
      fetchedAt: clock.now(),
    });
  });

  it("returns 0 lamports and empty tokens for an unfunded wallet", async () => {
    const { app } = setup(REVIEWED_TOKENS, async (addrs) => addrs.map(() => null));
    const response = await app.fetch(`/api/v1/balances?owner=${OWNER}`);
    expect(response.status).toBe(200);
    const decoded = decode(WalletBalancesSchema, await response.text());
    if (!decoded.ok) throw new Error(decoded.issues.join("; "));
    expect(decoded.value.lamports).toBe(0n);
    expect(decoded.value.tokens).toEqual({});
  });

  it("rejects missing, invalid, or repeated owner params with 400 bad_request", async () => {
    let calls = 0;
    const { app } = setup(REVIEWED_TOKENS, async (addrs) => {
      calls += 1;
      return addrs.map(() => null);
    });

    for (const url of [
      "/api/v1/balances",
      "/api/v1/balances?owner=not-a-wallet",
      `/api/v1/balances?owner=${OWNER}&owner=${OWNER}`,
      `/api/v1/balances?owner=${OWNER}&extra=1`,
    ]) {
      const response = await app.fetch(url);
      expect(response.status, url).toBe(400);
      expect(await errorCode(response), url).toBe("bad_request");
    }
    expect(calls).toBe(0);
  });

  it("fails closed when the RPC fails or returns the wrong account count", async () => {
    const rpcDown = setup(REVIEWED_TOKENS, async () => {
      throw new ApiError("upstream_unavailable", "rpc down");
    });
    const downRes = await rpcDown.app.fetch(`/api/v1/balances?owner=${OWNER}`);
    expect(downRes.status).toBe(502);
    expect(await errorCode(downRes)).toBe("upstream_unavailable");

    const shortRpc = setup(REVIEWED_TOKENS, async () => [null]);
    const shortRes = await shortRpc.app.fetch(`/api/v1/balances?owner=${OWNER}`);
    expect(shortRes.status).toBe(502);
    expect(await errorCode(shortRes)).toBe("upstream_unavailable");
  });
});
