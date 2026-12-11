/**
 * The quote's own copy of the meta module's rent book (services reach each other only through
 * apis.ts, and MetaApi does not expose rent yet; the copy goes once it does).
 *
 * The lamports that open one token account, per token program: read from the chain
 * (getMinimumBalanceForRentExemption of the account size), never a constant. Read at start
 * and kept a day; a request only peeks, so a quote never waits on the RPC. A failed read
 * leaves the value null and is retried at most once per RETRY_MS, in the background.
 */
import { TOKEN_ACCOUNT_SIZE } from "@upb/core/fees";
import type { Lamports, TokenInfo, UnixMs } from "@upb/core/model/amount";
import type { Clock, Logger } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import { crashFields } from "../../infra/log";
import type { SwrCacheFactory } from "../../module";

export type TokenProgram = TokenInfo["program"];
export type RentByProgram = Readonly<Record<TokenProgram, Lamports | null>>;

const PROGRAMS: readonly TokenProgram[] = ["spl-token", "token-2022"];
/** Rent rarely changes; refresh hourly with a 1 h stale window (never blocks quotes). */
const FRESH_MS = 60 * 60 * 1000;
const STALE_MS = 60 * 60 * 1000;
export const RENT_RETRY_MS = 30_000;

export interface RentBook {
  /** What is known now; null per program until read. Never calls the RPC itself. */
  now(): RentByProgram;
  /** Reads every program not yet known (start, and retries). */
  refresh(): Promise<void>;
}

export interface RentDeps {
  rpc: Pick<Rpc, "getMinimumBalanceForRentExemption">;
  cache: SwrCacheFactory;
  clock: Clock;
  log: Logger;
  /** Cache name, unique per module. */
  name: string;
}

export function createRentBook(deps: RentDeps): RentBook {
  const cache = deps.cache.create<Lamports>(deps.name, {
    freshMs: FRESH_MS,
    staleMs: STALE_MS,
    maxEntries: PROGRAMS.length,
  });
  let lastTry: UnixMs | null = null;

  const read = async (program: TokenProgram): Promise<Lamports> => {
    const lamports = await deps.rpc.getMinimumBalanceForRentExemption(TOKEN_ACCOUNT_SIZE[program]);
    if (lamports <= 0n) throw new RangeError("rent must be > 0");
    return lamports;
  };

  const refresh = async (): Promise<void> => {
    lastTry = deps.clock.now();
    await Promise.all(
      PROGRAMS.filter((program) => cache.peek(program) === undefined).map((program) =>
        cache
          .get(program, () => read(program))
          .catch((thrown: unknown) => {
            deps.log.warn("rpc.rent_unavailable", { program, ...crashFields(thrown) });
          }),
      ),
    );
  };

  return {
    refresh,
    now() {
      const known = {
        "spl-token": cache.peek("spl-token") ?? null,
        "token-2022": cache.peek("token-2022") ?? null,
      };
      const missing = known["spl-token"] === null || known["token-2022"] === null;
      if (missing && (lastTry === null || deps.clock.now() - lastTry >= RENT_RETRY_MS)) {
        void refresh();
      }
      return known;
    },
  };
}
