/**
 * Public HTTP routes for the Cross-Chain & Solana Intent Routing Engine:
 * - `GET /api/v1/intents/chains` (`access: "public"`)
 * - `GET /api/v1/intents/quote` (`access: "public"`, `cache-control: no-store`)
 */

import type { Clock, FetchFn, Secret } from "@upb/core/model/runtime";
import { json } from "../../http/respond";
import type { AnyRoute, Route, Schema } from "../../http/types";
import {
  findIntentChain,
  INTENT_CHAINS,
  INTENT_SOLVERS,
  type IntentChainConfig,
  type IntentChainId,
  type IntentQuoteBook,
  type IntentQuoteRequest,
  type IntentSolverId,
  isValidTokenForChain,
  isValidWalletForChain,
} from "./chains";
import {
  type BridgeDepositRequest,
  type BridgeStatusSolver,
  createBridgeDepositAddress,
  fetchBridgeStatus,
} from "./deposit-address";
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

const depositBodySchema: Schema<BridgeDepositRequest> = {
  parse(input) {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      return { ok: false, issues: ["body must be a JSON object"] };
    }
    const rec = input as Record<string, unknown>;
    const fromChain =
      typeof rec["fromChain"] === "string" ? findIntentChain(rec["fromChain"]) : null;
    if (fromChain === null || fromChain.kind !== "evm") {
      return { ok: false, issues: ["fromChain must be a supported EVM network"] };
    }
    const amount = typeof rec["amount"] === "string" ? rec["amount"].trim() : "";
    const recipient = typeof rec["recipient"] === "string" ? rec["recipient"].trim() : "";
    const refundTo = typeof rec["refundTo"] === "string" ? rec["refundTo"].trim() : "";
    if (!RAW_AMOUNT_RE.test(amount))
      return { ok: false, issues: ["amount must be a positive integer string"] };
    if (recipient === "" || refundTo === "") {
      return { ok: false, issues: ["recipient and refundTo are required"] };
    }
    return {
      ok: true,
      value: { fromChain: fromChain.id as IntentChainId, amount, recipient, refundTo },
    };
  },
};

const statusQuerySchema: Schema<{
  readonly solver: BridgeStatusSolver;
  readonly requestId: string;
}> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const rec = input as Record<string, unknown>;
    const solver = rec["solver"] === "relay" || rec["solver"] === "debridge" ? rec["solver"] : null;
    const requestId = typeof rec["requestId"] === "string" ? rec["requestId"].trim() : "";
    if (solver === null) return { ok: false, issues: ["solver must be 'relay' or 'debridge'"] };
    if (requestId.length < 8 || requestId.length > 128) {
      return { ok: false, issues: ["requestId is required"] };
    }
    return { ok: true, value: { solver, requestId } };
  },
};

export interface IntentRoutesDeps {
  readonly router: IntentRouter;
  readonly fetchFn?: FetchFn;
  readonly clock?: Clock;
  readonly relayApiKey?: Secret | null;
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

  if (deps.fetchFn === undefined || deps.clock === undefined) {
    return [chainsRoute, quoteRoute];
  }
  const execDeps = {
    fetchFn: deps.fetchFn,
    clock: deps.clock,
    relayApiKey: deps.relayApiKey ?? null,
  };

  const depositAddressRoute: Route<unknown, BridgeDepositRequest, Response> = {
    method: "POST",
    path: "/api/v1/intents/deposit-address",
    access: "public",
    limit: { perClient: { perMinute: 20, burst: 8 } },
    body: { schema: depositBodySchema, maxBytes: 1_024 },
    cache: "no-store",
    deadlineMs: 8_000,
    async handler(ctx) {
      return json(
        await createBridgeDepositAddress(execDeps, ctx.body, ctx.signal),
        200,
        "no-store",
      );
    },
  };

  const statusRoute: Route<
    { readonly solver: BridgeStatusSolver; readonly requestId: string },
    unknown,
    Response
  > = {
    method: "GET",
    path: "/api/v1/intents/status",
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    query: statusQuerySchema,
    cache: "no-store",
    deadlineMs: 6_000,
    async handler(ctx) {
      return json(await fetchBridgeStatus(execDeps, ctx.query, ctx.signal), 200, "no-store");
    },
  };

  return [chainsRoute, quoteRoute, depositAddressRoute, statusRoute];
}
