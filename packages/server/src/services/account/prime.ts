/**
 * Unified Prime Broker Account API (`GET /api/v1/account/prime?wallet=<ADDRESS>`).
 * Aggregates Spot portfolio + Perps account + execution capabilities in parallel with exact
 * decimal accounting; fails closed (`totalEquityUsd: null`) whenever either side is unavailable.
 */
import { parseDecimal, plainDecimalFromNumber, toDecimalString } from "@upb/core/decimal";
import { wallet as brandWallet, type UnixMs, type Wallet } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import type { SponsorshipSummary } from "@upb/solana/tx/gasless/privy-sponsor";
import { json } from "../../http/respond";
import type { Route, Schema } from "../../http/types";
import type { PortfolioHolding, PortfolioView } from "./portfolio";
import { isOnCurveWallet } from "./schemas";

export const PRIME_ACCOUNT_PATH = "/api/v1/account/prime";

const USD_SCALE = 6;

export interface PrimePerpsPosition {
  readonly venue: string;
  readonly symbol: string;
  readonly side: string;
  readonly sizeBase: string;
  readonly entryPriceUsd: string;
  readonly markPriceUsd: string | null;
  readonly collateralUsd: string | null;
  readonly unrealizedPnlUsd: string | null;
  readonly fundingUsd: string | null;
  readonly liquidationPriceUsd: string | null;
  readonly isolated: boolean;
}

export type PrimePerpsVenueStatus =
  | {
      readonly venue: string;
      readonly ok: true;
      readonly initialized: boolean;
      readonly collateralUsd: string;
      readonly unrealizedPnlUsd: string;
      readonly positionCount: number;
    }
  | {
      readonly venue: string;
      readonly ok: false;
      readonly reason: string;
    };

export interface PrimePerpsAccountSnapshot {
  readonly wallet: string;
  readonly totalCollateralUsd: string;
  readonly totalUnrealizedPnlUsd: string;
  readonly positions: readonly PrimePerpsPosition[];
  readonly venues: readonly PrimePerpsVenueStatus[];
  readonly observedAt: UnixMs;
}

export interface PrimePerpsAccountLoader {
  load(wallet: string, signal?: AbortSignal): Promise<PrimePerpsAccountSnapshot | null>;
}

export interface PrimeCapabilities {
  readonly spotSourcesEnabled: number;
  readonly spotSourcesTotal: number;
  readonly perpsVenuesTotal: number;
  readonly intentSolversCount: number;
  readonly sponsorship: SponsorshipSummary;
}

export interface PrimeAccountResponse {
  readonly wallet: Wallet;
  readonly observedAt: UnixMs;
  readonly spot: {
    readonly ok: boolean;
    readonly totalUsd: string | null;
    readonly holdingCount: number;
    readonly holdings: readonly PortfolioHolding[];
  };
  readonly perps: {
    readonly ok: boolean;
    readonly totalCollateralUsd: string | null;
    readonly totalUnrealizedPnlUsd: string | null;
    readonly positionCount: number;
    readonly positions: readonly PrimePerpsPosition[];
    readonly venues: readonly PrimePerpsVenueStatus[];
  };
  readonly unified: {
    readonly totalEquityUsd: string | null;
  };
  readonly capabilities: PrimeCapabilities;
}

export interface PrimeAccountDeps {
  readonly clock: Clock;
  readonly loadPortfolio: (owner: Wallet, signal: AbortSignal) => Promise<PortfolioView>;
  readonly perpsAccount?: PrimePerpsAccountLoader | null;
  readonly capabilities: PrimeCapabilities | (() => PrimeCapabilities);
}

const PRIME_QUERY_SCHEMA: Schema<{ wallet: Wallet }> = {
  parse(input) {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const q = input as Record<string, unknown>;
    for (const key of Object.keys(q)) {
      if (key !== "wallet") return { ok: false, issues: [`unknown query parameter: ${key}`] };
    }
    const rawWallet = typeof q["wallet"] === "string" ? q["wallet"].trim() : "";
    if (!isOnCurveWallet(rawWallet)) {
      return { ok: false, issues: ["wallet must be a valid on-curve Solana address"] };
    }
    return { ok: true, value: { wallet: brandWallet(rawWallet) } };
  },
};

