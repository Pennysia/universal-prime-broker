import type { Assumptions } from "@upb/core/contract/meta";
import {
  DUST_USD,
  IMPLAUSIBLE_BAND_FACTOR,
  IMPLAUSIBLE_FLOOR_CENTI_BPS,
  MAX_BAND_CENTI_BPS,
  MIN_REFERENCE_RESERVE_USD,
} from "@upb/core/report-math";
import type { ReactNode } from "react";
import { Age } from "../ui/Age";
import { Bps } from "../ui/Bps";
import { type Column, Table } from "../ui/Table";
import { Usd } from "../ui/Usd";

interface Row {
  id: string;
  what: string;
  how: ReactNode;
}

const columns: Column<Row>[] = [
  { id: "what", header: "Assumption", cell: (row) => row.what },
  { id: "how", header: "Treatment", cell: (row) => row.how },
];

const UNKNOWN = "Not loaded from the API";

/**
 * The modelling choices behind every number (design 3.6); floors and lag from meta, the
 * reference guards (decision 0006) from core's constants.
 */
export function assumptionRows(assumptions: Assumptions | null): Row[] {
  const floors = assumptions?.bandFloorCentiBps ?? null;
  return [
    { id: "hops", what: "Per-hop impact", how: "Not measured; a route is costed as a whole" },
    { id: "mev", what: "MEV", how: "Not attributed" },
    {
      id: "time",
      what: "Fill time",
      how: (
        <>
          Block time, 1 s resolution; candles used once final,{" "}
          <Age ms={assumptions?.indexLagMs ?? null} why={UNKNOWN} /> after close
        </>
      ),
    },
    { id: "fees", what: "Route and referral fees", how: "Inside the swap: part of execution cost" },
    {
      id: "floor",
      what: "Band floor",
      how: (
        <>
          Candles <Bps value={floors?.candles ?? null} why={UNKNOWN} />, prior trade{" "}
          <Bps value={floors?.priorTrade ?? null} why={UNKNOWN} />
        </>
      ),
    },
    {
      id: "usd",
      what: "Dollar value",
      how: "The bought token's USD candle; else the sold token's, divided by the reference",
    },
    {
      id: "guards",
      what: "Not scored",
      how: (
        <>
          Pool under <Usd value={MIN_REFERENCE_RESERVE_USD} why="" />, band over{" "}
          <Bps value={MAX_BAND_CENTI_BPS} why="" />, sale under <Usd value={DUST_USD} why="" />, or
          a gap over {IMPLAUSIBLE_BAND_FACTOR.toString()} × band (at least{" "}
          <Bps value={IMPLAUSIBLE_FLOOR_CENTI_BPS} why="" />)
        </>
      ),
    },
  ];
}

export function AssumptionsTable({ assumptions }: { assumptions: Assumptions | null }) {
  return (
    <Table
      label="Assumptions"
      columns={columns}
      rows={assumptionRows(assumptions)}
      rowKey={(row) => row.id}
    />
  );
}
