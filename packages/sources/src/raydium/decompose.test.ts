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
    expect(swap.accounts).toHaveLength(19);
    expect(swap.accounts.slice(0, 7)).toEqual([
      { address: TOKEN_PROGRAM, role: "r" },
      { address: address("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"), role: "r" },
      { address: ATA_PROGRAM, role: "r" },
      { address: address("11111111111111111111111111111111"), role: "r" },
      { address: accounts.taker, role: "ws" },
      { address: accounts.source, role: "w" },
      { address: accounts.destination, role: "w" },
    ]);
    expect(swap.accounts[7]?.address).toBe("CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK");
    expect(Buffer.from(swap.data).toString("hex")).toBe("0000e1f50500000000ed20590000000000");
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

  it("refuses a failed answer and a malformed transaction", async () => {
    expect((await run({ success: false, msg: "REQ_WALLET_ERROR" })).result).toMatchObject({
      reason: "msg_REQ_WALLET_ERROR",
    });
    const broken = { ...transaction(), data: [{ transaction: "AAAA" }] };
    expect((await run(broken)).result).toMatchObject({ reason: "transaction" });
  });
});
