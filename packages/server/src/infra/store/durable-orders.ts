/**
 * Durable OrderStore backed by an append-only JSONL write-ahead log and atomic write-rename
 * compaction (zero external dependencies). Enforces the exact OrderStore invariants and never
 * writes CoinGecko/GeckoTerminal market payloads to disk (Hard Rule 13, ADR 0004).
 */
import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { ReferenceEvidence } from "@upb/core/model/report";
import type { Clock, Logger } from "@upb/core/model/runtime";
import type { ClaimResult, OrderStore, StoredOrder } from "../../apis";
import {
  atomicWriteFile,
  decodeRecord,
  encodeRecord,
  isValidOrderWalRecord,
  type OrderWalRecord,
  scrubOrderForDisk,
} from "./codec";

export const DURABLE_ORDER_TTL_MS = 24 * 60 * 60 * 1000;
export const DURABLE_MAX_ORDERS = 5_000;
export const DEFAULT_COMPACT_AFTER_WRITES = 256;

export interface DurableOrderStoreOptions {
  clock?: Clock;
  maxEntries?: number;
  ttlMs?: number;
  compactAfterWrites?: number;
  log?: Logger;
}

export interface DurableOrderStoreStats {
  liveOrders: number;
  walEntries: number;
  corruptedLinesSkipped: number;
}

export interface DurableOrderStore extends OrderStore {
  readonly filePath: string;
  all(): readonly StoredOrder[];
  getReferenceEvidence(id: string): ReferenceEvidence | null;
  flush(): Promise<void>;
  compact(): Promise<void>;
  close(): Promise<void>;
  stats(): DurableOrderStoreStats;
}

const DEFAULT_CLOCK: Clock = { now: () => unixMs(Date.now()) };
const isInFlight = (o: Pick<StoredOrder, "state">) =>
  o.state === "submitting" || o.state === "submitted";

function sameBytes(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === null || b === null) return a === b;
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function evictionTier(order: StoredOrder, now: number): number | null {
  if (isInFlight(order)) return null;
  if (order.state === "failed" || order.state === "expired") return 0;
  if (order.state === "built") return now >= order.expiresAt ? 0 : 1;
  return 2;
}

function positiveInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`durable order store: ${label} must be a positive integer`);
  }
}

