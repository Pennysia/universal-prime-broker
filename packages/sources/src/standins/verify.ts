/**
 * One on-chain check of a stand-in for one token: a single getMultipleAccounts of the wallet,
 * its ATA for the token and its ATAs for the other reviewed mints, judged by refuseStandIn.
 * Used by the generator and by the live test that re-checks the committed list.
 */
import type { Address } from "@solana/kit";
import type { TokenInfo } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { WSOL_MINT } from "@upb/solana/constants";
import type { Rpc } from "@upb/solana/types";
import { associatedTokenAddress, tokenProgramOf } from "../accounts";
import { minStandInAmount, refuseStandIn, type StandInRefusal } from "./discover";

export async function verifyStandIn(
  rpc: Pick<Rpc, "getMultipleAccounts">,
  wallet: Address,
  token: TokenInfo,
): Promise<StandInRefusal | "not_reviewed" | null> {
  const program = tokenProgramOf(token.mint);
  if (program === null) return "not_reviewed";
  const others = REVIEWED_TOKENS.filter((t) => t.mint !== token.mint && t.mint !== WSOL_MINT);
  const otherAtas: Address[] = [];
  for (const other of others) {
    const otherProgram = tokenProgramOf(other.mint);
    if (otherProgram !== null)
      otherAtas.push(await associatedTokenAddress(wallet, other.mint, otherProgram));
  }
  const own = await associatedTokenAddress(wallet, token.mint, program);
  const [walletAccount = null, tokenAccount = null, ...otherAccounts] =
    await rpc.getMultipleAccounts([wallet, own, ...otherAtas]);
  return refuseStandIn(
    wallet,
    token.mint,
    minStandInAmount(token.decimals),
    { wallet: walletAccount, tokenAccount, otherAccounts },
    token.mint === WSOL_MINT,
  );
}