function parseSignedE6(text: string | null): bigint | null {
  if (text === null) return null;
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  const neg = trimmed.startsWith("-");
  const body = neg ? trimmed.slice(1) : trimmed;
  const parsed = parseDecimal(body, USD_SCALE, "truncate");
  if (!parsed.ok) return null;
  return neg ? -parsed.value : parsed.value;
}

function usdNumberToDecimal(value: number | null): string | null {
  if (value === null || !Number.isFinite(value) || value < 0) return null;
  const plain = plainDecimalFromNumber(value);
  if (plain === null) return null;
  const parsed = parseDecimal(plain, USD_SCALE, "truncate");
  return parsed.ok ? toDecimalString(parsed.value, USD_SCALE) : null;
}

function computeTotalEquityUsd(
  spotOk: boolean,
  spotTotalUsd: string | null,
  perpsOk: boolean,
  perpsCollateralUsd: string | null,
  perpsUpnlUsd: string | null,
): string | null {
  if (!spotOk || !perpsOk) return null;
  const spotE6 = parseSignedE6(spotTotalUsd);
  const collatE6 = parseSignedE6(perpsCollateralUsd);
  const upnlE6 = parseSignedE6(perpsUpnlUsd);
  if (spotE6 === null || collatE6 === null || upnlE6 === null) return null;
  const totalE6 = spotE6 + collatE6 + upnlE6;
  return totalE6 < 0n ? "0" : toDecimalString(totalE6, USD_SCALE);
}

/** Creates the public `GET /api/v1/account/prime` route aggregating Spot, Perps, and capabilities. */
export function createPrimeAccountRoute(
  deps: PrimeAccountDeps,
): Route<{ wallet: Wallet }, unknown, Response> {
  return {
    method: "GET",
    path: PRIME_ACCOUNT_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    query: PRIME_QUERY_SCHEMA,
    cache: "no-store",
    deadlineMs: 8_000,
    async handler(ctx) {
      const owner = ctx.query.wallet;
      const [spotSettled, perpsSettled] = await Promise.all([
        deps.loadPortfolio(owner, ctx.signal).then(
          (view) => ({ ok: true as const, view }),
          () => ({ ok: false as const }),
        ),
        deps.perpsAccount
          ? deps.perpsAccount.load(owner, ctx.signal).then(
              (acc) => (acc !== null ? { ok: true as const, acc } : { ok: false as const }),
              () => ({ ok: false as const }),
            )
          : Promise.resolve({ ok: false as const }),
      ]);

      const spot = spotSettled.ok
        ? {
            ok: true,
            totalUsd: usdNumberToDecimal(spotSettled.view.totalUsd),
            holdingCount: spotSettled.view.holdings.length,
            holdings: spotSettled.view.holdings,
          }
        : {
            ok: false,
            totalUsd: null,
            holdingCount: 0,
            holdings: [] as readonly PortfolioHolding[],
          };

      const perps = perpsSettled.ok
        ? {
            ok: true,
            totalCollateralUsd: perpsSettled.acc.totalCollateralUsd,
            totalUnrealizedPnlUsd: perpsSettled.acc.totalUnrealizedPnlUsd,
            positionCount: perpsSettled.acc.positions.length,
            positions: perpsSettled.acc.positions,
            venues: perpsSettled.acc.venues,
          }
        : {
            ok: false,
            totalCollateralUsd: null,
            totalUnrealizedPnlUsd: null,
            positionCount: 0,
            positions: [] as readonly PrimePerpsPosition[],
            venues: [] as readonly PrimePerpsVenueStatus[],
          };

      const capabilities =
        typeof deps.capabilities === "function" ? deps.capabilities() : deps.capabilities;

      const body: PrimeAccountResponse = {
        wallet: owner,
        observedAt: deps.clock.now(),
        spot,
        perps,
        unified: {
          totalEquityUsd: computeTotalEquityUsd(
            spot.ok,
            spot.totalUsd,
            perps.ok,
            perps.totalCollateralUsd,
            perps.totalUnrealizedPnlUsd,
          ),
        },
        capabilities,
      };
      return json(body, 200, "no-store");
    },
  };
}
