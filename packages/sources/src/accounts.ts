/**
 * The taker's accounts a swap must use (design 3.5, H13): the input ATA (the wSOL ATA when
 * selling SOL) and the output ATA (the wSOL ATA when buying SOL), derived from the wallet and
 * the mints, never read from a provider. The token program of a mint comes from the reviewed
 * list; a mint we have not reviewed has no accounts here (fail closed).
 */
import { type Address, address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import type { Mint, Wallet } from "@upb/core/model/amount";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { ATA_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, WSOL_MINT } from "@upb/solana/constants";

export interface TakerAccounts {
  taker: Address;
  /** Spent from. */
  source: Address;
  /** Delivered to. */
  destination: Address;
}

const encoder = getAddressEncoder();

/** The canonical ATA of (owner, mint) under SPL Token or Token-2022. */
export async function associatedTokenAddress(
  owner: Address,
  mint: Mint | Address,
  tokenProgram: Address,
): Promise<Address> {
  if (tokenProgram !== TOKEN_PROGRAM && tokenProgram !== TOKEN_2022_PROGRAM) {
    throw new RangeError("associatedTokenAddress: not a token program");
  }
  const [ata] = await getProgramDerivedAddress({
    programAddress: ATA_PROGRAM,
    seeds: [encoder.encode(owner), encoder.encode(tokenProgram), encoder.encode(address(mint))],
  });
  return ata;
}

/**
 * The token program of a reviewed mint (wSOL is SPL Token), or an on-chain verified program
 * passed via `programs` for dynamic unreviewed mints; null otherwise (fail closed).
 */
export function tokenProgramOf(mint: Mint, programs?: ReadonlyMap<Mint, Address>): Address | null {
  if (mint === WSOL_MINT) return TOKEN_PROGRAM;
  const token = reviewedToken(mint);
  if (token !== null) {
    return token.program === "spl-token" ? TOKEN_PROGRAM : TOKEN_2022_PROGRAM;
  }
  const resolved = programs?.get(mint);
  if (resolved === TOKEN_PROGRAM || resolved === TOKEN_2022_PROGRAM) return resolved;
  return null;
}

/** The taker's input and output accounts for a pair; null when a mint's program is unknown. */
export async function takerAccounts(
  taker: Wallet,
  sell: Mint,
  buy: Mint,
  programs?: ReadonlyMap<Mint, Address>,
): Promise<TakerAccounts | null> {
  const sellProgram = tokenProgramOf(sell, programs);
  const buyProgram = tokenProgramOf(buy, programs);
  if (sellProgram === null || buyProgram === null) return null;
  const owner = address(taker);
  return {
    taker: owner,
    source: await associatedTokenAddress(owner, sell, sellProgram),
    destination: await associatedTokenAddress(owner, buy, buyProgram),
  };
}
