import { defineConfig } from "vitest/config";

const ignored = ["**/node_modules/**", "**/.next/**", "**/dist/**"];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: [
            "packages/*/src/**/*.test.ts",
            "apps/server/src/**/*.test.ts",
            "apps/web/**/*.test.{ts,tsx}",
            "scripts/**/*.test.ts",
          ],
          exclude: [...ignored, "**/*.live.test.ts"],
          environment: "node",
        },
      },
      {
        // Keyless calls to real services; each file skips itself unless
        // UPB_LIVE=1 (see `pnpm test:live`). One file at a time: the public
        // endpoints are rate-limited per IP.
        test: {
          name: "live",
          include: ["packages/*/src/**/*.live.test.ts", "scripts/**/*.live.test.ts"],
          exclude: ignored,
          environment: "node",
          fileParallelism: false,
          testTimeout: 30_000,
        },
      },
    ],
  },
});
