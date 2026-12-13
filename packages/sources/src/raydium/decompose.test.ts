import {
  type Address,
  address,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  getTransactionDecoder,
  getTransactionEncoder,
} from "@solana/kit";
import { lamports, mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { ATA_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import type { AccountInfo, Rpc } from "@upb/solana/types";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { parseRaydiumCompute, type RaydiumCompute } from "./compute";
import { decomposeRaydium, raydiumTransactionBody } from "./decompose";
import { RAYDIUM_ROUTER } from "./program";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const TAKER = wallet("projjosVCPQH49d5em7VYS7fJZzaqKixqKtus7yk416");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TABLE = address("2immgwYNHBbyVQKVGCEkgWpi53bLwWNRMB5G2nbgYV17");
const request: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: null,
};
type Json = Record<string, unknown>;

const transaction = () =>
  loadFixture(FIXTURES, "transaction-sol-usdc.capture-2026-12-11.json") as {
    data: { transaction: string }[];
  } & Json;

function compute(): RaydiumCompute {
  const parsed = parseRaydiumCompute(
    loadFixture(FIXTURES, "compute-sol-usdc.capture-2026-12-11.json"),
    request,
  );
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.compute;
}

function tableAccount(): AccountInfo {
  const json = loadFixture(FIXTURES, "lookup-table-2immg.capture-2026-12-11.json") as {
    owner: string;
    lamports: string;
    space: string;
    data: string;
  };
  return {
    address: TABLE,
    owner: address(json.owner),
    lamports: lamports(BigInt(json.lamports)),
    space: BigInt(json.space),
    executable: false,
    data: new Uint8Array(Buffer.from(json.data, "base64")),
  };
}

function reads(answer: () => (AccountInfo | null)[]): Pick<Rpc, "getMultipleAccounts"> & {
  asked: Address[][];
} {
  const asked: Address[][] = [];
  return {
    asked,
    getMultipleAccounts: async (addresses) => {
      asked.push([...addresses]);
      return answer();
    },
  };
}

type Message = ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>["decode"]>;

/** The captured transaction with its message changed, re-encoded as Raydium would send it. */
function altered(change: (message: Message & { version: 0 }) => Message): Json {
  const json = transaction();
  const tx = getTransactionDecoder().decode(Buffer.from(json.data[0]?.transaction ?? "", "base64"));
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (message.version !== 0) throw new Error("fixture is v0");
  const messageBytes = getCompiledTransactionMessageEncoder().encode(change(message));
  const bytes = getTransactionEncoder().encode({
    ...tx,
    messageBytes: messageBytes as typeof tx.messageBytes,
  });
  return { ...json, data: [{ transaction: Buffer.from(bytes).toString("base64") }] };
}

async function run(
  json: unknown,
  options: { table?: AccountInfo | null; destination?: Address } = {},
) {
  const accounts = await takerAccounts(TAKER, SOL, USDC);
  if (accounts === null) throw new Error("accounts");
  const table = options.table === undefined ? tableAccount() : options.table;
  const rpc = reads(() => [table]);
  const result = await decomposeRaydium(
    json,
    request,
    { ...accounts, destination: options.destination ?? accounts.destination },
    compute(),
    rpc,
  );
  return { result, accounts, rpc };
}

describe("raydiumTransactionBody", () => {
  it("sends the compute back as is, our accounts and no wrapping", async () => {
    const accounts = await takerAccounts(TAKER, SOL, USDC);
    if (accounts === null) throw new Error("accounts");
    const envelope = { id: "x" };
    expect(raydiumTransactionBody(accounts.taker, accounts, envelope)).toEqual({
      computeUnitPriceMicroLamports: "1000",
      swapResponse: envelope,
      txVersion: "V0",
      wallet: TAKER,
      wrapSol: false,
      unwrapSol: false,
      inputAccount: accounts.source,
      outputAccount: accounts.destination,
    });
  });
});

describe("decomposeRaydium", () => {
  it("keeps the one router swap with its table keys resolved from the chain", async () => {
    const { result, accounts, rpc } = await run(transaction());
    if (!result.ok) throw new Error(result.reason);
    const { swap } = result.parts;
    expect(rpc.asked).toEqual([[TABLE]]);
    expect(result.parts).toMatchObject({
      lookupTables: [TABLE],
      quotedOut: 5_870_486n,
      providerMin: 5_841_133n,
    });
    expect(swap.programAddress).toBe(RAYDIUM_ROUTER);
    // Every account, resolved: static keys with their header roles, then the table's keys.
    const key = (text: string, role: string) => ({ address: address(text), role });
    expect(swap.accounts).toEqual([
      { address: TOKEN_PROGRAM, role: "r" }, // table index 2
      key("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", "r"), // table index 3
      { address: ATA_PROGRAM, role: "r" }, // table index 7
      key("11111111111111111111111111111111", "r"), // table index 0
      { address: accounts.taker, role: "ws" },
      { address: accounts.source, role: "w" },
      { address: accounts.destination, role: "w" },
      key("CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK", "r"), // table index 16
      { address: accounts.destination, role: "w" },
      key("So11111111111111111111111111111111111111112", "w"),
      key("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "w"),
      key("HfERMT5DRA6C1TAqecrJQFpmkf3wsWTMncqnj3RDg5aw", "w"),
      key("2QdhepnKRTLjjSqPL1PtKNwqrUkoLee5Gqs8bvZhRdMv", "w"),
      key("E2BcoCeJLTa27mAXDA4xwEq3pBUcyH6XXEHYk4KvKYTv", "w"),
      key("4d35yC7C8zhCDec7JbPptL9SEb4NUddKHxURgmvD8hfo", "w"),
      key("4fEjbMXTet3w8qhScPmT6X79ypagRydKLHPqcGsrhcmP", "w"),
      key("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", "r"),
      key("9z9VTNvaTpJuwjn4LSnjHwZgUR9iGuy59BwXTNbxRF6s", "w"),
      key("BBG3DNdnJZXSxURzXSYZ7f8tW42EEDzsTt3Wj9AT1BBH", "w"),
    ]);
    expect(Buffer.from(swap.data).toString("hex")).toBe("0000e1f50500000000ed20590000000000");
  });

  it("puts every loaded writable key before every loaded readonly key", async () => {
    // The capture loads readonly keys only. Load table index 9 as writable too: it takes
    // account index 15, the readonly keys move up by one, and the swap also lists it last.
    const loaded = altered((m) => {
      const [swap, ...rest] = m.instructions;
      const shift = (i: number) => (i >= m.staticAccounts.length ? i + 1 : i);
      const indices = (swap?.accountIndices ?? []).map(shift);
      return {
        ...m,
        addressTableLookups: (m.addressTableLookups ?? []).map((l) => ({
          ...l,
          writableIndexes: [9],
        })),
        instructions: [
          { ...swap, programAddressIndex: 12, accountIndices: [...indices, 15] },
          ...rest,
        ],
      };
    });
    const { result } = await run(loaded);
    if (!result.ok) throw new Error(result.reason);
    expect(result.parts.swap.accounts.slice(0, 4).map((a) => a.address)).toEqual([
      TOKEN_PROGRAM,
      "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
      ATA_PROGRAM,
      "11111111111111111111111111111111",
    ]);
    expect(result.parts.swap.accounts.at(-1)).toEqual({
      address: "EUqojwWA2rd19FZrzeBncJsm38Jm1hEhE3zsmX3bRc2o",
      role: "w",
    });
  });

  it("refuses a route that needs more than one transaction", async () => {
    const json = transaction();
    const { result } = await run({ ...json, data: [...json.data, ...json.data] });
    expect(result).toEqual({ ok: false, status: "unavailable", reason: "multi_transaction" });
  });

  it("is unavailable when a lookup table is not on chain", async () => {
    const { result } = await run(transaction(), { table: null });
    expect(result).toMatchObject({ status: "unavailable", reason: "lookup_table_missing" });
  });

  it("refuses a swap that delivers anywhere but our output account", async () => {
    const other = address("J2qVJJK9CeCVSMQtbUwi8KJiMZfETZUHSawM3E4AgJpT");
    const { result } = await run(transaction(), { destination: other });
    expect(result).toMatchObject({ status: "invalid_response", reason: "swap_destination" });
  });

  it.each<[string, (m: Message & { version: 0 }) => Message, string]>([
    [
      "a second swap",
      (m) => ({ ...m, instructions: [...m.instructions, m.instructions[0] as never] }),
      "second_swap",
    ],
    [
      "another instruction (a System transfer)",
      (m) => {
        const system = m.staticAccounts.length + 3; // the loaded System program
        return {
          ...m,
          instructions: [
            ...m.instructions,
            { programAddressIndex: system, accountIndices: [0, 1], data: new Uint8Array(12) },
          ],
        };
      },
      "unexpected_instruction",
    ],
    [
      "a swap of another amount",
      (m) => {
        const [swap, ...rest] = m.instructions;
        const data = new Uint8Array(swap?.data ?? []);
        data[1] = 1;
        return { ...m, instructions: [{ ...swap, programAddressIndex: 12, data }, ...rest] };
      },
      "swap_amount",
    ],
    [
      "a swap whose minimum is not the compute's",
      (m) => {
        const [swap, ...rest] = m.instructions;
        const data = new Uint8Array(swap?.data ?? []);
        data.fill(0, 9, 17); // minimum_out 0
        return { ...m, instructions: [{ ...swap, programAddressIndex: 12, data }, ...rest] };
      },
      "swap_minimum",
    ],
    [
      "a first hop that delivers to the input account",
      (m) => {
        const [swap, ...rest] = m.instructions;
        const indices = [...(swap?.accountIndices ?? [])];
        indices[8] = 1; // the taker's input account
        return {
          ...m,
          instructions: [{ ...swap, programAddressIndex: 12, accountIndices: indices }, ...rest],
        };
      },
      "swap_hop_output",
    ],
    [
      "a swap that is not swap base in",
      (m) => {
        const [swap, ...rest] = m.instructions;
        const data = new Uint8Array(swap?.data ?? []);
        data[0] = 4;
        return { ...m, instructions: [{ ...swap, programAddressIndex: 12, data }, ...rest] };
      },
      "swap_discriminator",
    ],
    [
      "no swap at all",
      (m) => ({ ...m, instructions: m.instructions.slice(1) }),
      "swap_instruction",
    ],
    // One signature slot for two signers does not decode.
    [
      "a second signer",
      (m) => ({ ...m, header: { ...m.header, numSignerAccounts: 2 } }),
      "transaction",
    ],
    [
      "another fee payer",
      (m) => ({
        ...m,
        staticAccounts: [m.staticAccounts[2] as Address, ...m.staticAccounts.slice(1)],
      }),
      "signer",
    ],
  ])("refuses %s", async (_name, change, reason) => {
    const { result } = await run(altered(change));
    expect(result).toMatchObject({ ok: false, reason });
  });

  it("discards Raydium router SOL wrap (tag 5) and close (tag 6) helpers when selling native SOL", async () => {
    const wrapped = altered((m) => ({
      ...m,
      instructions: [
        {
          programAddressIndex: 12,
          accountIndices: [0, 1],
          data: new Uint8Array([5, 0, 225, 245, 5, 0, 0, 0, 0]),
        },
        ...m.instructions,
        { programAddressIndex: 12, accountIndices: [0, 1], data: new Uint8Array([6]) },
      ],
    }));
    const { result } = await run(wrapped);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.parts.swap.data[0]).toBe(0);
  });

  it("refuses a failed answer and a malformed transaction", async () => {
    expect((await run({ success: false, msg: "REQ_WALLET_ERROR" })).result).toMatchObject({
      reason: "msg_REQ_WALLET_ERROR",
    });
    const broken = { ...transaction(), data: [{ transaction: "AAAA" }] };
    expect((await run(broken)).result).toMatchObject({ reason: "transaction" });
  });
});
