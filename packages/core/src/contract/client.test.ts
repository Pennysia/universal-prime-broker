import { describe, expect, it } from "vitest";
import { mint, raw, wallet } from "../model/amount";
import { ApiError } from "../model/errors";
import type { FetchFn } from "../model/runtime";
import { type ApiClient, createApiClient } from "./client";
import { ClientError } from "./errors";
import { encodeBase64 } from "./transaction";

// Core may not import @upb/testkit (it depends on core), so this is a minimal fixtureFetch:
// it answers only the exact "METHOD url" keys it was given and records each request.
type Answer = { status?: number; body: string } | ((request: Request) => Promise<Response>);
function fixtureFetch(routes: Record<string, Answer>) {
  const calls: Request[] = [];
  const fetch: FetchFn = async (input, init) => {
    const request = new Request(input, init);
    calls.push(request);
    const answer = routes[`${request.method} ${request.url}`];
    if (answer === undefined) throw new Error(`unmatched ${request.method} ${request.url}`);
    if (typeof answer === "function") return answer(request);
    return new Response(answer.body, { status: answer.status ?? 200 });
  };
  return { fetch, calls };
}

// Constructed payloads (hand-made, not captured).
const BASE = "http://api.test";
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TAKER = "11111111111111111111111111111111";
const ORDER = "o_CONSTRUCTED_0000001";
const REPORT = "r_CONSTRUCTED_0000001";
const T = 1_765_400_000_000;

function tx(slot: number): string {
  const bytes = new Uint8Array(200).fill(5);
  bytes[0] = 1;
  bytes.fill(slot, 1, 65);
  bytes[65] = 0x80;
  bytes[66] = 1;
  return encodeBase64(bytes);
}

const terms = {
  sell: { mint: SOL, raw: "1000" },
  minOut: { mint: USDC, raw: "90" },
  expectedOut: { mint: USDC, raw: "100" },
  fees: [],
};
const orderView = {
  orderId: ORDER,
  state: "submitted",
  taker: TAKER,
  provider: "jupiter",
  offerId: "jupiter:r1",
  terms,
  checks: [],
  signature: null,
  failure: null,
  createdAt: T,
  submittedAt: T,
  settledAt: null,
  expiresAt: T + 45_000,
  receipt: null,
};
const PAYLOADS = {
  meta: {
    plan: { plan: null, state: "unresolved", precision: null, label: null, resolvedAt: null },
    capabilities: { sender: false, secondCandles: false },
    providers: [],
    attribution: [],
    rent: { "spl-token": null, "token-2022": null },
  },
  tokens: { tokens: [] },
  book: {
    quoteId: "q_CONSTRUCTED_000001",
    request: { sell: SOL, buy: USDC, amount: "1000", slippageBps: 50, taker: null },
    createdAt: T,
    expiresAt: T + 10_000,
    rankedBy: "net",
    offers: [],
    outcomes: [{ provider: "jupiter", status: "no_route", ms: 120 }],
    reference: { sell: null, buy: null, marketOut: null },
  },
  ticket: {
    orderId: ORDER,
    transaction: tx(0),
    offerId: "jupiter:r1",
    provider: "jupiter",
    terms,
    checks: [],
    expiresAt: T + 45_000,
    lastValidBlockHeight: "360000150",
  },
  created: { reportId: REPORT, estimate: { calls: 4 } },
  report: {
    reportId: REPORT,
    wallet: TAKER,
    plan: "keyless",
    state: "queued",
    progress: { done: 0, total: null, estimateCalls: 4, nextPriceAt: null },
    rows: [],
    summary: null,
    error: null,
    createdAt: T,
  },
};

const json = (value: unknown) => ({ body: JSON.stringify(value) });
const request = {
  sell: mint(SOL),
  buy: mint(USDC),
  amount: raw(1000n),
  slippageBps: 50,
  taker: null,
};
const QUOTE_URL = `${BASE}/api/v1/quote?sell=${SOL}&buy=${USDC}&amount=1000&slippageBps=50`;

type Call = [string, string, (api: ApiClient) => Promise<unknown>, unknown];
const CALLS: Call[] = [
  ["meta", `GET ${BASE}/api/v1/meta`, (api) => api.meta(), PAYLOADS.meta],
  ["tokens", `GET ${BASE}/api/v1/tokens`, (api) => api.tokens(), PAYLOADS.tokens],
  ["quote", `GET ${QUOTE_URL}`, (api) => api.quote(request), PAYLOADS.book],
  [
    "build",
    `POST ${BASE}/api/v1/orders`,
    (api) =>
      api.build({ quoteId: "q_CONSTRUCTED_000001", offerId: "jupiter:r1", taker: wallet(TAKER) }),
    PAYLOADS.ticket,
  ],
  [
    "submit",
    `POST ${BASE}/api/v1/orders/${ORDER}/submit`,
    (api) => api.submit(ORDER, { signedTransaction: tx(9) }),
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

  it("parses amounts into bigints", async () => {
    const fake = fixtureFetch({ [`POST ${BASE}/api/v1/orders`]: json(PAYLOADS.ticket) });
    const api = createApiClient(fake.fetch, BASE);
    const ticket = await api.build({
      quoteId: "q_CONSTRUCTED_000001",
      offerId: "jupiter:r1",
      taker: wallet(TAKER),
    });
    expect(ticket.lastValidBlockHeight).toBe(360_000_150n);
    expect(ticket.terms.minOut.raw).toBe(90n);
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

  it("an error status without an envelope is invalid_response", async () => {
    const fake = fixtureFetch({ [`GET ${BASE}/api/v1/meta`]: { status: 502, body: "<html>" } });
    await expect(createApiClient(fake.fetch, BASE).meta()).rejects.toMatchObject({
      code: "invalid_response",
      status: 502,
    });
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
