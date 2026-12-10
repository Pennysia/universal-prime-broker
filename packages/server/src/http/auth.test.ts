import { secret } from "@upb/config/secret";
import { describe, expect, it } from "vitest";
import { internalAuth } from "./auth";

const TOKEN = "t".repeat(40);

function request(authorization?: string): Request {
  const headers = new Headers();
  if (authorization !== undefined) headers.set("authorization", authorization);
  return new Request("http://api.test/internal/status", { headers });
}

describe("internalAuth", () => {
  it("answers 503 unavailable for every request when no token is set", () => {
    const check = internalAuth(null);
    expect(check(request(`Bearer ${TOKEN}`))?.code).toBe("unavailable");
    expect(check(request())?.code).toBe("unavailable");
  });

  it("passes the right token", () => {
    expect(internalAuth(secret(TOKEN))(request(`Bearer ${TOKEN}`))).toBeNull();
  });

  it.each([
    ["no header", undefined],
    ["wrong token, same length", `Bearer ${"u".repeat(40)}`],
    ["wrong length (prefix)", `Bearer ${TOKEN.slice(0, 20)}`],
    ["wrong length (longer)", `Bearer ${TOKEN}x`],
    ["not a bearer", `Basic ${TOKEN}`],
    ["lowercase scheme", `bearer ${TOKEN}`],
    ["empty bearer", "Bearer "],
    ["two spaces", `Bearer  ${TOKEN}`],
    ["trailing junk", `Bearer ${TOKEN} x`],
    ["oversized header", `Bearer ${"t".repeat(5000)}`],
  ])("refuses %s with 401", (_name, header) => {
    const error = internalAuth(secret(TOKEN))(request(header));
    expect(error?.code).toBe("unauthorized");
    expect(error?.status).toBe(401);
  });

  it("never puts the token in the error", () => {
    const error = internalAuth(secret(TOKEN))(request("Bearer nope"));
    expect(JSON.stringify(error?.toBody())).not.toContain(TOKEN);
  });
});
