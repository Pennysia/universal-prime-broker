/**
 * Submit, second half before sending (design 3.5, M12): simulate the SIGNED bytes we will send
 * and run the same effects check as the build, against the build's accounts, limits and
 * pre-state. The chain may have moved since the build (a worse price, a spent balance, an
 * account changed); whatever the reason, a refusal here moves the order to
 * failed{refused_before_send} and the error says nothing was sent (`detail.sent: false`).
 * Nothing is sent after a refusal, including when the simulation itself is unavailable.
 */
import { ApiError } from "@upb/core/model/errors";
import type { Clock } from "@upb/core/model/runtime";
import { checkEffects, type Effects } from "@upb/solana/tx/effects";
import { normaliseSim } from "@upb/solana/tx/sim";
import type { Rpc } from "@upb/solana/types";
import type { OrderStore, StoredOrder } from "../../../apis";
import type { ContextBook } from "../context";
import { applyEvent } from "../transition";

export interface RecheckDeps {
  rpc: Pick<Rpc, "simulateTransaction">;
  store: Pick<OrderStore, "update">;
  contexts: Pick<ContextBook, "get">;
  clock: Clock;
}

async function recheck(deps: RecheckDeps, order: StoredOrder, wire: Uint8Array): Promise<Effects> {
  const context = deps.contexts.get(order.id);
  if (context === null) {
    throw new ApiError("simulation_unavailable", "Simulation is unavailable", {
      reason: "context_missing",
    });
  }
  const sim = await deps.rpc.simulateTransaction(wire, context.writable);
  const normalised = normaliseSim(
    sim,
    context.writable,
    context.preState,
    context.limit,
    context.accounts.wallet,
  );
  return checkEffects(normalised, {
    accounts: context.accounts,
    amount: context.amount,
    floor: context.floor,
    tip: context.tip,
    outputRent: context.outputRent,
    instructions: context.instructions,
  });
}

/** The refusal as the client sees it: the same code, and that nothing was sent. */
function notSent(thrown: unknown): ApiError {
  if (thrown instanceof ApiError) {
    return new ApiError(thrown.code, `${thrown.message}; nothing was sent`, {
      ...thrown.detail,
      sent: false,
    });
  }
  return new ApiError("simulation_unavailable", "Simulation is unavailable; nothing was sent", {
    reason: "internal",
    sent: false,
  });
}

/**
 * Re-simulates the claimed order's signed bytes; on any refusal the order fails before send
 * and the error is thrown with `sent: false`.
 */
export async function recheckSigned(
  deps: RecheckDeps,
  order: StoredOrder,
  wire: Uint8Array,
): Promise<Effects> {
  try {
    return await recheck(deps, order, wire);
  } catch (thrown) {
    deps.store.update(order.id, (current) =>
      applyEvent(current, { kind: "refused_before_send" }, deps.clock.now()),
    );
    throw notSent(thrown);
  }
}
