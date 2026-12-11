/**
 * Side effects every package receives by injection (design 2.4): a clock, timers, a logger and
 * secret holders. Interfaces only; the composition root and the testkit provide them.
 */
import type { UnixMs } from "./amount";

export interface Clock {
  now(): UnixMs;
}

export type TimerHandle = object | number;

export interface Timers {
  setInterval(fn: () => void, ms: number): TimerHandle;
  clearInterval(handle: TimerHandle): void;
  setTimeout(fn: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

/** Log events are named `<domain>.<what>`; fields are flat and never carry secrets. */
export type LogDomain =
  | "boot"
  | "http"
  | "upstream"
  | "plan"
  | "budget"
  | "rpc"
  | "coingecko"
  | "quote"
  | "order"
  | "settler"
  | "report";
export type EventName = `${LogDomain}.${string}`;
export type LogFields = Readonly<Record<string, string | number | boolean | null | undefined>>;
export type LogLevel = "debug" | "info" | "warn" | "error";

export type Logger = Record<LogLevel, (event: EventName, fields?: LogFields) => void>;

/** A secret value: only reveal() gives it; printing or serialising shows "***". */
export interface Secret {
  reveal(): string;
  toString(): string;
  toJSON(): string;
}

/** One provider's credentials from config; parts the provider does not take are null. */
export interface ProviderCredential {
  key: Secret;
  secret: Secret | null;
  passphrase: Secret | null;
  /** A public id the key is bound to (OKX project, Hashflow source name). */
  project: string | null;
}

/** A URL that may carry a key: only its origin is ever printed or logged. */
export interface SecretUrl {
  reveal(): URL;
  readonly origin: string;
  toString(): string;
  toJSON(): string;
}

export type FetchFn = typeof fetch;
