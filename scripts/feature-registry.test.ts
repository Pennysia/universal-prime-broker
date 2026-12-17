/**
 * Drift-prevention checks: ensures the typed Feature & Configuration Registry stays 100%
 * synchronized with ADMIN_POLICY_FIELDS, the server feature-status evaluator, and docs/FEATURES.md.
 */
import * as fs from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../packages/config/src/parse";
import { ADMIN_POLICY_FIELDS } from "../packages/core/src/contract/admin";
import { parseWire } from "../packages/core/src/contract/codec";
import { ADMIN_CONFIG_SPECS } from "../packages/core/src/contract/config-registry";
import {
  AdminFeatureItemSchema,
  PLATFORM_FEATURES,
} from "../packages/core/src/contract/feature-registry";
import { USER_CONFIG_SPECS } from "../packages/core/src/contract/user-config-registry";
import { defaultsFromConfig } from "../packages/server/src/infra/ops/runtime-config";
import { buildAdminFeatureItems } from "../packages/server/src/services/admin/feature-status";

const FEATURES_DOC = fs.readFileSync(resolve(process.cwd(), "docs/FEATURES.md"), "utf8");

describe("Feature & Configuration Registry sync", () => {
  it("documents every ADMIN_POLICY_FIELDS key in ADMIN_CONFIG_SPECS and docs/FEATURES.md", () => {
    const adminKeys = new Set(ADMIN_CONFIG_SPECS.map((c) => c.key));
    for (const field of ADMIN_POLICY_FIELDS) {
      expect(adminKeys.has(field), `ADMIN_CONFIG_SPECS missing ${field}`).toBe(true);
      expect(FEATURES_DOC, `docs/FEATURES.md missing ${field}`).toContain(`\`${field}\``);
    }
  });

  it("documents every platform feature, user setting, and admin control in docs/FEATURES.md", () => {
    for (const feature of PLATFORM_FEATURES) {
      expect(FEATURES_DOC, `docs/FEATURES.md missing feature ${feature.id}`).toContain(
        `\`${feature.id}\``,
      );
    }
    for (const setting of USER_CONFIG_SPECS) {
      expect(FEATURES_DOC, `docs/FEATURES.md missing user setting ${setting.id}`).toContain(
        `\`${setting.id}\``,
      );
    }
    for (const control of ADMIN_CONFIG_SPECS) {
      expect(FEATURES_DOC, `docs/FEATURES.md missing admin control ${control.key}`).toContain(
        `\`${control.key}\``,
      );
    }
  });

  it("evaluates live status for every platform feature and validates against AdminFeatureItemSchema", () => {
    const cfg = parseConfig({
      NODE_ENV: "test",
      PERPS_ENABLED: "true",
      SANCTUM_GATEWAY_URL: "https://gateway.sanctum.so/rpc",
    });
    const rules = defaultsFromConfig(cfg);
    const items = buildAdminFeatureItems(cfg, rules);
    expect(items).toHaveLength(PLATFORM_FEATURES.length);
    for (const item of items) {
      expect(() => parseWire(AdminFeatureItemSchema, item)).not.toThrow();
    }
    const byId = new Map(items.map((i) => [i.id, i]));
    expect(byId.get("perps_execution")?.status).toBe("live");
    expect(byId.get("sanctum_gateway_failover")?.status).toBe("live");

    const pausedItems = buildAdminFeatureItems(cfg, {
      ...rules,
      ordersPaused: true,
      perpsEnabled: false,
    });
    const pausedMap = new Map(pausedItems.map((i) => [i.id, i]));
    expect(pausedMap.get("spot_best_price")?.status).toBe("disabled");
    expect(pausedMap.get("spot_limit_orders")?.status).toBe("disabled");
    expect(pausedMap.get("perps_execution")?.status).toBe("disabled");
  });
});
