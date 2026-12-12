import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { hasForbiddenTokenApproval } from "./pacifica";
import {
  deriveEmberVault,
  derivePhoenixGlobalVault,
  derivePhoenixTrader,
  EMBER_PROGRAM_ID,
  emberDepositIx,
  emberWithdrawIx,
  PHOENIX_PERPS_PROGRAM_ID,
  phoenixDepositFundsIx,
  phoenixDiscriminator,
  phoenixWithdrawFundsIx,
} from "./phoenix-perps";

const OWNER = address("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const EXCHANGE_KEYS = {
  globalTraderIndex: [address("11111111111111111111111111111111")],
  activeTraderBuffer: [address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")],
  perpAssetMap: address("SysvarRent111111111111111111111111111111111"),
  withdrawQueue: address("SysvarC1ock11111111111111111111111111111111"),
};

describe("solana/perps/phoenix-perps", () => {
  it("derives Phoenix Trader, Global Vault, and Ember Vault PDAs cleanly", async () => {
    const trader0 = await derivePhoenixTrader(OWNER, 0, 0);
    const trader1 = await derivePhoenixTrader(OWNER, 1, 0);
    const vault = await derivePhoenixGlobalVault();
    const emberVault = await deriveEmberVault();
    expect(trader0).not.toBe(trader1);
    expect(vault.length).toBeGreaterThanOrEqual(32);
    expect(emberVault.startsWith("FKcEb4")).toBe(true);
  });

  it("encodes Ember deposit/withdraw and Phoenix deposit_funds/withdraw_funds with zero approvals", async () => {
    const dep = await emberDepositIx(OWNER, 50_000_000n);
    expect(dep.programAddress).toBe(EMBER_PROGRAM_ID);
    expect(dep.accounts).toHaveLength(8);
    expect(dep.data.length).toBe(16);
    expect(dep.data.subarray(0, 8)).toEqual(phoenixDiscriminator("deposit"));

    const wd = await emberWithdrawIx(OWNER, 50_000_000n);
    expect(wd.programAddress).toBe(EMBER_PROGRAM_ID);
    expect(wd.accounts).toHaveLength(8);
    // Borsh Option<u64>: 8-byte disc + 1-byte Some tag (1) + 8-byte u64 = 17 bytes
    expect(wd.data.length).toBe(17);
    expect(wd.data[8]).toBe(1);
    expect(wd.data.subarray(0, 8)).toEqual(phoenixDiscriminator("withdraw"));

    const depFunds = await phoenixDepositFundsIx(OWNER, 50_000_000n, EXCHANGE_KEYS);
    expect(depFunds.programAddress).toBe(PHOENIX_PERPS_PROGRAM_ID);
    expect(depFunds.data.subarray(0, 8)).toEqual(phoenixDiscriminator("deposit_funds"));

    const wdFunds = await phoenixWithdrawFundsIx(OWNER, 50_000_000n, EXCHANGE_KEYS);
    expect(wdFunds.programAddress).toBe(PHOENIX_PERPS_PROGRAM_ID);
    expect(wdFunds.data.subarray(0, 8)).toEqual(phoenixDiscriminator("withdraw_funds"));

    expect(hasForbiddenTokenApproval([dep, wd, depFunds, wdFunds])).toBe(false);
  });
});
