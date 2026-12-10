/**
 * Reads a JSON request body without trusting the client: strict application/json, a declared
 * Content-Length above the cap is refused before reading, and the stream is cut as soon as it
 * passes maxBytes, so an endless body costs at most maxBytes of memory.
 */
import { ApiError } from "@upb/core/model/errors";

export type BodyResult = { ok: true; value: unknown } | { ok: false; error: ApiError };

const fail = (reason: string): BodyResult => ({
  ok: false,
  error: new ApiError("bad_request", reason, { reason }),
});

/** True for `application/json`, with or without a charset of utf-8. */
export function isJsonContentType(value: string | null): boolean {
  if (value === null) return false;
  const [type, ...params] = value.split(";").map((part) => part.trim().toLowerCase());
  if (type !== "application/json") return false;
  return params.every((param) => param === "" || param === "charset=utf-8");
}

async function readCapped(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Reads and parses a JSON body of at most maxBytes. Every failure is a 400 bad_request. */
export async function readJsonBody(request: Request, maxBytes: number): Promise<BodyResult> {
  if (!isJsonContentType(request.headers.get("content-type"))) {
    return fail("content_type");
  }
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    if (!/^\d{1,15}$/.test(declared)) return fail("content_length");
    if (Number.parseInt(declared, 10) > maxBytes) return fail("too_large");
  }
  if (request.body === null) return fail("empty");
  let bytes: Uint8Array | null;
  try {
    bytes = await readCapped(request.body, maxBytes);
  } catch {
    return fail("unreadable");
  }
  if (bytes === null) return fail("too_large");
  if (bytes.byteLength === 0) return fail("empty");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return fail("encoding");
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return fail("json");
  }
}
