/**
 * Cloudflare SQLite Durable Object backing Pennysia's persistent operational state
 * (`orders.jsonl`, `admin-overrides.json`, `alerts.json`, `watchlists.json`).
 *
 * Protected behind `INTERNAL_TOKEN` using SHA-256 + constant-time byte compare.
 * Fails closed (`404`) when unconfigured or unauthorized so the internal route stays opaque.
 */

export const ALLOWED_STATE_KEYS = new Set([
  "orders.jsonl",
  "admin-overrides.json",
  "alerts.json",
  "watchlists.json",
]);

const MAX_BLOB_BYTES = 4 * 1024 * 1024;
export const INTERNAL_STATE_PREFIX = "/_internal/upb-state/";

export interface SqlStorageLike {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}

export interface StateDoNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

async function sha256Bytes(text: string): Promise<Uint8Array> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(buf);
}

/** Constant-time SHA-256 bearer check matching Hard Rule 2. */
export async function isAuthorizedStateRequest(
  request: Request,
  expectedToken: unknown,
): Promise<boolean> {
  if (typeof expectedToken !== "string" || expectedToken.trim().length < 32) return false;
  const auth = request.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return false;
  const provided = auth.slice(7).trim();
  if (provided.length === 0) return false;
  const [a, b] = await Promise.all([sha256Bytes(provided), sha256Bytes(expectedToken.trim())]);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/** Handles GET/PUT against the SQLite `state_blobs` table inside `UpbStateStore` DO. */
export async function handleStateStoreFetch(
  sql: SqlStorageLike,
  request: Request,
): Promise<Response> {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS state_blobs (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated_at INTEGER NOT NULL)",
  );
  const key = new URL(request.url).pathname.replace(/^\/+/, "");
  if (!ALLOWED_STATE_KEYS.has(key)) return new Response("not found", { status: 404 });

  if (request.method === "GET") {
    const rows = sql.exec("SELECT v FROM state_blobs WHERE k = ?", key).toArray();
    const row = rows[0];
    if (row === undefined || typeof row["v"] !== "string") {
      return new Response("not found", { status: 404 });
    }
    return new Response(row["v"], {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  if (request.method === "PUT") {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > MAX_BLOB_BYTES) {
      return new Response("payload too large", { status: 413 });
    }
    sql.exec(
      "INSERT INTO state_blobs (k, v, updated_at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at",
      key,
      text,
      Date.now(),
    );
    return new Response(null, { status: 204 });
  }

  return new Response("method not allowed", { status: 405 });
}

/** Routes `/_internal/upb-state/<key>` on the Worker edge directly to `UPB_STATE` DO. */
export async function maybeHandleInternalStateRoute(
  request: Request,
  env: { readonly UPB_STATE?: StateDoNamespace; readonly INTERNAL_TOKEN?: unknown },
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith(INTERNAL_STATE_PREFIX)) return null;
  if (env.UPB_STATE === undefined) return new Response("not found", { status: 404 });
  const ok = await isAuthorizedStateRequest(request, env.INTERNAL_TOKEN);
  if (!ok) return new Response("not found", { status: 404 });

  const key = url.pathname.slice(INTERNAL_STATE_PREFIX.length);
  if (!ALLOWED_STATE_KEYS.has(key)) return new Response("not found", { status: 404 });

  const stub = env.UPB_STATE.get(env.UPB_STATE.idFromName("primary"));
  return stub.fetch(
    new Request(`https://state.internal/${key}`, {
      method: request.method,
      headers: request.headers,
      body: request.method === "GET" || request.method === "HEAD" ? null : request.body,
    }),
  );
}
