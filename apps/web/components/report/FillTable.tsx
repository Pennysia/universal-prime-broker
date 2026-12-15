import type { FillRow } from "@upb/core/model/report";
import Link from "next/link";
import {
  classLabel,
  legLabel,
  unpricedLabel,
  unpricedTitle,
  vsMarketWhy,
} from "../../lib/report/reasons";
import { utcTime } from "../../lib/ui/source-note";
import { Amount } from "../ui/Amount";
import { Badge } from "../ui/Badge";
import { Bps } from "../ui/Bps";
import { type Column, Table } from "../ui/Table";
import { Unknown } from "../ui/Unknown";
import styles from "./FillTable.module.css";
import { depthTargetForFill, formatPoolSharePct, isOversizedPoolShare } from "./pool-share";

function Status({ row }: { row: FillRow }) {
  if (row.unpricedReason !== null) {
    return (
      <Badge tone="warn" title={unpricedTitle(row.unpricedReason)}>
        {unpricedLabel(row.unpricedReason)}
      </Badge>
    );
  }
  const cls = row.cost.class;
  if (cls === null) return <Badge title="No band for this reference">Unbanded</Badge>;
  const tone = cls === "cost" ? "negative" : cls === "improvement" ? "positive" : "neutral";
  return <Badge tone={tone}>{classLabel(cls)}</Badge>;
}

function PoolShareCell({ row }: { row: FillRow }) {
  const formatted = formatPoolSharePct(row.poolVolumeSharePct);
  if (formatted === null) {
    return <Unknown why="No pool candle volume available" />;
  }
  const oversized = isOversizedPoolShare(row.poolVolumeSharePct);
  const depth = oversized ? depthTargetForFill(row) : null;
  return (
    <span className={styles["shareCell"]}>
      <data value={String(row.poolVolumeSharePct)}>{formatted}</data>
      {oversized ? (
        depth !== null ? (
          <Link
            href={depth.href}
            className={styles["depthLink"]}
            title={`Oversized fill (>= 10% of pool candle volume) — inspect ${depth.symbol} depth ladder`}
          >
            Depth →
          </Link>
        ) : (
          <Badge tone="warn" title="Oversized fill (>= 10% of pool candle volume)">
            Large
          </Badge>
        )
      ) : null}
    </span>
  );
}

function columns(onOpen: (signature: string) => void): Column<FillRow>[] {
  return [
    {
      id: "via",
      header: "Via",
      cell: (row) =>
        row.via === "upb" ? <Badge tone="accent">UPB</Badge> : <Badge>External</Badge>,
    },
    {
      id: "pair",
      header: "Pair",
      cell: (row) => (
        <button type="button" className={styles["open"]} onClick={() => onOpen(row.signature)}>
          {legLabel(row.sell)} → {legLabel(row.buy)}
        </button>
      ),
    },
    {
      id: "time",
      header: "Time",
      cell: (row) => (
        <time dateTime={new Date(row.blockTime).toISOString()}>{utcTime(row.blockTime)}</time>
      ),
    },
    {
      id: "landed",
      header: "Landed",
      numeric: true,
      cell: (row) => (
        <Amount
          raw={row.stages.landed}
          decimals={row.buy.decimals}
          symbol={legLabel(row.buy)}
          why="Not landed"
        />
      ),
    },
    {
      id: "vs",
      header: "vs market",
      numeric: true,
      cell: (row) => <Bps value={row.cost.vsMarketCentiBps} why={vsMarketWhy(row)} />,
    },
    {
      id: "band",
      header: "Band",
      numeric: true,
      cell: (row) => (
        <Bps value={row.reference?.bandCentiBps ?? null} band why={vsMarketWhy(row)} />
      ),
    },
    {
      id: "poolShare",
      header: "Pool share",
      numeric: true,
      cell: (row) => <PoolShareCell row={row} />,
    },
    { id: "class", header: "Class", cell: (row) => <Status row={row} /> },
  ];
}

export interface FillTableProps {
  rows: readonly FillRow[];
  /** The signature of the row open in the drawer. */
  selected: string | null;
  onOpen: (signature: string) => void;
}

/** Every swap, priced or not; an unpriced row stays visible with its reason. */
export function FillTable({ rows, selected, onOpen }: FillTableProps) {
  return (
    <Table
      label="Fills"
      columns={columns(onOpen)}
      rows={rows}
      rowKey={(row) => row.signature}
      rowTone={(row) =>
        row.signature === selected ? "selected" : row.unpricedReason !== null ? "muted" : null
      }
    />
  );
}
