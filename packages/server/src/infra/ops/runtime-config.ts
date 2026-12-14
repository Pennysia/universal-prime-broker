/**
 * Mutable operator runtime configuration & policy store (fail closed).
 * Initialized from Config (env defaults) with optional atomic JSON override persistence
 * alongside ORDER_STORE_PATH. Never persists secrets or CoinGecko data.
 */
import * as fs from "node:fs";
import { dirname, join } from "node:path";
import type { Config } from "@upb/config/schema";
import {
  ADMIN_AUDIT_MAX_ENTRIES,
  ADMIN_MAX_PROTOCOL_FEE_BPS,
  ADMIN_MAX_SLIPPAGE_BPS,
  ADMIN_POLICY_FIELDS,
  type AdminAuditChange,
  type AdminAuditEntry,
  type AdminPatch,
  AdminPatchSchema,
  type AdminPolicyField,
  type AdminPolicyRules,
  AdminSourceIdSchema,
  type AdminToggleSourceKind,
  DEFAULT_PERPS_ALLOWED_VENUES,
} from "@upb/core/contract/admin";
import { parseWire } from "@upb/core/contract/codec";
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Logger } from "@upb/core/model/runtime";
import type { OperatorControls } from "./controls";

export const ADMIN_OVERRIDES_FILENAME = "admin-overrides.json";

export interface RuntimeAdminConfigOptions {
  /** Override persistence file path; pass null to disable disk persistence. */
  readonly persistPath?: string | null;
  readonly log?: Logger;
  readonly maxAuditEntries?: number;
}

let tmpSeq = 0;

export function deriveAdminOverridesPath(orderStorePath: string | null): string | null {
  if (orderStorePath === null || orderStorePath.trim() === "") return null;
  return join(dirname(orderStorePath), ADMIN_OVERRIDES_FILENAME);
}

export function defaultsFromConfig(config: Config): AdminPolicyRules {
  const { ops, perps, gasless } = config.extensions;
  return {
    ordersPaused: ops.ordersPaused,
    pausedSources: [...ops.pausedSources],
    maxProtocolFeeBps: ADMIN_MAX_PROTOCOL_FEE_BPS,
    maxSlippageBps: ADMIN_MAX_SLIPPAGE_BPS,
    maxOrderUsd: ops.maxOrderUsd,
    walletDailyUsd: ops.walletDailyUsd,
    perpsEnabled: perps.enabled,
    perpsAllowedVenues:
      perps.allowedVenues.length > 0 ? [...perps.allowedVenues] : [...DEFAULT_PERPS_ALLOWED_VENUES],
    perpsMaxLeverage: perps.maxLeverage,
    perpsMaxNotionalUsd: perps.maxNotionalUsd,
    gaslessEnabled: gasless.enabled,
    privySponsorEnabled: gasless.privySponsorEnabled,
    koraMaxLamports: gasless.maxLamports?.toString() ?? null,
    koraDailyLamports: gasless.dailyLamports?.toString() ?? null,
    koraPerWalletDailyLamports: gasless.perWalletDailyLamports?.toString() ?? null,
    verifiedTokensOnlyDefault: true,
    maintenanceBanner: null,
  };
}

const cloneRules = (rules: AdminPolicyRules): AdminPolicyRules => ({
  ...rules,
  pausedSources: [...rules.pausedSources],
  perpsAllowedVenues: [...rules.perpsAllowedVenues],
});

const cloneValue = <T>(value: T): T => (Array.isArray(value) ? ([...value] as T) : value);

const valuesEqual = (a: unknown, b: unknown): boolean =>
  a === b ||
  (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]));

function diffRules(before: AdminPolicyRules, after: AdminPolicyRules): AdminAuditChange[] {
  const changes: AdminAuditChange[] = [];
  for (const field of ADMIN_POLICY_FIELDS) {
    if (!valuesEqual(before[field], after[field])) {
      changes.push({ field, before: cloneValue(before[field]), after: cloneValue(after[field]) });
    }
  }
  return changes;
}

function applyPatchTo(base: AdminPolicyRules, patch: AdminPatch): AdminPolicyRules {
  const next = cloneRules(base);
  const target = next as unknown as Record<string, unknown>;
  for (const field of ADMIN_POLICY_FIELDS) {
    const val = patch[field];
    if (val !== undefined) target[field] = cloneValue(val);
  }
  return next;
}

const bad = (msg: string, reason: string): ApiError => new ApiError("bad_request", msg, { reason });

