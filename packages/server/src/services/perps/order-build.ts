/**
 * Non-custodial Perps order builder (`POST /api/v1/perps/orders/build`).
 * Dispatches Pacifica off-chain signing messages (`kind: "message"`) and compiles/simulates
 * Solana v0 transactions (`kind: "transaction"`) with strict zero-approval checks.
 */
import { createHash } from "node:crypto";
import { unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock, FetchFn, Logger } from "@upb/core/model/runtime";
import {
  SENDER_MAX_MIN_TIP_LAMPORTS,
  SENDER_MIN_TIP_LAMPORTS,
  SENDER_TIP_ACCOUNTS,
} from "@upb/solana/constants";
import { hasForbiddenTokenApproval } from "@upb/solana/perps/pacifica";
import { setComputeUnitLimit, setComputeUnitPrice, tipTransfer } from "@upb/solana/tx/builders";
import { compileV0 } from "@upb/solana/tx/compile";
import { writableAccounts } from "@upb/solana/tx/policy/check";
import { unsignedTransaction } from "@upb/solana/tx/serialize";
import type { Address, Ix, Rpc } from "@upb/solana/types";
import type { RandomFn } from "../../module";
import { type PerpsConfigSource, resolvePerpsConfig } from "./module";
import { buildBulkMessages } from "./order-build-bulk";
import { buildPacificaMessages } from "./order-build-pacifica";
import { buildVenueInstructions } from "./order-build-tx";
import { PERPS_TICKET_TTL_MS, type PerpsOrderStore } from "./order-store";
import type { PerpsOrderBuildRequest, PerpsOrderBuildResponse } from "./order-types";
import { normalizeBookSymbol } from "./orderbook";
import type { PerpsVenueRegistry } from "./venues";

export interface PerpsOrderBuildDeps {
  readonly venues: PerpsVenueRegistry;
  readonly config: PerpsConfigSource;
  readonly store: PerpsOrderStore;
  readonly rpc: Pick<Rpc, "getLatestBlockhash" | "simulateTransaction"> &
    Partial<Pick<Rpc, "getMultipleAccounts" | "getPriorityFeeEstimate">>;
  readonly fetchFn: FetchFn;
  readonly clock: Clock;
  readonly log: Logger;
  readonly random: RandomFn;
  readonly senderOn?: boolean;
  readonly phoenixBaseUrl?: string;
}

const DEFAULT_PERPS_CU_PRICE = 5_000n;
const MAX_PERPS_CU_PRICE = 2_500_000n;

function pickPerpsSenderTip(wallet: Address, random: RandomFn, mevProtect: boolean): Ix {
  const idx = (random(1)[0] ?? 0) % SENDER_TIP_ACCOUNTS.length;
  const tipAccount = SENDER_TIP_ACCOUNTS[idx];
  if (tipAccount === undefined) throw new RangeError("no Sender tip accounts");
  return tipTransfer(
    wallet,
    tipAccount,
    mevProtect ? SENDER_MAX_MIN_TIP_LAMPORTS : SENDER_MIN_TIP_LAMPORTS,
  );
}

const newOrderId = (random: RandomFn): string =>
  `po_${Buffer.from(random(12)).toString("base64url")}`;

