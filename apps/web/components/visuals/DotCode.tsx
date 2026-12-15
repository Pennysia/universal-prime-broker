/**
 * Architectural dot-matrix status numeral (404 / 500) sharing Pennysia's signature circular
 * dot-grid visual language (DotSpark + dotted Solana QR). Pure SVG paths, zero inline styles.
 */

const PITCH = 9;
const PAD_X = 7;
const PAD_Y = 4;
const GLYPH_W = 10;
const GLYPH_H = 13;
const KERN = 3;

const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  "0": [
    "..######..",
    ".########.",
    "###....###",
    "##......##",
    "##......##",
    "##......##",
    "##......##",
    "##......##",
    "##......##",
    "##......##",
    "###....###",
    ".########.",
    "..######..",
  ],
  "4": [
    "......##..",
    ".....###..",
    "....####..",
    "...##.##..",
    "..##..##..",
    ".##...##..",
    "##....##..",
    "##....##..",
    "##########",
    "##########",
    "......##..",
    "......##..",
    "......##..",
  ],
  "5": [
    "#########.",
    "#########.",
    "##........",
    "##........",
    "##........",
    "########..",
    "#########.",
    ".......###",
    "........##",
    "##......##",
    "###....###",
    ".########.",
    "..######..",
  ],
};

interface DotLayer {
  readonly d: string;
  readonly width: number;
  readonly opacity: number;
}

const AMBIENT_BANDS: readonly {
  readonly min: number;
  readonly width: number;
  readonly opacity: number;
}[] = [
  { min: 0.72, width: 2.3, opacity: 0.18 },
  { min: 0.44, width: 2.1, opacity: 0.12 },
  { min: 0.2, width: 1.9, opacity: 0.07 },
  { min: 0.04, width: 1.7, opacity: 0.035 },
];

const ACTIVE_BANDS: readonly { readonly maxRow: number; readonly opacity: number }[] = [
  { maxRow: 2, opacity: 0.98 },
  { maxRow: 5, opacity: 0.92 },
  { maxRow: 9, opacity: 0.85 },
  { maxRow: 12, opacity: 0.78 },
];

function buildDotMatrix(code: string): {
  readonly width: number;
  readonly height: number;
  readonly ambient: readonly DotLayer[];
  readonly halo: string;
  readonly active: readonly DotLayer[];
} {
  const chars = [...code];
  const innerCols = chars.length * GLYPH_W + Math.max(0, chars.length - 1) * KERN;
  const cols = innerCols + PAD_X * 2;
  const rows = GLYPH_H + PAD_Y * 2;

  const lit = new Map<string, number>();
  chars.forEach((ch, idx) => {
    const bitmap = GLYPHS[ch];
    if (!bitmap) return;
    const x0 = PAD_X + idx * (GLYPH_W + KERN);
    for (let gr = 0; gr < bitmap.length; gr++) {
      const line = bitmap[gr] ?? "";
      for (let gc = 0; gc < line.length; gc++) {
        if (line[gc] === "#") {
          lit.set(`${x0 + gc},${PAD_Y + gr}`, gr);
        }
      }
    }
  });

  const ambientBuf = AMBIENT_BANDS.map(() => "");
  const activeBuf = ACTIVE_BANDS.map(() => "");
  let halo = "";

  const midX = (cols - 1) / 2;
  const midY = (rows - 1) / 2;
  const rx = cols * 0.5;
  const ry = rows * 0.52;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = c * PITCH + PITCH / 2;
      const cy = r * PITCH + PITCH / 2;
      const cmd = `M${cx} ${cy}h0`;
      const glyphRow = lit.get(`${c},${r}`);

      if (glyphRow !== undefined) {
        halo += cmd;
        const band = ACTIVE_BANDS.findIndex((b) => glyphRow <= b.maxRow);
        const slot = band === -1 ? ACTIVE_BANDS.length - 1 : band;
        activeBuf[slot] = `${activeBuf[slot] ?? ""}${cmd}`;
        continue;
      }

      const dist = Math.hypot((c - midX) / rx, (r - midY) / ry);
      if (dist >= 0.98) continue;
      const falloff = Math.cos(dist * Math.PI * 0.5);
      const strength = falloff * falloff;
      const band = AMBIENT_BANDS.findIndex((b) => strength >= b.min);
      if (band !== -1) {
        ambientBuf[band] = `${ambientBuf[band] ?? ""}${cmd}`;
      }
    }
  }

  return {
    width: cols * PITCH,
    height: rows * PITCH,
    ambient: AMBIENT_BANDS.map((b, i) => ({
      d: ambientBuf[i] ?? "",
      width: b.width,
      opacity: b.opacity,
    })).filter((l) => l.d.length > 0),
    halo,
    active: ACTIVE_BANDS.map((b, i) => ({
      d: activeBuf[i] ?? "",
      width: 5.2,
      opacity: b.opacity,
    })).filter((l) => l.d.length > 0),
  };
}

export interface DotCodeProps {
  readonly code: "404" | "500";
  readonly className?: string | undefined;
}

/** Tactile dot-matrix status numeral rendered as crisp round-cap SVG paths. */
export function DotCode({ code, className }: DotCodeProps) {
  const { width, height, ambient, halo, active } = buildDotMatrix(code);

  return (
    <svg
      className={className}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={code}
      fill="none"
    >
      {ambient.map((layer) => (
        <path
          key={`a-${layer.opacity}`}
          d={layer.d}
          stroke="currentColor"
          strokeWidth={layer.width}
          strokeOpacity={layer.opacity}
          strokeLinecap="round"
        />
      ))}
      {halo ? (
        <path
          d={halo}
          stroke="currentColor"
          strokeWidth={8.4}
          strokeOpacity={0.055}
          strokeLinecap="round"
        />
      ) : null}
      {active.map((layer) => (
        <path
          key={`g-${layer.opacity}`}
          d={layer.d}
          stroke="currentColor"
          strokeWidth={layer.width}
          strokeOpacity={layer.opacity}
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}
