"use client";

import type { ApiClient } from "@upb/core/contract/client";
import { createContext, type ReactNode, useContext, useState } from "react";
import { browserApi } from "./client";
import { createKeyedRequests, type KeyedRequests } from "./keyed";

interface ApiContextValue {
  api: ApiClient;
  requests: KeyedRequests<unknown>;
}

const ApiContext = createContext<ApiContextValue | null>(null);

/** One API client and one keyed-request registry for the page. */
export function ApiProvider({ children }: { children: ReactNode }) {
  const [value] = useState<ApiContextValue>(() => ({
    api: browserApi(),
    requests: createKeyedRequests<unknown>(),
  }));
  return <ApiContext.Provider value={value}>{children}</ApiContext.Provider>;
}

export function useApiContext(): ApiContextValue {
  const value = useContext(ApiContext);
  if (value === null) throw new Error("useApiContext: no ApiProvider above this component");
  return value;
}

export function useApi(): ApiClient {
  return useApiContext().api;
}
