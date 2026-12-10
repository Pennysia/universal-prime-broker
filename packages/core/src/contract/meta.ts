/**
 * GET /api/v1/meta: the CoinGecko plan as the web shows it, capabilities, providers, the
 * attribution lines for the data on screen, and the actual rent of a new token account per
 * token program (null until read from chain: never a constant).
 */
import * as v from "valibot";
import type { Lamports, UnixMs } from "../model/amount";
import type { ProviderId } from "../model/offer";
import type { PlanId } from "../model/report";
import { HttpsUrlSchema, LamportsSchema, text, UnixMsSchema, type WireSchema } from "./primitives";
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
  /** Orders are also sent through Helius Sender (with a tip). */
  sender: boolean;
  secondCandles: boolean;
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

export interface MetaView {
  plan: PlanView;
  capabilities: Capabilities;
  providers: ProviderView[];
  attribution: AttributionLine[];
  /** Lamports to open one token account, per token program; null until read. */
  rent: { "spl-token": Lamports | null; "token-2022": Lamports | null };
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

export const MetaViewSchema: WireSchema<MetaView> = v.object({
  plan: PlanViewSchema,
  capabilities: v.object({ sender: v.boolean(), secondCandles: v.boolean() }),
  providers: v.array(
    v.object({ id: ProviderIdSchema, enabled: v.boolean(), needsKey: v.boolean() }),
  ),
  attribution: v.array(AttributionLineSchema),
  rent: v.object({
    "spl-token": v.nullable(LamportsSchema),
    "token-2022": v.nullable(LamportsSchema),
  }),
});
