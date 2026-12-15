import { formatPrice } from "@upb/core/format";
import type { FillRow } from "@upb/core/model/report";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  feeDecimals,
  feeLabel,
  feeNote,
  feeSymbol,
  keyedFees,
  ladder,
} from "../../lib/report/ladder";
import { legLabel, unpricedLabel, unpricedTitle } from "../../lib/report/reasons";
import { isDerivedUsd, usdPriceAgeMs } from "../../lib/report/usd-price";
import { poolUrl, shortAddress, txUrl } from "../../lib/ui/links";
import { methodLabel, sourceLine, sourceNoteText, utcTime } from "../../lib/ui/source-note";
import { Age } from "../ui/Age";
import { Amount } from "../ui/Amount";
import { Badge } from "../ui/Badge";
import { Bps } from "../ui/Bps";
import { ExternalLink } from "../ui/ExternalLink";
import { SourceNote } from "../ui/SourceNote";
import { Unknown } from "../ui/Unknown";
import { Usd } from "../ui/Usd";
import styles from "./FillDrawer.module.css";
import { depthTargetForFill, formatPoolSharePct, isOversizedPoolShare } from "./pool-share";

function Item({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className={styles["pair"]}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Trade notional as % of matched pool OHLCV candle volume; links to `/t/[symbol]` if >= 10%. */
function PoolShareItem({ row }: { row: FillRow }) {
  const formatted = formatPoolSharePct(row.poolVolumeSharePct);
  if (formatted === null) {
    return (
      <Item label="Pool share">
        <Unknown why="No pool candle volume available" />
      </Item>
    );
  }
  const oversized = isOversizedPoolShare(row.poolVolumeSharePct);
  const depth = oversized ? depthTargetForFill(row) : null;
  return (
    <Item label="Pool share">
      <span className={styles["share"]}>
        <data value={String(row.poolVolumeSharePct)}>{formatted}</data>
        {oversized ? (
          <Badge tone="warn" title="Trade exceeded 10% of the pool's matched candle volume">
            Oversized
          </Badge>
        ) : null}
        {depth !== null ? (
          <Link href={depth.href} className={styles["depthLink"]}>
            {depth.symbol} depth ladder →
          </Link>
        ) : null}
      </span>
    </Item>
  );
}

/** The dollar price every USD figure of the row rests on: value, source and age. */
function UsdPrice({ row }: { row: FillRow }) {
  const usd = row.reference?.buyUsd ?? null;
  if (usd === null) {
    return (
      <Item label="USD price">
        <Unknown why="No dollar price for the bought token" />
      </Item>
    );
  }
  const derived = isDerivedUsd(usd.source);
  return (
    <>
      <Item label="USD price">
        <span className={styles["usd"]}>
          {derived ? (
            <Badge tone="warn" title="Sold token's USD price divided by the reference price">
              Derived
            </Badge>
          ) : null}
          <span title={sourceNoteText(usd.source)}>
            {formatPrice(usd.value)} per {legLabel(row.buy)}
          </span>
        </span>
      </Item>
      <Item label="USD source">{sourceLine(usd.source)}</Item>
      <Item label="USD age">
        <Age
          ms={usdPriceAgeMs(row)}
          bound="upper"
          why="No time for the dollar price"
          title="Fill time minus the start of the oldest candle used"
        />
      </Item>
    </>
  );
}

function Reference({ row }: { row: FillRow }) {
  const ref = row.reference;
  if (ref === null) {
    const reason = row.unpricedReason;
    return (
      <p className={styles["muted"]} title={reason === null ? undefined : unpricedTitle(reason)}>
        {reason === null ? "No reference" : unpricedLabel(reason)}
      </p>
    );
  }
  const pools = ref.evidence.pools;
  const first = pools[0] ?? null;
  const reason = row.unpricedReason;
  const why = reason === null ? "No reference" : unpricedTitle(reason);
  return (
    <>
      <dl className={styles["list"]}>
        {reason === null ? null : (
          <Item label="Status">
            <Badge tone="warn" title={unpricedTitle(reason)}>
              {unpricedLabel(reason)}
            </Badge>
          </Item>
        )}
        <Item label="Method">{methodLabel(ref.evidence.method)}</Item>
        <Item label={pools.length > 1 ? "Pools" : "Pool"}>
          <span className={styles["pools"]}>
            {pools.map((p) => (
              <ExternalLink key={p} href={poolUrl(p)}>
                {shortAddress(p)}
              </ExternalLink>
            ))}
          </span>
        </Item>
        <Item label="Age">
          <Age
            ms={ref.ageUpperS * 1000}
            bound="upper"
            why="No candle time"
            title="Fill time minus the start of the last candle used"
          />
        </Item>
        <Item label="Band">
          <Bps value={ref.bandCentiBps} band why={unpricedTitle("thin_pool")} />
        </Item>
        <Item label="vs market">
          <Bps
            value={row.cost.vsMarketCentiBps}
            why={why}
            title={sourceNoteText(ref.price.source, ref.evidence)}
          />
        </Item>
        <Item label="Cost">
          <Usd
            value={row.cost.costUsd}
            why={reason === null ? "No dollar price for the bought token" : why}
          />
        </Item>
        <PoolShareItem row={row} />
        <UsdPrice row={row} />
      </dl>
      <SourceNote source={ref.price.source} evidence={ref.evidence} />
      {row.flags.includes("own_trade_in_window") ? (
        <Badge tone="warn" title="An earlier swap of this wallet is inside the reference window">
          Own trade nearby
        </Badge>
      ) : null}
      {first === null ? null : (
        <p className={styles["attribution"]}>
          <ExternalLink href={poolUrl(first)}>Source: GeckoTerminal</ExternalLink>
        </p>
      )}
    </>
  );
}

export interface FillDrawerProps {
  row: FillRow;
  onClose: () => void;
}

/** One fill: the gross ladder, fees apart, net, and the reference with its sources. */
export function FillDrawer({ row, onClose }: FillDrawerProps) {
  const buy = legLabel(row.buy);
  return (
    <>
      <button
        type="button"
        className={styles["backdrop"]}
        aria-label="Close fill details"
        tabIndex={-1}
        onClick={onClose}
      />
      <div className={styles["drawer"]} role="dialog" aria-modal="true" aria-label="Fill">
        <header className={styles["head"]}>
          <h2>
            {legLabel(row.sell)} → {buy}
          </h2>
          {row.via === "upb" ? <Badge tone="accent">UPB</Badge> : <Badge>External</Badge>}
          <button type="button" className={styles["close"]} onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        <p className={styles["muted"]}>
          <time dateTime={new Date(row.blockTime).toISOString()}>{utcTime(row.blockTime)}</time> ·{" "}
          {row.venue.label} · <ExternalLink href={txUrl(row.signature)}>Transaction</ExternalLink>
        </p>

        <h3>Gross</h3>
        <dl className={styles["list"]}>
          <Item label="Sold">
            <Amount
              raw={row.sell.raw}
              decimals={row.sell.decimals}
              symbol={legLabel(row.sell)}
              why=""
            />
          </Item>
          {ladder(row).map((step) => (
            <Item key={step.id} label={step.label}>
              <Amount
                raw={step.raw}
                decimals={row.buy.decimals}
                symbol={buy}
                why={step.why}
                exact
              />
            </Item>
          ))}
        </dl>

        <h3>Fees</h3>
        <dl className={styles["list"]}>
          {keyedFees(row.fees).map(({ key, fee }) => {
            const note = feeNote(fee);
            return (
              <Item
                key={key}
                label={
                  <>
                    {feeLabel(fee.kind)}
                    {note === null ? null : <span className={styles["note"]}> {note}</span>}
                  </>
                }
              >
                <Amount
                  raw={fee.amount.raw}
                  decimals={feeDecimals(fee, row)}
                  symbol={feeSymbol(fee, row)}
                  why="Unknown decimals for this mint"
                  exact
                />
              </Item>
            );
          })}
          <Item label="Fees in USD">
            <Usd value={row.cost.feesUsd} why="A fee could not be valued in dollars" />
          </Item>
          <Item label="Net">
            <Amount
              raw={row.landedNet}
              decimals={row.buy.decimals}
              symbol={buy}
              why="A fee could not be converted"
              exact
            />
          </Item>
        </dl>

        <h3>Reference</h3>
        <Reference row={row} />
      </div>
    </>
  );
}
