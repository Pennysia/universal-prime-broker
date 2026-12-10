import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import {
  ATA_PROGRAM,
  SPL_ACCOUNT_RENT,
  SYSTEM_PROGRAM,
  TOKEN_2022_ACCOUNT_RENT,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WSOL_MINT,
} from "../constants";
import { parseTransaction } from "../rpc/transactions";
import { decodeKnown } from "./known-ix";
import { netRentPaidBy, rentEvents } from "./rent";
import { addr, mintOf, parsedIx, rawIx, snapshot, u64le } from "./test-helpers";

const WALLET = addr(1);
const ATA = addr(2);
const WSOL_ATA = addr(3);
const SOL = 1_000_000_000n;
const PUMP = mintOf(20);

describe("rentEvents", () => {
  it("a Token-2022 ATA opened by createIdempotent locks its actual 2,074,080 lamports", () => {
    const s = snapshot(
      [
        { key: WALLET, pre: SOL, post: SOL - TOKEN_2022_ACCOUNT_RENT - 5_000n },
        { key: ATA, pre: 0n, post: TOKEN_2022_ACCOUNT_RENT },
      ],
      [{ index: 1, mint: PUMP, owner: WALLET, post: 1_000n }],
    );
    const top = [
      parsedIx(ATA_PROGRAM, "createIdempotent", {
        source: WALLET,
        account: ATA,
        wallet: WALLET,
        mint: PUMP,
        tokenProgram: TOKEN_2022_PROGRAM,
      }),
    ];
    const inner = [
      {
        index: 0,
        instructions: [
          parsedIx(
            SYSTEM_PROGRAM,
            "createAccount",
            {
              source: WALLET,
              newAccount: ATA,
              lamports: 2_074_080,
              space: 170,
              owner: TOKEN_2022_PROGRAM,
            },
            2,
          ),
          parsedIx(
            TOKEN_2022_PROGRAM,
            "initializeAccount3",
            { account: ATA, mint: PUMP, owner: WALLET },
            2,
          ),
        ],
      },
    ];
    expect(rentEvents(s, top, inner)).toEqual([
      { account: ATA, kind: "opened", lamports: 2_074_080n, counterparty: WALLET, owner: WALLET },
    ]);
  });

  it("an SPL ATA opened from raw instruction data locks 2,039,280 lamports", () => {
    const s = snapshot(
      [
        { key: WALLET, pre: SOL, post: SOL - SPL_ACCOUNT_RENT },
        { key: ATA, pre: 0n, post: SPL_ACCOUNT_RENT },
      ],
      [{ index: 1, mint: PUMP, owner: WALLET, post: 0n }],
    );
    const top = [
      rawIx(ATA_PROGRAM, [WALLET, ATA, WALLET, addr(20), SYSTEM_PROGRAM, TOKEN_PROGRAM], [1]),
    ];
    const inner = [
      {
        index: 0,
        instructions: [
          rawIx(
            SYSTEM_PROGRAM,
            [WALLET, ATA],
            [0, 0, 0, 0, ...u64le(SPL_ACCOUNT_RENT), ...u64le(165n), ...new Array(32).fill(6)],
          ),
        ],
      },
    ];
    const events = rentEvents(s, top, inner);
    expect(events.map((e) => [e.kind, e.lamports, e.counterparty])).toEqual([
      ["opened", 2_039_280n, WALLET],
    ]);
    expect(netRentPaidBy(events, WALLET)).toBe(2_039_280n);
  });

  it("a closed wSOL account releases its rent, not its native balance", () => {
    const s = snapshot(
      [
        { key: WALLET, pre: SOL, post: 3n * SOL + SPL_ACCOUNT_RENT },
        { key: WSOL_ATA, pre: 2n * SOL + SPL_ACCOUNT_RENT, post: 0n },
      ],
      [{ index: 1, mint: WSOL_MINT, owner: WALLET, pre: 2n * SOL }],
    );
    const top = [rawIx(TOKEN_PROGRAM, [WSOL_ATA, WALLET, WALLET], [9])];
    const events = rentEvents(s, top, []);
    expect(events).toEqual([
      {
        account: WSOL_ATA,
        kind: "closed",
        lamports: SPL_ACCOUNT_RENT,
        counterparty: WALLET,
        owner: WALLET,
      },
    ]);
    expect(netRentPaidBy(events, WALLET)).toBe(-SPL_ACCOUNT_RENT);
  });

  it("an account opened and closed in the same transaction costs nothing", () => {
    const s = snapshot(
      [
        { key: WALLET, pre: SOL, post: SOL - 5_000n },
        { key: WSOL_ATA, pre: 0n, post: 0n },
      ],
      [],
    );
    const top = [
      parsedIx(ATA_PROGRAM, "createIdempotent", {
        source: WALLET,
        account: WSOL_ATA,
        wallet: WALLET,
      }),
      parsedIx(TOKEN_PROGRAM, "closeAccount", {
        account: WSOL_ATA,
        destination: WALLET,
        owner: WALLET,
      }),
    ];
    expect(rentEvents(s, top, [])).toEqual([]);
  });

  it("reads the captured Jupiter buy: the wSOL account is opened and closed, net zero", () => {
    const answer = loadFixture(
      new URL("../rpc/fixtures/", import.meta.url),
      "tx-jupiter-buy-v0.capture-2026-12-11.json",
    ) as { result: { transaction: { signatures: string[] } } };
    const tx = parseTransaction(
      answer.result as never,
      answer.result.transaction.signatures[0] ?? "",
    );
    const events = rentEvents(tx.balances, tx.instructions, tx.inner);
    expect(netRentPaidBy(events, tx.feePayer)).toBe(0n);
  });
});

describe("decodeKnown", () => {
  it("reads raw System transfers and refuses malformed data", () => {
    expect(
      decodeKnown(rawIx(SYSTEM_PROGRAM, [WALLET, ATA], [2, 0, 0, 0, ...u64le(5_000n)])),
    ).toEqual({
      kind: "transfer",
      from: WALLET,
      to: ATA,
      lamports: 5_000n,
    });
    expect(decodeKnown(rawIx(SYSTEM_PROGRAM, [WALLET, ATA], [2, 0, 0, 0, 1]))).toEqual({
      kind: "other",
    });
    expect(decodeKnown(rawIx(TOKEN_PROGRAM, [ATA], [9])).kind).toBe("other");
  });
});
