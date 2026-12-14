/**
 * Typed browser client for the protected /internal/admin/* operator API.
 * Keeps the operator bearer token strictly in memory + sessionStorage (never localStorage or env),
 * clears it immediately on Lock or any 401 response, and validates every response against the
 * shared @upb/core/contract/admin schemas.
 */
import {
  type AdminOrdersPauseRequest,
  AdminOrdersPauseRequestSchema,
  type AdminPatch,
  AdminPatchSchema,
  type AdminSnapshot,
  AdminSnapshotSchema,
  type AdminToggleSourceRequest,
  AdminToggleSourceRequestSchema,
} from "@upb/core/contract/admin";
import { decode, EncodeError, encode } from "@upb/core/contract/codec";
import { ErrorBodySchema } from "@upb/core/contract/errors";
import type { FetchFn } from "@upb/core/model/runtime";

const SESSION_KEY = "upb.admin.bearer";
const ADMIN_PREFIX = "/internal/admin";

let memoryToken: string | null = null;

function readSessionStorage(): string | null {
  try {
    if (typeof window === "undefined" || typeof window.sessionStorage === "undefined") return null;
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    return raw !== null && raw.trim().length > 0 ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function getStoredToken(): string | null {
  if (memoryToken !== null && memoryToken.trim().length > 0) return memoryToken;
  const fromSession = readSessionStorage();
  if (fromSession !== null) memoryToken = fromSession;
  return fromSession;
}

export function setStoredToken(token: string): void {
  const cleaned = token.trim();
  memoryToken = cleaned.length > 0 ? cleaned : null;
  try {
    if (typeof window === "undefined" || typeof window.sessionStorage === "undefined") return;
    if (memoryToken === null) window.sessionStorage.removeItem(SESSION_KEY);
    else window.sessionStorage.setItem(SESSION_KEY, memoryToken);
  } catch {
    // Memory token remains active when sessionStorage is restricted.
  }
}

export function clearToken(): void {
  memoryToken = null;
  try {
    if (typeof window === "undefined" || typeof window.sessionStorage === "undefined") return;
    window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore storage unavailability.
  }
}

export type AdminErrorCode =
  | "invalid_token"
  | "not_configured"
  | "validation_error"
  | "network_error"
  | "invalid_response"
  | "server_error";

export class AdminClientError extends Error {
  override readonly name = "AdminClientError";
  readonly code: AdminErrorCode;
  readonly status: number | null;
  readonly detail: Readonly<Record<string, unknown>> | undefined;

  constructor(
    code: AdminErrorCode,
    status: number | null,
    message: string,
    detail?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export interface AdminCallOptions {
  readonly signal?: AbortSignal;
}

export interface AdminClient {
  getState(token: string, options?: AdminCallOptions): Promise<AdminSnapshot>;
  patchConfig(token: string, patch: AdminPatch, options?: AdminCallOptions): Promise<AdminSnapshot>;
  toggleProvider(
    token: string,
    request: AdminToggleSourceRequest,
    options?: AdminCallOptions,
  ): Promise<AdminSnapshot>;
  setOrdersPaused(
    token: string,
    paused: boolean,
    options?: AdminCallOptions,
  ): Promise<AdminSnapshot>;
  reset(token: string, options?: AdminCallOptions): Promise<AdminSnapshot>;
}

function parseErrorPayload(text: string): {
  message: string | null;
  detail: Readonly<Record<string, unknown>> | undefined;
} {
  const envelope = decode(ErrorBodySchema, text);
  if (envelope.ok) {
    return {
      message: envelope.value.error.message,
      detail: envelope.value.error.detail,
    };
  }
  try {
    const raw = JSON.parse(text) as { error?: { message?: unknown; detail?: unknown } };
    const message =
      typeof raw?.error?.message === "string" && raw.error.message.trim().length > 0
        ? raw.error.message.trim()
        : null;
    const detail =
      raw?.error?.detail !== undefined &&
      raw.error.detail !== null &&
      typeof raw.error.detail === "object" &&
      !Array.isArray(raw.error.detail)
        ? (raw.error.detail as Record<string, unknown>)
        : undefined;
    return { message, detail };
  } catch {
    return { message: null, detail: undefined };
  }
}

function isAbortError(error: unknown, signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true || (error instanceof Error && error.name === "AbortError");
}

function encodeOrThrow<T>(
  schema: Parameters<typeof encode<T>>[0],
  value: T,
  fallbackMessage: string,
): string {
  try {
    return encode(schema, value);
  } catch (error) {
    if (error instanceof EncodeError) {
      throw new AdminClientError("validation_error", 400, error.message || fallbackMessage);
    }
    throw error;
  }
}

export function createAdminClient(
  fetchFn: FetchFn = (input, init) => fetch(input, init),
  base = "",
): AdminClient {
  const origin = base.replace(/\/+$/, "");

  async function request(
    token: string,
    method: "GET" | "POST",
    path: string,
    bodyText?: string,
    options?: AdminCallOptions,
  ): Promise<AdminSnapshot> {
    const headers: Record<string, string> = {
      accept: "application/json",
      authorization: `Bearer ${token.trim()}`,
      "content-type": "application/json",
    };
    const init: RequestInit = { method, headers };
    if (bodyText !== undefined) init.body = bodyText;
    if (options?.signal !== undefined) init.signal = options.signal;

    let response: Response;
    let text: string;
    try {
      response = await fetchFn(`${origin}${ADMIN_PREFIX}${path}`, init);
      text = await response.text();
    } catch (error) {
      if (isAbortError(error, options?.signal)) throw error;
      throw new AdminClientError(
        "network_error",
        null,
        "Could not reach the API server. Verify the backend is running and try again.",
      );
    }

    if (!response.ok) {
      const parsed = parseErrorPayload(text);
      if (response.status === 401) {
        clearToken();
        throw new AdminClientError(
          "invalid_token",
          401,
          parsed.message ?? "Invalid operator token.",
          parsed.detail,
        );
      }
      if (response.status === 503) {
        throw new AdminClientError(
          "not_configured",
          503,
          parsed.message ?? "INTERNAL_TOKEN is not configured on the API server.",
          parsed.detail,
        );
      }
      if (response.status === 400) {
        throw new AdminClientError(
          "validation_error",
          400,
          parsed.message ?? "Validation failed. Check the highlighted fields.",
          parsed.detail,
        );
      }
      throw new AdminClientError(
        "server_error",
        response.status,
        parsed.message ?? `Server returned HTTP ${response.status}.`,
        parsed.detail,
      );
    }

    const decoded = decode(AdminSnapshotSchema, text);
    if (!decoded.ok) {
      throw new AdminClientError(
        "invalid_response",
        response.status,
        "Admin API returned an unreadable snapshot payload.",
      );
    }
    return decoded.value;
  }

  return {
    getState: (token, options) => request(token, "GET", "/state", undefined, options),
    patchConfig: async (token, patch, options) =>
      request(
        token,
        "POST",
        "/config",
        encodeOrThrow(AdminPatchSchema, patch, "Invalid policy configuration patch."),
        options,
      ),
    toggleProvider: async (token, payload, options) =>
      request(
        token,
        "POST",
        "/providers/toggle",
        encodeOrThrow(AdminToggleSourceRequestSchema, payload, "Invalid provider toggle request."),
        options,
      ),
    setOrdersPaused: async (token, paused, options) => {
      const payload: AdminOrdersPauseRequest = { paused };
      return request(
        token,
        "POST",
        "/orders/pause",
        encodeOrThrow(AdminOrdersPauseRequestSchema, payload, "Invalid orders pause payload."),
        options,
      );
    },
    reset: (token, options) => request(token, "POST", "/reset", "{}", options),
  };
}

export const adminApi: AdminClient = createAdminClient();
