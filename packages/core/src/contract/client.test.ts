import { describe, expect, it } from "vitest";
import { mint, raw, wallet } from "../model/amount";
import { ApiError } from "../model/errors";
import type { FetchFn } from "../model/runtime";
import { type ApiClient, createApiClient } from "./client";
import { ClientError } from "./errors";
import { META_EXAMPLE } from "./examples/meta";
import {
  BUILD_REQUEST_EXAMPLE,
  BUILD_TICKET_EXAMPLE,
  ORDER_VIEW_EXAMPLE,
  SUBMIT_REQUEST_EXAMPLE,
} from "./examples/order";
import { QUOTE_BOOK_EXAMPLE, QUOTE_REQUEST_EXAMPLE } from "./examples/quote";
import { CREATE_REPORT_RESPONSE_EXAMPLE, REPORT_VIEW_EXAMPLE } from "./examples/report";
import { TOKENS_EXAMPLE } from "./examples/tokens";

// Core may not import @upb/testkit (it depends on core), so this is a minimal fixtureFetch:
// it answers only the exact "METHOD url" keys it was given and records each request.
type Answer =
  | { status?: number; body: string; headers?: Record<string, string> }
  | ((request: Request) => Promise<Response>);
function fixtureFetch(routes: Record<string, Answer>) {
  const calls: Request[] = [];
  const fetch: FetchFn = async (input, init) => {
    const request = new Request(input, init);
    calls.push(request);
    const answer = routes[`${request.method} ${request.url}`];
    if (answer === undefined) throw new Error(`unmatched ${request.method} ${request.url}`);
    if (typeof answer === "function") return answer(request);
    return new Response(answer.body, {
      status: answer.status ?? 200,
      ...(answer.headers === undefined ? {} : { headers: answer.headers }),
    });
  };
  return { fetch, calls };
}

const BASE = "http://api.test";
const ORDER = ORDER_VIEW_EXAMPLE.orderId;
const REPORT = REPORT_VIEW_EXAMPLE.reportId;
const MARKET_PAYLOAD = {
  tokens: [
    {
      mint: QUOTE_REQUEST_EXAMPLE.sell,
      priceUsd: 150.25,
      change1hPct: 0.4,
      change24hPct: 2.5,
      change7dPct: -1.2,
      marketCapUsd: 70_000_000_000,
      volume24hUsd: 2_500_000_000,
      high24hUsd: 154.0,
      low24hUsd: 146.5,
      sparkline7d: [148.0, 150.25],
      observedAt: 1_765_400_000_000,
    },
  ],
  fetchedAt: 1_765_400_005_000,
  source: "coingecko",
};
const BALANCES_PAYLOAD = {
  owner: BUILD_REQUEST_EXAMPLE.taker,
  lamports: "2500000000",
  tokens: { [QUOTE_REQUEST_EXAMPLE.buy]: "125000000" },
  fetchedAt: 1_765_400_005_000,
};
const PAYLOADS = {
  meta: META_EXAMPLE,
  tokens: TOKENS_EXAMPLE,
  market: MARKET_PAYLOAD,
  balances: BALANCES_PAYLOAD,
  book: QUOTE_BOOK_EXAMPLE,
  ticket: BUILD_TICKET_EXAMPLE,
  created: CREATE_REPORT_RESPONSE_EXAMPLE,
  report: REPORT_VIEW_EXAMPLE,
};
const orderView = ORDER_VIEW_EXAMPLE;
const TAKER = BUILD_REQUEST_EXAMPLE.taker;
/** Off the ed25519 curve (a program-derived address): no wallet can sign for it. */
const OFF_CURVE = "DjCPq5X1JVdPDCCxpu7fHdTDcDNrKjAouMPs78xKtPxG";
const SOL = QUOTE_REQUEST_EXAMPLE.sell;
const USDC = QUOTE_REQUEST_EXAMPLE.buy;
const build = () => ({ ...BUILD_REQUEST_EXAMPLE, taker: wallet(TAKER) });

const json = (value: unknown) => ({ body: JSON.stringify(value) });
const request = {
  sell: mint(SOL),
  buy: mint(USDC),
  amount: raw(QUOTE_REQUEST_EXAMPLE.amount),
  slippageBps: 50,
  taker: null,
};
const QUOTE_URL = `${BASE}/api/v1/quote?sell=${SOL}&buy=${USDC}&amount=${QUOTE_REQUEST_EXAMPLE.amount}&slippageBps=50`;

