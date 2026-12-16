/**
 * Resolves a swap leg (`mint` + verified token program) for order building.
 * Checks `REVIEWED_TOKENS` synchronously first (zero RPC), then falls back to an on-chain
 * Mint account read (1h in-memory TTL cache + single-flight) refusing uninitialized mints
 * and dangerous Token-2022 extensions (PermanentDelegate, TransferHook, NonTransferable).
 */
import { TOKEN_ACCOUNT_SIZE } from "@upb/core/fees";
import type { Mint } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock } from "@upb/core/model/runtime";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import { tokenProgramOf } from "@upb/solana/tx/ata";
import type { Leg } from "@upb/solana/tx/compose";
import type { AccountInfo, Address, Rpc } from "@upb/solana/types";

const LEG_TTL_MS = 60 * 60_000;
const DANGEROUS_T22_EXTENSIONS = new Set([9, 12, 14]);
/** Required extra Token-2022 ATA TLV bytes keyed by mint extension type ID. */
const T22_REQUIRED_ACCOUNT_EXT_BYTES: ReadonlyMap<number, number> = new Map([
  [1, 12], // TransferFeeConfig -> TransferFeeAmount (4 header + 8 u64)
  [4, 290], // ConfidentialTransferMint -> ConfidentialTransferAccount (4 header + 286)
]);

export interface ResolvedLeg extends Leg {
  readonly decimals?: number;
  /** Exact ATA byte length needed to compute rent-exempt minimum (handles Token-2022 extensions). */
  readonly accountSize?: number;
}

function safeMintInfo(
  account: AccountInfo | null,
): { program: "spl-token" | "token-2022"; decimals: number; accountSize: number } | null {
  if (account === null) return null;
  const program =
    account.owner === TOKEN_PROGRAM
      ? "spl-token"
      : account.owner === TOKEN_2022_PROGRAM
        ? "token-2022"
        : null;
  if (program === null || account.data.length < 82) return null;
  const decimals = account.data[44];
  if (account.data[45] !== 1 || decimals === undefined || decimals > 18) return null;

  let accountSize = TOKEN_ACCOUNT_SIZE[program];
  if (program === "token-2022" && account.data.length > 165) {
    if (account.data[165] !== 1) return null;
    const view = new DataView(
      account.data.buffer,
      account.data.byteOffset,
      account.data.byteLength,
    );
    let offset = 166;
    while (offset + 4 <= account.data.length) {
      const extType = view.getUint16(offset, true);
      const extLen = view.getUint16(offset + 2, true);
      if (extType === 0 && extLen === 0) break;
      if (DANGEROUS_T22_EXTENSIONS.has(extType)) return null;
      const extra = T22_REQUIRED_ACCOUNT_EXT_BYTES.get(extType);
      if (extra !== undefined) accountSize += extra;
      offset += 4 + extLen;
      if (offset > account.data.length) return null;
    }
  }
  return { program, decimals, accountSize };
}

export type LegResolver = (mint: Mint) => Promise<ResolvedLeg>;

export function createLegResolver(
  rpc: Pick<Rpc, "getMultipleAccounts">,
  clock: Clock,
): LegResolver {
  const cache = new Map<string, { leg: ResolvedLeg; storedAt: number }>();
  const flights = new Map<string, Promise<ResolvedLeg>>();

  return async (targetMint) => {
    const rev = reviewedToken(targetMint);
    if (rev !== null && rev.program === "spl-token") {
      return {
        mint: targetMint,
        program: tokenProgramOf(rev.program),
        decimals: rev.decimals,
        accountSize: TOKEN_ACCOUNT_SIZE["spl-token"],
      };
    }

    const hit = cache.get(targetMint);
    if (hit !== undefined && clock.now() - hit.storedAt < LEG_TTL_MS) return hit.leg;

    const existing = flights.get(targetMint);
    if (existing !== undefined) return existing;

    const pending = (async () => {
      const accounts = await rpc.getMultipleAccounts([targetMint as string as Address]);
      const parsed = safeMintInfo(accounts[0] ?? null);
      if (parsed === null) {
        if (rev !== null) {
          return {
            mint: targetMint,
            program: tokenProgramOf(rev.program),
            decimals: rev.decimals,
            accountSize: TOKEN_ACCOUNT_SIZE[rev.program],
          };
        }
        throw new ApiError("bad_request", "token mint is invalid or uses unsupported extensions", {
          reason: "token",
        });
      }
      const leg: ResolvedLeg = {
        mint: targetMint,
        program: tokenProgramOf(parsed.program),
        decimals: parsed.decimals,
        accountSize: parsed.accountSize,
      };
      cache.set(targetMint, { leg, storedAt: clock.now() });
      return leg;
    })().finally(() => {
      flights.delete(targetMint);
    });

    flights.set(targetMint, pending);
    return pending;
  };
}