export function createDurableOrderStore(
  filePath: string,
  options: DurableOrderStoreOptions = {},
): DurableOrderStore {
  const clock = options.clock ?? DEFAULT_CLOCK;
  const maxEntries = options.maxEntries ?? DURABLE_MAX_ORDERS;
  const ttlMs = options.ttlMs ?? DURABLE_ORDER_TTL_MS;
  const compactAfterWrites = options.compactAfterWrites ?? DEFAULT_COMPACT_AFTER_WRITES;
  const log = options.log;
  positiveInt(maxEntries, "maxEntries");
  positiveInt(ttlMs, "ttlMs");
  positiveInt(compactAfterWrites, "compactAfterWrites");

  const orders = new Map<string, StoredOrder>();
  const bySignature = new Map<string, string>();
  const evidenceByOrder = new Map<string, ReferenceEvidence>();

  let walEntries = 0;
  let corruptedLinesSkipped = 0;
  let dirReady = false;
  let writeChain: Promise<void> = Promise.resolve();

  const expired = (order: StoredOrder, now: number) => now - order.createdAt >= ttlMs;

  const setInMemory = (order: StoredOrder, evidence: ReferenceEvidence | null) => {
    const prev = orders.get(order.id);
    if (prev?.signature != null && bySignature.get(prev.signature) === order.id) {
      bySignature.delete(prev.signature);
    }
    orders.set(order.id, order);
    if (order.signature !== null) bySignature.set(order.signature, order.id);
    if (evidence !== null) evidenceByOrder.set(order.id, evidence);
  };

  const removeInMemory = (id: string): boolean => {
    const order = orders.get(id);
    if (order === undefined) return false;
    if (order.signature != null && bySignature.get(order.signature) === id) {
      bySignature.delete(order.signature);
    }
    orders.delete(id);
    evidenceByOrder.delete(id);
    return true;
  };

  if (existsSync(filePath)) {
    const now = clock.now();
    for (const rawLine of readFileSync(filePath, "utf8").split("\n")) {
      const trimmed = rawLine.trim();
      if (trimmed === "") continue;
      let parsed: unknown;
      try {
        parsed = decodeRecord<unknown>(trimmed);
      } catch {
        corruptedLinesSkipped += 1;
        log?.warn("order.wal_corrupt_line", { skipped: corruptedLinesSkipped });
        continue;
      }
      if (!isValidOrderWalRecord(parsed)) {
        corruptedLinesSkipped += 1;
        log?.warn("order.wal_corrupt_line", { skipped: corruptedLinesSkipped });
        continue;
      }
      walEntries += 1;
      if (parsed.op === "delete") removeInMemory(parsed.id);
      else if (!expired(parsed.order, now)) setInMemory(parsed.order, parsed.referenceEvidence);
      else removeInMemory(parsed.order.id);
    }
  }

  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const next = writeChain.then(task, task);
    writeChain = next.catch((thrown: unknown) => {
      log?.error("order.wal_write_failed", {
        error: thrown instanceof Error ? thrown.message : "unknown",
      });
    });
    return next;
  };

  const runCompact = async (): Promise<void> => {
    const now = clock.now();
    const lines: string[] = [];
    for (const order of orders.values()) {
      if (expired(order, now)) continue;
      const scrubbed = scrubOrderForDisk(order);
      const evidence = scrubbed.referenceEvidence ?? evidenceByOrder.get(order.id) ?? null;
      lines.push(
        encodeRecord({
          op: "upsert",
          order: scrubbed.order,
          referenceEvidence: evidence,
        } satisfies OrderWalRecord),
      );
    }
    await atomicWriteFile(filePath, lines.length === 0 ? "" : `${lines.join("\n")}\n`);
    dirReady = true;
    walEntries = orders.size;
  };

  const persistRecord = (record: OrderWalRecord) => {
    const line = `${encodeRecord(record)}\n`;
    walEntries += 1;
    const shouldCompact = walEntries >= compactAfterWrites;
    void enqueue(async () => {
      if (!dirReady) {
        await mkdir(dirname(filePath), { recursive: true });
        dirReady = true;
      }
      await appendFile(filePath, line, "utf8");
      if (shouldCompact) await runCompact();
    });
  };

  const persistOrder = (order: StoredOrder) => {
    const scrubbed = scrubOrderForDisk(order);
    const evidence = scrubbed.referenceEvidence ?? evidenceByOrder.get(order.id) ?? null;
    if (evidence !== null) evidenceByOrder.set(order.id, evidence);
    persistRecord({ op: "upsert", order: scrubbed.order, referenceEvidence: evidence });
  };

  const remove = (id: string) => {
    if (removeInMemory(id)) persistRecord({ op: "delete", id });
  };

  const live = (id: string): StoredOrder | null => {
    const order = orders.get(id);
    if (order === undefined) return null;
    if (expired(order, clock.now())) {
      remove(id);
      return null;
    }
    return order;
  };

  const makeRoom = (now: number) => {
    while (orders.size >= maxEntries) {
      let victim: string | null = null;
      let victimTier = Number.POSITIVE_INFINITY;
      for (const [id, order] of orders) {
        const tier = evictionTier(order, now);
        if (tier !== null && tier < victimTier) {
          victim = id;
          victimTier = tier;
          if (tier === 0) break;
        }
      }
      if (victim === null) throw new ApiError("unavailable", "Order store is full");
      remove(victim);
    }
  };

  return {
    filePath,
    put(order) {
      const now = clock.now();
      for (const [id, o] of orders) if (expired(o, now)) remove(id);
      if (orders.has(order.id)) {
        throw new RangeError("order store: put may not replace an order; use update");
      }
      if (order.signature !== null || order.signedWire !== null) {
        throw new RangeError("order store: only claimSubmit writes a signature");
      }
      makeRoom(now);
      const copy: StoredOrder = { ...order, message: Uint8Array.from(order.message) };
      setInMemory(copy, copy.receipt?.row.reference?.evidence ?? null);
      persistOrder(copy);
    },
    get: live,
    findBySignature(signature) {
      const id = bySignature.get(signature);
      return id === undefined ? null : live(id);
    },
    claimSubmit(id, now: UnixMs, signature, signedWire): ClaimResult {
      const order = live(id);
      if (order === null) return { ok: false, reason: "not_found", order: null };
      if (order.state !== "built") return { ok: false, reason: "state", order };
      if (now >= order.expiresAt) return { ok: false, reason: "expired", order };
      const holder = bySignature.get(signature);
      if (holder !== undefined && holder !== id) return { ok: false, reason: "state", order };
      const next: StoredOrder = {
        ...order,
        state: "submitting",
        signature,
        signedWire: Uint8Array.from(signedWire),
      };
      setInMemory(next, evidenceByOrder.get(id) ?? null);
      persistOrder(next);
      return { ok: true, order: next };
    },
    update(id, change) {
      const current = live(id);
      if (current === null) return null;
      const next = change(current);
      const frozen =
        next.id === current.id &&
        next.signature === current.signature &&
        sameBytes(next.signedWire, current.signedWire) &&
        sameBytes(next.message, current.message);
      if (!frozen) {
        throw new RangeError(
          "order store: an update may not change the id, message, signature or signed bytes",
        );
      }
      setInMemory(next, next.receipt?.row.reference?.evidence ?? evidenceByOrder.get(id) ?? null);
      persistOrder(next);
      return next;
    },
    inFlight() {
      const now = clock.now();
      return [...orders.values()].filter((o) => isInFlight(o) && !expired(o, now));
    },
    all() {
      const now = clock.now();
      return [...orders.values()]
        .filter((o) => !expired(o, now))
        .sort((a, b) => a.createdAt - b.createdAt);
    },
    getReferenceEvidence(id) {
      return live(id) === null ? null : (evidenceByOrder.get(id) ?? null);
    },
    flush: () => writeChain,
    compact: () => enqueue(runCompact),
    close: () => writeChain,
    stats: () => ({ liveOrders: orders.size, walEntries, corruptedLinesSkipped }),
  };
}