export async function buildPerpsOrder(
  deps: PerpsOrderBuildDeps,
  req: PerpsOrderBuildRequest,
  signal: AbortSignal,
): Promise<PerpsOrderBuildResponse> {
  const now = deps.clock.now();
  const config = resolvePerpsConfig(deps.config);
  if (config.ordersPaused === true) {
    throw new ApiError("unavailable", "Order execution is paused by operations", {
      reason: "orders_paused",
    });
  }
  if (req.action === "open" && !config.perpsEnabled) {
    throw new ApiError("unavailable", "Perpetuals opens are paused", { reason: "perps_disabled" });
  }
  if (!config.allowedVenues.includes(req.venue)) {
    throw new ApiError("policy_refused", `Venue '${req.venue}' is not enabled`, {
      code: "venue_not_allowed",
    });
  }

  const symbolUpper = req.symbol.trim().toUpperCase();
  const bookSymbol = normalizeBookSymbol(symbolUpper) ?? symbolUpper;
  const walletAddr = req.wallet as Address;
  const orderId = newOrderId(deps.random);
  const expiresAt = unixMs(now + PERPS_TICKET_TTL_MS);

  const isMessageOrder =
    (req.venue === "pacifica" && req.action !== "deposit") ||
    (req.venue === "bulk" &&
      (req.action === "open" || req.action === "close" || req.action === "cancel"));

  if (isMessageOrder) {
    const { messages, review } =
      req.venue === "bulk"
        ? await buildBulkMessages({
            req,
            symbolUpper,
            now,
            venues: deps.venues,
            config,
            random: deps.random,
            signal,
          })
        : await buildPacificaMessages({
            req,
            symbolUpper,
            bookSymbol,
            now,
            venues: deps.venues,
            config,
            random: deps.random,
            signal,
          });
    deps.store.put({
      orderId,
      venue: req.venue,
      action: req.action,
      symbol: symbolUpper,
      wallet: req.wallet,
      kind: "message",
      messages,
      review,
      createdAt: now,
      expiresAt,
      status: "built",
      venueOrderId: null,
      signature: null,
      updatedAt: now,
    });
    deps.log.info("order.perps_built", { venue: req.venue, action: req.action, kind: "message" });
    return {
      orderId,
      venue: req.venue,
      action: req.action,
      kind: "message",
      messages: messages.map(({ id, type, signingBytesB64, summary }) => ({
        id,
        type,
        signingBytesB64,
        summary,
      })),
      expiresAt,
      review,
    };
  }

  const { venueIxs, review } = await buildVenueInstructions({
    req,
    symbolUpper,
    walletAddr,
    now,
    venues: deps.venues,
    config,
    fetchFn: deps.fetchFn,
    ...(deps.rpc.getMultipleAccounts === undefined
      ? {}
      : { rpc: { getMultipleAccounts: deps.rpc.getMultipleAccounts } }),
    random: deps.random,
    ...(deps.phoenixBaseUrl === undefined ? {} : { phoenixBaseUrl: deps.phoenixBaseUrl }),
    signal,
  });
  const mevProtect = req.executionMode === "mev_protect";
  const writableForFee = writableAccounts(venueIxs);
  const [bh, estFee] = await Promise.all([
    deps.rpc.getLatestBlockhash(),
    deps.rpc.getPriorityFeeEstimate !== undefined
      ? deps.rpc
          .getPriorityFeeEstimate(writableForFee, mevProtect ? "High" : "Medium")
          .catch(() => null)
      : Promise.resolve(null),
  ]);
  const cuPrice =
    estFee !== null && estFee > DEFAULT_PERPS_CU_PRICE
      ? estFee > MAX_PERPS_CU_PRICE
        ? MAX_PERPS_CU_PRICE
        : estFee
      : DEFAULT_PERPS_CU_PRICE;
  const ixs: Ix[] = [
    setComputeUnitLimit(300_000),
    setComputeUnitPrice(cuPrice),
    ...venueIxs,
    ...(deps.senderOn === true ? [pickPerpsSenderTip(walletAddr, deps.random, mevProtect)] : []),
  ];

  if (hasForbiddenTokenApproval(ixs)) {
    throw new ApiError("policy_refused", "Token approvals are never permitted", {
      code: "approval",
    });
  }
  const keepStatic = new Set<Address>();
  for (const ix of ixs) {
    keepStatic.add(ix.programAddress);
    for (const a of ix.accounts) keepStatic.add(a.address);
  }
  const compiled = compileV0({
    payer: walletAddr,
    instructions: ixs,
    blockhash: bh.blockhash,
    tables: [],
    keepStatic,
  });
  const wire = unsignedTransaction(compiled.message);
  const sim = await deps.rpc.simulateTransaction(wire, writableAccounts(ixs));
  if (sim.err !== null) {
    const logHint = (sim.logs ?? [])
      .filter((line) => /Error|insufficient|failed|custom program error/i.test(line))
      .slice(-1)[0];
    const errText = typeof sim.err === "string" ? sim.err : JSON.stringify(sim.err);
    const reason = logHint
      ? `Simulation failed: ${logHint.slice(0, 140)}`
      : `Simulation failed (${errText.slice(0, 100)})`;
    throw new ApiError("simulation_failed", reason, {
      reason,
      simErr: errText.slice(0, 140),
    });
  }

  const messageHash = createHash("sha256").update(compiled.message).digest("hex");
  deps.store.put({
    orderId,
    venue: req.venue,
    action: req.action,
    symbol: symbolUpper,
    wallet: req.wallet,
    kind: "transaction",
    txMessage: compiled.message,
    messageHash,
    executionMode: mevProtect ? "mev_protect" : "standard",
    review,
    createdAt: now,
    expiresAt,
    status: "built",
    venueOrderId: null,
    signature: null,
    updatedAt: now,
  });
  deps.log.info("order.perps_built", { venue: req.venue, action: req.action, kind: "transaction" });
  return {
    orderId,
    venue: req.venue,
    action: req.action,
    kind: "transaction",
    transactionB64: Buffer.from(wire).toString("base64"),
    messageHash,
    expiresAt,
    review,
  };
}
