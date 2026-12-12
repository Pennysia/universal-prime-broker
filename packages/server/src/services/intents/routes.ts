/**
 * Public HTTP routes for the Cross-Chain & Solana Intent Routing Engine:
 * - `GET /api/v1/intents/chains` (`access: "public"`)
 * - `GET /api/v1/intents/quote` (`access: "public"`, `cache-control: no-store`)
 */
import { json } from "../../http/respond";
import type { AnyRoute, Route, Schema } from "../../http/types";
import {
  findIntentChain,
  INTENT_CHAINS,
  INTENT_SOLVERS,
  type IntentChainConfig,
  type IntentQuoteBook,
  type IntentQuoteRequest,
  type IntentSolverId,
  isValidTokenForChain,
  isValidWalletForChain,
} from "./chains";
import type { IntentRouter } from "./solvers";

const RAW_AMOUNT_RE = /^[1-9]\d{0,35}$/;
const ALLOWED_KEYS = new Set([
  "fromChain",
  "toChain",
  "fromToken",
  "toToken",
  "amount",
  "slippageBps",
  "wallet",
]);

export interface IntentChainsResponse {
  readonly chains: readonly IntentChainConfig[];
  readonly solvers: readonly IntentSolverId[];
}

const intentQuoteQuerySchema: Schema<IntentQuoteRequest> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const rec = input as Record<string, unknown>;
    for (const key of Object.keys(rec)) {
      if (!ALLOWED_KEYS.has(key)) {
        return { ok: false, issues: [`unknown query parameter: ${key}`] };
      }
    }
    const rawFromChain = rec["fromChain"];
    const rawToChain = rec["toChain"];
    const fromChain = typeof rawFromChain === "string" ? findIntentChain(rawFromChain) : null;
    const toChain = typeof rawToChain === "string" ? findIntentChain(rawToChain) : null;
    if (fromChain === null) return { ok: false, issues: ["fromChain is not supported"] };
    if (toChain === null) return { ok: false, issues: ["toChain is not supported"] };

    const fromToken = typeof rec["fromToken"] === "string" ? rec["fromToken"].trim() : "";
    const toToken = typeof rec["toToken"] === "string" ? rec["toToken"].trim() : "";
    if (!isValidTokenForChain(fromChain, fromToken)) {
      return { ok: false, issues: ["fromToken is invalid for fromChain"] };
    }
    if (!isValidTokenForChain(toChain, toToken)) {
      return { ok: false, issues: ["toToken is invalid for toChain"] };
    }
    if (fromChain.id === toChain.id && fromToken === toToken) {
      return { ok: false, issues: ["fromToken and toToken must differ on the same chain"] };
    }

    const amount = typeof rec["amount"] === "string" ? rec["amount"].trim() : "";
    if (!RAW_AMOUNT_RE.test(amount)) {
      return { ok: false, issues: ["amount must be a positive canonical integer string"] };
    }

    let slippageBps = 100;
    const rawSlippage = rec["slippageBps"];
    if (rawSlippage !== undefined && rawSlippage !== "") {
      if (typeof rawSlippage !== "string" || !/^\d{1,4}$/.test(rawSlippage.trim())) {
        return { ok: false, issues: ["slippageBps must be an integer between 1 and 5000"] };
      }
      const parsed = Number.parseInt(rawSlippage.trim(), 10);
      if (parsed < 1 || parsed > 5_000) {
        return { ok: false, issues: ["slippageBps must be between 1 and 5000"] };
      }
      slippageBps = parsed;
    }

    let wallet: string | null = null;
    const rawWallet = rec["wallet"];
    if (rawWallet !== undefined && rawWallet !== "") {
      if (typeof rawWallet !== "string") {
        return { ok: false, issues: ["wallet must be a string"] };
      }
      const trimmed = rawWallet.trim();
      if (!isValidWalletForChain(fromChain, trimmed) && !isValidWalletForChain(toChain, trimmed)) {
        return {
          ok: false,
          issues: ["wallet is not a valid address for source or destination chain"],
        };
      }
      wallet = trimmed;
    }

    return {
      ok: true,
      value: {
        fromChain: fromChain.id,
        toChain: toChain.id,
        fromToken,
        toToken,
        amount,
        slippageBps,
        wallet,
      },
    };
  },
};

export interface IntentRoutesDeps {
  readonly router: IntentRouter;
}

export function createIntentRoutes(deps: IntentRoutesDeps): readonly AnyRoute[] {
  const chainsRoute: Route<unknown, unknown, IntentChainsResponse> = {
    method: "GET",
    path: "/api/v1/intents/chains",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 300, swrS: 600 },
    deadlineMs: 2_000,
    async handler() {
      return { chains: INTENT_CHAINS, solvers: INTENT_SOLVERS };
    },
  };

  const quoteRoute: Route<IntentQuoteRequest, unknown, Response> = {
    method: "GET",
    path: "/api/v1/intents/quote",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: "no-store",
    query: intentQuoteQuerySchema,
    deadlineMs: 6_500,
    async handler(ctx) {
      const book: IntentQuoteBook = await deps.router.quote(ctx.query, ctx.signal);
      return json(book, 200, "no-store");
    },
  };

  return [chainsRoute, quoteRoute];
}
