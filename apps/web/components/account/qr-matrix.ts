/**
 * Dependency-free ISO/IEC 18004 QR Code byte-mode matrix encoder (Level L, Versions 3 & 4).
 * Sized for Solana base58 addresses (32-44 chars -> Version 3-L, 29x29) and URIs up to
 * 78 UTF-8 bytes (Version 4-L, 33x33), with finder, alignment, timing, Reed-Solomon ECC, mask 0.
 */

export interface QrMatrix {
  readonly version: 3 | 4;
  readonly size: number;
  /** Row-major boolean grid (`size * size`): true = dark module. */
  readonly modules: readonly boolean[];
}

interface VersionSpec {
  readonly version: 3 | 4;
  readonly size: number;
  readonly dataCodewords: number;
  readonly ecCodewords: number;
  readonly maxBytes: number;
  readonly alignCenter: number;
}

const VERSION_3_L: VersionSpec = {
  version: 3,
  size: 29,
  dataCodewords: 55,
  ecCodewords: 15,
  maxBytes: 53,
  alignCenter: 22,
};

const VERSION_4_L: VersionSpec = {
  version: 4,
  size: 33,
  dataCodewords: 80,
  ecCodewords: 20,
  maxBytes: 78,
  alignCenter: 26,
};

/** Level L (01) + Mask 0 (000) -> 5-bit data 0b01000. */
const FORMAT_DATA_L_MASK0 = 0b01000;
const FORMAT_BCH_POLY = 0b10100110111;
const FORMAT_MASK = 0b101010000010010;
const GF_PRIM = 0x11d;

/** Computes the 15-bit BCH(15,5) masked format word (0x77C4 for Level L, Mask 0). */
export function qrFormatBitsLMask0(): number {
  let rem = FORMAT_DATA_L_MASK0 << 10;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if (((rem >> bit) & 1) !== 0) rem ^= FORMAT_BCH_POLY << (bit - 10);
  }
  return ((FORMAT_DATA_L_MASK0 << 10) | rem) ^ FORMAT_MASK;
}

function gfMul(a: number, b: number): number {
  let x = a;
  let y = b;
  let res = 0;
  while (y > 0) {
    if ((y & 1) !== 0) res ^= x;
    x <<= 1;
    if ((x & 0x100) !== 0) x ^= GF_PRIM;
    y >>= 1;
  }
  return res;
}

function rsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    for (let j = 0; j < poly.length; j += 1) {
      const coeff = poly[j] ?? 0;
      next[j] = (next[j] ?? 0) ^ coeff;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(coeff, root);
    }
    poly = next;
    root = gfMul(root, 2);
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGenerator(ecCount);
  const rem = new Uint8Array(ecCount);
  for (const byte of data) {
    const factor = byte ^ (rem[0] ?? 0);
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let i = 0; i < ecCount; i += 1) {
        rem[i] = (rem[i] ?? 0) ^ gfMul(gen[i + 1] ?? 0, factor);
      }
    }
  }
  return rem;
}

function encodeDataCodewords(payload: Uint8Array, dataCodewords: number): Uint8Array {
  const bits: number[] = [];
  const pushBits = (value: number, width: number) => {
    for (let i = width - 1; i >= 0; i -= 1) bits.push((value >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(payload.length, 8);
  for (const byte of payload) pushBits(byte, 8);
  const term = Math.min(4, dataCodewords * 8 - bits.length);
  for (let i = 0; i < term; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(dataCodewords);
  const byteCount = bits.length / 8;
  for (let i = 0; i < byteCount; i += 1) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) b = (b << 1) | (bits[i * 8 + j] ?? 0);
    out[i] = b;
  }
  for (let i = byteCount; i < dataCodewords; i += 1) {
    out[i] = (i - byteCount) % 2 === 0 ? 0xec : 0x11;
  }
  return out;
}

function setModule(
  grid: Uint8Array,
  reserved: Uint8Array,
  size: number,
  r: number,
  c: number,
  dark: boolean,
): void {
  if (r < 0 || r >= size || c < 0 || c >= size) return;
  const idx = r * size + c;
  grid[idx] = dark ? 1 : 0;
  reserved[idx] = 1;
}

function drawFinder(
  grid: Uint8Array,
  reserved: Uint8Array,
  size: number,
  top: number,
  left: number,
): void {
  for (let dr = -1; dr <= 7; dr += 1) {
    for (let dc = -1; dc <= 7; dc += 1) {
      const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
      setModule(grid, reserved, size, top + dr, left + dc, inBox && dist !== 2);
    }
  }
}

function drawAlignment(grid: Uint8Array, reserved: Uint8Array, size: number, center: number): void {
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      setModule(grid, reserved, size, center + dr, center + dc, dist !== 1);
    }
  }
}

