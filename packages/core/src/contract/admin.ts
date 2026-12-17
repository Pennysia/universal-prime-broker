/** Wire contract for the operator Admin Console: policy rules, patches, inventory, audit, snapshots. */
import * as v from "valibot";
import { MAX_PROTOCOL_FEE_BPS } from "../fees";
import { MAX_SLIPPAGE_BPS, type UnixMs } from "../model/amount";
import { type AdminCoinGeckoKeyInfo, AdminCoinGeckoKeyInfoSchema } from "./admin-cg";
import { type AdminFeatureItem, AdminFeatureItemSchema } from "./feature-registry";
import { CountSchema, picklistOf, text, UnixMsSchema, type WireSchema } from "./primitives";

export type { AdminCoinGeckoKeyInfo } from "./admin-cg";
export type { AdminFeatureItem } from "./feature-registry";

export const ADMIN_MAX_PROTOCOL_FEE_BPS = MAX_PROTOCOL_FEE_BPS;
export const ADMIN_MAX_SLIPPAGE_BPS = MAX_SLIPPAGE_BPS;
export const ADMIN_MAX_USD_CAP = 1_000_000_000;
export const ADMIN_MAX_PERPS_LEVERAGE = 500;
export const ADMIN_MAX_BANNER_LENGTH = 200;
export const ADMIN_AUDIT_MAX_ENTRIES = 200;

export const ALL_PERPS_VENUE_IDS = [
  "pacifica",
  "phoenix",
  "jupiter_perps",
  "gmtrade",
  "bulk",
  "bullet",
  "imperial",
  "velocity",
  "hyperliquid",
  "orderly",
  "lighter",
  "aster",
  "backpack",
] as const;

const NON_SOLANA_PERPS = new Set(["hyperliquid", "orderly", "lighter", "aster", "backpack"]);

export const DEFAULT_PERPS_ALLOWED_VENUES = ALL_PERPS_VENUE_IDS.filter(
  (v) => !NON_SOLANA_PERPS.has(v),
);

export const ADMIN_POLICY_FIELDS = [
  "ordersPaused",
  "pausedSources",
  "maxProtocolFeeBps",
  "maxSlippageBps",
  "maxOrderUsd",
  "walletDailyUsd",
  "perpsEnabled",
  "perpsAllowedVenues",
  "perpsMaxLeverage",
  "perpsMaxNotionalUsd",
  "gaslessEnabled",
  "privySponsorEnabled",
  "koraMaxLamports",
  "koraDailyLamports",
  "koraPerWalletDailyLamports",
  "verifiedTokensOnlyDefault",
  "maintenanceBanner",
] as const;

export type AdminPolicyField = (typeof ADMIN_POLICY_FIELDS)[number];
export type AdminToggleSourceKind = "spot" | "perps";
export type AdminAuthStatus = "configured" | "keyless" | "missing_key";
export type AdminStoreMode = "durable" | "memory";
export type AdminIntegrationCategory =
  | "spot_aggregator"
  | "spot_escrow"
  | "spot_direct_amm"
  | "perps_venue"
  | "infrastructure";

export interface AdminPolicyRules {
  ordersPaused: boolean;
  pausedSources: string[];
  maxProtocolFeeBps: number;
  maxSlippageBps: number;
  maxOrderUsd: number | null;
  walletDailyUsd: number | null;
  perpsEnabled: boolean;
  perpsAllowedVenues: string[];
  perpsMaxLeverage: number | null;
  perpsMaxNotionalUsd: number | null;
  gaslessEnabled: boolean;
  privySponsorEnabled: boolean;
  koraMaxLamports: string | null;
  koraDailyLamports: string | null;
  koraPerWalletDailyLamports: string | null;
  verifiedTokensOnlyDefault: boolean;
  maintenanceBanner: string | null;
}

export type AdminPatch = { [K in keyof AdminPolicyRules]?: AdminPolicyRules[K] | undefined };
export type AdminToggleSourceRequest = { id: string; kind: AdminToggleSourceKind; paused: boolean };
export type AdminOrdersPauseRequest = { paused: boolean };
export type AdminIntegrationMetrics = { ok: number; errors: number; avgMs: number | null };
export type AdminAuditChange = { field: string; before: unknown; after: unknown };

