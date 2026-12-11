# Operator Runbook

Production operations guide for Universal Prime Broker (API server, Next.js web app, and Caddy TLS
proxy). For per-provider credentials, auth schemes, rate limits, and swap program allowlists, see
[providers.md](providers.md). For architecture and layering rules, see
[ARCHITECTURE.md](../../ARCHITECTURE.md).

## 1. Production deployment topology

The production stack ([docker-compose.prod.yml](../../docker-compose.prod.yml) and
[deploy/Caddyfile](../../deploy/Caddyfile)) runs three hardened containers (`read_only: true`,
`cap_drop: ALL`, `no-new-privileges:true`) on a single private bridge network (`upb`):

```mermaid
flowchart LR
  U[Internet / Browser] -- "HTTPS (80, 443, 443/udp)" --> C[Caddy v2<br/>Auto TLS, edge proxy]
  C -- "/api/*" --> S[API server<br/>Hono + Node/tsx :4020]
  C -- "all other paths" --> W[Next.js web<br/>nonce CSP, no secrets :3000]
  C -- "/internal/*" --> X[404 blocked at edge]
  S --> R[Solana RPC + Helius Sender]
  S --> G[CoinGecko API / GeckoTerminal]
  S --> P[Quote providers<br/>3 keyless + up to 8 keyed]
```

Key properties:

- **Single public entrypoint:** Only `caddy` publishes ports `80`, `443`, and `443/udp`. `server`
  and `web` expose ports only inside the private `upb` bridge network.
- **Direct `/api/*` routing:** Caddy routes `/api/*` directly to `server:${API_PORT:-4020}` so
  API traffic bypasses Next.js in production. Caddy's upstream `keepalive 55s` stays below the
  API's `keepAliveTimeout` (`65 s` in `apps/server/src/main.ts`) to prevent idle-socket close
  races, and its `health_interval 3s` on `/readyz` stays below the API's `5 s` production drain
  window.
- **Zero secrets in `web`:** Only `server` loads `.env`. `web` receives only `API_ORIGIN` (used as
  a build arg for Next.js production rewrites and runtime config).
- **Single-instance design (ADR 0001):** Stores and rate limiters are in-process. Do not run
  multiple `server` replicas behind one load balancer without first implementing shared store
  adapters conforming to the store suites.

### Starting the stack

```bash
cp .env.example .env
# Edit .env with your keys, RPC URL, and INTERNAL_TOKEN
DOMAIN=swap.example.com docker compose -f docker-compose.prod.yml up -d --build
```

### Proxy trust, rate-limit identity, and geoblocking

The API derives client rate-limit buckets (`packages/server/src/infra/client-ip.ts`) from the TCP
socket peer by default, folding IPv4-mapped IPv6 to IPv4 and grouping IPv6 clients by `/64`.

| Variable | Default (config / Compose) | Operational behavior |
|---|---|---|
| `TRUSTED_PROXY_HOPS` | `0` / `1` | Number of hops (`0`–`5`) to count from the right of `X-Forwarded-For`. Ignored unless the socket peer is trusted. Set to `1` behind Caddy alone; raise to `2` if a CDN (e.g. Cloudflare) sits in front of Caddy, and configure Caddy's global `servers { trusted_proxies ... }` so Caddy preserves the upstream header. |
| `TRUSTED_PROXY_CIDRS` | unset (loopback only) / `172.16.0.0/12,10.0.0.0/8` | Up to 32 comma-separated IPv4/IPv6 CIDRs parsed and validated at boot (malformed CIDRs stop boot). `createRouter()` supports `trustedProxyCidrs`, **but `createApp()` in `packages/server/src/app.ts` does not yet wire `config.server.trustedProxyCidrs` into `createRouter()` on `main`**, so at runtime only loopback peers (`127.0.0.0/8`, `::1`) are trusted for `X-Forwarded-For`. Enforce per-IP rate limiting at Caddy or your CDN until `app.ts` wires this option. |
| `GEO_BLOCKED_COUNTRIES` | unset (off) | Up to 64 comma-separated ISO 3166-1 alpha-2 country codes (e.g. `CU,IR,KP`) parsed and validated at boot and logged as a count in `boot.config`. **Server-side geoblocking enforcement is not yet active on `main`** — requests carrying `CF-IPCountry` or `X-Country` are not rejected by `packages/server/` yet. Enforce regional restrictions at your reverse proxy or CDN edge until server-side enforcement lands. Some keyed providers (Binance Wallet, LiquidMesh) also enforce their own server-IP and client-jurisdiction restrictions; see [providers.md](providers.md). |

