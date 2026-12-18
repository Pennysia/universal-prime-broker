/**
 * Remote state snapshot synchronizer for ephemeral container deployments (e.g., Cloudflare
 * Containers backed by a SQLite Durable Object).
 *
 * Strictly allowlists ONLY Pennysia's own operational files:
 *   orders.jsonl | admin-overrides.json | alerts.json | watchlists.json
 * Never persists or syncs CoinGecko market payloads (Hard Rule 13, ADR 0004).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { FetchFn, Logger, Secret, SecretUrl, Timers } from "@upb/core/model/runtime";

export const SYNCED_STATE_FILES = [
  "orders.jsonl",
  "admin-overrides.json",
  "alerts.json",
  "watchlists.json",
] as const;

export type SyncedStateFile = (typeof SYNCED_STATE_FILES)[number];

const HYDRATE_TIMEOUT_MS = 4_000;
const PUSH_TIMEOUT_MS = 4_000;
const DEFAULT_SYNC_INTERVAL_MS = 10_000;
const MAX_STATE_BYTES = 4 * 1024 * 1024;

export function deriveSiblingStatePath(
  orderStorePath: string | null,
  filename: Exclude<SyncedStateFile, "orders.jsonl">,
): string | null {
  if (orderStorePath === null || orderStorePath.trim() === "") return null;
  return join(dirname(orderStorePath), filename);
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function atomicWrite(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.sync.tmp`;
  writeFileSync(tmp, content, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, filePath);
}

export interface StateSyncDeps {
  readonly baseUrl: SecretUrl;
  readonly token: Secret;
  readonly stateDir: string;
  readonly fetchFn: FetchFn;
  readonly timers: Timers;
  readonly log: Logger;
  readonly intervalMs?: number;
}

export interface StateSyncLoop {
  start(): void;
  flush(): Promise<void>;
  stop(): Promise<void>;
}

/** Hydrates persisted operational snapshots into `stateDir` before stores open. Never throws. */
export async function hydrateStateDir(
  deps: Pick<StateSyncDeps, "baseUrl" | "token" | "stateDir" | "fetchFn" | "log">,
): Promise<ReadonlyMap<SyncedStateFile, string>> {
  const base = deps.baseUrl.reveal().href.replace(/\/+$/, "");
  const auth = `Bearer ${deps.token.reveal()}`;
  const hashes = new Map<SyncedStateFile, string>();

  await Promise.all(
    SYNCED_STATE_FILES.map(async (file) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), HYDRATE_TIMEOUT_MS);
      try {
        const res = await deps.fetchFn(`${base}/${file}`, {
          method: "GET",
          headers: { authorization: auth, accept: "text/plain" },
          signal: ctrl.signal,
        });
        if (res.status === 404) {
          // Confirmed absent remotely; safe to push once created locally.
          hashes.set(file, "");
          return;
        }
        if (!res.ok) return;
        const text = await res.text();
        if (text.length === 0 || Buffer.byteLength(text, "utf8") > MAX_STATE_BYTES) return;
        atomicWrite(join(deps.stateDir, file), text);
        hashes.set(file, sha256(text));
        deps.log.info("boot.state_synced", { key: `hydrate:${file}` });
      } catch {
        // Cold start or unreachable sync endpoint degrades gracefully to clean local state.
      } finally {
        clearTimeout(timer);
      }
    }),
  );

  return hashes;
}

/** Periodically pushes modified allowlisted state files to the durable remote store. */
export function createStateSyncLoop(
  deps: StateSyncDeps,
  initialHashes?: ReadonlyMap<SyncedStateFile, string>,
): StateSyncLoop {
  const base = deps.baseUrl.reveal().href.replace(/\/+$/, "");
  const auth = `Bearer ${deps.token.reveal()}`;
  const intervalMs = Math.max(2_000, deps.intervalMs ?? DEFAULT_SYNC_INTERVAL_MS);
  const lastHashes = new Map<SyncedStateFile, string>(initialHashes ?? []);
  const enforceHydrated = initialHashes !== undefined;
  let timer: ReturnType<Timers["setTimeout"]> | null = null;
  let running = false;
  let flushing: Promise<void> | null = null;

  const pushOne = async (file: SyncedStateFile): Promise<void> => {
    // Never clobber remote state if cold-start hydration failed (5xx/timeout) for this file.
    if (enforceHydrated && !lastHashes.has(file)) return;
    const fullPath = join(deps.stateDir, file);
    if (!existsSync(fullPath)) return;
    let text: string;
    try {
      text = readFileSync(fullPath, "utf8");
    } catch {
      return;
    }
    if (text.length === 0) return;
    if (Buffer.byteLength(text, "utf8") > MAX_STATE_BYTES) {
      deps.log.warn("boot.state_synced", { key: `skip_oversize:${file}` });
      return;
    }
    const hash = sha256(text);
    if (lastHashes.get(file) === hash) return;

    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), PUSH_TIMEOUT_MS);
    try {
      const res = await deps.fetchFn(`${base}/${file}`, {
        method: "PUT",
        headers: { authorization: auth, "content-type": "text/plain; charset=utf-8" },
        body: text,
        signal: ctrl.signal,
      });
      await res.body?.cancel().catch(() => undefined);
      if (res.ok) {
        lastHashes.set(file, hash);
        deps.log.info("boot.state_synced", { key: `push:${file}` });
      }
    } catch {
      // Retry on next tick.
    } finally {
      clearTimeout(timeout);
    }
  };

  const flush = async (): Promise<void> => {
    if (flushing !== null) return flushing;
    flushing = Promise.all(SYNCED_STATE_FILES.map((f) => pushOne(f)))
      .then(() => undefined)
      .finally(() => {
        flushing = null;
      });
    return flushing;
  };

  const scheduleNext = () => {
    if (!running) return;
    timer = deps.timers.setTimeout(() => {
      timer = null;
      void flush().finally(scheduleNext);
    }, intervalMs);
  };

  return {
    start() {
      if (running) return;
      running = true;
      scheduleNext();
    },
    flush,
    async stop() {
      running = false;
      if (timer !== null) {
        deps.timers.clearTimeout(timer);
        timer = null;
      }
      // Wait for any in-flight periodic flush, then run one final pass to capture trailing writes.
      if (flushing !== null) await flushing;
      await flush();
    },
  };
}

/** Hydrates local stateDir from remote durable store (when configured) and returns a sync loop. */
export async function initRemoteStateSync(
  config: {
    readonly extensions: {
      readonly stores: {
        readonly orderStorePath: string | null;
        readonly stateSyncUrl?: SecretUrl | null;
      };
    };
    readonly server: { readonly internalToken: Secret | null };
  },
  deps: { readonly fetch: FetchFn; readonly timers: Timers; readonly log: Logger },
): Promise<StateSyncLoop | null> {
  const { orderStorePath, stateSyncUrl } = config.extensions.stores;
  const { internalToken } = config.server;
  if (orderStorePath === null || stateSyncUrl == null || internalToken === null) return null;
  const baseDeps = {
    baseUrl: stateSyncUrl,
    token: internalToken,
    stateDir: dirname(orderStorePath),
    fetchFn: deps.fetch,
    log: deps.log,
  };
  const hashes = await hydrateStateDir(baseDeps);
  return createStateSyncLoop({ ...baseDeps, timers: deps.timers }, hashes);
}