export interface AdminIntegrationItem {
  id: string;
  name: string;
  category: AdminIntegrationCategory;
  kind: string;
  authStatus: AdminAuthStatus;
  active: boolean;
  paused: boolean;
  envKeys: string[];
  notes: string;
  metrics: AdminIntegrationMetrics | null;
}

export interface AdminAuditEntry {
  id: string;
  at: UnixMs;
  actor: string;
  action: string;
  changes: AdminAuditChange[];
}

export interface AdminSystemInfo {
  nodeEnv: string;
  internalTokenConfigured: boolean;
  orderStoreMode: AdminStoreMode;
  rateLimitStoreMode: AdminStoreMode;
  rpcEndpointCount: number;
  coingeckoTier: string;
  coingeckoKeyInfo?: AdminCoinGeckoKeyInfo | null | undefined;
  totalOrders: number;
  activeOrders: number;
}

export interface AdminSnapshot {
  generatedAt: UnixMs;
  uptimeSec: number;
  rules: AdminPolicyRules;
  defaults: AdminPolicyRules;
  overrides: AdminPolicyField[];
  integrations: AdminIntegrationItem[];
  features?: AdminFeatureItem[] | undefined;
  system: AdminSystemInfo;
  audit: AdminAuditEntry[];
}

const SOURCE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const POS_LAMPORTS_RE = /^[1-9]\d{0,23}$/;
const ENV_KEY_NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/;

export const AdminSourceIdSchema: WireSchema<string> = v.pipe(
  v.string(),
  v.maxLength(64),
  v.transform((s) => s.trim().toLowerCase()),
  v.regex(SOURCE_ID_RE, "invalid source identifier"),
);

const sourceList = (maxItems: number): WireSchema<string[]> =>
  v.pipe(
    v.array(AdminSourceIdSchema),
    v.maxLength(maxItems),
    v.transform((xs) => [...new Set(xs)]),
  );

const PositiveUsdSchema: WireSchema<number> = v.pipe(
  v.number(),
  v.finite(),
  v.check((n) => n > 0, "must be > 0"),
  v.maxValue(ADMIN_MAX_USD_CAP),
);

const PositiveLamportsSchema: WireSchema<string> = v.pipe(
  v.string(),
  v.regex(POS_LAMPORTS_RE, "expected positive bigint lamports string"),
);

const MaintenanceBannerSchema: WireSchema<string | null> = v.nullable(
  v.pipe(
    v.string(),
    v.maxLength(ADMIN_MAX_BANNER_LENGTH * 2),
    v.transform((s) => s.trim()),
    v.maxLength(ADMIN_MAX_BANNER_LENGTH),
    v.transform((s) => (s === "" ? null : s)),
  ),
);

export const AdminPolicyFieldSchema: WireSchema<AdminPolicyField> = v.picklist([
  ...ADMIN_POLICY_FIELDS,
]);

const intRange = (min: number, max: number): WireSchema<number> =>
  v.pipe(v.number(), v.integer(), v.minValue(min), v.maxValue(max));

const PolicyRulesStrictObject = v.strictObject({
  ordersPaused: v.boolean(),
  pausedSources: sourceList(64),
  maxProtocolFeeBps: intRange(0, ADMIN_MAX_PROTOCOL_FEE_BPS),
  maxSlippageBps: intRange(1, ADMIN_MAX_SLIPPAGE_BPS),
  maxOrderUsd: v.nullable(PositiveUsdSchema),
  walletDailyUsd: v.nullable(PositiveUsdSchema),
  perpsEnabled: v.boolean(),
  perpsAllowedVenues: sourceList(32),
  perpsMaxLeverage: v.nullable(
    v.pipe(v.number(), v.finite(), v.minValue(1), v.maxValue(ADMIN_MAX_PERPS_LEVERAGE)),
  ),
  perpsMaxNotionalUsd: v.nullable(PositiveUsdSchema),
  gaslessEnabled: v.boolean(),
  privySponsorEnabled: v.boolean(),
  koraMaxLamports: v.nullable(PositiveLamportsSchema),
  koraDailyLamports: v.nullable(PositiveLamportsSchema),
  koraPerWalletDailyLamports: v.nullable(PositiveLamportsSchema),
  verifiedTokensOnlyDefault: v.boolean(),
  maintenanceBanner: MaintenanceBannerSchema,
});

