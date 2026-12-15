/**
 * Live in-memory CoinGecko `/key` quota telemetry schema for the operator Admin Console.
 * Always fails closed to `null` on keyless/demo tiers; never includes any API key or secret.
 */
import * as v from "valibot";
import type { UnixMs } from "../model/amount";
import { CountSchema, text, UnixMsSchema, type WireSchema } from "./primitives";

export interface AdminCoinGeckoKeyInfo {
  plan: string | null;
  rateLimitPerMin: number | null;
  monthlyCallCredit: number | null;
  currentTotalMonthlyCalls: number | null;
  currentRemainingMonthlyCalls: number | null;
  observedAt: UnixMs;
}

export const AdminCoinGeckoKeyInfoSchema: WireSchema<AdminCoinGeckoKeyInfo> = v.strictObject({
  plan: v.nullable(text(64)),
  rateLimitPerMin: v.nullable(CountSchema),
  monthlyCallCredit: v.nullable(CountSchema),
  currentTotalMonthlyCalls: v.nullable(CountSchema),
  currentRemainingMonthlyCalls: v.nullable(CountSchema),
  observedAt: UnixMsSchema,
});