function drawFormatInfo(grid: Uint8Array, reserved: Uint8Array, size: number): void {
  const fmt = qrFormatBitsLMask0();
  // Format bit order around top-left finder (bits 14..0).
  const tlCols = [0, 1, 2, 3, 4, 5, 7, 8, 8, 8, 8, 8, 8, 8, 8] as const;
  const tlRows = [8, 8, 8, 8, 8, 8, 8, 8, 7, 5, 4, 3, 2, 1, 0] as const;
  for (let i = 0; i < 15; i += 1) {
    const dark = ((fmt >> (14 - i)) & 1) === 1;
    setModule(grid, reserved, size, tlRows[i] ?? 0, tlCols[i] ?? 0, dark);
    if (i < 7) {
      setModule(grid, reserved, size, size - 1 - i, 8, dark);
    } else {
      setModule(grid, reserved, size, 8, size - 15 + i, dark);
    }
  }
}

/** Encodes UTF-8 text (1..78 bytes) into a QR Version 3-L or 4-L matrix. */
export function encodeQrMatrix(text: string): QrMatrix {
  const payload = new TextEncoder().encode(text);
  if (payload.length === 0) throw new RangeError("qr: text must not be empty");
  const spec =
    payload.length <= VERSION_3_L.maxBytes
      ? VERSION_3_L
      : payload.length <= VERSION_4_L.maxBytes
        ? VERSION_4_L
        : null;
  if (spec === null) {
    throw new RangeError(`qr: payload too long (${payload.length} > ${VERSION_4_L.maxBytes})`);
  }

  const data = encodeDataCodewords(payload, spec.dataCodewords);
  const ec = rsRemainder(data, spec.ecCodewords);
  const stream = new Uint8Array(data.length + ec.length);
  stream.set(data, 0);
  stream.set(ec, data.length);

  const { size } = spec;
  const grid = new Uint8Array(size * size);
  const reserved = new Uint8Array(size * size);

  drawFinder(grid, reserved, size, 0, 0);
  drawFinder(grid, reserved, size, 0, size - 7);
  drawFinder(grid, reserved, size, size - 7, 0);
  drawAlignment(grid, reserved, size, spec.alignCenter);

  for (let i = 8; i < size - 8; i += 1) {
    setModule(grid, reserved, size, 6, i, i % 2 === 0);
    setModule(grid, reserved, size, i, 6, i % 2 === 0);
  }
  setModule(grid, reserved, size, size - 8, 8, true);
  drawFormatInfo(grid, reserved, size);

  let bitIndex = 0;
  const totalBits = stream.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let offset = 0; offset < 2; offset += 1) {
        const col = right - offset;
        const idx = row * size + col;
        if (reserved[idx] === 1) continue;
        let bit = 0;
        if (bitIndex < totalBits) {
          const cw = stream[bitIndex >> 3] ?? 0;
          bit = (cw >> (7 - (bitIndex & 7))) & 1;
          bitIndex += 1;
        }
        grid[idx] = (row + col) % 2 === 0 ? bit ^ 1 : bit;
      }
    }
    upward = !upward;
  }

  return { version: spec.version, size, modules: Array.from(grid, (v) => v === 1) };
}

/** Reads module darkness at `(row, col)`. Returns false if out of bounds. */
export function qrModule(matrix: QrMatrix, row: number, col: number): boolean {
  if (row < 0 || row >= matrix.size || col < 0 || col >= matrix.size) return false;
  return matrix.modules[row * matrix.size + col] === true;
}
