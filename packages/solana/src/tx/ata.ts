/**
 * Associated token accounts: the PDA of the ATA program over seeds [owner, token program, mint].
 * The composer and the policy derive every account they compare from here, never from a
 * provider, and only for the two token programs we support.
 */
import { type Address, address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import type { Mint } from "@upb/core/model/amount";
import { ATA_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../constants";

export type TokenProgram = typeof TOKEN_PROGRAM | typeof TOKEN_2022_PROGRAM;

/** True for SPL Token and Token-2022, the only programs an ATA here may belong to. */
export function isTokenProgram(program: Address): program is TokenProgram {
  return program === TOKEN_PROGRAM || program === TOKEN_2022_PROGRAM;
}

/** The token program of a mint, from the TokenInfo label. */
export function tokenProgramOf(program: "spl-token" | "token-2022"): TokenProgram {
  return program === "spl-token" ? TOKEN_PROGRAM : TOKEN_2022_PROGRAM;
}

const encoder = getAddressEncoder();

/** The canonical ATA of (owner, mint) under `tokenProgram`; any other program is refused. */
export async function deriveAta(
  owner: Address,
  mint: Mint | Address,
  tokenProgram: Address,
): Promise<Address> {
  if (!isTokenProgram(tokenProgram)) throw new RangeError("deriveAta: not a token program");
  const [ata] = await getProgramDerivedAddress({
    programAddress: ATA_PROGRAM,
    seeds: [encoder.encode(owner), encoder.encode(tokenProgram), encoder.encode(address(mint))],
  });
  return ata;
}