type Call = [string, string, (api: ApiClient) => Promise<unknown>, unknown];
const CALLS: Call[] = [
  ["meta", `GET ${BASE}/api/v1/meta`, (api) => api.meta(), PAYLOADS.meta],
  ["tokens", `GET ${BASE}/api/v1/tokens`, (api) => api.tokens(), PAYLOADS.tokens],
  ["market", `GET ${BASE}/api/v1/market`, (api) => api.market(), PAYLOADS.market],
  [
    "balances",
    `GET ${BASE}/api/v1/balances?owner=${TAKER}`,
    (api) => api.balances(wallet(TAKER)),
    PAYLOADS.balances,
  ],
  ["quote", `GET ${QUOTE_URL}`, (api) => api.quote(request), PAYLOADS.book],
  ["build", `POST ${BASE}/api/v1/orders`, (api) => api.build(build()), PAYLOADS.ticket],
  [
    "submit",
    `POST ${BASE}/api/v1/orders/${ORDER}/submit`,
    (api) => api.submit(ORDER, SUBMIT_REQUEST_EXAMPLE),
    orderView,
  ],
  ["order", `GET ${BASE}/api/v1/orders/${ORDER}`, (api) => api.order(ORDER), orderView],
  [
    "createReport",
    `POST ${BASE}/api/v1/reports`,
    (api) => api.createReport({ wallet: wallet(TAKER) }),
    PAYLOADS.created,
  ],
  ["report", `GET ${BASE}/api/v1/reports/${REPORT}`, (api) => api.report(REPORT), PAYLOADS.report],
];