### Paid Solana RPC throughput (`SOLANA_RPC_RPS`)

- The RPC pacer (`packages/solana/src/rpc/pace.ts`) enforces the conservative public profile over
  a `10 s` sliding window: `80` items overall (`8 req/s`) and `30` per method (`3 req/s`), while
  keeping `25%` (`INTERACTIVE_RESERVE_SHARE`) reserved for interactive swap, simulation, and
  settler calls so background report scans never starve live trading, plus single-call `1.3 s`
  spacing on `getTransaction` when using the default `https://api.mainnet-beta.solana.com`.
- Set `SOLANA_RPC_URL` to a dedicated HTTPS RPC (such as Helius) for production. Any non-default
  URL unlocks 10-item `getTransaction` batches for reports.
- `SOLANA_RPC_RPS` (`1`–`500`) is parsed and validated at boot (`packages/config/src/parse.ts`),
  and `createRpc()`/`limitsFor()` support scaling to `overall = SOLANA_RPC_RPS * 10` per `10 s`
  and `perMethod = floor(overall * 0.5)`. **However, `createApp()` in `packages/server/src/app.ts`
  does not yet wire `config.solana.rpcRps` into `createRpc()` on `main`**, so the server
  currently always runs with the default `80` / `30` per `10 s` pacer limits regardless of
  `SOLANA_RPC_RPS`.

## 2. Secret management, rotation, and zero-secret logging

### How secrets are held and protected

1. **Single reader:** `packages/config/src/load.ts` is the only module allowed to read
   `process.env` at server runtime (enforced by `scripts/check-rules.test.ts`). All values are
   parsed once into a deeply frozen `Config` object; invalid or partial values stop boot with a
   `ConfigError` naming the variable and reason, never its value.
2. **Closure-wrapped secrets:** API keys and tokens are wrapped in `Secret` (`toString()`,
   `toJSON()`, and `util.inspect` all return `***`). `SOLANA_RPC_URL` and `SENDER_URL` are wrapped
   in `SecretUrl`, which exposes only `origin/***` when serialized and refuses `user:password@`
   embedded credentials or non-HTTPS remote URLs.
3. **Zero-secret structured logging:** `packages/server/src/infra/log.ts` writes one JSON line per
   event to stdout and enforces four layers of defense:
   - **Event field allowlist (`DECLARED_EVENTS`):** Only explicitly declared fields are emitted per
     event; undeclared fields are dropped.
   - **Forbidden field names (`FORBIDDEN_FIELDS`):** Names such as `authorization`, `token`,
     `apikey`, `secret`, `password`, `cookie`, `ip`, `xforwardedfor`, `query`, and
     `signedtransaction` are always dropped.
   - **Shape redaction (`redact()`):** Strips `Bearer ...`, `Basic ...`, `api-key=...`,
     `x-cg-*-api-key=...`, `CG-...`, and truncates any URL to its scheme and host origin.
   - **Safe crash logging (`crashFields()`):** Logs only `errorClass` and safe alphanumeric
     `errorCode` — never raw error messages or stack traces that might echo upstream URLs or keys.
   - Startup `boot.config` logs only `"set"` / `"unset"` for secrets, the list of enabled keyed
     provider IDs, and masked origins for `SOLANA_RPC_URL` and `SENDER_URL`.
4. **Git protection:** Every clone enables `git config core.hooksPath scripts/hooks` to block
   staging `.env*`, local `.env` values, or secret-shaped strings; CI additionally runs `gitleaks`.

### Managing and rotating credentials

Keep `.env` owned by the deployment user with mode `0600` (or inject variables via your secret
manager into the `server` container environment; never bake secrets into Docker images or mount
them into `web`).

