/**
 * Empty Token Account (ATA) rent reclaim routes (`GET /api/v1/reclaim/:wallet`,
 * `POST /api/v1/reclaim/build`, `POST /api/v1/reclaim/submit`).
 *
 * Non-custodial & fail-closed: server scans, builds, simulates, and stores exact message bytes;
 * wallet signs only; submit accepts only one Ed25519 signature over the stored bytes.
 */
import { decodeBase64, encodeBase64 } from "@upb/core/contract/transaction";
import {
  type Lamports,
  type TokenInfo,
  type UnixMs,
  unixMs,
  type Wallet,
} from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";
import { ApiError } from "@upb/core/model/errors";
import type { Clock } from "@upb/core/model/runtime";
import { SYSTEM_PROGRAM, WSOL_MINT } from "@upb/solana/constants";
import { broadcast } from "@upb/solana/send/broadcast";
import type { Sender } from "@upb/solana/send/sender";
import { deriveAta, tokenProgramOf } from "@upb/solana/tx/ata";
import {
  buildReclaimTx,
  MAX_RECLAIM_PER_TX,
  type ReclaimableTokenAccount,
  screenReclaimableAccount,
  verifyReclaimSimulation,
} from "@upb/solana/tx/reclaim/build";
import { signedTransaction } from "@upb/solana/tx/serialize";
import { verifySigned } from "@upb/solana/tx/verify-signed";
import type { Address, Rpc } from "@upb/solana/types";
import { errorOf, json } from "../../http/respond";
import type { AnyRoute, Route } from "../../http/types";
import type { RandomFn } from "../../module";
import {
  parseWalletParam,
  RECLAIM_BUILD_SCHEMA,
  RECLAIM_SUBMIT_SCHEMA,
  type ReclaimBuildBody,
  type ReclaimSubmitBody,
} from "./schemas";

const RECLAIM_TICKET_TTL_MS = 90_000;
const MAX_TICKETS = 500;
const RPC_CHUNK = 100;

export interface ReclaimAccountView {
  readonly ata: string;
  readonly mint: string;
  readonly symbol: string;
  readonly name: string;
  readonly program: "spl-token" | "token-2022";
  readonly lamports: string;
}

interface ReclaimTicket {
  readonly ticketId: string;
  readonly wallet: Wallet;
  readonly message: Uint8Array;
  readonly expiresAt: UnixMs;
  state: "built" | "submitting" | "submitted";
  signature: string | null;
}

export interface ReclaimRoutesDeps {
  readonly rpc: Pick<
    Rpc,
    "getLatestBlockhash" | "getMultipleAccounts" | "simulateTransaction" | "sendTransaction"
  >;
  readonly sender?: Sender | null;
  readonly clock: Clock;
  readonly random: RandomFn;
  readonly tokens: readonly TokenInfo[];
}

function newTicketId(random: RandomFn): string {
  const bytes = random(16);
  if (bytes.length !== 16) throw new RangeError("random: expected 16 bytes");
  return `r_${Buffer.from(bytes).toString("base64url")}`;
}

