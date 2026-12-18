import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { secret, secretUrl } from "@upb/config/secret";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createStateSyncLoop, hydrateStateDir } from "./state-sync";

describe("durable remote state-sync", () => {
  it("hydrates snapshots before boot and pushes only changed allowlisted files on flush", async () => {
    const dir = mkdtempSync(join(tmpdir(), "upb-sync-test-"));
    try {
      const remote = new Map<string, string>([
        ["watchlists.json", '{"wallet1":{"mints":["SOL"],"updatedAt":1}}'],
      ]);
      const calls: string[] = [];
      const fetchFn: typeof fetch = async (input, init) => {
        const url = String(input);
        const key = url.split("/").pop() ?? "";
        const method = init?.method ?? "GET";
        calls.push(`${method}:${key}`);
        if (method === "GET") {
          const val = remote.get(key);
          return val !== undefined
            ? new Response(val, { status: 200 })
            : new Response("", { status: 404 });
        }
        if (method === "PUT") {
          remote.set(key, String(init?.body ?? ""));
          return new Response(null, { status: 204 });
        }
        return new Response(null, { status: 405 });
      };

      const baseUrl = secretUrl("https://upb.pennysia.com/_internal/upb-state");
      const token = secret("a".repeat(32));
      const log = captureLog();

      const hashes = await hydrateStateDir({ baseUrl, token, stateDir: dir, fetchFn, log });
      expect(readFileSync(join(dir, "watchlists.json"), "utf8")).toContain("wallet1");

      const loop = createStateSyncLoop(
        { baseUrl, token, stateDir: dir, fetchFn, timers: fakeTimers(), log },
        hashes,
      );

      // Unchanged watchlists.json should NOT be re-pushed on flush.
      calls.length = 0;
      await loop.flush();
      expect(calls).toEqual([]);

      // Modifying alerts.json pushes ONLY alerts.json.
      writeFileSync(join(dir, "alerts.json"), '[{"id":"alrt_1"}]', "utf8");
      await loop.flush();
      expect(calls).toEqual(["PUT:alerts.json"]);
      expect(remote.get("alerts.json")).toBe('[{"id":"alrt_1"}]');

      // Second flush with no change is a no-op.
      calls.length = 0;
      await loop.stop();
      expect(calls).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
