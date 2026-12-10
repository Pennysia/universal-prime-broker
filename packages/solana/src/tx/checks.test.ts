import { lamports } from "@upb/core/model/amount";
import type { CheckId } from "@upb/core/model/order";
import { describe, expect, it } from "vitest";
import { TOKEN_2022_PROGRAM } from "../constants";
import { buildChecks } from "./checks";
import { checkEffects } from "./effects";
import { normaliseSim } from "./sim";
import { AMOUNT, type Case, FLOOR, TIP_LAMPORTS, WALLET } from "./testing";
import { DELIVERED, SPL_RENT, simResult, simulated, T22_RENT } from "./testing-sim";

const ALL: CheckId[] = [
  "built_by_us",
  "grammar",
  "swap_allowed",
  "output_guard",
  "input_guard",
  "simulated_delivery",
  "delivery_in_guard",
  "no_approvals",
  "other_accounts_unchanged",
  "sol_spend",
];

async function happy(kind: Case) {
  const s = await simulated(kind);
  const n = normaliseSim(simResult(s), s.info.writable, s.pre, s.info.values.limit, WALLET);
  const t22 = s.c.accounts.buy.program === TOKEN_2022_PROGRAM;
  const effects = checkEffects(n, {
    accounts: s.c.accounts,
    amount: AMOUNT,
    floor: FLOOR,
    tip: TIP_LAMPORTS,
    outputRent: lamports(t22 ? T22_RENT : SPL_RENT),
    instructions: s.c.instructions,
  });
  return buildChecks({
    info: s.info,
    effects,
    accounts: s.c.accounts,
    amount: AMOUNT,
    floor: FLOOR,
  });
}

describe("buildChecks", () => {
  it.each(["token_token", "sol_token", "token_sol"] as const)(
    "%s lists all 10 checks",
    async (kind) => {
      const checks = await happy(kind);
      expect(checks.map((c) => c.id)).toEqual(ALL);
      expect(checks.every((c) => c.ok && c.detail.length > 0)).toBe(true);
    },
  );

  it("states the reviewed numbers", async () => {
    const checks = await happy("token_token");
    const detail = (id: CheckId) => checks.find((c) => c.id === id)?.detail;
    expect(detail("swap_allowed")).toBe("Test router: route");
    expect(detail("output_guard")).toContain(String(FLOOR));
    expect(detail("input_guard")).toContain(String(AMOUNT));
    expect(detail("simulated_delivery")).toBe(`Simulated ${DELIVERED}, minimum ${FLOOR}`);
    expect(detail("grammar")).toBe("11 instructions in the allowed order, one swap");
  });

  it("names the wSOL route when buying SOL", async () => {
    const checks = await happy("token_sol");
    expect(checks.find((c) => c.id === "delivery_in_guard")?.detail).toContain("wSOL");
  });

  it("states SOL received, never a negative spend, when buying SOL", async () => {
    const sol = (await happy("token_sol")).find((c) => c.id === "sol_spend")?.detail ?? "";
    expect(sol).not.toMatch(/-\d/);
    expect(sol).toMatch(/^Net SOL received \d+ lamports, after fee and tip of at most \d+$/);
    const token = (await happy("sol_token")).find((c) => c.id === "sol_spend")?.detail ?? "";
    expect(token).toMatch(/^SOL spent \d+ of at most \d+ lamports$/);
  });
});
