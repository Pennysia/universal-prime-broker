/**
 * The browser's API client: same-origin /api/*, which Next rewrites to the API server. Every
 * response is parsed by the shared contract schemas (@upb/core/contract/client).
 */
import { type ApiClient, createApiClient } from "@upb/core/contract/client";
import type { FetchFn } from "@upb/core/model/runtime";

/** `fetchFn` is injected in tests; the browser's fetch is called unbound-safe. */
export function browserApi(fetchFn: FetchFn = (input, init) => fetch(input, init)): ApiClient {
  return createApiClient(fetchFn, "");
}
