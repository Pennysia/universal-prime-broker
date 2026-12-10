/**
 * Mint screening for a report (design 4.4 step 1, H7): one getMultipleAccounts for every
 * distinct mint the swaps touch, before any pricing (FillToPrice carries no program, so the
 * pricer cannot screen). A Token-2022 mint with an extension that changes amounts, their
 * meaning or who controls them (transfer fee, interest, hook, permanent delegate, scaled UI,
 * pausable, or one we have not reviewed) makes its swaps `unsupported_token`: the row is shown
 * with its amounts and never priced. Decimals and program always come from the mint account.
 * A swap whose mint cannot be read as a mint at all is counted apart, never guessed.
 */
import type { Mint, Raw } from "@upb/core/model/amount";
import type { TokenLeg } from "@upb/core/model/report";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { SOL_DECIMALS, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, WSOL_MINT } from "@upb/solana/constants";
import { screenMint } from "@upb/solana/read/mints";
import type { AccountInfo, Address, Rpc } from "@upb/solana/types";
import type { ReportSwap } from "./discover";

export interface LegInfo {
  decimals: number;
  program: TokenLeg["program"];
}

export type MintVerdict =
  | { ok: true; info: LegInfo }
  | { ok: false; info: LegInfo; refused: { name: string; why: string } }
  /** Not found, not a mint, or decimals we cannot represent. */
  | { ok: false; info: null; refused: null };

export interface ScreenedSwap {
  found: ReportSwap;
  sell: TokenLeg;
  buy: TokenLeg;
  /** The first refused leg, or null when both mints are supported. */
  refused: { mint: Mint; name: string; why: string } | null;
}

export interface Screening {
  swaps: ScreenedSwap[];
  /** Swaps dropped because a mint could not be read as a mint. */
  unreadable: number;
}

/** Wrapped SOL is the native mint: known, never read. */
const SOL_INFO: LegInfo = { decimals: SOL_DECIMALS, program: "spl-token" };

function programOf(owner: Address): LegInfo["program"] | null {
  if (owner === TOKEN_PROGRAM) return "spl-token";
  if (owner === TOKEN_2022_PROGRAM) return "token-2022";
  return null;
}

/** The verdict for one mint from its account, with decimals and program read from it. */
export function verdictOf(mint: Mint, account: AccountInfo | null): MintVerdict {
  const screen = screenMint(mint, account);
  if (screen.ok) {
    return { ok: true, info: { decimals: screen.info.decimals, program: screen.info.program } };
  }
  const program = account === null ? null : programOf(account.owner);
  const decimals = account?.data[44];
  if (
    screen.reason !== "unsupported_token" ||
    screen.refused === null ||
    program === null ||
    decimals === undefined ||
    decimals > 18
  ) {
    return { ok: false, info: null, refused: null };
  }
  return { ok: false, info: { decimals, program }, refused: screen.refused };
}

/** Reads every distinct mint once (SOL excepted) and gives each its verdict. */
export async function screenReportMints(
  rpc: Pick<Rpc, "getMultipleAccounts">,
  mints: readonly Mint[],
): Promise<Map<Mint, MintVerdict>> {
  const out = new Map<Mint, MintVerdict>([[WSOL_MINT, { ok: true, info: SOL_INFO }]]);
  const toRead = [...new Set(mints)].filter((m) => m !== WSOL_MINT);
  if (toRead.length === 0) return out;
  // A Mint is a checked 32-byte base58 address.
  const accounts = await rpc.getMultipleAccounts(toRead.map((m) => m as string as Address));
  toRead.forEach((m, i) => {
    out.set(m, verdictOf(m, accounts[i] ?? null));
  });
  return out;
}

function leg(mint: Mint, amount: Raw, info: LegInfo): TokenLeg {
  return {
    mint,
    raw: amount,
    decimals: info.decimals,
    program: info.program,
    symbol: reviewedToken(mint)?.symbol ?? null,
  };
}

/** Screens the swaps' mints with one read and builds both legs of every readable swap. */
export async function screenSwaps(
  rpc: Pick<Rpc, "getMultipleAccounts">,
  swaps: readonly ReportSwap[],
): Promise<Screening> {
  const verdicts = await screenReportMints(
    rpc,
    swaps.flatMap((s) => [s.swap.sell.mint, s.swap.buy.mint]),
  );
  const out: Screening = { swaps: [], unreadable: 0 };
  for (const found of swaps) {
    const { sell, buy } = found.swap;
    const a = verdicts.get(sell.mint);
    const b = verdicts.get(buy.mint);
    if (a?.info == null || b?.info == null) {
      out.unreadable += 1;
      continue;
    }
    let refused: ScreenedSwap["refused"] = null;
    for (const [m, v] of [
      [sell.mint, a],
      [buy.mint, b],
    ] as const) {
      if (refused === null && !v.ok && v.refused !== null) refused = { mint: m, ...v.refused };
    }
    out.swaps.push({
      found,
      sell: leg(sell.mint, sell.raw, a.info),
      buy: leg(buy.mint, buy.raw, b.info),
      refused,
    });
  }
  return out;
}
