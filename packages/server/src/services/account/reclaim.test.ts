import { encodeBase64 } from "@upb/core/contract/transaction";
import { lamports, mint as toMint } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { SPL_ACCOUNT_RENT, SYSTEM_PROGRAM } from "@upb/solana/constants";
import { deriveAta, tokenProgramOf } from "@upb/solana/tx/ata";
import { signedTransaction } from "@upb/solana/tx/serialize";
import { tokenAccount } from "@upb/solana/tx/testing";
import type { AccountInfo, Address, SimResult } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { routeHarness } from "../../http/testing";
import { createReclaimRoutes } from "./reclaim";

const BLOCKHASH = "11111111111111111111111111111111";

function jsonPost(path: string, body: unknown): Request {
  return new Request(`http://test.local${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://test.local" },
    body: JSON.stringify(body),
  });
}

describe("account/reclaim routes", () => {
  it("scans empty ATAs, builds & simulates exact-bytes reclaim tx, and submits only valid signatures", async () => {
    const kp = testKeypair(77);
    const wallet = kp.wallet as unknown as Address;
    const usdc = REVIEWED_TOKENS.find((t) => t.symbol === "USDC");
    const jup = REVIEWED_TOKENS.find((t) => t.symbol === "JUP");
    if (!usdc || !jup) throw new Error("expected USDC and JUP");
    const usdcAta = await deriveAta(wallet, usdc.mint, tokenProgramOf(usdc.program));
    const jupAta = await deriveAta(wallet, jup.mint, tokenProgramOf(jup.program));

    const preWalletLamports = lamports(50_000_000n);
    const accountsByAddr = new Map<string, AccountInfo>([
      [
        wallet,
        {
          address: wallet,
          lamports: preWalletLamports,
          owner: SYSTEM_PROGRAM,
          data: new Uint8Array(),
          executable: false,
          space: 0n,
        },
      ],
      [
        usdcAta,
        tokenAccount(
          usdcAta,
          {
            mint: toMint(usdc.mint),
            owner: wallet,
            amount: 0n,
          },
          SPL_ACCOUNT_RENT,
        ),
      ],
      [
        jupAta,
        tokenAccount(
          jupAta,
          {
            mint: toMint(jup.mint),
            owner: wallet,
            amount: 500n,
          },
          SPL_ACCOUNT_RENT,
        ),
      ],
    ]);

    const sentWires: Uint8Array[] = [];
    const clock = fixedClock();
    const log = captureLog();
    const timers = fakeTimers(clock);
    const routes = createReclaimRoutes({
      clock,
      random: (n) => new Uint8Array(n).fill(7),
      tokens: [usdc, jup],
      rpc: {
        async getLatestBlockhash() {
          return { blockhash: BLOCKHASH, lastValidBlockHeight: 500n, contextSlot: 1n };
        },
        async getMultipleAccounts(addrs: readonly Address[]) {
          return addrs.map((a) => accountsByAddr.get(a) ?? null);
        },
        async simulateTransaction(
          _wire: Uint8Array,
          addrs: readonly Address[],
        ): Promise<SimResult> {
          return {
            err: null,
            logs: [],
            unitsConsumed: 8_000n,
            balances: {
              accountKeys: [...addrs],
              preLamports: [preWalletLamports, lamports(SPL_ACCOUNT_RENT)],
              postLamports: [lamports(preWalletLamports + SPL_ACCOUNT_RENT - 5_055n), lamports(0n)],
              preTokens: [],
              postTokens: [],
              fee: lamports(5_055n),
            },
            accounts: [
              {
                address: wallet,
                lamports: lamports(preWalletLamports + SPL_ACCOUNT_RENT - 5_055n),
                owner: SYSTEM_PROGRAM,
                data: new Uint8Array(),
                executable: false,
                space: 0n,
              },
              null,
            ],
            inner: [],
          };
        },
        async sendTransaction(wire: Uint8Array) {
          sentWires.push(wire);
          return "reclaimSig11111111111111111111111111111111111111";
        },
      },
    });
    const app = routeHarness(routes, { clock, log, timers });

    // 1. Scan finds empty USDC ATA and ignores non-empty JUP ATA.
    const scanRes = await app.fetch(`/api/v1/reclaim/${wallet}`);
    expect(scanRes.status).toBe(200);
    const scan = (await scanRes.json()) as {
      accounts: { ata: string; symbol: string; lamports: string }[];
      totalLamports: string;
    };
    expect(scan.accounts).toHaveLength(1);
    expect(scan.accounts[0]?.symbol).toBe("USDC");
    expect(scan.totalLamports).toBe(SPL_ACCOUNT_RENT.toString());

    // 2. Building on non-empty JUP ATA fails closed (422 policy_refused).
    const badBuild = await app.fetch(jsonPost("/api/v1/reclaim/build", { wallet, atas: [jupAta] }));
    expect(badBuild.status).toBe(422);

    // 3. Building on empty USDC ATA succeeds.
    const buildRes = await app.fetch(
      jsonPost("/api/v1/reclaim/build", { wallet, atas: [usdcAta] }),
    );
    expect(buildRes.status).toBe(200);
    const built = (await buildRes.json()) as {
      ticketId: string;
      messageBase64: string;
      summary: { accountCount: number; netReclaimedLamports: string };
    };
    expect(built.summary.accountCount).toBe(1);
    expect(BigInt(built.summary.netReclaimedLamports)).toBeGreaterThan(0n);

    // 4. Tampered bytes are refused; valid signature submits and broadcasts exact server wire.
    const msgBytes = Uint8Array.from(Buffer.from(built.messageBase64, "base64"));
    const sig = await kp.sign(msgBytes);
    const tampered = Uint8Array.from(msgBytes);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0xff;
    const badSubmit = await app.fetch(
      jsonPost("/api/v1/reclaim/submit", {
        ticketId: built.ticketId,
        signedTransaction: encodeBase64(signedTransaction(sig, tampered)),
      }),
    );
    expect(badSubmit.status).toBe(400);

    const okSubmit = await app.fetch(
      jsonPost("/api/v1/reclaim/submit", {
        ticketId: built.ticketId,
        signedTransaction: encodeBase64(signedTransaction(sig, msgBytes)),
      }),
    );
    expect(okSubmit.status).toBe(200);
    const submitted = (await okSubmit.json()) as { signature: string; status: string };
    expect(submitted.status).toBe("submitted");
    expect(sentWires).toHaveLength(1);
  });
});
