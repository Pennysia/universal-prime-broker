import { unixMs, wallet as walletAddress } from "@upb/core/model/amount";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signPrivyTransaction } from "./privy-helpers";
import { WalletError } from "./signing";

const WALLET = walletAddress("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

describe("signPrivyTransaction expiry timeout", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("rejects with WalletError('expired') when the Privy sign modal hangs past ticket expiry", async () => {
    vi.useFakeTimers();
    const now = 1_797_000_000_000;
    const hungSign = () => new Promise<{ signedTransaction: Uint8Array }>(() => {});
    const pending = signPrivyTransaction(
      { address: WALLET },
      WALLET,
      hungSign,
      new Uint8Array([1, 2, 3]),
      unixMs(now + 15_000),
      now,
    );
    const caught = pending.catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(15_000);
    const err = await caught;
    expect(err).toBeInstanceOf(WalletError);
    expect((err as WalletError).code).toBe("expired");
  });
});
