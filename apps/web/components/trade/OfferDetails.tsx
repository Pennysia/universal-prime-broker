import type { Offer } from "@upb/core/model/offer";
import Link from "next/link";
import { providerPath } from "../../lib/providers/catalog";
import { feeLabel, feeNote, keyedFees } from "../../lib/report/ladder";
import { hopLabel, keyedHops, mintUnit, type TokenLookup } from "../../lib/trade/offers";
import { sourceName } from "../../lib/ui/source-note";
import { Amount } from "../ui/Amount";
import styles from "./OfferDetails.module.css";

export interface OfferDetailsProps {
  offer: Offer;
  tokens: TokenLookup;
}

/** An offer opened up: gross and the signed minimum, each fee line, and the route's hops. */
export function OfferDetails({ offer, tokens }: OfferDetailsProps) {
  const out = mintUnit(offer.out.mint, tokens);
  return (
    <div className={styles["grid"]}>
      <section>
        <h3 className={styles["title"]}>Output</h3>
        <ul className={styles["list"]}>
          <li className={styles["line"]}>
            <span>Gross</span>
            <Amount
              raw={offer.out.raw}
              decimals={out.decimals}
              symbol={out.symbol}
              why="Unknown token"
              exact
            />
          </li>
          <li className={styles["line"]}>
            <span title="Enforced on chain by a Lighthouse guard">Minimum</span>
            <Amount
              raw={offer.floor.raw}
              decimals={out.decimals}
              symbol={out.symbol}
              why="Unknown token"
              exact
            />
          </li>
          <li className={styles["line"]}>
            <span>Net</span>
            <Amount
              raw={offer.net.net}
              decimals={out.decimals}
              symbol={out.symbol}
              why={offer.net.fees === null ? "A fee could not be priced" : "Fees exceed the output"}
              exact
            />
          </li>
        </ul>
      </section>
      <section>
        <h3 className={styles["title"]}>Fees</h3>
        <ul className={styles["list"]}>
          <li className={styles["line"]}>
            <span>Pennysia fee</span>
            <span className={styles["note"]}>0%</span>
          </li>
          {keyedFees(offer.fees).map(({ key, fee }) => {
            const unit = mintUnit(fee.amount.mint, tokens);
            const note = feeNote(fee);
            return (
              <li key={key} className={styles["line"]}>
                <span>
                  {feeLabel(fee.kind)}
                  {note === null ? null : <span className={styles["note"]}> · {note}</span>}
                </span>
                <Amount
                  raw={fee.amount.raw}
                  decimals={unit.decimals}
                  symbol={unit.symbol}
                  why="Unknown token"
                />
              </li>
            );
          })}
        </ul>
      </section>
      <section>
        <h3 className={styles["title"]}>Route</h3>
        <ul className={styles["list"]}>
          {keyedHops(offer.route.hops).map(({ key, hop }) => (
            <li key={key} className={styles["line"]}>
              <span>{hopLabel(hop.venue, hop.shareBps)}</span>
              <span className={styles["note"]}>
                {mintUnit(hop.inMint, tokens).symbol ?? "?"} →{" "}
                {mintUnit(hop.outMint, tokens).symbol ?? "?"}
              </span>
            </li>
          ))}
          {offer.providerImpactPct === null ? null : (
            <li className={styles["line"]}>
              <span title="The provider's own figure; not used by us">Provider impact</span>
              <span>{offer.providerImpactPct.toFixed(2)} %</span>
            </li>
          )}
          <li className={styles["line"]}>
            <span>Provider</span>
            <Link href={providerPath(offer.provider)} className={styles["providerLink"]}>
              {sourceName(offer.provider)} profile ↗
            </Link>
          </li>
        </ul>
      </section>
    </div>
  );
}
