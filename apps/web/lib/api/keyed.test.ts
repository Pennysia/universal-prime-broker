import { ApiError } from "@upb/core/model/errors";
import type { FetchFn } from "@upb/core/model/runtime";
import { describe, expect, it } from "vitest";
import { browserApi } from "./client";
import { createKeyedRequests, createResource } from "./keyed";

/** A fetch whose answers the test releases by hand, recording each request and its signal. */
function manualFetch() {
  const calls: {
    url: string;
    signal: AbortSignal | null;
    answer: (body: unknown, status?: number) => void;
  }[] = [];
  const fetchFn: FetchFn = (input, init) =>
    new Promise<Response>((resolve, reject) => {
      const signal = init?.signal ?? null;
      signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      calls.push({
        url: String(input),
        signal,
        answer: (body, status = 200) =>
          resolve(
            new Response(JSON.stringify(body), {
              status,
              headers: { "content-type": "application/json" },
            }),
          ),
      });
    });
  return { fetchFn, calls };
}

/** Deferred aborts the test runs by hand. */
function manualDefer() {
  const queue: (() => void)[] = [];
  return {
    defer: (fn: () => void) => queue.push(fn),
    flush: () => {
      for (const fn of queue.splice(0)) fn();
    },
  };
}

const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));
const settle = async () => {
  for (let i = 0; i < 10; i += 1) await flush();
};

const NOT_FOUND = { error: { code: "not_found", message: "Not found." } };

describe("browserApi", () => {
  it("calls same-origin /api/v1 and turns an error envelope into an ApiError", async () => {
    const { fetchFn, calls } = manualFetch();
    const pending = browserApi(fetchFn).report("r1");
    calls[0]?.answer(NOT_FOUND, 404);
    await expect(pending).rejects.toBeInstanceOf(ApiError);
    expect(calls[0]?.url).toBe("/api/v1/reports/r1");
  });
});

describe("createKeyedRequests", () => {
  it("shares one request between holders of the same key", async () => {
    const requests = createKeyedRequests<string>();
    let runs = 0;
    const run = async () => {
      runs += 1;
      return "ok";
    };
    const a = requests.acquire("meta", run);
    const b = requests.acquire("meta", run);
    expect(a).toBe(b);
    expect(await a).toBe("ok");
    expect(runs).toBe(1);
    expect(requests.inFlight()).toEqual([]);
  });

  it("aborts only when the last holder lets go, after the deferral", () => {
    const { defer, flush: runDeferred } = manualDefer();
    const requests = createKeyedRequests<string>(defer);
    let signal: AbortSignal | null = null;
    const p = requests.acquire("k", (s) => {
      signal = s;
      return new Promise<string>(() => {});
    });
    p.catch(() => {});
    requests.acquire("k", () => Promise.resolve("never"));
    requests.release("k", p);
    runDeferred();
    expect((signal as AbortSignal | null)?.aborted).toBe(false);
    requests.release("k", p);
    expect((signal as AbortSignal | null)?.aborted).toBe(false);
    runDeferred();
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
    expect(requests.inFlight()).toEqual([]);
  });

  it("a holder that lets go and asks again before the deferral joins the same request", () => {
    const { defer, flush: runDeferred } = manualDefer();
    const requests = createKeyedRequests<string>(defer);
    let runs = 0;
    const run = () => {
      runs += 1;
      return new Promise<string>(() => {});
    };
    const p = requests.acquire("k", run);
    requests.release("k", p);
    requests.acquire("k", run);
    runDeferred();
    expect(runs).toBe(1);
    expect(requests.inFlight()).toEqual(["k"]);
  });

  it("a holder of a settled request cannot abort a newer one for the same key", async () => {
    const { defer, flush: runDeferred } = manualDefer();
    const requests = createKeyedRequests<string>(defer);
    const first = requests.acquire("meta", () => Promise.resolve("old"));
    await first;
    let signal: AbortSignal | null = null;
    const second = requests.acquire("meta", (s) => {
      signal = s;
      return new Promise<string>(() => {});
    });
    second.catch(() => {});
    requests.release("meta", first);
    runDeferred();
    expect((signal as AbortSignal | null)?.aborted).toBe(false);
    expect(requests.inFlight()).toEqual(["meta"]);

    requests.release("meta", second);
    runDeferred();
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
    expect(requests.inFlight()).toEqual([]);
  });

  it("a synchronous throw rejects the shared promise", async () => {
    const requests = createKeyedRequests<string>();
    await expect(
      requests.acquire("k", () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
  });
});

describe("createResource with a fake fetch", () => {
  it("loads a key, aborts it on a key change, and drops the old answer", async () => {
    const { fetchFn, calls } = manualFetch();
    const api = browserApi(fetchFn);
    const { defer, flush: runDeferred } = manualDefer();
    const resource = createResource(createKeyedRequests<unknown>(defer));
    const seen: string[] = [];
    resource.subscribe(() => seen.push(resource.get().status));

    resource.setKey("report:a", (signal) => api.report("a", { signal }));
    expect(resource.get()).toMatchObject({ key: "report:a", status: "loading", data: null });

    resource.setKey("report:b", (signal) => api.report("b", { signal }));
    runDeferred();
    expect(calls[0]?.signal?.aborted).toBe(true);
    expect(calls[1]?.signal?.aborted).toBe(false);

    calls[1]?.answer(NOT_FOUND, 404);
    await settle();
    expect(resource.get()).toMatchObject({ key: "report:b", status: "error", error: "not_found" });
    expect(seen).toEqual(["loading", "loading", "error"]);
  });

  it("a consumer leaving a settled key does not abort another consumer's newer request", async () => {
    const { fetchFn, calls } = manualFetch();
    const api = browserApi(fetchFn);
    const { defer, flush: runDeferred } = manualDefer();
    const requests = createKeyedRequests<unknown>(defer);
    const first = createResource(requests);
    const second = createResource(requests);

    first.setKey("meta", (signal) => api.meta({ signal }));
    calls[0]?.answer(NOT_FOUND, 404);
    await settle();
    expect(first.get().status).toBe("error");

    second.setKey("meta", (signal) => api.meta({ signal }));
    first.setKey(null, null);
    runDeferred();
    expect(calls[1]?.signal?.aborted).toBe(false);
    expect(second.get().status).toBe("loading");
  });

  it("maps a response it cannot read to invalid_response, and a null key to idle", async () => {
    const { fetchFn, calls } = manualFetch();
    const api = browserApi(fetchFn);
    const resource = createResource(createKeyedRequests<unknown>());
    resource.setKey("meta", (signal) => api.meta({ signal }));
    calls[0]?.answer({ not: "meta" });
    await settle();
    expect(resource.get().error).toBe("invalid_response");
    resource.setKey(null, null);
    expect(resource.get()).toEqual({ key: null, status: "idle", data: null, error: null });
  });
});
