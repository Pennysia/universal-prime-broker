/**
 * The process logger: one JSON line per event. Fields are an allow-list per event: an event
 * not in DECLARED_EVENTS keeps no fields at all (its line says how many were dropped), so a new
 * event logs nothing but its name until its fields are declared here. Field names that can only
 * carry identities or credentials are never declared, and every string is redacted by shape:
 * bearer and basic credentials, `api-key=`, CoinGecko key parameters and headers, `CG-` keys, and every URL is
 * cut to its origin (a key in a path or a query string never reaches a log). Writes never throw.
 */
import type { EventName, LogFields, Logger, LogLevel } from "@upb/core/model/runtime";

/**
 * Every event's fields (design 2.8). Fields not listed are dropped; an event not listed keeps
 * none. A lane that adds an event adds its row here (no identities, bodies, transactions or
 * upstream messages: class and code only, as crashFields gives them).
 */
export const DECLARED_EVENTS = {
  "http.request": ["route", "method", "status", "ms", "requestId", "errorCode"],
  "http.crash": ["route", "errorClass", "errorCode", "requestId"],
  "http.overrun": ["route", "requestId"],
  "boot.config": [
    "production",
    "coingeckoKey",
    "coingeckoPlan",
    "solanaRpc",
    "solanaRpcRps",
    "sender",
    "providerKeys",
    "apiHost",
    "apiPort",
    "trustedProxyHops",
    "trustedProxyCidrs",
    "geoBlockedCountries",
    "internalToken",
    "logLevel",
  ],
  "boot.listening": ["host", "port"],
  "boot.unwired": ["part"],
  "boot.stopping": ["signal"],
  "boot.stopped": ["ms"],
  "boot.failed": ["stage", "errorClass", "errorCode"],
  "boot.admin_overrides_invalid": ["reason"],
  "upstream.call": ["host", "provider", "endpoint", "status", "ms", "outcome"],
  "upstream.cache_refresh_failed": ["cache", "errorClass", "errorCode"],
  "plan.resolved": ["plan"],
  "plan.unresolved": ["retryInMs"],
  "plan.error": ["reason"],
  "coingecko.counters": [
    "host",
    "calls",
    "rateLimited",
    "errors",
    "minuteRemaining",
    "dayRemaining",
  ],
  "coingecko.price_failed": ["mints"],
  "quote.refused": ["provider", "reason"],
  "quote.provider_threw": ["provider", "errorClass", "errorCode"],
  "quote.reference_failed": ["errorClass", "errorCode"],
  "order.refused": ["provider", "reason"],
  "rpc.rent_unavailable": ["program", "errorClass", "errorCode"],
  "report.started": ["plan", "maxSwaps"],
  "report.failed": ["error", "reason", "upstreamCode"],
  "report.finished": ["plan", "state", "error", "swaps", "ms"],
  "report.crash": ["errorClass"],
  "report.downgraded": ["plan"],
  "report.repriced": ["tried", "priced"],
  "report.reprice_failed": ["errorClass"],
  "report.listing_failed": ["reason"],
  "coingecko.second_candles_refused": [],
  "order.built": ["provider", "checks"],
  "order.sent": ["outcome", "rpc", "sender"],
  "order.bundle_sent": ["legs", "atomic"],
  "order.bundle_fallback": ["legs", "reason"],
  "order.bundle_failed": ["legs", "refused"],
  "order.limit_built": ["kind"],
  "order.limit_submitted": ["kind", "via"],
  "order.dca_built": ["kind"],
  "order.dca_submitted": ["kind", "via"],
  "order.alerts_evaluated": ["checked", "triggered", "sent"],
  "boot.state_synced": ["key"],
  "order.perps_built": ["venue", "action", "kind"],
  "order.perps_submitted": ["venue", "action", "status"],
  "order.on_chain": ["state"],
  "order.receipt_unread": ["reads"],
  "order.receipt_refused": ["reason"],
  "order.receipt_failed": ["errorClass", "errorCode"],
  "settler.settled": ["event", "state"],
  "settler.tick_failed": ["errorClass", "errorCode"],
  "settler.ledger_failed": ["errorClass", "errorCode"],
  "http.stream_closed": ["reason", "ms"],
  "http.rate_limit_snapshot_corrupt": ["filePath"],
  "http.rate_limit_flush_failed": ["error"],
  "order.wal_corrupt_line": ["skipped"],
  "order.wal_write_failed": ["error"],
  "rpc.kora_unreachable": ["origin", "method"],
  "rpc.kora_http_error": ["origin", "method", "status"],
  "rpc.kora_refused": ["origin", "method"],
  "upstream.launchpad_enricher_failed": [],
  "upstream.tokens_xyz_failed": [],
  "upstream.perps_book_ws_reconnect": ["venue", "delayMs"],
  "http.perps_book_stream_closed": ["symbol", "reason", "ms"],
  "http.perps_preview_stream_closed": ["symbol", "reason", "ms"],
} as const satisfies Record<EventName, readonly string[]>;

