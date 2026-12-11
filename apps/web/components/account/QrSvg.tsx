import { cx } from "../../lib/ui/cx";
import styles from "./Account.module.css";
import { encodeQrMatrix, type QrMatrix } from "./qr-matrix";

const QUIET_ZONE = 4;

export interface QrSvgProps {
  readonly value: string;
  readonly label?: string;
  readonly className?: string;
}

function tryEncode(value: string): QrMatrix | null {
  try {
    return encodeQrMatrix(value);
  } catch {
    return null;
  }
}

/** Pure-SVG QR Code rendered strictly with `<rect>` elements and zero inline styles. */
export function QrSvg({ value, label, className }: QrSvgProps) {
  const matrix = tryEncode(value);
  if (matrix === null) {
    return <p className={styles["qrFallback"]}>Address cannot be encoded as a QR code.</p>;
  }

  const total = matrix.size + QUIET_ZONE * 2;
  const rects: { key: string; x: number; y: number }[] = [];
  for (let r = 0; r < matrix.size; r += 1) {
    for (let c = 0; c < matrix.size; c += 1) {
      if (matrix.modules[r * matrix.size + c] === true) {
        rects.push({ key: `${r}-${c}`, x: c + QUIET_ZONE, y: r + QUIET_ZONE });
      }
    }
  }

  return (
    <svg
      className={cx(styles["qrSvg"], className)}
      viewBox={`0 0 ${total} ${total}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label ?? "Solana wallet QR code"}
    >
      <rect x={0} y={0} width={total} height={total} className={styles["qrBg"]} />
      {rects.map((cell) => (
        <rect
          key={cell.key}
          x={cell.x}
          y={cell.y}
          width={1}
          height={1}
          className={styles["qrFg"]}
        />
      ))}
    </svg>
  );
}
