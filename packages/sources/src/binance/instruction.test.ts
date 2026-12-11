import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from "@upb/solana/constants";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { extractBinanceSwap, parseBinanceIx } from "./instruction";
import { BINANCE_INNER_PROGRAMS, BINANCE_ROUTER_PROGRAM, MAX_BINANCE_IX_ACCOUNTS } from "./program";

const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const USDT = mint("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const OTHER = "4sKLJ1Qoudh8PJyqBeuKocYdsZvxTcRShUt9aKqwhgvC";
const MEMO = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

const SOL_TO_USDC: QuoteRequest = {
  sell: WSOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

const USDC_TO_USDT: QuoteRequest = {
  sell: USDC,
  buy: USDT,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

const b64 = (bytes: readonly number[]) => Buffer.from(bytes).toString("base64");
const meta = (pubkey: string, isSigner = false, isWritable = false) => ({
  pubkey,
  isSigner,
  isWritable,
});

const SWAP_IX = {
  programId: BINANCE_ROUTER_PROGRAM,
  accounts: [meta(BINANCE_INNER_PROGRAMS["Jupiter"] as string), meta(TAKER, true, true)],
  data: b64([0x11, 0x01, 0x02]),
};

describe("parseBinanceIx", () => {
  it("accepts up to MAX_BINANCE_IX_ACCOUNTS metas and refuses malformed entries", () => {
    const maxMetas = Array.from({ length: MAX_BINANCE_IX_ACCOUNTS }, () => meta(OTHER));
    expect(
      parseBinanceIx({ programId: BINANCE_ROUTER_PROGRAM, accounts: maxMetas, data: b64([0x11]) }),
    ).not.toBeNull();
    expect(
      parseBinanceIx({
        programId: BINANCE_ROUTER_PROGRAM,
        accounts: [...maxMetas, meta(OTHER)],
        data: b64([0x11]),
      }),
    ).toBeNull();
    expect(parseBinanceIx({ programId: "not-base58", accounts: [], data: b64([0x11]) })).toBeNull();
    expect(
      parseBinanceIx({ programId: BINANCE_ROUTER_PROGRAM, accounts: [], data: "not!base64" }),
    ).toBeNull();
    expect(
      parseBinanceIx({
        programId: BINANCE_ROUTER_PROGRAM,
        accounts: [{ pubkey: OTHER, isSigner: "yes", isWritable: false }],
        data: b64([0x11]),
      }),
    ).toBeNull();
  });
});

describe("extractBinanceSwap refusal and discard branches", () => {
  it("discards ComputeBudget limit/price and refuses RequestHeapFrame or wrong lengths", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");

    const ok = extractBinanceSwap(
      [
        { programId: COMPUTE_BUDGET_PROGRAM, accounts: [], data: b64([2, 0, 0, 1, 0]) },
        { programId: COMPUTE_BUDGET_PROGRAM, accounts: [], data: b64([3, 1, 0, 0, 0, 0, 0, 0, 0]) },
        SWAP_IX,
      ],
      SOL_TO_USDC,
      accounts,
    );
    expect(ok.ok).toBe(true);

    // RequestHeapFrame (tag 1, 5 bytes) and malformed tag 2/3 lengths must be refused.
    for (const badData of [b64([1, 0, 0, 1, 0]), b64([2, 0, 0]), b64([3, 0, 0, 0, 0])]) {
      expect(
        extractBinanceSwap(
          [{ programId: COMPUTE_BUDGET_PROGRAM, accounts: [], data: badData }, SWAP_IX],
          SOL_TO_USDC,
          accounts,
        ),
      ).toEqual({ ok: false, reason: "compute_budget" });
    }
  });

  it("discards valid ATA creates for taker and refuses foreign payers or unknown tags", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");

    for (const tag of [[], [0], [1]]) {
      const ok = extractBinanceSwap(
        [{ programId: ATA_PROGRAM, accounts: [meta(TAKER, true, true)], data: b64(tag) }, SWAP_IX],
        SOL_TO_USDC,
        accounts,
      );
      expect(ok.ok).toBe(true);
    }

    expect(
      extractBinanceSwap(
        [{ programId: ATA_PROGRAM, accounts: [meta(OTHER)], data: b64([1]) }, SWAP_IX],
        SOL_TO_USDC,
        accounts,
      ),
    ).toEqual({ ok: false, reason: "ata_instruction" });
    expect(
      extractBinanceSwap(
        [{ programId: ATA_PROGRAM, accounts: [meta(TAKER, true, true)], data: b64([2]) }, SWAP_IX],
        SOL_TO_USDC,
        accounts,
      ),
    ).toEqual({ ok: false, reason: "ata_instruction" });
  });

  it("discards System wrap only on wSOL sell and refuses non-wSOL or third-party transfers", async () => {
    const solAccounts = await takerAccounts(TAKER, WSOL, USDC);
    const stableAccounts = await takerAccounts(TAKER, USDC, USDT);
    if (solAccounts === null || stableAccounts === null) throw new Error("accounts");

    const wrapIx = {
      programId: SYSTEM_PROGRAM,
      accounts: [meta(TAKER, true, true), meta(solAccounts.source, false, true)],
      data: b64([2, 0, 0, 0, 0xe1, 0xf5, 0x05, 0, 0, 0, 0, 0]),
    };
    expect(extractBinanceSwap([wrapIx, SWAP_IX], SOL_TO_USDC, solAccounts).ok).toBe(true);

    // Same transfer shape is refused on non-wSOL sells.
    expect(
      extractBinanceSwap(
        [
          {
            ...wrapIx,
            accounts: [meta(TAKER, true, true), meta(stableAccounts.source, false, true)],
          },
          SWAP_IX,
        ],
        USDC_TO_USDT,
        stableAccounts,
      ),
    ).toEqual({ ok: false, reason: "unexpected_system_instruction" });
  });

  it("validates SPL Token SyncNative/CloseAccount and refuses third-party closes or approvals", async () => {
    const solAccounts = await takerAccounts(TAKER, WSOL, USDC);
    const stableAccounts = await takerAccounts(TAKER, USDC, USDT);
    if (solAccounts === null || stableAccounts === null) throw new Error("accounts");

    const syncIx = {
      programId: TOKEN_PROGRAM,
      accounts: [meta(solAccounts.source, false, true)],
      data: b64([17]),
    };
    const closeIx = {
      programId: TOKEN_PROGRAM,
      accounts: [
        meta(solAccounts.source, false, true),
        meta(TAKER, false, true),
        meta(TAKER, true, false),
      ],
      data: b64([9]),
    };
    expect(extractBinanceSwap([syncIx, SWAP_IX, closeIx], SOL_TO_USDC, solAccounts).ok).toBe(true);

    // CloseAccount to third-party destination is refused.
    expect(
      extractBinanceSwap(
        [
          SWAP_IX,
          {
            ...closeIx,
            accounts: [
              meta(solAccounts.source, false, true),
              meta(OTHER, false, true),
              meta(TAKER, true, false),
            ],
          },
        ],
        SOL_TO_USDC,
        solAccounts,
      ),
    ).toEqual({ ok: false, reason: "unexpected_token_instruction" });

    // SPL Token Approve (tag 4) and SyncNative on non-wSOL sell are refused.
    expect(
      extractBinanceSwap(
        [
          {
            programId: TOKEN_PROGRAM,
            accounts: [
              meta(solAccounts.source, false, true),
              meta(OTHER),
              meta(TAKER, true, false),
            ],
            data: b64([4, 1, 0, 0, 0, 0, 0, 0, 0]),
          },
          SWAP_IX,
        ],
        SOL_TO_USDC,
        solAccounts,
      ),
    ).toEqual({ ok: false, reason: "unexpected_token_instruction" });
    expect(
      extractBinanceSwap(
        [
          {
            programId: TOKEN_PROGRAM,
            accounts: [meta(stableAccounts.source, false, true)],
            data: b64([17]),
          },
          SWAP_IX,
        ],
        USDC_TO_USDT,
        stableAccounts,
      ),
    ).toEqual({ ok: false, reason: "unexpected_token_instruction" });
  });

  it("validates BatchCreateTokenAccounts (0x07), RouterCloseAccount (0x09), and refuses unknown programs", async () => {
    const solAccounts = await takerAccounts(TAKER, WSOL, USDC);
    const stableAccounts = await takerAccounts(TAKER, USDC, USDT);
    if (solAccounts === null || stableAccounts === null) throw new Error("accounts");

    const validBatch = {
      programId: BINANCE_ROUTER_PROGRAM,
      accounts: [
        meta(TAKER, true, true),
        meta(SYSTEM_PROGRAM),
        meta(ATA_PROGRAM),
        meta(TOKEN_2022_PROGRAM),
        meta(TAKER),
        meta(USDC),
        meta(solAccounts.destination, false, true),
      ],
      data: b64([0x07]),
    };
    const validClose = {
      programId: BINANCE_ROUTER_PROGRAM,
      accounts: [
        meta(TAKER, true, true),
        meta(TAKER, false, true),
        meta(TOKEN_PROGRAM),
        meta(solAccounts.source, false, true),
      ],
      data: b64([0x09]),
    };
    expect(extractBinanceSwap([validBatch, SWAP_IX, validClose], SOL_TO_USDC, solAccounts).ok).toBe(
      true,
    );

    // BatchCreate refusals: extra data byte, bad tuple count, foreign payer, wrong token program.
    const badBatches = [
      { ...validBatch, data: b64([0x07, 0x00]) },
      { ...validBatch, accounts: validBatch.accounts.slice(0, 6) },
      { ...validBatch, accounts: [meta(OTHER), ...validBatch.accounts.slice(1)] },
      {
        ...validBatch,
        accounts: [
          ...validBatch.accounts.slice(0, 3),
          meta(OTHER),
          ...validBatch.accounts.slice(4),
        ],
      },
    ];
    for (const badBatch of badBatches) {
      expect(extractBinanceSwap([badBatch, SWAP_IX], SOL_TO_USDC, solAccounts)).toEqual({
        ok: false,
        reason: "malformed_batch_create",
      });
    }

    // RouterClose refusals: non-taker dest, wrong ATA, extra data byte, and non-wSOL pair.
    const badCloses = [
      { ...validClose, data: b64([0x09, 0x01]) },
      {
        ...validClose,
        accounts: [
          meta(TAKER, true, true),
          meta(OTHER, false, true),
          meta(TOKEN_PROGRAM),
          meta(solAccounts.source, false, true),
        ],
      },
      {
        ...validClose,
        accounts: [
          meta(TAKER, true, true),
          meta(TAKER, false, true),
          meta(TOKEN_PROGRAM),
          meta(solAccounts.destination, false, true),
        ],
      },
    ];
    for (const badClose of badCloses) {
      expect(extractBinanceSwap([SWAP_IX, badClose], SOL_TO_USDC, solAccounts)).toEqual({
        ok: false,
        reason: "malformed_router_close",
      });
    }
    expect(extractBinanceSwap([SWAP_IX, validClose], USDC_TO_USDT, stableAccounts)).toEqual({
      ok: false,
      reason: "malformed_router_close",
    });

    // Unexpected third-party program is refused.
    expect(
      extractBinanceSwap(
        [{ programId: MEMO, accounts: [], data: b64([1, 2, 3]) }, SWAP_IX],
        SOL_TO_USDC,
        solAccounts,
      ),
    ).toEqual({ ok: false, reason: "unexpected_program" });
  });
});