export const AdminPolicyRulesSchema: WireSchema<AdminPolicyRules> = PolicyRulesStrictObject;
export const AdminPatchSchema: WireSchema<AdminPatch> = v.partial(PolicyRulesStrictObject);

export const AdminToggleSourceRequestSchema: WireSchema<AdminToggleSourceRequest> = v.strictObject({
  id: AdminSourceIdSchema,
  kind: picklistOf<AdminToggleSourceKind>({ spot: true, perps: true }),
  paused: v.boolean(),
});

export const AdminOrdersPauseRequestSchema: WireSchema<AdminOrdersPauseRequest> = v.strictObject({
  paused: v.boolean(),
});

export const AdminIntegrationCategorySchema = picklistOf<AdminIntegrationCategory>({
  spot_aggregator: true,
  spot_escrow: true,
  spot_direct_amm: true,
  perps_venue: true,
  infrastructure: true,
});

export const AdminAuthStatusSchema = picklistOf<AdminAuthStatus>({
  configured: true,
  keyless: true,
  missing_key: true,
});

export const AdminIntegrationMetricsSchema: WireSchema<AdminIntegrationMetrics> = v.strictObject({
  ok: CountSchema,
  errors: CountSchema,
  avgMs: v.nullable(v.pipe(v.number(), v.finite(), v.minValue(0))),
});

export const AdminIntegrationItemSchema: WireSchema<AdminIntegrationItem> = v.strictObject({
  id: text(64),
  name: text(96),
  category: AdminIntegrationCategorySchema,
  kind: text(64),
  authStatus: AdminAuthStatusSchema,
  active: v.boolean(),
  paused: v.boolean(),
  envKeys: v.pipe(
    v.array(v.pipe(v.string(), v.regex(ENV_KEY_NAME_RE, "must be an environment variable name"))),
    v.maxLength(16),
  ),
  notes: text(240),
  metrics: v.nullable(AdminIntegrationMetricsSchema),
});

export const AdminAuditChangeSchema: WireSchema<AdminAuditChange> = v.strictObject({
  field: text(64),
  before: v.unknown(),
  after: v.unknown(),
});

export const AdminAuditEntrySchema: WireSchema<AdminAuditEntry> = v.strictObject({
  id: text(64),
  at: UnixMsSchema,
  actor: text(96),
  action: text(64),
  changes: v.pipe(v.array(AdminAuditChangeSchema), v.maxLength(32)),
});

export const AdminStoreModeSchema = picklistOf<AdminStoreMode>({ durable: true, memory: true });

export const AdminSystemInfoSchema: WireSchema<AdminSystemInfo> = v.strictObject({
  nodeEnv: text(32),
  internalTokenConfigured: v.boolean(),
  orderStoreMode: AdminStoreModeSchema,
  rateLimitStoreMode: AdminStoreModeSchema,
  rpcEndpointCount: CountSchema,
  coingeckoTier: text(32),
  coingeckoKeyInfo: v.optional(v.nullable(AdminCoinGeckoKeyInfoSchema)),
  totalOrders: CountSchema,
  activeOrders: CountSchema,
});

export const AdminSnapshotSchema: WireSchema<AdminSnapshot> = v.strictObject({
  generatedAt: UnixMsSchema,
  uptimeSec: CountSchema,
  rules: AdminPolicyRulesSchema,
  defaults: AdminPolicyRulesSchema,
  overrides: v.array(AdminPolicyFieldSchema),
  integrations: v.array(AdminIntegrationItemSchema),
  features: v.optional(v.array(AdminFeatureItemSchema)),
  system: AdminSystemInfoSchema,
  audit: v.pipe(v.array(AdminAuditEntrySchema), v.maxLength(ADMIN_AUDIT_MAX_ENTRIES)),
});
