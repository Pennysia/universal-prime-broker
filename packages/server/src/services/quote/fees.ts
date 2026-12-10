/**
 * The fee lines we add to every offer at quote time, in the mint each is paid in (SOL fees as
 * the SOL mint), so netOut can price them into the output mint:
 * - base: 5,000 lamports for the one signature we ask for (exact);
 * - priority: the compute-unit price of the last build sample when it is at most 60 s old,
 *   else the policy floor, over the default limit compose sets when a provider gives no hint,
 *   capped as compose caps it (estimated);
 * - tip: the Sender tip when Sender is on (the amount compose adds; the account is picked at
 *   build, so the line is estimated);
 * - account rent for the output token account we open idempotently, at its token program's
 *   rent read from chain (estimated: the account may exist already; recoverable, so it is
 *   shown and never counted). None when buying SOL: that wSOL account is closed in the same
 *   transaction. None while the rent is unread: we omit what we do not know rather than guess.
 * Provider-disclosed fees are appended by the caller.
 */
import {
  accountRent,
  baseFee,
  MAX_PRIORITY_LAMPORTS,
  MIN_COMPUTE_UNIT_PRICE,
  priorityFee,
  priorityLamports,
  SOL_MINT,
  TIP_MIN_LAMPORTS,
  tipFee,
} from "@upb/core/fees";
import type { Lamports, MicroLamportsPerCu, TokenInfo, UnixMs } from "@upb/core/model/amount";
import type { FeeLine } from "@upb/core/model/fees";
import { SENDER_TIP_ACCOUNTS } from "@upb/solana/constants";
import type { PrioritySample } from "../../apis";
import type { RentByProgram } from "./rent";

/** The compute-unit limit compose sets when the provider gives no hint (design 3.5). */
export const QUOTE_CU_LIMIT = 600_000;
/** A build sample counts for quotes this long (design 3.3). */
export const PRIORITY_SAMPLE_MAX_AGE_MS = 60_000;
/** Where the indicative tip line points; build picks one of the published accounts. */
const TIP_ACCOUNT = SENDER_TIP_ACCOUNTS[0] as string;

export interface FeeInputs {
  buy: Pick<TokenInfo, "mint" | "program">;
  senderOn: boolean;
  sample: PrioritySample | null;
  rent: RentByProgram;
  now: UnixMs;
}

/** The price a quote assumes: a fresh build sample (never below the floor), else the floor. */
export function priorityPrice(sample: PrioritySample | null, now: UnixMs): MicroLamportsPerCu {
  if (sample === null) return MIN_COMPUTE_UNIT_PRICE;
  const age = now - sample.at;
  if (age < 0 || age > PRIORITY_SAMPLE_MAX_AGE_MS) return MIN_COMPUTE_UNIT_PRICE;
  return larger(sample.microLamportsPerCu, MIN_COMPUTE_UNIT_PRICE) as MicroLamportsPerCu;
}

/** Math.max and Math.min take no bigints. */
function larger(a: bigint, b: bigint): bigint {
  if (a > b) return a;
  return b;
}

function smaller(a: bigint, b: bigint): bigint {
  if (a < b) return a;
  return b;
}

export function quoteFees(inputs: FeeInputs): FeeLine[] {
  const lines: FeeLine[] = [baseFee(1)];
  const priority = priorityLamports(QUOTE_CU_LIMIT, priorityPrice(inputs.sample, inputs.now));
  lines.push(priorityFee(smaller(priority, MAX_PRIORITY_LAMPORTS) as Lamports, "estimated"));
  if (inputs.senderOn) lines.push(tipFee(TIP_MIN_LAMPORTS, TIP_ACCOUNT, "estimated"));
  if (inputs.buy.mint !== SOL_MINT) {
    const rent = inputs.rent[inputs.buy.program];
    if (rent !== null) lines.push(accountRent(rent, true, "wallet", "estimated"));
  }
  return lines;
}