describe("createApiClient", () => {
  it.each(CALLS)("%s calls its route and parses the answer", async (_name, key, run, payload) => {
    const fake = fixtureFetch({ [key]: json(payload) });
    const result = await run(createApiClient(fake.fetch, `${BASE}/`));
    expect(fake.calls).toHaveLength(1);
    expect(result).toBeTypeOf("object");
  });

  it.each(CALLS)("%s: bad JSON is invalid_response", async (_name, key, run) => {
    const fake = fixtureFetch({ [key]: { body: "{not json" } });
    await expect(run(createApiClient(fake.fetch, BASE))).rejects.toMatchObject({
      name: "ClientError",
      code: "invalid_response",
    });
  });

  it.each(CALLS)("%s: a schema mismatch is invalid_response", async (_name, key, run) => {
    const fake = fixtureFetch({ [key]: json({ unexpected: true }) });
    await expect(run(createApiClient(fake.fetch, BASE))).rejects.toBeInstanceOf(ClientError);
  });

  it("sends JSON bodies with bigints as strings", async () => {
    const fake = fixtureFetch({ [`POST ${BASE}/api/v1/reports`]: json(PAYLOADS.created) });
    const created = await createApiClient(fake.fetch, BASE).createReport({ wallet: wallet(TAKER) });
    expect(created).toEqual(PAYLOADS.created);
    const sent = fake.calls[0];
    expect(sent?.headers.get("content-type")).toBe("application/json");
    expect(await sent?.text()).toBe(`{"wallet":"${TAKER}"}`);
  });

  it("refuses to send a body its schema refuses, as a rejected promise", async () => {
    const fake = fixtureFetch({});
    const api = createApiClient(fake.fetch, BASE);
    const offCurve = { ...build(), taker: wallet(OFF_CURVE) };
    await expect(api.build(offCurve)).rejects.toMatchObject({
      code: "invalid_request",
      status: null,
    });
    await expect(
      api.submit("o_1", { signedTransaction: "not a transaction" }),
    ).rejects.toBeInstanceOf(ClientError);
    expect(fake.calls).toHaveLength(0);
  });

  it("parses amounts into bigints", async () => {
    const fake = fixtureFetch({ [`POST ${BASE}/api/v1/orders`]: json(PAYLOADS.ticket) });
    const api = createApiClient(fake.fetch, BASE);
    const ticket = await api.build(build());
    expect(ticket.lastValidBlockHeight).toBe(360_000_150n);
    expect(ticket.terms.minOut.raw).toBe(149_130_600n);
  });

  it("turns an error envelope into ApiError with the public line", async () => {
    const body = {
      error: { code: "quote_expired", message: "provider said: stale", detail: { s: 3 } },
    };
    const fake = fixtureFetch({
      [`GET ${QUOTE_URL}`]: { status: 409, body: JSON.stringify(body) },
    });
    const error = await createApiClient(fake.fetch, BASE)
      .quote(request)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      code: "quote_expired",
      message: "Quote expired.",
      detail: { s: 3 },
    });
  });

  it.each([400, 401, 403, 404, 500])(
    "an error status without an envelope is non-retryable invalid_response for HTTP %i",
    async (status) => {
      const fake = fixtureFetch({ [`GET ${BASE}/api/v1/meta`]: { status, body: "<html>" } });
      await expect(createApiClient(fake.fetch, BASE).meta()).rejects.toMatchObject({
        name: "ClientError",
        code: "invalid_response",
        status,
        retryable: false,
      });
    },
  );

  it.each([
    [
      429,
      "rate_limited",
      "Too many requests. Try again shortly.",
      "<html>Too Many Requests</html>",
    ],
    [502, "upstream_unavailable", "Upstream service unavailable.", "<html>502 Bad Gateway</html>"],
    [503, "unavailable", "Service unavailable.", "Service Unavailable"],
    [504, "deadline_exceeded", "Timed out.", ""],
  ] as const)(
    "maps non-JSON HTTP %i proxy response to retryable %s",
    async (status, code, message, body) => {
      const fake = fixtureFetch({ [`GET ${BASE}/api/v1/meta`]: { status, body } });
      const error = await createApiClient(fake.fetch, BASE)
        .meta()
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ code, message, status, retryable: true, detail: undefined });
    },
  );

  it("preserves Retry-After on non-JSON 429/503 proxy responses and drops invalid values", async () => {
    const seconds = fixtureFetch({
      [`GET ${BASE}/api/v1/meta`]: {
        status: 429,
        body: "<html>rate limited</html>",
        headers: { "retry-after": " 15 " },
      },
    });
    const first = await createApiClient(seconds.fetch, BASE)
      .meta()
      .catch((e: unknown) => e);
    expect(first).toBeInstanceOf(ApiError);
    expect(first).toMatchObject({
      code: "rate_limited",
      retryable: true,
      detail: { retryAfter: "15" },
    });

    const date = "Wed, 21 Oct 2026 07:28:00 GMT";
    const httpDate = fixtureFetch({
      [`GET ${BASE}/api/v1/meta`]: {
        status: 503,
        body: "maintenance",
        headers: { "retry-after": date },
      },
    });
    const second = await createApiClient(httpDate.fetch, BASE)
      .meta()
      .catch((e: unknown) => e);
    expect(second).toBeInstanceOf(ApiError);
    expect(second).toMatchObject({
      code: "unavailable",
      retryable: true,
      detail: { retryAfter: date },
    });

    for (const bad of ["   ", "-5", "garbage", "<script>x</script>", "1".repeat(129)]) {
      const rejected = fixtureFetch({
        [`GET ${BASE}/api/v1/meta`]: {
          status: 503,
          body: "maintenance",
          headers: { "retry-after": bad },
        },
      });
      const third = await createApiClient(rejected.fetch, BASE)
        .meta()
        .catch((e: unknown) => e);
      expect(third).toBeInstanceOf(ApiError);
      expect(third, bad).toMatchObject({ code: "unavailable", detail: undefined });
    }
  });

  it("maps plain-text numeric proxy body to retryable ApiError, but rejects JSON primitives", async () => {
    const plain = fixtureFetch({
      [`GET ${BASE}/api/v1/meta`]: {
        status: 503,
        body: "503",
        headers: { "content-type": "text/plain" },
      },
    });
    const error = await createApiClient(plain.fetch, BASE)
      .meta()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: "unavailable", retryable: true });

    const jsonPrimitive = fixtureFetch({
      [`GET ${BASE}/api/v1/meta`]: {
        status: 503,
        body: "503",
        headers: { "content-type": "application/json" },
      },
    });
    await expect(createApiClient(jsonPrimitive.fetch, BASE).meta()).rejects.toMatchObject({
      name: "ClientError",
      code: "invalid_response",
      status: 503,
    });
  });

  it("keeps invalid_response when 429/502/503/504 carries non-envelope JSON", async () => {
    const fake = fixtureFetch({
      [`GET ${BASE}/api/v1/meta`]: { status: 502, body: JSON.stringify({ unexpected: true }) },
    });
    await expect(createApiClient(fake.fetch, BASE).meta()).rejects.toMatchObject({
      name: "ClientError",
      code: "invalid_response",
      status: 502,
    });
  });

  it("prefers a valid API error envelope on 429/502/503/504 over the proxy fallback", async () => {
    const body = { error: { code: "budget_exhausted", message: "spent" } };
    const fake = fixtureFetch({
      [`GET ${BASE}/api/v1/meta`]: {
        status: 503,
        body: JSON.stringify(body),
        headers: { "retry-after": "30" },
      },
    });
    const error = await createApiClient(fake.fetch, BASE)
      .meta()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: "budget_exhausted", retryable: true });
  });

  it("a network failure is unreachable; an abort is rethrown as is", async () => {
    const down = fixtureFetch({
      [`GET ${BASE}/api/v1/meta`]: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(createApiClient(down.fetch, BASE).meta()).rejects.toMatchObject({
      code: "unreachable",
    });
    const controller = new AbortController();
    controller.abort();
    const abort = fixtureFetch({
      [`GET ${BASE}/api/v1/meta`]: async (r) => {
        r.signal.throwIfAborted();
        return new Response("{}");
      },
    });
    const error = await createApiClient(abort.fetch, BASE)
      .meta({ signal: controller.signal })
      .catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(ClientError);
    expect((error as Error).name).toBe("AbortError");
  });

  it("encodes ids in paths", async () => {
    const fake = fixtureFetch({ [`GET ${BASE}/api/v1/orders/a%2Fb`]: { status: 404, body: "" } });
    await expect(createApiClient(fake.fetch, BASE).order("a/b")).rejects.toBeInstanceOf(
      ClientError,
    );
  });
});
