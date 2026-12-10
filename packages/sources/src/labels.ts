/**
 * Route hop venue names (design 3.4). Every provider names venues its own way: Raptor sends
 * the program id with its own `dex` text, Jupiter only a label. A venue whose program we know
 * gets our name (the one the report uses, @upb/solana/read/labels), so the same pool reads the
 * same in every offer; any other venue keeps the provider's text when it is short plain text,
 * else the shortened pool address. Never a guess.
 */
import { type Address, address } from "@solana/kit";
import { PROGRAM_LABELS } from "@upb/solana/read/labels";

/** Jupiter labels → program ids, from GET api.jup.ag/swap/v2/program-id-to-label (2026-12-11). */
export const JUPITER_LABEL_PROGRAMS: ReadonlyMap<string, Address> = new Map(
  (
    [
      ["Whirlpool", "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc"],
      ["Raydium", "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8"],
      ["Raydium CLMM", "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK"],
      ["Raydium CP", "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C"],
      ["Raydium Launchlab", "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj"],
      ["Meteora DLMM", "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo"],
      ["Meteora", "Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB"],
      ["Meteora DAMM v2", "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG"],
      ["Dynamic Bonding Curve", "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN"],
      ["Pump.fun", "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P"],
      ["Pump.fun Amm", "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA"],
      ["Sanctum Infinity", "5ocnV1qiCgaQR8Jb8xWnVbApfaygJ8tNoZfgPwsgx9kx"],
      ["Manifest", "MNFSTqtC93rEfYHB6hF82sKdZpUDFWkViLByLd1k1Ms"],
      ["Saber", "SSwpkEEcbUqx4vtoEByFjSkhKdCT862DNVb52nZg1UZ"],
    ] as const
  ).map(([label, id]) => [label, address(id)]),
);

const PLAIN = /^[\w .:/()+-]{1,40}$/;

/** "8FnX…bFzLo": how an unnamed venue is shown. */
export function shortKey(key: string): string {
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

export interface HopNaming {
  /** The venue's program, when the provider states it. */
  program: Address | null;
  /** The provider's own text for the venue. */
  label: unknown;
  /** The pool (AMM) account. */
  pool: Address;
}

export function venueLabel(hop: HopNaming): string {
  const text = typeof hop.label === "string" ? hop.label.trim() : "";
  const program =
    hop.program ?? (text === "" ? undefined : JUPITER_LABEL_PROGRAMS.get(text)) ?? null;
  const known = program === null ? undefined : PROGRAM_LABELS.get(program);
  if (known?.kind === "venue") return known.label;
  return PLAIN.test(text) ? text : shortKey(hop.pool);
}
