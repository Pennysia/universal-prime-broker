/**
 * Borsh route-plan and trailing-fee verification for Bitget Wallet Aggregator Router
 * (`s7SunwrPG5SbViEKiViaDThPRJxkkTrNx2iRPN3exNC`, `swap_spl_spl_v3` and `swap_spl_white_v4`).
 *
 * Verified against finalized Solana mainnet transactions on 2026-12-11 (bitget/NOTES.md):
 * - Header (34 B): disc[0..8], id[8] (u8, not a fee flag), in_amount[9..17] (u64 LE),
 *   quoted_out[17..25] (u64 LE), min_out[25..33] (u64 LE), slot_count[33] (u8).
 * - Route plan: steps_len[34..38] (u32 LE, 1..64) followed by `steps_len` steps:
 *   - v3: fixed 5 B per step (`dex_id u8`, `in_idx u8`, `out_idx u8`, `weight_bps u16 LE`).
 *     Followed by exact 26 B tail: `commission_bps u16 LE` + `fixed_fee u64 LE` + `trace_id[16]`.
 *   - v4: 5 B + `Option<Vec<u8>>` per step (`0` = None; `1` + `u32 len` + `len` B).
 *     Followed by exact 41 B tail: 25 B fee/commission/partner block (includes `fixed_fee`
 *     u64 @ +1 and `commission_bps` u16 @ +9) + `trace_id[16]`.
 */
import { MAX_PROTOCOL_FEE_BPS } from "@upb/core/fees";
import { asRecord, readU16, readU64 } from "../instruction";

const ZERO_DECIMAL_RE = /^0(?:\.0+)?$/;
const FEE_VALUE_KEYS = [
  "amount",
  "amountInUsd",
  "totalAmountInUsd",
  "rate",
  "feeRate",
  "feeDueAmount",
] as const;

const STEPS_LEN_OFFSET = 34;
const STEPS_START_OFFSET = 38;
const MAX_STEPS = 64;
const V3_STEP_BYTES = 5;
const V3_FEE_BYTES = 10; // commission_bps (u16) + fixed_fee (u64)
const V4_STEP_FIXED_BYTES = 5;
const V4_FEE_BYTES = 25;
const TRACE_ID_BYTES = 16;

function readU32(data: Uint8Array, at: number): number | null {
  if (at < 0 || at + 4 > data.length) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(at, true);
}

/**
 * Decodes the variable-length route plan of a `bgw_spl_v3` or `bgw_white_v4` instruction and
 * refuses any malformed/truncated payload (`"swap_data"`) or non-zero trailing fee bytes
 * (`"platform_fee"`).
 */
export function checkBgwInstructionFees(
  data: Uint8Array,
  kind: "bgw_spl_v3" | "bgw_white_v4",
): "swap_data" | "platform_fee" | null {
  const stepsLen = readU32(data, STEPS_LEN_OFFSET);
  if (stepsLen === null || stepsLen < 1 || stepsLen > MAX_STEPS) return "swap_data";

  if (kind === "bgw_spl_v3") {
    const tailOffset = STEPS_START_OFFSET + stepsLen * V3_STEP_BYTES;
    if (data.length !== tailOffset + V3_FEE_BYTES + TRACE_ID_BYTES) return "swap_data";
    const commissionBps = readU16(data, tailOffset);
    const fixedFee = readU64(data, tailOffset + 2);
    if (commissionBps !== 0 || fixedFee !== 0n) return "platform_fee";
    return null;
  }

  let off = STEPS_START_OFFSET;
  for (let i = 0; i < stepsLen; i++) {
    if (off + V4_STEP_FIXED_BYTES + 1 > data.length) return "swap_data";
    const hasExtra = data[off + V4_STEP_FIXED_BYTES];
    off += V4_STEP_FIXED_BYTES + 1;
    if (hasExtra === 0) continue;
    if (hasExtra !== 1) return "swap_data";
    const extraLen = readU32(data, off);
    if (extraLen === null) return "swap_data";
    off += 4;
    if (extraLen > data.length - off) return "swap_data";
    off += extraLen;
  }

  if (data.length !== off + V4_FEE_BYTES + TRACE_ID_BYTES) return "swap_data";
  // Live Bitget v4 API channels embed a native router protocol fee (e.g. 3 bps) at +9..+11;
  // cap at MAX_PROTOCOL_FEE_BPS (<= 1.00%) while keeping fixed_fee and all other 23 bytes zero.
  const commissionBps = readU16(data, off + 9);
  if (commissionBps === null || commissionBps > MAX_PROTOCOL_FEE_BPS) return "platform_fee";
  for (let i = off; i < off + V4_FEE_BYTES; i++) {
    if (i === off + 9 || i === off + 10) continue;
    if (data[i] !== 0) return "platform_fee";
  }
  return null;
}

function isZeroOrAbsent(value: unknown): boolean {
  if (value === undefined || value === null || value === 0 || value === 0n) return true;
  if (typeof value === "string") return value.trim() === "" || ZERO_DECIMAL_RE.test(value.trim());
  return false;
}

function isZeroFeeItem(item: unknown): boolean {
  const rec = asRecord(item);
  if (rec === null) return false;
  let sawValue = false;
  for (const key of FEE_VALUE_KEYS) {
    const val = rec[key];
    if (val === undefined || val === null) continue;
    sawValue = true;
    if (!isZeroOrAbsent(val)) return false;
  }
  return sawValue;
}

function isZeroFeeBucket(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "number" || typeof value === "bigint" || typeof value === "string") {
    return isZeroOrAbsent(value);
  }
  const rec = asRecord(value);
  if (rec === null) return false;
  for (const key of FEE_VALUE_KEYS) {
    if (!isZeroOrAbsent(rec[key])) return false;
  }
  const items = rec["items"];
  if (items !== undefined && items !== null) {
    if (!Array.isArray(items)) return false;
    for (const item of items) {
      if (!isZeroFeeItem(item)) return false;
    }
  }
  return true;
}

/** Refuses any non-zero platform/app/integrator fee or fee recipient echoed in the response. */
export function checkNoFeeFields(data: Record<string, unknown>): string | null {
  const enabled = data["feeRecipientEnabled"];
  if (enabled !== undefined && enabled !== null && enabled !== false) return "fee_recipient";
  const recipient = data["feeRecipientAddress"];
  if (recipient !== undefined && recipient !== null && recipient !== "") return "fee_recipient";
  if (!isZeroOrAbsent(data["feeRate"]) || !isZeroOrAbsent(data["feeDueAmount"])) {
    return "platform_fee";
  }
  for (const key of ["swapFee", "platformFee", "appFee"] as const) {
    if (!isZeroFeeBucket(data[key])) return "platform_fee";
  }
  if (data["fee"] !== undefined && data["fee"] !== null) {
    const f = asRecord(data["fee"]);
    if (f === null || !isZeroOrAbsent(f["totalAmountInUsd"])) return "platform_fee";
    for (const key of ["platformFee", "appFee", "swapFee"] as const) {
      if (!isZeroFeeBucket(f[key])) return "platform_fee";
    }
  }
  return null;
}
