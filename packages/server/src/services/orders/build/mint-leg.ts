/**
 * Resolves a swap leg (`mint` + verified token program) for order building.
 * Checks `REVIEWED_TOKENS` synchronously first (zero RPC), then falls back to an on-chain
 * Mint account read (1h in-memory TTL cache + single-flight) refusing uninitialized mints
 * and dangerous Token-2022 extensions (PermanentDelegate, TransferHook, NonTransferable).
 */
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

function safeProgramFromMint(account: AccountInfo | null): "spl-token" | "token-2022" | null {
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
      offset += 4 + extLen;
      if (offset > account.data.length) return null;
    }
  }
  return program;
}

export type LegResolver = (mint: Mint) => Promise<Leg>;

export function createLegResolver(
  rpc: Pick<Rpc, "getMultipleAccounts">,
  clock: Clock,
): LegResolver {
  const cache = new Map<string, { leg: Leg; storedAt: number }>();
  const flights = new Map<string, Promise<Leg>>();

  return async (targetMint) => {
    const rev = reviewedToken(targetMint);
    if (rev !== null) return { mint: targetMint, program: tokenProgramOf(rev.program) };

    const hit = cache.get(targetMint);
    if (hit !== undefined && clock.now() - hit.storedAt < LEG_TTL_MS) return hit.leg;

    const existing = flights.get(targetMint);
    if (existing !== undefined) return existing;

    const pending = (async () => {
      const accounts = await rpc.getMultipleAccounts([targetMint as string as Address]);
      const program = safeProgramFromMint(accounts[0] ?? null);
      if (program === null) {
        throw new ApiError("bad_request", "token mint is invalid or uses unsupported extensions", {
          reason: "token",
        });
      }
      const leg: Leg = { mint: targetMint, program: tokenProgramOf(program) };
      cache.set(targetMint, { leg, storedAt: clock.now() });
      return leg;
    })().finally(() => {
      flights.delete(targetMint);
    });

    flights.set(targetMint, pending);
    return pending;
  };
}