export type DeclaredEvent = keyof typeof DECLARED_EVENTS;
export type DeclaredFields<E extends DeclaredEvent> = (typeof DECLARED_EVENTS)[E][number];

/** Never declared for any event (log.test.ts checks), and dropped if one ever is. */
export const FORBIDDEN_FIELDS = new Set([
  "ip",
  "peer",
  "client",
  "clientip",
  "remoteaddress",
  "xforwardedfor",
  "query",
  "querystring",
  "search",
  "authorization",
  "cookie",
  "token",
  "apikey",
  "secret",
  "password",
  "signedtransaction",
]);

/** A field name as FORBIDDEN_FIELDS spells it: lower case, no dashes or underscores. */
export const normalise = (name: string): string => name.toLowerCase().replace(/[-_]/g, "");

const LEVELS: Readonly<Record<LogLevel, number>> = { debug: 10, info: 20, warn: 30, error: 40 };
const MAX_STRING = 500;
const MASK = "***";

const SHAPES: readonly [RegExp, string][] = [
  [/\bBearer\s+[^\s"',;]+/gi, `Bearer ${MASK}`],
  [/\b(x[-_]cg[-_](?:pro|demo)[-_]api[-_]key)(\s*[=:]\s*)[^\s&"',;]+/gi, `$1$2${MASK}`],
  [/\b(api[-_]?key)(\s*[=:]\s*)[^\s&"',;]+/gi, `$1$2${MASK}`],
  [/\bBasic\s+[A-Za-z0-9+/=._~-]{8,}/gi, `Basic ${MASK}`],
  [/\bCG-[A-Za-z0-9]{6,}/g, `CG-${MASK}`],
  // Any URL, whatever its scheme, keeps only its origin: keys hide in user info
  // (user:key@host) and in paths (…/v2/<key>) as well as in queries.
  [/\b([a-z][a-z0-9+.-]*:\/\/)(?:[^\s/?#"'@]*@)?([^\s/?#"'@]*)[^\s"']*/gi, "$1$2"],
];

/** Redacts secret-shaped substrings and cuts URLs to their origin. */
export function redact(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SHAPES) out = out.replace(pattern, replacement);
  return out.length > MAX_STRING ? `${out.slice(0, MAX_STRING)}…` : out;
}

/** The only form of a URL that may be logged. */
export function originOf(url: URL | { origin: string }): string {
  return url.origin;
}

/** Class and code of a thrown value, for the crash log: never its message or stack. */
export function crashFields(thrown: unknown): LogFields {
  if (!(thrown instanceof Error)) return { errorClass: typeof thrown, errorCode: null };
  const code = (thrown as { code?: unknown }).code;
  const safeCode =
    (typeof code === "string" && /^[A-Za-z0-9_.:-]{1,40}$/.test(code)) || typeof code === "number"
      ? code
      : null;
  return { errorClass: thrown.constructor.name.slice(0, 40), errorCode: safeCode };
}

type Primitive = string | number | boolean | null;

function clean(event: EventName, fields: LogFields | undefined): Record<string, Primitive> {
  const out: Record<string, Primitive> = {};
  if (fields === undefined) return out;
  const declared: readonly string[] | undefined = Object.hasOwn(DECLARED_EVENTS, event)
    ? (DECLARED_EVENTS as Record<string, readonly string[]>)[event]
    : undefined;
  if (declared === undefined) {
    const dropped = Object.values(fields).filter((value) => value !== undefined).length;
    return dropped > 0 ? { undeclaredFields: dropped } : out;
  }
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (!declared.includes(name)) continue;
    if (FORBIDDEN_FIELDS.has(normalise(name))) continue;
    if (typeof value === "string") out[name] = redact(value);
    else if (typeof value === "number") out[name] = Number.isFinite(value) ? value : null;
    else out[name] = value;
  }
  return out;
}

export interface LoggerOptions {
  level: LogLevel;
  /** One complete JSON line, without the newline. */
  write: (line: string) => void;
  /** Milliseconds since the epoch, for the line's time. */
  now: () => number;
}

export function createLogger(options: LoggerOptions): Logger {
  const threshold = LEVELS[options.level];
  const at =
    (level: LogLevel) =>
    (event: EventName, fields?: LogFields): void => {
      if (LEVELS[level] < threshold) return;
      const line = {
        time: new Date(options.now()).toISOString(),
        level,
        event,
        ...clean(event, fields),
      };
      try {
        options.write(JSON.stringify(line));
      } catch {
        // A broken stdout must not take a request down with it.
      }
    };
  return { debug: at("debug"), info: at("info"), warn: at("warn"), error: at("error") };
}

/** A logger that drops everything (for tools that must stay silent). */
export const silentLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};
