/**
 * Registry entry for LiquidMesh (lead wires this into registry.ts).
 * Requires API key (`LIQUIDMESH_API_KEY`) and Ed25519 private key (`LIQUIDMESH_PRIVATE_KEY`).
 */
import type { ProviderEntry } from "../registry";
import { createLiquidMeshProvider } from "./provider";
import { LIQUIDMESH_RULES } from "./rules";

export const LIQUIDMESH_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "liquidmesh",
  key: "required",
  parts: ["secret"],
  create(credential, deps) {
    if (credential === null || credential.secret === null) {
      throw new Error("liquidmesh: key and secret (Ed25519 private key) are required");
    }
    return createLiquidMeshProvider({
      key: credential.key,
      secret: credential.secret,
      clock: deps.clock,
      timers: deps.timers,
      rpc: deps.rpc,
      rules: LIQUIDMESH_RULES,
    });
  },
});
