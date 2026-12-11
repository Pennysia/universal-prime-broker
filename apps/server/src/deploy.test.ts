import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SERVER_OPTIONS } from "./main";
import { SHUTDOWN_DRAIN_MS } from "./shutdown";

const rootFile = (relativePath: string) =>
  readFileSync(new URL(`../../../${relativePath}`, import.meta.url), "utf8");

describe("deploy/Caddyfile", () => {
  const caddyfile = rootFile("deploy/Caddyfile");

  it("does not manually overwrite X-Forwarded-For so Caddy trusted_proxies chains work", () => {
    expect(caddyfile).not.toMatch(/header_up\s+X-Forwarded-For\b/i);
  });

  it("blocks /internal and /internal/* from the public internet", () => {
    expect(caddyfile).toMatch(/@internal\s+path\s+\/internal\s+\/internal\/\*/);
    expect(caddyfile).toMatch(/handle\s+@internal\s*\{\s*respond\s+404\s*\}/);
  });

  it("keeps keepalive below server keepAliveTimeout and health_interval below SHUTDOWN_DRAIN_MS", () => {
    const keepaliveMatch = /keepalive\s+(\d+)s\b/.exec(caddyfile);
    expect(keepaliveMatch).not.toBeNull();
    expect(Number(keepaliveMatch?.[1]) * 1000).toBeLessThan(SERVER_OPTIONS.keepAliveTimeout);

    expect(caddyfile).toMatch(/health_uri\s+\/readyz\b/);
    const intervalMatch = /health_interval\s+(\d+)s\b/.exec(caddyfile);
    expect(intervalMatch).not.toBeNull();
    expect(Number(intervalMatch?.[1]) * 1000).toBeLessThan(SHUTDOWN_DRAIN_MS);
  });
});
