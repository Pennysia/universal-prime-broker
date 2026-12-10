import { describe, expect, it } from "vitest";
import { reasonOf } from "../refuse";
import { built, ROUTER_RULE } from "../testing";
import { type Decoded, decodeMessage } from "./decode";
import { parseGrammar } from "./grammar";

const SETUP = new Set(["ata_create", "sol_transfer", "sync_native"]);
/** Setup runs from index 2 to the first guard write. */
const inSetup = (list: readonly Decoded[], i: number) =>
  i >= 2 && i < list.findIndex((d) => d.kind === "guard_write") && SETUP.has(list[i]?.kind ?? "");

async function decoded(kind: "token_token" | "sol_token" | "token_sol"): Promise<Decoded[]> {
  const c = await built(kind);
  return decodeMessage(c.message, [], [ROUTER_RULE]).instructions;
}

function reason(list: readonly Decoded[]): string | null {
  try {
    parseGrammar(list);
    return null;
  } catch (error) {
    return reasonOf(error);
  }
}

const without = (list: readonly Decoded[], index: number) => list.filter((_, i) => i !== index);
const insert = (list: readonly Decoded[], index: number, item: Decoded) => [
  ...list.slice(0, index),
  item,
  ...list.slice(index),
];
const indexOfKind = (list: readonly Decoded[], kind: Decoded["kind"], nth = 0) =>
  list.map((d, i) => (d.kind === kind ? i : -1)).filter((i) => i >= 0)[nth] ?? -1;

describe("grammar: valid", () => {
  it.each(["token_token", "sol_token", "token_sol"] as const)("%s", async (kind) => {
    const list = await decoded(kind);
    const shape = parseGrammar(list);
    expect(shape.swap.kind).toBe("swap");
    expect(shape.setup).toHaveLength(kind === "sol_token" ? 4 : 1);
    expect(shape.tidy).toHaveLength(kind === "token_token" ? 0 : 1);
    expect(shape.tip?.kind).toBe("sol_transfer");
  });

  it("without a tip", async () => {
    const list = await decoded("token_sol");
    expect(parseGrammar(list.slice(0, -1)).tip).toBeNull();
  });

  it("without setup", async () => {
    const list = await decoded("token_token");
    expect(parseGrammar(without(list, 2)).setup).toEqual([]);
  });
});

describe("grammar: refused", () => {
  it("every swap of two instructions of different kinds, except inside setup (a value rule)", async () => {
    for (const kind of ["token_token", "sol_token", "token_sol"] as const) {
      const list = await decoded(kind);
      for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
          const [a, b] = [list[i], list[j]];
          if (a === undefined || b === undefined || a.kind === b.kind) continue;
          if (inSetup(list, i) && inSetup(list, j)) continue;
          const swapped = list.map((d, k) => (k === i ? b : k === j ? a : d));
          expect(reason(swapped), `${kind}: ${a.kind} <-> ${b.kind}`).toBe("grammar");
        }
      }
    }
  });

  it("a second swap anywhere", async () => {
    const list = await decoded("token_token");
    const swap = list[indexOfKind(list, "swap")];
    if (swap === undefined) throw new Error("no swap");
    for (let at = 0; at <= list.length; at += 1) {
      expect(reason(insert(list, at, swap)), `at ${at}`).toBe("grammar");
    }
  });

  it("a transfer after the asserts (other than one final tip)", async () => {
    const list = await decoded("token_sol");
    const tip = list.at(-1);
    if (tip === undefined) throw new Error("no tip");
    const firstAssert = indexOfKind(list, "guard_assert");
    for (let at = firstAssert; at < list.length; at += 1) {
      expect(reason(insert(list, at, tip)), `at ${at}`).toBe("grammar");
    }
    expect(reason([...list, tip])).toBe("grammar");
  });

  it("a transfer between the guard writes and the swap", async () => {
    const list = await decoded("token_token");
    const tip = list.at(-1);
    if (tip === undefined) throw new Error("no tip");
    expect(reason(insert(list, indexOfKind(list, "swap"), tip))).toBe("grammar");
  });

  it.each([
    ["the input guard assert", "guard_assert", 1],
    ["the output guard write", "guard_write", 1],
    ["a memory close", "guard_close", 0],
    ["the compute limit", "budget_limit", 0],
    ["the compute price", "budget_price", 0],
    ["the swap", "swap", 0],
  ] as const)("missing %s", async (_name, kind, nth) => {
    const list = await decoded("token_token");
    expect(reason(without(list, indexOfKind(list, kind, nth)))).toBe("grammar");
  });

  it("a third guard write, assert or close", async () => {
    const list = await decoded("token_token");
    for (const kind of ["guard_write", "guard_assert", "guard_close"] as const) {
      const at = indexOfKind(list, kind);
      const item = list[at];
      if (item === undefined) throw new Error(kind);
      expect(reason(insert(list, at, item)), kind).toBe("grammar");
    }
  });

  it("empty, or setup after the guards", async () => {
    expect(reason([])).toBe("grammar");
    const list = await decoded("token_token");
    const ata = list[2];
    if (ata === undefined) throw new Error("no ata");
    expect(reason(insert(without(list, 2), indexOfKind(list, "swap"), ata))).toBe("grammar");
  });
});
