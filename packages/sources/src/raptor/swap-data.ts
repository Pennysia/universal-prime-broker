/**
 * Raptor `swap` instruction data, decoded in full from the IDL (raptor/program.ts):
 * discriminator, SwapParams { amount_in u64, expect_amount_out u64, min_return u64,
 * amounts vec<u64>, routes vec<vec<Route { dexes vec<u8 enum>, weights bytes }>>,
 * fee_config { fee_bps u16, from_input bool, charge_bps u16 }, unwrap_sol bool }, order_id u64.
 * Every byte must be consumed; anything else is refused.
 */
import { startsWith } from "../instruction";
import { SWAP } from "./program";

export interface RaptorSwapData {
  amountIn: bigint;
  expectAmountOut: bigint;
  minReturn: bigint;
  /** Number of routes (split legs). */
  routes: number;
  feeBps: number;
  chargeBps: number;
  unwrapSol: boolean;
}

/** Bounds that keep a hostile length prefix from allocating or looping. */
const MAX_ITEMS = 64;

class Cursor {
  at = 0;
  private readonly view: DataView;
  constructor(private readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }
  private need(n: number): void {
    if (this.at + n > this.data.length) throw new RangeError("short");
  }
  u8(): number {
    this.need(1);
    return this.view.getUint8(this.at++);
  }
  bool(): boolean {
    const b = this.u8();
    if (b > 1) throw new RangeError("bool");
    return b === 1;
  }
  u16(): number {
    this.need(2);
    const v = this.view.getUint16(this.at, true);
    this.at += 2;
    return v;
  }
  u32(): number {
    this.need(4);
    const v = this.view.getUint32(this.at, true);
    this.at += 4;
    return v;
  }
  u64(): bigint {
    this.need(8);
    const v = this.view.getBigUint64(this.at, true);
    this.at += 8;
    return v;
  }
  length(): number {
    const n = this.u32();
    if (n > MAX_ITEMS) throw new RangeError("length");
    return n;
  }
  skip(n: number): void {
    this.need(n);
    this.at += n;
  }
  done(): boolean {
    return this.at === this.data.length;
  }
}

export function decodeRaptorSwap(data: Uint8Array): RaptorSwapData | null {
  if (!startsWith(data, SWAP)) return null;
  const c = new Cursor(data);
  try {
    c.skip(SWAP.length);
    const amountIn = c.u64();
    const expectAmountOut = c.u64();
    const minReturn = c.u64();
    const amounts = c.length();
    for (let i = 0; i < amounts; i++) c.u64();
    const routes = c.length();
    for (let i = 0; i < routes; i++) {
      const legs = c.length();
      for (let j = 0; j < legs; j++) {
        c.skip(c.length()); // dexes: one u8 enum tag each
        c.skip(c.length()); // weights: bytes
      }
    }
    const feeBps = c.u16();
    c.bool(); // from_input: irrelevant when both fees are zero
    const chargeBps = c.u16();
    const unwrapSol = c.bool();
    c.u64(); // order_id
    if (!c.done() || amounts !== routes) return null;
    return { amountIn, expectAmountOut, minReturn, routes, feeBps, chargeBps, unwrapSol };
  } catch {
    return null;
  }
}
