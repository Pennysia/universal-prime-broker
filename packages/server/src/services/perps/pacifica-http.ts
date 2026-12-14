/**
 * Pacifica REST fetch helper: attaches optional `PF-API-KEY` for higher rate-limit tiers, and
 * falls back cleanly to keyless / Ed25519-only requests if Pacifica answers HTTP 401 for an
 * unassociated or stale optional API key.
 */
import type { FetchFn, Secret } from "@upb/core/model/runtime";

export async function fetchPacifica(
  fetchFn: FetchFn,
  url: string,
  init: RequestInit,
  apiKey?: Secret | null,
): Promise<Response> {
  const baseHeaders = (init.headers as Record<string, string> | undefined) ?? {};
  if (apiKey == null) {
    return fetchFn(url, { ...init, headers: baseHeaders });
  }
  const res = await fetchFn(url, {
    ...init,
    headers: { ...baseHeaders, "PF-API-KEY": apiKey.reveal() },
  });
  if (res.status !== 401) return res;
  // Optional PF-API-KEY rejected (e.g. unassociated key): retry cleanly without the header.
  return fetchFn(url, { ...init, headers: baseHeaders });
}
