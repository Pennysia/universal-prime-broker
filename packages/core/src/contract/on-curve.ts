/**
 * Whether 32 bytes are a valid compressed ed25519 point, i.e. an address that has a private
 * key and can sign. Program-derived addresses are off the curve by construction, so a taker
 * (who must sign) is refused when its address is off the curve.
 *
 * Point decompression per RFC 8032 §5.1.3, in bigint: recover x from y and check that
 * x² = (y² − 1) / (d·y² + 1) has a root, refusing x = 0 with the sign bit set.
 */

const P = 2n ** 255n - 19n;
/** d = −121665 / 121666 mod p (RFC 8032 §5.1). */
const D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
/** √−1 mod p = 2^((p − 1) / 4). */
const SQRT_M1 = 19681161376707505956807079304988542015446066515923890162744021073123829784752n;

function mod(a: bigint): bigint {
  const r = a % P;
  return r >= 0n ? r : r + P;
}

function pow(base: bigint, exponent: bigint): bigint {
  let result = 1n;
  let b = mod(base);
  let e = exponent;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % P;
    b = (b * b) % P;
    e >>= 1n;
  }
  return result;
}

/** x with x² = u / v, or null when u / v is not a square. */
function sqrtRatio(u: bigint, v: bigint): bigint | null {
  const v3 = mod(v * v * v);
  const v7 = mod(v3 * v3 * v);
  let x = mod(u * v3 * pow(u * v7, (P - 5n) / 8n));
  const vx2 = mod(v * x * x);
  if (vx2 === u) return x;
  if (vx2 === mod(-u)) {
    x = mod(x * SQRT_M1);
    return x;
  }
  return null;
}

/** True when `bytes` (32) decompress to a point on the ed25519 curve. */
export function isOnCurve(bytes: Uint8Array): boolean {
  if (bytes.length !== 32) return false;
  let y = 0n;
  for (let i = 31; i >= 0; i--) {
    const byte = bytes[i] ?? 0;
    y = (y << 8n) | BigInt(i === 31 ? byte & 0x7f : byte);
  }
  const sign = ((bytes[31] ?? 0) & 0x80) !== 0;
  const y2 = mod(y * y);
  const x = sqrtRatio(mod(y2 - 1n), mod(D * y2 + 1n));
  if (x === null) return false;
  return !(x === 0n && sign);
}
