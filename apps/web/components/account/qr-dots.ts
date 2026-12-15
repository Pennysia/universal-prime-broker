/**
 * QR dot-matrix layout matching the original Pennysia design: round circle per dark module,
 * three rounded-square finder patterns, and a cleared odd-sized center patch for the Solana mark.
 * Requires Error Correction Level H (30% recovery) so the cleared logo patch remains scannable.
 */
import { encodeQrMatrixH, qrModule } from "./qr-matrix";

export interface QrDotsLayout {
  readonly size: number;
  /** Dot centers `(x + 0.5, y + 0.5)` excluding finder patterns and the center logo patch. */
  readonly dots: readonly (readonly [number, number])[];
  /** Top-left coordinates of the three 7x7 finder patterns. */
  readonly finders: readonly (readonly [number, number])[];
  readonly logo: { readonly at: number; readonly span: number };
}

const FINDER = 7;

export function qrDots(
  size: number,
  dark: (x: number, y: number) => boolean,
  logoShare = 0.24,
): QrDotsLayout {
  const finders: [number, number][] = [
    [0, 0],
    [size - FINDER, 0],
    [0, size - FINDER],
  ];
  const inFinder = (x: number, y: number) =>
    finders.some(([fx, fy]) => x >= fx && x < fx + FINDER && y >= fy && y < fy + FINDER);
  let span = Math.round(size * logoShare);
  if (span % 2 === 0) span += 1;
  const at = (size - span) / 2;
  const inLogo = (x: number, y: number) => x >= at && x < at + span && y >= at && y < at + span;
  const dots: [number, number][] = [];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (dark(x, y) && !inFinder(x, y) && !inLogo(x, y)) dots.push([x + 0.5, y + 0.5]);
    }
  }
  return { size, dots, finders, logo: { at, span } };
}

/** Encodes a Solana address (1..58 UTF-8 bytes) into a Level-H dotted QR layout, or null. */
export function buildSolanaQrDots(address: string): QrDotsLayout | null {
  try {
    const matrix = encodeQrMatrixH(address);
    return qrDots(matrix.size, (x, y) => qrModule(matrix, y, x));
  } catch {
    return null;
  }
}
