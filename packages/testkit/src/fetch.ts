import type { FetchFn } from "@upb/core/model/runtime";

export interface FixtureResponse {
  status?: number;
  json?: unknown;
  body?: string;
  headers?: Record<string, string>;
}

export type FixtureHandler = (request: Request) => FixtureResponse | Response | Promise<Response>;

export interface RecordedCall {
  key: string;
  request: Request;
}

export interface FixtureFetch {
  fetch: FetchFn;
  calls: RecordedCall[];
}

function toResponse(fixture: FixtureResponse): Response {
  const headers = new Headers(fixture.headers);
  if (fixture.json !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const body = fixture.json !== undefined ? JSON.stringify(fixture.json) : (fixture.body ?? null);
  return new Response(body, { status: fixture.status ?? 200, headers });
}

/**
 * A fetch that answers only the requests it was given, keyed "METHOD url" with the exact URL
 * (query included). Any other request rejects, so a test cannot reach the network by accident.
 */
export function fixtureFetch(
  routes: Record<string, FixtureResponse | FixtureHandler>,
): FixtureFetch {
  const calls: RecordedCall[] = [];
  const fetch: FetchFn = async (input, init) => {
    const request = new Request(input, init);
    const key = `${request.method} ${request.url}`;
    calls.push({ key, request: request.clone() });
    const route = routes[key];
    if (route === undefined) throw new Error(`fixtureFetch: unmatched request ${key}`);
    if (typeof route === "function") {
      const answer = await route(request);
      return answer instanceof Response ? answer : toResponse(answer);
    }
    return toResponse(route);
  };
  return { fetch, calls };
}