export function createReclaimRoutes(deps: ReclaimRoutesDeps): readonly AnyRoute[] {
  const tickets = new Map<string, ReclaimTicket>();
  const scanTokens = deps.tokens.filter((t) => t.mint !== (WSOL_MINT as string));
  const tokenByMint = new Map(deps.tokens.map((t) => [t.mint as string, t]));

  function pruneTickets(now: UnixMs): void {
    for (const [id, t] of tickets) {
      if (t.expiresAt <= now) tickets.delete(id);
    }
    while (tickets.size >= MAX_TICKETS) {
      const oldest = tickets.keys().next().value;
      if (oldest === undefined) break;
      tickets.delete(oldest);
    }
  }

  const scanRoute: Route<unknown, unknown, Response> = {
    method: "GET",
    path: "/api/v1/reclaim/:wallet",
    access: "public",
    limit: { perClient: { perMinute: 30, burst: 10 } },
    cache: "no-store",
    deadlineMs: 6_000,
    async handler(ctx) {
      const owner = parseWalletParam(ctx.params["wallet"]);
      if (owner === null) return errorOf("bad_request", { reason: "invalid_wallet" });
      const ownerAddr = owner as unknown as Address;

      const derived = await Promise.all(
        scanTokens.map(async (token) => ({
          token,
          ata: await deriveAta(ownerAddr, token.mint, tokenProgramOf(token.program)),
        })),
      );
      const found: ReclaimAccountView[] = [];
      let totalLamports = 0n;

      for (let i = 0; i < derived.length; i += RPC_CHUNK) {
        const slice = derived.slice(i, i + RPC_CHUNK);
        const infos = await deps.rpc.getMultipleAccounts(slice.map((d) => d.ata));
        for (let j = 0; j < slice.length; j += 1) {
          const item = slice[j];
          const screened = screenReclaimableAccount(infos[j] ?? null, ownerAddr);
          if (item === undefined || screened === null) continue;
          totalLamports += screened.lamports;
          found.push({
            ata: screened.ata,
            mint: screened.mint,
            symbol: item.token.symbol,
            name: item.token.name,
            program: item.token.program,
            lamports: screened.lamports.toString(),
          });
        }
      }

      return json(
        {
          wallet: owner,
          accounts: found,
          totalLamports: totalLamports.toString(),
          maxPerTx: MAX_RECLAIM_PER_TX,
          observedAt: deps.clock.now(),
        },
        200,
        "no-store",
      );
    },
  };

  const buildRoute: Route<unknown, ReclaimBuildBody, Response> = {
    method: "POST",
    path: "/api/v1/reclaim/build",
    access: "public",
    limit: { perClient: { perMinute: 10, burst: 5 }, global: { concurrency: 4 } },
    body: { schema: RECLAIM_BUILD_SCHEMA, maxBytes: 4_096 },
    cache: "no-store",
    deadlineMs: 8_000,
    async handler(ctx) {
      const walletAddr = ctx.body.wallet as Address;
      const uniqueAtas = [...new Set(ctx.body.atas)].map((a) => a as Address);
      if (uniqueAtas.length !== ctx.body.atas.length) {
        return errorOf("bad_request", { reason: "duplicate_ata" });
      }

      const [bh, infos] = await Promise.all([
        deps.rpc.getLatestBlockhash(),
        deps.rpc.getMultipleAccounts([walletAddr, ...uniqueAtas]),
      ]);
      const walletInfo = infos[0] ?? null;
      if (walletInfo === null || walletInfo.owner !== SYSTEM_PROGRAM) {
        return errorOf("bad_request", { reason: "wallet_not_found" });
      }
      const screened: ReclaimableTokenAccount[] = [];
      for (let i = 0; i < uniqueAtas.length; i += 1) {
        const ok = screenReclaimableAccount(infos[i + 1] ?? null, walletAddr);
        if (ok === null) return errorOf("policy_refused", { reason: "account_not_reclaimable" });
        screened.push(ok);
      }
      const built = buildReclaimTx({
        wallet: walletAddr,
        blockhash: bh.blockhash,
        accounts: screened,
      });
      const sim = await deps.rpc.simulateTransaction(built.unsignedWire, [
        walletAddr,
        ...uniqueAtas,
      ]);
      verifyReclaimSimulation(
        sim,
        walletAddr,
        uniqueAtas,
        walletInfo.lamports as Lamports,
        built.netReclaimedLamports,
      );

      const now = deps.clock.now();
      pruneTickets(now);
      const ticketId = newTicketId(deps.random);
      const expiresAt = unixMs(now + RECLAIM_TICKET_TTL_MS);
      tickets.set(ticketId, {
        ticketId,
        wallet: ctx.body.wallet as Wallet,
        message: built.message,
        expiresAt,
        state: "built",
        signature: null,
      });

      return json(
        {
          ticketId,
          messageBase64: encodeBase64(built.message),
          transactionBase64: encodeBase64(built.unsignedWire),
          expiresAt,
          lastValidBlockHeight: bh.lastValidBlockHeight.toString(),
          summary: {
            wallet: ctx.body.wallet,
            accountCount: screened.length,
            symbols: screened.map((a) => tokenByMint.get(a.mint)?.symbol ?? a.mint.slice(0, 6)),
            totalReclaimedLamports: built.totalReclaimedLamports.toString(),
            estimatedFeeLamports: built.estimatedFeeLamports.toString(),
            netReclaimedLamports: built.netReclaimedLamports.toString(),
          },
        },
        200,
        "no-store",
      );
    },
  };

  const submitRoute: Route<unknown, ReclaimSubmitBody, Response> = {
    method: "POST",
    path: "/api/v1/reclaim/submit",
    access: "public",
    limit: { perClient: { perMinute: 10, burst: 5 }, global: { concurrency: 4 } },
    body: { schema: RECLAIM_SUBMIT_SCHEMA, maxBytes: 8_192 },
    cache: "no-store",
    deadlineMs: 8_000,
    async handler(ctx) {
      const now = deps.clock.now();
      const ticket = tickets.get(ctx.body.ticketId);
      if (ticket === undefined) {
        throw new ApiError("not_found", "Unknown reclaim ticket", { reason: "unknown_ticket" });
      }
      if (ticket.state === "submitted" && ticket.signature !== null) {
        return json({ signature: ticket.signature, status: "submitted" }, 200, "no-store");
      }
      if (ticket.state === "submitting") {
        throw new ApiError("order_state", "Reclaim submission already in progress", {
          reason: "already_submitting",
        });
      }
      if (ticket.expiresAt <= now) {
        tickets.delete(ticket.ticketId);
        throw new ApiError("quote_expired", "Reclaim ticket expired", { reason: "ticket_expired" });
      }

      const signedBytes = decodeBase64(ctx.body.signedTransaction);
      if (signedBytes === null) {
        throw new ApiError("bad_request", "Invalid signed transaction encoding", {
          reason: "invalid_base64",
        });
      }
      ticket.state = "submitting";
      let sigBytes: Uint8Array;
      try {
        sigBytes = await verifySigned(
          signedBytes,
          ticket.message,
          ticket.wallet as unknown as Address,
        );
      } catch (err) {
        ticket.state = "built";
        throw err;
      }
      const wire = signedTransaction(sigBytes, ticket.message);
      const sent = await broadcast({ rpc: deps.rpc, sender: deps.sender ?? null }, wire);
      if (!sent.accepted) {
        ticket.state = "built";
        throw new ApiError("upstream_unavailable", "Rent reclaim submission failed", {
          reason: "send_failed",
        });
      }
      const signature = sent.signature || base58Encode(sigBytes);
      ticket.state = "submitted";
      ticket.signature = signature;

      return json({ signature, status: "submitted" }, 200, "no-store");
    },
  };

  return [scanRoute, buildRoute, submitRoute];
}
