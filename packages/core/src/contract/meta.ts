/**
 * GET /api/v1/meta: the CoinGecko plan as the web shows it, capabilities, providers, the
 * attribution lines for the data on screen, the actual rent of a new token account per token
 * program (null until read from chain: never a constant), and the report's modelling
 * assumptions (band floors, index lag) the web lists beside it.
 */
import * as v from "valibot";
import type { CentiBps, Lamports, UnixMs } from "../model/amount";
import type { ProviderId } from "../model/offer";
import type { PlanId } from "../model/report";
import {
  CentiBpsSchema,
  HttpsUrlSchema,
  LamportsSchema,
  text,
  UnixMsSchema,
  type WireSchema,
} from "./primitives";
import { PlanIdSchema, ProviderIdSchema } from "./values";

export interface PlanView {
  /** null until the plan is resolved. */
  plan: PlanId | null;
  state: "resolved" | "unresolved" | "error";
  /** Candle precision the report uses; null until resolved. */
  precision: "second" | "minute" | null;
  /** The badge, e.g. "Keyless · minute candles"; null until resolved. */
  label: string | null;
  resolvedAt: UnixMs | null;
}

export interface Capabilities {
  /** The orders API is wired: the web enables Swap only when this is true. */
  orders: boolean;
  /** Orders are also sent through Helius Sender (with a tip). */
  sender: boolean;
  secondCandles: boolean;
}

/** The report's modelling choices, as the assumptions table shows them. */
export interface Assumptions {
  /** The band's floor per reference method; always > 0. */
  bandFloorCentiBps: { candles: CentiBps; priorTrade: CentiBps };
  /** A candle counts as final only this long after it ended; > 0. */
  indexLagMs: number;
}

export interface ProviderView {
  id: ProviderId;
  enabled: boolean;
  needsKey: boolean;
}

export interface AttributionLine {
  text: string;
  href: string;
  where: "trade" | "report" | "drawer" | "footer";
}

export interface MetaOpsView {
  ordersPaused: boolean;
  perpsEnabled: boolean;
  verifiedTokensOnlyDefault: boolean;
  maintenanceBanner: string | null;
}

export interface MetaView {
  plan: PlanView;
  capabilities: Capabilities;
  providers: ProviderView[];
  attribution: AttributionLine[];
  /** Lamports to open one token account, per token program; null until read. */
  rent: { "spl-token": Lamports | null; "token-2022": Lamports | null };
  assumptions: Assumptions;
  /** Live operator policy summary from Admin Console (optional for wire compatibility). */
  ops?: MetaOpsView | undefined;
}

export const PlanViewSchema: WireSchema<PlanView> = v.pipe(
  v.object({
    plan: v.nullable(PlanIdSchema),
    state: v.picklist(["resolved", "unresolved", "error"]),
    precision: v.nullable(v.picklist(["second", "minute"])),
    label: v.nullable(text(64)),
    resolvedAt: v.nullable(UnixMsSchema),
  }),
  v.check(
    (p) =>
      (p.state === "resolved") === (p.plan !== null) &&
      (p.plan !== null) === (p.precision !== null),
    "a resolved plan names its id and precision, and only a resolved one does",
  ),
);

export const AttributionLineSchema: WireSchema<AttributionLine> = v.object({
  text: text(80),
  href: HttpsUrlSchema,
  where: v.picklist(["trade", "report", "drawer", "footer"]),
});

const BandFloorSchema: WireSchema<CentiBps> = v.pipe(
  CentiBpsSchema,
  v.check((floor) => floor > 0n, "band floor must be > 0"),
);

export const AssumptionsSchema: WireSchema<Assumptions> = v.object({
  bandFloorCentiBps: v.object({ candles: BandFloorSchema, priorTrade: BandFloorSchema }),
  indexLagMs: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
});

export const MetaOpsViewSchema: WireSchema<MetaOpsView> = v.object({
  ordersPaused: v.boolean(),
  perpsEnabled: v.boolean(),
  verifiedTokensOnlyDefault: v.boolean(),
  maintenanceBanner: v.nullable(text(200)),
});

export const MetaViewSchema: WireSchema<MetaView> = v.object({
  plan: PlanViewSchema,
  capabilities: v.object({
    orders: v.boolean(),
    sender: v.boolean(),
    secondCandles: v.boolean(),
  }),
  providers: v.array(
    v.object({ id: ProviderIdSchema, enabled: v.boolean(), needsKey: v.boolean() }),
  ),
  attribution: v.array(AttributionLineSchema),
  rent: v.object({
    "spl-token": v.nullable(LamportsSchema),
    "token-2022": v.nullable(LamportsSchema),
  }),
  assumptions: AssumptionsSchema,
  ops: v.optional(MetaOpsViewSchema),
});