function atomicWriteFileSync(filePath: string, content: string): void {
  fs.mkdirSync(dirname(filePath), { recursive: true });
  tmpSeq = (tmpSeq + 1) % 1_000_000_000;
  const tmpPath = `${filePath}.${process.pid}.${tmpSeq}.tmp`;
  const fd = fs.openSync(tmpPath, "wx", 0o600);
  let closed = false;
  try {
    fs.writeFileSync(fd, content, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    closed = true;
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    if (!closed)
      try {
        fs.closeSync(fd);
      } catch {}
    try {
      fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

export class RuntimeAdminConfig {
  readonly persistPath: string | null;
  private readonly defaults: AdminPolicyRules;
  private rules: AdminPolicyRules;
  private readonly audit: AdminAuditEntry[] = [];
  private readonly maxAuditEntries: number;
  private readonly log: Logger | undefined;
  private auditSeq = 0;

  constructor(config: Config, options: RuntimeAdminConfigOptions = {}) {
    this.defaults = defaultsFromConfig(config);
    this.rules = cloneRules(this.defaults);
    this.log = options.log;
    const max = options.maxAuditEntries ?? ADMIN_AUDIT_MAX_ENTRIES;
    this.maxAuditEntries =
      Number.isSafeInteger(max) && max >= 1 && max <= ADMIN_AUDIT_MAX_ENTRIES
        ? max
        : ADMIN_AUDIT_MAX_ENTRIES;
    this.persistPath =
      options.persistPath !== undefined
        ? options.persistPath
        : deriveAdminOverridesPath(config.extensions.stores.orderStorePath);
    this.loadPersistedOverrides();
  }

  private loadPersistedOverrides(): void {
    if (this.persistPath === null || !fs.existsSync(this.persistPath)) return;
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(this.persistPath, "utf8"));
    } catch {
      this.log?.warn("boot.admin_overrides_invalid", { reason: "corrupt_json" });
      return;
    }
    const parsed = parseWire(AdminPatchSchema, raw);
    if (!parsed.ok) {
      this.log?.warn("boot.admin_overrides_invalid", {
        reason: parsed.issues[0] ?? "schema_mismatch",
      });
      return;
    }
    this.rules = applyPatchTo(this.defaults, parsed.value);
  }

  private persistOverrides(): void {
    if (this.persistPath === null) return;
    const overrides: Record<string, unknown> = {};
    for (const field of this.getOverrides()) overrides[field] = cloneValue(this.rules[field]);
    atomicWriteFileSync(this.persistPath, `${JSON.stringify(overrides, null, 2)}\n`);
  }

  private commit(
    next: AdminPolicyRules,
    action: string,
    actor: string,
    now: UnixMs,
    recordIfUnchanged = false,
  ): AdminPolicyRules {
    const changes = diffRules(this.rules, next);
    if (changes.length === 0 && !recordIfUnchanged) return this.getRules();
    this.rules = next;
    this.persistOverrides();
    this.auditSeq += 1;
    const trimmedActor = actor.trim();
    this.audit.push({
      id: `adm_${now}_${this.auditSeq}`,
      at: unixMs(now),
      actor: trimmedActor === "" ? "operator" : trimmedActor.slice(0, 96),
      action,
      changes,
    });
    if (this.audit.length > this.maxAuditEntries) {
      this.audit.splice(0, this.audit.length - this.maxAuditEntries);
    }
    return this.getRules();
  }

  getRules(): AdminPolicyRules {
    return cloneRules(this.rules);
  }

  getDefaults(): AdminPolicyRules {
    return cloneRules(this.defaults);
  }

  getOverrides(): AdminPolicyField[] {
    return ADMIN_POLICY_FIELDS.filter(
      (field) => !valuesEqual(this.rules[field], this.defaults[field]),
    );
  }

  patch(input: unknown, actor: string, now: UnixMs): AdminPolicyRules {
    const parsed = parseWire(AdminPatchSchema, input);
    if (!parsed.ok) throw bad("Invalid admin policy update", parsed.issues[0] ?? "invalid_patch");
    return this.commit(applyPatchTo(this.rules, parsed.value), "update_config", actor, now);
  }

  setOrdersPaused(paused: boolean, actor: string, now: UnixMs): AdminPolicyRules {
    if (typeof paused !== "boolean") throw bad("paused must be a boolean", "invalid_paused");
    const next = applyPatchTo(this.rules, { ordersPaused: paused });
    return this.commit(next, paused ? "pause_orders" : "resume_orders", actor, now);
  }

  toggleSource(
    id: string,
    paused: boolean,
    kind: AdminToggleSourceKind,
    actor: string,
    now: UnixMs,
  ): AdminPolicyRules {
    const parsedId = parseWire(AdminSourceIdSchema, id);
    if (!parsedId.ok)
      throw bad("Invalid source identifier", parsedId.issues[0] ?? "invalid_source_id");
    if (typeof paused !== "boolean") throw bad("paused must be a boolean", "invalid_paused");
    if (kind !== "spot" && kind !== "perps")
      throw bad("kind must be 'spot' or 'perps'", "invalid_kind");
    const sourceId = parsedId.value;
    const next = cloneRules(this.rules);
    if (kind === "spot") {
      next.pausedSources = paused
        ? [...new Set([...next.pausedSources, sourceId])]
        : next.pausedSources.filter((s) => s !== sourceId);
      return this.commit(next, paused ? "pause_spot_source" : "resume_spot_source", actor, now);
    }
    next.perpsAllowedVenues = paused
      ? next.perpsAllowedVenues.filter((v) => v !== sourceId)
      : [...new Set([...next.perpsAllowedVenues, sourceId])];
    return this.commit(next, paused ? "pause_perps_venue" : "resume_perps_venue", actor, now);
  }

  reset(actor: string, now: UnixMs): AdminPolicyRules {
    return this.commit(cloneRules(this.defaults), "reset_defaults", actor, now, true);
  }

  /** Most recent audit entries (newest first), bounded by `limit`. */
  getAudit(limit = this.maxAuditEntries): AdminAuditEntry[] {
    const safeLimit =
      Number.isSafeInteger(limit) && limit >= 0 ? Math.min(limit, this.maxAuditEntries) : 0;
    if (safeLimit === 0) return [];
    return this.audit
      .slice(-safeLimit)
      .reverse()
      .map((entry) => ({
        ...entry,
        changes: entry.changes.map((c) => ({
          field: c.field,
          before: cloneValue(c.before),
          after: cloneValue(c.after),
        })),
      }));
  }

  toOperatorControls(): OperatorControls {
    return {
      ordersPaused: this.rules.ordersPaused,
      pausedSources: new Set(this.rules.pausedSources),
      maxOrderUsd: this.rules.maxOrderUsd,
      walletDailyUsd: this.rules.walletDailyUsd,
    };
  }
}

export function createRuntimeAdminConfig(
  config: Config,
  options?: RuntimeAdminConfigOptions,
): RuntimeAdminConfig {
  return new RuntimeAdminConfig(config, options);
}
