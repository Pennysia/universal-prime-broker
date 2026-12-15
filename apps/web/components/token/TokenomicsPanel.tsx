"use client";

import { DASH } from "@upb/core/format";
import { cx } from "../../lib/ui/cx";
import { accountUrl, shortAddress } from "../../lib/ui/links";
import { ExternalLink } from "../ui/ExternalLink";
import {
  type SupplyAllocationSegment,
  type TokenFundamentalsWire,
  useTokenFundamentals,
} from "./fundamentals-client";
import { formatSupply } from "./profile-types";
import styles from "./TokenFundamentals.module.css";

export interface TokenomicsPanelProps {
  readonly tokenKey: string;
  readonly symbol: string;
  readonly name: string;
  readonly initialFundamentals?: TokenFundamentalsWire | null;
}

const DONUT_R = 72;
const DONUT_C = 2 * Math.PI * DONUT_R;

const SEG_CLASS: Readonly<Record<SupplyAllocationSegment["id"], string>> = {
  circulating: "segCirculating",
  locked: "segLocked",
  unissued: "segUnissued",
};

const DOT_CLASS: Readonly<Record<SupplyAllocationSegment["id"], string>> = {
  circulating: "dotCirculating",
  locked: "dotLocked",
  unissued: "dotUnissued",
};

/**
 * Tokenomics tab on `/t/[symbol]`: live supply breakdown donut (Circulating / Locked / Unissued),
 * 4-stat supply strip, and labeled non-circulating treasury/vesting wallets via CoinGecko Analyst Pro.
 */
export function TokenomicsPanel({
  tokenKey,
  symbol,
  name,
  initialFundamentals,
}: TokenomicsPanelProps) {
  const { data, loading } = useTokenFundamentals(tokenKey, initialFundamentals);
  const tok = data?.tokenomics ?? null;

  if (loading && tok === null) {
    return (
      <div className={styles["stack"]} aria-busy="true">
        <p className={styles["empty"]}>Loading {symbol} tokenomics &amp; supply breakdown…</p>
      </div>
    );
  }

  if (tok === null || tok.source === null) {
    return (
      <div className={styles["stack"]}>
        <p className={styles["empty"]}>
          No supply breakdown is currently published for {name} ({symbol}).
        </p>
      </div>
    );
  }

  const circSeg = tok.segments.find((s) => s.id === "circulating") ?? null;
  let offset = 0;
  const arcs = tok.segments.map((seg) => {
    const length = (Math.max(0, Math.min(100, seg.pct)) / 100) * DONUT_C;
    const dashOffset = DONUT_C * 0.25 - offset;
    offset += length;
    return { seg, length, dashOffset };
  });

  return (
    <div className={styles["stack"]}>
      <section className={styles["card"]} aria-labelledby="tok-alloc-heading">
        <div className={styles["cardHead"]}>
          <div className={styles["titleGroup"]}>
            <h3 id="tok-alloc-heading" className={styles["title"]}>
              {symbol} supply distribution
            </h3>
            <span className={styles["pill"]}>CoinGecko API</span>
          </div>
          {tok.lastUpdated !== null ? (
            <span className={styles["note"]}>Updated {tok.lastUpdated.slice(0, 10)}</span>
          ) : null}
        </div>

        {arcs.length > 0 ? (
          <div className={styles["donutLayout"]}>
            <div className={styles["donutWrap"]}>
              <svg
                className={styles["donutSvg"]}
                viewBox="0 0 184 184"
                role="img"
                aria-label={`${symbol} supply breakdown`}
              >
                <circle cx={92} cy={92} r={DONUT_R} className={styles["donutTrack"]} />
                {arcs.map(({ seg, length, dashOffset }) => (
                  <circle
                    key={seg.id}
                    cx={92}
                    cy={92}
                    r={DONUT_R}
                    className={styles[SEG_CLASS[seg.id]]}
                    strokeDasharray={`${length.toFixed(2)} ${(DONUT_C - length).toFixed(2)}`}
                    strokeDashoffset={dashOffset.toFixed(2)}
                  />
                ))}
              </svg>
              <div className={styles["donutCenter"]}>
                <span className={styles["donutPct"]}>
                  {circSeg !== null ? `${circSeg.pct.toFixed(1)}%` : DASH}
                </span>
                <span className={styles["donutLabel"]}>Circulating</span>
              </div>
            </div>

            <ul className={styles["legendList"]}>
              {tok.segments.map((seg) => (
                <li key={seg.id} className={styles["legendRow"]}>
                  <span className={styles["legendLeft"]}>
                    <span className={cx(styles["dot"], styles[DOT_CLASS[seg.id]])} />
                    <span>{seg.label}</span>
                  </span>
                  <span className={styles["legendRight"]}>
                    <span className={styles["legendAmt"]}>{formatSupply(seg.amount)}</span>
                    <span className={styles["legendPct"]}>{seg.pct.toFixed(2)}%</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className={styles["sub"]}>
            Circulating and cap ratios are not published for {symbol}.
          </p>
        )}

        <dl className={styles["statGrid"]} aria-label={`${symbol} supply metrics`}>
          <div className={styles["statItem"]}>
            <dt>Circulating supply</dt>
            <dd>{formatSupply(tok.circulatingSupply)}</dd>
          </div>
          <div className={styles["statItem"]}>
            <dt>Total supply</dt>
            <dd>{formatSupply(tok.totalSupply)}</dd>
          </div>
          <div className={styles["statItem"]}>
            <dt>Max supply</dt>
            <dd>{formatSupply(tok.maxSupply)}</dd>
          </div>
          <div className={styles["statItem"]}>
            <dt>Outstanding supply</dt>
            <dd>{formatSupply(tok.outstandingSupply)}</dd>
          </div>
        </dl>
      </section>

      {tok.wallets.length > 0 ? (
        <section className={styles["card"]} aria-labelledby="tok-wallets-heading">
          <div className={styles["cardHead"]}>
            <h3 id="tok-wallets-heading" className={styles["title"]}>
              Non-circulating wallets
            </h3>
            <span className={styles["pill"]}>{tok.wallets.length} tracked</span>
          </div>
          <div className={styles["tableWrap"]}>
            <table className={styles["table"]}>
              <thead>
                <tr>
                  <th scope="col">Label</th>
                  <th scope="col">Address</th>
                  <th scope="col" className={styles["num"]}>
                    Balance
                  </th>
                  <th scope="col" className={styles["num"]}>
                    Share
                  </th>
                </tr>
              </thead>
              <tbody>
                {tok.wallets.map((w) => (
                  <tr key={`${w.address}-${w.label}`}>
                    <td>{w.label}</td>
                    <td className={styles["mono"]}>
                      {w.blockchain === null || w.blockchain.toLowerCase() === "solana" ? (
                        <ExternalLink href={accountUrl(w.address)}>
                          {shortAddress(w.address)} ↗
                        </ExternalLink>
                      ) : (
                        shortAddress(w.address)
                      )}
                    </td>
                    <td className={styles["num"]}>{formatSupply(w.balance)}</td>
                    <td className={styles["num"]}>
                      {w.pctOfTotal !== null ? `${w.pctOfTotal.toFixed(2)}%` : DASH}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <p className={styles["note"]}>
        Supply breakdown powered by CoinGecko API. Missing supply figures are displayed as {DASH}{" "}
        and never synthesized.
      </p>
    </div>
  );
}
