/**
 * Disk codec, atomic write-rename and CoinGecko data scrubbing for durable stores.
 * Every bigint and Uint8Array round-trips without precision loss, and CoinGecko/GeckoTerminal
 * market values are stripped before touching disk (Hard Rule 13, ADR 0004).
 */
import { mkdir, open, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import type { Observed, SourceId } from "@upb/core/model/observed";
import type { FillCost, ReferenceEvidence } from "@upb/core/model/report";
import type { StoredOrder } from "../../apis";

let tmpCounter = 0;

interface TaggedBigInt {
  readonly __upbType: "bigint";
  readonly value: string;
}

interface TaggedBytes {
  readonly __upbType: "bytes";
  readonly value: string;
}

function isTagged(value: unknown): value is TaggedBigInt | TaggedBytes {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  return (
    (rec["__upbType"] === "bigint" || rec["__upbType"] === "bytes") &&
    typeof rec["value"] === "string"
  );
}

/** Recursively wraps bigint and Uint8Array values into tagged JSON-safe objects. */
function packValue(value: unknown): unknown {
  if (typeof value === "bigint") {
    return { __upbType: "bigint", value: value.toString() } satisfies TaggedBigInt;
  }
  if (value instanceof Uint8Array) {
    return {
      __upbType: "bytes",
      value: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("base64"),
    } satisfies TaggedBytes;
  }
  if (Array.isArray(value)) return value.map((item) => packValue(item));
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = packValue(v);
    }
    return out;
  }
  return value;
}

/** Revives tagged bigint and Uint8Array objects produced by encodeRecord. */
export function bigintReviver(_key: string, value: unknown): unknown {
  if (!isTagged(value)) return value;
  if (value.__upbType === "bigint") return BigInt(value.value);
  return new Uint8Array(Buffer.from(value.value, "base64"));
}

/** JSON replacer for callers that serialize plain objects containing bigints. */
export function bigintReplacer(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") {
    return { __upbType: "bigint", value: value.toString() } satisfies TaggedBigInt;
  }
  return value;
}

export function encodeRecord(value: unknown): string {
  return JSON.stringify(packValue(value));
}

export function decodeRecord<T>(line: string): T {
  return JSON.parse(line, bigintReviver) as T;
}

/**
 * Atomic file replacement via unique temp file in the same directory + fsync + rename.
 * Ensures a crash mid-write never leaves a half-written snapshot on disk.
 */
export async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  tmpCounter = (tmpCounter + 1) % 1_000_000_000;
  const tmpPath = `${filePath}.${process.pid}.${tmpCounter}.tmp`;
  const handle = await open(tmpPath, "wx", 0o600);
  try {
    await handle.writeFile(content, "utf8");
    await handle.sync();
  } catch (error) {
    await handle.close().catch(() => undefined);
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
  await handle.close();
  try {
    await rename(tmpPath, filePath);
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
}

export function isCoinGeckoSource(id: SourceId): boolean {
  return id === "coingecko" || id === "geckoterminal";
}

function scrubObserved<T>(obs: Observed<T> | null): Observed<T> | null {
  if (obs === null) return null;
  return isCoinGeckoSource(obs.source.id) ? null : obs;
}

const EMPTY_COST: FillCost = {
  marketOut: null,
  vsMarketCentiBps: null,
  costUsd: null,
  feesUsd: null,
  lowerBoundCentiBps: null,
  class: null,
};

export interface ScrubbedOrder {
  order: StoredOrder;
  referenceEvidence: ReferenceEvidence | null;
}

/**
 * Strips CoinGecko/GeckoTerminal market prices and derived USD valuations before writing an
 * order to disk, preserving only non-market execution fields and ReferenceEvidence identifiers.
 */
export function scrubOrderForDisk(order: StoredOrder): ScrubbedOrder {
  let referenceEvidence: ReferenceEvidence | null = null;
  const filteredConversions = order.offer.net.conversion.filter(
    (obs) => !isCoinGeckoSource(obs.source.id),
  );
  const droppedConversions = filteredConversions.length !== order.offer.net.conversion.length;

  const cleanOffer = {
    ...order.offer,
    net: droppedConversions
      ? {
          ...order.offer.net,
          fees: null,
          net: null,
          conversion: filteredConversions,
        }
      : order.offer.net,
    vsMarket:
      order.offer.vsMarket.costCentiBps !== null || order.offer.vsMarket.gateKnown
        ? { costCentiBps: null, reason: "no_reference" as const, gateKnown: false }
        : order.offer.vsMarket,
  };

  const cleanStages = {
    ...order.stages,
    quoteMarket: scrubObserved(order.stages.quoteMarket),
  };

  let cleanReceipt = order.receipt;
  if (order.receipt !== null) {
    const row = order.receipt.row;
    const ref = row.reference;
    const refHasCg =
      ref !== null &&
      (isCoinGeckoSource(ref.price.source.id) ||
        (ref.buyUsd !== null && isCoinGeckoSource(ref.buyUsd.source.id)));
    if (ref !== null) referenceEvidence = ref.evidence;
    cleanReceipt = {
      ...order.receipt,
      row: {
        ...row,
        stages: {
          ...row.stages,
          quoteMarket: scrubObserved(row.stages.quoteMarket),
        },
        reference: refHasCg ? null : ref,
        unpricedReason: refHasCg ? "pending" : row.unpricedReason,
        cost: refHasCg ? EMPTY_COST : row.cost,
      },
    };
  }

  return {
    order: {
      ...order,
      offer: cleanOffer,
      stages: cleanStages,
      receipt: cleanReceipt,
      message: Uint8Array.from(order.message),
      signedWire: order.signedWire === null ? null : Uint8Array.from(order.signedWire),
    },
    referenceEvidence,
  };
}

export type OrderWalRecord =
  | { op: "upsert"; order: StoredOrder; referenceEvidence: ReferenceEvidence | null }
  | { op: "delete"; id: string };

export function isValidOrderWalRecord(value: unknown): value is OrderWalRecord {
  if (typeof value !== "object" || value === null) return false;
  const rec = value as Record<string, unknown>;
  if (rec["op"] === "delete") return typeof rec["id"] === "string" && rec["id"].length > 0;
  if (rec["op"] !== "upsert") return false;
  const order = rec["order"];
  if (typeof order !== "object" || order === null) return false;
  const o = order as Record<string, unknown>;
  return (
    typeof o["id"] === "string" &&
    typeof o["state"] === "string" &&
    typeof o["createdAt"] === "number" &&
    typeof o["expiresAt"] === "number" &&
    typeof o["lastValidBlockHeight"] === "bigint" &&
    o["message"] instanceof Uint8Array
  );
}
