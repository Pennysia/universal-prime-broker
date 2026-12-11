/**
 * GET /api/v1/balances?owner=<wallet>: native SOL lamports and non-zero ATA balances for the
 * reviewed tokens in a single getMultipleAccounts RPC call.
 */
import {
  BalancesQuerySchema,
  type WalletBalances,
  WalletBalancesSchema,
} from "@upb/core/contract/balances";
import { asSchema } from "@upb/core/contract/codec";
import { lamports, raw, type TokenInfo, type Wallet } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock } from "@upb/core/model/runtime";
import { deriveAta, tokenProgramOf } from "@upb/solana/tx/ata";
import type { Address, Rpc } from "@upb/solana/types";
import type { Route } from "../../http/types";
import { wire } from "./wire";

const TOKEN_AMOUNT_OFFSET = 64;
const MIN_TOKEN_ACCOUNT_BYTES = 72;

function readU64Le(data: Uint8Array, offset: number): bigint {
  const view = new DataView(data.buffer, data.byteOffset + offset, 8);
  return view.getBigUint64(0, true);
}

export interface BalancesRouteDeps {
  rpc: Rpc;
  clock: Clock;
  tokens: readonly TokenInfo[];
}

export function balancesRoute(deps: BalancesRouteDeps): Route<{ owner: Wallet }, unknown, unknown> {
  const { rpc, clock, tokens } = deps;

  return {
    method: "GET",
    path: "/api/v1/balances",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    query: asSchema(BalancesQuerySchema),
    cache: "no-store",
    deadlineMs: 5000,
    async handler(ctx) {
      const owner = ctx.query.owner;
      const ownerAddr = owner as string as Address;
      const expectedPrograms = tokens.map((t) => tokenProgramOf(t.program));
      const ataAddrs = await Promise.all(
        tokens.map((t, i) => deriveAta(ownerAddr, t.mint, expectedPrograms[i] as Address)),
      );
      const accounts = await rpc.getMultipleAccounts([ownerAddr, ...ataAddrs]);
      if (accounts.length !== 1 + tokens.length) {
        throw new ApiError("upstream_unavailable", "RPC returned unexpected account count");
      }

      const ownerLamports = accounts[0]?.lamports ?? lamports(0n);
      const balances: Record<string, ReturnType<typeof raw>> = {};
      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i] as TokenInfo;
        const acc = accounts[i + 1];
        if (acc === null || acc === undefined) continue;
        if (acc.owner !== expectedPrograms[i]) continue;
        if (acc.data.length < MIN_TOKEN_ACCOUNT_BYTES) continue;
        const amount = readU64Le(acc.data, TOKEN_AMOUNT_OFFSET);
        if (amount > 0n) balances[token.mint] = raw(amount);
      }

      const view: WalletBalances = {
        owner,
        lamports: ownerLamports,
        tokens: balances,
        fetchedAt: clock.now(),
      };
      return wire(WalletBalancesSchema, view);
    },
  };
}
