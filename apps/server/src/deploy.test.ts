import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SERVER_OPTIONS } from "./main";
import { SHUTDOWN_DRAIN_MS, SHUTDOWN_GRACE_MS } from "./shutdown";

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

const PINNED_IMAGE = /^[a-z0-9./-]+:\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?@sha256:[a-f0-9]{64}$/;

function externalFromImages(dockerfile: string): string[] {
  const stages = new Set<string>();
  const images: string[] = [];
  for (const line of dockerfile.split("\n")) {
    const match = /^FROM\s+(\S+)(?:\s+AS\s+(\S+))?/i.exec(line.trim());
    if (match === null) continue;
    const [, ref, alias] = match;
    if (ref !== undefined && !stages.has(ref)) images.push(ref);
    if (alias !== undefined) stages.add(alias);
  }
  return images;
}

describe("Docker image pinning", () => {
  it.each(["Dockerfile.server", "Dockerfile.web"])(
    "%s pins every external base image to an exact version and sha256 digest",
    (file) => {
      const images = externalFromImages(rootFile(file));
      expect(images.length).toBeGreaterThan(0);
      for (const image of images) {
        expect(image, `${file}: ${image}`).toMatch(PINNED_IMAGE);
      }
    },
  );

  it("docker-compose.prod.yml pins every image to an exact version and sha256 digest", () => {
    const compose = rootFile("docker-compose.prod.yml");
    const images = [...compose.matchAll(/^\s*image:\s*(\S+)\s*$/gm)].map((m) => m[1] ?? "");
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) {
      expect(image).toMatch(PINNED_IMAGE);
    }
  });
});

describe("API_PORT wiring across Compose and Caddyfile", () => {
  const compose = rootFile("docker-compose.prod.yml");
  const caddyfile = rootFile("deploy/Caddyfile");

  it("parameterizes API_PORT consistently across server, web, and caddy", () => {
    expect(compose).toMatch(/expose:\s*\n\s*-\s*"\$\{API_PORT:-4020\}"/);
    expect(compose.match(/API_ORIGIN:\s*"http:\/\/server:\$\{API_PORT:-4020\}"/g)).toHaveLength(2);
    expect(compose.match(/API_PORT:\s*"\$\{API_PORT:-4020\}"/g)).toHaveLength(2);
    expect(compose).not.toContain("server:4020");
    expect(compose).not.toMatch(/expose:\s*\n\s*-\s*"4020"/);

    expect(caddyfile).toContain("reverse_proxy server:{$API_PORT:4020}");
    expect(caddyfile).not.toContain("reverse_proxy server:4020");
  });

  it("sets server stop_grace_period above SHUTDOWN_GRACE_MS", () => {
    const match = /stop_grace_period:\s*(\d+)s\b/.exec(compose);
    expect(match).not.toBeNull();
    expect(Number(match?.[1]) * 1000).toBeGreaterThan(SHUTDOWN_GRACE_MS);
  });
});
