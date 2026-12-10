"use client";

import type { ApiClient } from "@upb/core/contract/client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useApiContext } from "./ApiProvider";
import { createResource, type KeyedRequests, type ResourceState } from "./keyed";

/**
 * A keyed API resource: the request for `key` (shared with every other consumer of the same
 * key) and its state. A null key loads nothing. Changing the key aborts the old request when
 * no one else holds it, and an answer for an old key never reaches the state.
 */
export function useResource<T>(
  key: string | null,
  run: (api: ApiClient, signal: AbortSignal) => Promise<T>,
): ResourceState<T> {
  const { api, requests } = useApiContext();
  const [resource] = useState(() => createResource<T>(requests as KeyedRequests<T>));
  const runRef = useRef(run);
  runRef.current = run;
  const state = useSyncExternalStore(resource.subscribe, resource.get, resource.get);

  useEffect(() => {
    resource.setKey(key, (signal) => runRef.current(api, signal));
    return () => resource.setKey(null, null);
  }, [key, resource, api]);

  return state;
}