| Secret | Format / constraint | Rotation procedure |
|---|---|---|
| `INTERNAL_TOKEN` | Random string, **≥ 32 characters**, no whitespace (e.g. `openssl rand -base64 36`). Unset → `/internal/*` fails closed with `503`. Compared via SHA-256 + `timingSafeEqual`. | Generate a new token, update `.env` / secret store and monitoring scrapers, then restart `server` ([Section 4](#4-safe-restart-and-upgrade-procedure)). |
| `COINGECKO_API_KEY` | Demo or paid Pro/Analyst key (`COINGECKO_PLAN=auto\|demo\|pro`). | Issue new key in CoinGecko dashboard, update `.env`, restart `server`, verify `/readyz` returns `200` with the expected plan badge, then revoke the old key. |
| `SOLANA_RPC_URL` | HTTPS URL (e.g. `https://mainnet.helius-rpc.com/?api-key=<key>`). | Create a new key in your RPC provider dashboard (dual-key window), update `SOLANA_RPC_URL`, restart `server`, verify quotes/simulations and `/internal/status` RPC counters, then revoke the old key. |
| `SENDER_URL` | Helius Sender URL keeping `swqos_only=true`, or `off`. Keyless allows `1 req/s` per IP (logs `boot.unwired` with `part: "sender_keyless"`); adding `&api-key=<key>` unlocks `50 req/s` (`20 ms` spacing). | Rotate alongside or independently of `SOLANA_RPC_URL` during a dual-key window, restart `server`, confirm `boot.config` shows the expected `sender` origin (never the key), then revoke the old key. |
| Provider keys (`JUPITER_API_KEY`, `ZEROX_API_KEY`, `TITAN_API_KEY`, `OKX_*`, `DFLOW_API_KEY`, `BITGET_*`, `BINANCE_*`, `HASHFLOW_*`, `LIQUIDMESH_*`) | See [providers.md](providers.md) for required multi-part sets. Setting a secondary part (e.g. `OKX_API_SECRET`) without its primary `*_API_KEY` fails closed at boot. | Rotate using vendor dual-key support where available, update `.env`, restart `server`, confirm `boot.config` `providerKeys` lists the provider and `GET /api/v1/quote` returns healthy outcomes, then revoke the old key. |

## 3. Health and monitoring guide

### Endpoints

| Endpoint | Access | Rate limit | Upstream calls | Purpose and status codes |
|---|---|---|---|---|
| `GET /healthz` | Public | None | None | **Liveness probe.** Returns `200 {"status":"ok"}` whenever the Node process is responsive. Used by Docker `HEALTHCHECK` (`interval: 15s`, `timeout: 3s`, `retries: 3`). |
| `GET /readyz` | Public | None | None | **Readiness probe** (polled by Caddy every `3 s`). Returns `200 {"status":"ready","plan":{...}}` when the CoinGecko plan is resolved and the server is accepting traffic. Returns **`503`** in three cases: (1) `unavailable` (`reason: "draining"`) immediately upon `SIGTERM`/`SIGINT` during shutdown; (2) `unavailable` (`plan: "unresolved"`) while CoinGecko plan resolution is retrying; (3) `plan_error` if CoinGecko rejected the key or host. |
| `GET /internal/status` | Internal (`Bearer INTERNAL_TOKEN`) | 30/min, burst 10 per client | None | **Operational snapshot.** Returns `uptimeS`, `plan` summary, `upstreams.rpc` (`calls`, `rateLimited`, `errors`), `upstreams.coingecko[]` (`host`, `calls`, `rateLimited`, `errors`, `minuteRemaining`, `dayRemaining`), and `caches[]` stats. Answers `503` if `INTERNAL_TOKEN` is unset, `401` on invalid/missing bearer token. |

> [!NOTE]
> `packages/server/src/infra/health.ts` currently registers only `/healthz`, `/readyz`, and
> `/internal/status` on `main`. A Prometheus/OpenMetrics `/internal/metrics` scrape endpoint is not
> yet enabled on `main` and will return `404 not_found` if queried.

### Reaching `/internal/*` safely

[deploy/Caddyfile](../../deploy/Caddyfile) returns `404` for `/internal` and `/internal/*` on the
public internet. Query internal routes from inside the Docker network, over a private management
VPN/CIDR allowlist in Caddy, or via SSH tunnel:

```bash
# From the host running Docker Compose:
docker compose -f docker-compose.prod.yml exec server \
  node -e "fetch('http://127.0.0.1:' + (process.env.API_PORT || 4020) + '/internal/status', { headers: { authorization: 'Bearer ' + process.env.INTERNAL_TOKEN } }).then(r => r.text()).then(console.log)"
```

### Recommended alerts

Monitor structured JSON logs on stdout and poll `/readyz` and `/internal/status`:

- **Availability:** `/readyz` non-200 for > 30 s (distinguish planned drain vs `plan_error` vs
  `unresolved`).
- **Process errors:** Any `boot.failed`, `http.crash`, or `http.overrun` log event.
- **RPC health:** Rising `upstreams.rpc.rateLimited` or `upstreams.rpc.errors`; repeated
  `settler.tick_failed` or `settler.ledger_failed` warnings.
- **CoinGecko budget:** `dayRemaining` below 15% of daily cap (45 on Demo, 2,250 on Analyst);
  repeated `coingecko.price_failed`, `plan.unresolved`, or `plan.error` events.
- **Providers:** Spike in `upstream.call` warnings with `outcome: "rate_limited"`, `"timeout"`, or
  `"unavailable"`, or `quote.provider_threw` events.

## 4. Safe restart and upgrade procedure

### In-memory state semantics (ADR 0001 and ADR 0004)

Both `OrderStore` (up to `5,000` entries, `24 h` TTL) and `ReportStore` (up to `1,000` entries,
`24 h` TTL capped by the earliest CoinGecko `fetchedAt` carried by any row) live **strictly in
memory** and never write CoinGecko data to disk.

**What a `server` restart loses:**

- Built but unsigned order tickets (`built`), in-flight order tracking (`submitting` / `submitted`),
  and stored order receipts (`landed` / `failed` / `expired`).
- In-progress and cached wallet reports (including the 10-minute report reuse cache).
- In-memory caches (quote book, CoinGecko prices/candles/pools, rent estimates), rate-limit
  buckets, and provider circuit-breaker / pace state.

**What a restart does NOT lose:**

- Any signed transaction already broadcast to Solana RPC or Helius Sender continues settling on
  chain independently. Users can verify final status in their wallet or a Solana explorer, and can
  run a fresh Audit report for their wallet once the API is back.

### Graceful drain and shutdown timeline

When `server` receives `SIGTERM` or `SIGINT` (`apps/server/src/main.ts` and `shutdown.ts`):

1. Logs `boot.stopping` and calls `app.drain()`, immediately flipping `GET /readyz` to
   `503 {"error":{"code":"unavailable","detail":{"reason":"draining"}}}`.
2. Keeps the HTTP listener open for `SHUTDOWN_DRAIN_MS` (**`5 s`** in production) so Caddy's
   `3 s` `/readyz` probe observes `503` and stops routing new `/api/*` traffic to the container.
3. Closes the HTTP listener, marks active HTTP/1.1 keep-alive responses `Connection: close`, and
   waits for in-flight HTTP requests to complete.
4. Stops application subsystems in reverse startup order (`app.stop()`): service modules
   (draining active settler ticks and cancelling report jobs), cache sweepers, and the CoinGecko
   plan resolver.
5. Logs `boot.stopped` and exits `0`. If teardown exceeds `SHUTDOWN_GRACE_MS` (**`20 s`**, safely
   inside Docker Compose's `stop_grace_period: 25s`), open sockets are cut and the process exits `1`.

### Upgrade steps

1. **Check current traffic and budgets:** Inspect `/internal/status` and recent `order.sent` /
   `settler.settled` logs. Wait for quiet activity if possible so active users do not lose order
   tracking or an in-progress report mid-flight.
2. **Pull and build images:**
   ```bash
   git pull --ff-only
   DOMAIN=swap.example.com docker compose -f docker-compose.prod.yml build
   ```
   Note: `API_ORIGIN` is baked into the `web` image at build time (`Dockerfile.web`); if you change
   `API_PORT`, build both `server` and `web` images again.
3. **Restart `server` first, then `web` (and `caddy` only if `deploy/Caddyfile` changed):**
   ```bash
   DOMAIN=swap.example.com docker compose -f docker-compose.prod.yml up -d --no-deps server
   # Wait for server healthcheck and /readyz 200
   DOMAIN=swap.example.com docker compose -f docker-compose.prod.yml up -d --no-deps web
   ```
4. **Verify after restart:**
   - Confirm `boot.config`, `boot.listening`, and `plan.resolved` in `docker compose logs server`.
   - Confirm `GET /healthz` (`200`), `GET /readyz` (`200`), and `GET /internal/status` (`200`).
   - Run a read-only smoke check against `https://$DOMAIN/api/v1/meta` and a keyless quote
     (`GET https://$DOMAIN/api/v1/quote?sell=...&buy=...&amount=...&slippageBps=50`).

## 5. Incident playbooks

### Playbook A: Stuck orders or Solana RPC outages

**Symptoms:**

- Orders remain in `submitted` longer than ~60–90 s without transitioning to `landed`, `failed`, or
  `expired`.
- Logs show repeated `settler.tick_failed`, `settler.ledger_failed`, `order.receipt_unread`, or
  `upstream.call` warnings against the RPC or Sender host.
- `POST /api/v1/orders` returns `503` (`upstream_unavailable` or `simulation_unavailable`).

**How the system behaves automatically:**

- The settler ticks every `2 s` (`SETTLE_INTERVAL_MS`), batching `getSignatureStatuses` (up to
  256 signatures) and reading `getBlockHeight` independently so height errors do not block
  confirming already-landed transactions.
- Unseen `submitted` orders are resent round-robin at most `2` per tick (`MAX_RESENDS_PER_TICK`),
  with at most `1` per tick hitting Helius Sender so Sender's rate limit is respected.
- Once block height passes `lastValidBlockHeight`, the settler performs one final status check and
  a `getTransactions` ledger lookup before marking an order `expired`.
- During a complete RPC outage where neither status nor ledger can be read, a wall-clock fallback
  (`MAX_IN_FLIGHT_PAST_EXPIRY_MS = 5 minutes` past `expiresAt`) prevents orders from staying stuck
  indefinitely.

**Triage and mitigation:**

1. Check `/internal/status` (`upstreams.rpc.errors` and `upstreams.rpc.rateLimited`) and check your
   RPC provider's status page.
2. Check whether only Helius Sender is failing (`order.sent` logs show `rpc` succeeding while
   `sender` fails): if Sender is degraded or unkeyed (`boot.unwired` `part: "sender_keyless"`),
   either add a Helius API key to `SENDER_URL` (keeping `swqos_only=true`) or temporarily set
   `SENDER_URL=off` and restart `server` to route exclusively through `SOLANA_RPC_URL` (this also
   removes the Sender tip from composed transactions).
3. If the primary RPC endpoint is down, switch `SOLANA_RPC_URL` to a standby HTTPS Solana RPC
   endpoint and restart `server`.
4. Remind affected users that already-broadcast transactions can be verified on chain by signature
   even if the server restarted during the outage.

---

### Playbook B: Solana RPC 429 storms

**Symptoms:**

- `/internal/status` shows rapidly climbing `upstreams.rpc.rateLimited`.
- Quote builds (`POST /api/v1/orders`) or reports fail with `budget_exhausted` / `paced` /
  `backing_off`.
- Logs show `upstream.call` warnings with `status: 429` for the RPC host.

**How the system behaves automatically:**

- The RPC pacer (`packages/solana/src/rpc/pace.ts`) counts individual JSON-RPC items (a batch of
  10 counts as 10) over a `10 s` window, reserves `25%` of capacity for interactive swap/settler
  calls over background report scans, fails calls fast as `paced` when wait time would exceed
  `15 s`, and imposes a `5 s` back-off (`backOffMs`) after a `429` without retrying into it.
- Background 429 back-offs are scoped so background report traffic does not trip a global
  kill-switch blocking live swaps.

**Triage and mitigation:**

1. Verify you are **not** running production traffic on the default public endpoint
   (`https://api.mainnet-beta.solana.com`), which enforces strict per-IP limits and throttles
   `getTransaction` to one call every `1.3 s`.
2. If you are on a paid RPC, check your vendor dashboard for your plan's actual RPS / CU-per-second
   ceiling (remember `getTransactions` and `simulateTransaction` often cost higher CU weights than
   simple reads).
3. Note that `createApp()` on `main` does not yet wire `SOLANA_RPC_RPS` into `createRpc()` (so the
   server currently uses the default `8 req/s` overall / `3 req/s` per-method pacer). If you still
   see `429` responses on a paid tier, verify CU-weighted rate limits or upgrade your RPC plan.
4. Check for abusive client traffic flooding report creation (`POST /api/v1/reports`). Because
   `createApp()` on `main` does not yet wire `TRUSTED_PROXY_CIDRS` into `createRouter()`, requests
   from a non-loopback proxy (such as the Docker `caddy` container) currently fall into one shared
   peer bucket; apply per-client-IP rate limiting at Caddy or your CDN edge if needed.

---

### Playbook C: CoinGecko `plan_error` or daily budget exhaustion

**Symptoms:**

- **Plan error:** `GET /readyz` returns `503` with `plan_error`, or server fails to boot with
  `coingecko plan: ...`, or `plan.error` / `plan.unresolved` appears in logs. Reports return
  `plan_error` at the report level.
- **Budget exhaustion:** `/internal/status` shows `upstreams.coingecko[].dayRemaining` near or at
  `0`, or `minuteRemaining` pinned at `0`; report rows stall with `Budget reached` (`budget`) and
  a `retryAt` timestamp; trade screen shows missing/stale market prices (`—` with reason on hover).

**How the system behaves automatically:**

- **Startup resolution:** `COINGECKO_PLAN=auto` probes `pro-api.coingecko.com/api/v3/key` then
  `api.coingecko.com/api/v3/ping`. A transient network error leaves the plan `unresolved`
  (`/readyz` `503`) and retries with exponential backoff from `30 s` up to `5 min`. A rejected key
  or wrong host (`10010` Pro key on Demo, `10011` Demo key on Pro) stops boot with a message naming
  the fix.
- **Runtime 401 on 1-second candles:** If an Analyst key is refused on `ohlcv/second`, the client
  logs `coingecko.second_candles_refused` and downgrades the profile to minute candles cleanly.
- **Budget & pause protection:** Reports may use at most `75%` of each minute and `75%` of the
  UTC-day cap (`300/day` on Demo, `15,000/day` on Analyst), keeping `25%` reserved for interactive
  Trade screen pricing. A `429` pauses the host for `Retry-After` (default `60 s`), and `3`
  consecutive failures pause the host for `60 s`, followed by a single half-open recovery probe
  (`10 s` timeout) before full traffic resumes. Shop prices remain usable stale for up to `5 min`
  (`SHOP_STALE_MS`).

**Triage and mitigation:**

1. **For `wrong_host` / `key_rejected` (`plan_error`):**
   - Verify `COINGECKO_API_KEY` is active and not expired/revoked in the CoinGecko developer
     dashboard.
   - Set `COINGECKO_PLAN=auto` (or match the exact tier: `demo` vs `pro`) and restart `server`.
   - Emergency fallback (non-commercial / temporary): unset `COINGECKO_API_KEY` and set
     `COINGECKO_PLAN=auto` to fall back to keyless mode (`4/min` per host, 10-swap reports) while
     provisioning a replacement key.
2. **For `plan.unresolved`:**
   - Check outbound HTTPS connectivity from the `server` container to `api.coingecko.com`,
     `pro-api.coingecko.com`, and `api.geckoterminal.com`. Once reachable, the background resolver
     will resolve automatically without a restart.
3. **For daily budget exhaustion:**
   - Check `upstreams.coingecko[].dayRemaining` in `/internal/status`. The day counter resets at
     **00:00 UTC**.
   - Confirm reports are not being repeatedly triggered for distinct wallets (the same wallet +
     plan is already deduplicated for `10 min`).
   - If legitimate report volume exceeds Demo's `300 calls/day` cap (~`56` swaps/day at `4`
     planned calls per swap within the `75%` report share), upgrade to a paid CoinGecko plan
     (`15,000 calls/day`, Analyst profile). Note ADR 0004: commercial deployments require a paid
     CoinGecko plan.

---

### Playbook D: Quote provider circuit breaker trips or 429 storms

**Symptoms:**

- One provider consistently reports `rate_limited`, `paced`, `timeout`, or `unavailable` in
  `GET /api/v1/quote` `outcomes[]` while other providers continue returning offers normally.
- Logs show repeated `upstream.call` warnings for a provider's `host`, or `quote.refused` /
  `quote.provider_threw` events for a single `provider`.

**How the system behaves automatically:**

- Quote fan-out runs all enabled providers in parallel under a `3 s` deadline (`2.5 s` per-call
  timeout); one slow or failing provider never blocks other offers from appearing.
- **Per-provider pacing (`packages/sources/src/pace.ts`):** Each provider has its own `PaceGate`
  tuned to its documented limit. Build requests acquire slots ahead of queued quotes (`4 s` build
  wait vs `1 s` quote wait). Any `429` pauses that provider for `Retry-After` (or `10 s` default),
  capped at `MAX_BACKOFF_MS` (`60 s`).
- **Circuit breaker (`createCircuitBreaker`):** After `5` consecutive transient failures (HTTP
  `5xx`, `timeout`, or `unavailable`), the circuit opens for `15 s` (`DEFAULT_CIRCUIT_COOLDOWN_MS`)
  and fast-fails requests without hammering the vendor, then allows a single half-open recovery
  probe before closing.

**Triage and mitigation:**

1. Inspect `upstream.call` logs filtered by `host` (declared fields: `host`, `endpoint`, `status`,
   `ms`, `outcome`), or filter `quote.refused` / `quote.provider_threw` by `provider`, to classify
   the failure:
   - **`status: 429` (`rate_limited`):** You have exceeded the provider's tier limit (e.g. Jupiter
     keyless `0.5 req/s`, Titan Sandbox `1 req/s`, OKX Trial `1 req/s`, or monthly credit
     exhaustion such as Titan `allowance_exhausted`). Add `JUPITER_API_KEY` (doubles Jupiter from
     `0.5` to `1 req/s` on Free, or higher on paid tiers) or upgrade the vendor key tier.
   - **`status: 401` / `403` (`unavailable`):** Expired/invalid key, clock skew on signed providers
     (Binance allows `±5 s`, OKX `±30 s`, LiquidMesh JWT `exp = iat + 2 s`, Bitget `±10 min`), or
     server-IP geo-restriction (Binance `40301`/`40302`, LiquidMesh `42106`). Check NTP clock sync
     on the host first!
   - **`status: 5xx` or `timeout`:** Upstream vendor outage; the circuit breaker isolates the vendor
     automatically and recovers once probes succeed.
   - **`invalid_response`:** Vendor changed its response schema, instruction discriminator, or
     fee fields (refused fail-closed by policy). Check `packages/sources/src/<id>/NOTES.md` and run
     the live test: `UPB_LIVE=1 pnpm exec vitest run packages/sources/src/<id>/<id>.live.test.ts`
     for keyed providers, or `UPB_LIVE=1 pnpm exec vitest run packages/sources/src/providers.live.test.ts`
     for the three keyless providers (`jupiter`, `raptor`, `raydium`).
2. **Fast isolation of a broken keyed provider:** Remove or empty all of that provider's env vars
   in `.env` (remove every part, e.g. both `BITGET_API_KEY` and `BITGET_API_SECRET`, so boot does
   not fail on an orphan secret) and restart `server`. The provider cleanly switches to `needs_key`
   and all remaining providers keep serving quotes.
