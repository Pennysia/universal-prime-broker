/**
 * Wallet balances wire schema (GET /api/v1/balances?owner=...): native SOL in lamports and
 * non-zero reviewed-token ATA balances as raw amounts (decimal strings on the wire, bigint
 * in the model).
 */
import * as v from "valibot";
import { isAddress, type Lamports, type Raw, type UnixMs, type Wallet } from "../model/amount";
import {
  LamportsSchema,
  RawSchema,
  UnixMsSchema,
  WalletSchema,
  type WireSchema,
} from "./primitives";

export interface WalletBalances {
  owner: Wallet;
  lamports: Lamports;
  tokens: Record<string, Raw>;
  fetchedAt: UnixMs;
}

const MintKeySchema = v.pipe(v.string(), v.check(isAddress, "not a 32-byte base58 address"));

/** GET /api/v1/balances?owner=<wallet> */
export const BalancesQuerySchema: WireSchema<{ owner: Wallet }> = v.strictObject({
  owner: WalletSchema,
});

export const WalletBalancesSchema: WireSchema<WalletBalances> = v.object({
  owner: WalletSchema,
  lamports: LamportsSchema,
  tokens: v.pipe(
    v.record(MintKeySchema, RawSchema),
    v.check((rec) => Object.keys(rec).length <= 500, "too many tokens"),
  ),
  fetchedAt: UnixMsSchema,
});
