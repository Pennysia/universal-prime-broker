import type { AttributionLine } from "@upb/core/contract/meta";
import { formatPrice } from "@upb/core/format";
import type { Price } from "@upb/core/model/amount";
import type { Observed } from "@upb/core/model/observed";
import type { QuoteBook } from "@upb/core/model/offer";
import { mintUnit, type TokenLookup } from "../../lib/trade/offers";
import { ageAtQuote, referenceSources, tradeAttribution } from "../../lib/trade/reference";
import { sourceLine, sourceName } from "../../lib/ui/source-note";
import { Age } from "../ui/Age";
import { Amount } from "../ui/Amount";
import { ExternalLink } from "../ui/ExternalLink";
import { Unknown } from "../ui/Unknown";
import styles from "./ReferenceLine.module.css";

export interface ReferenceLineProps {
  book: QuoteBook;
  tokens: TokenLookup;
  /** Meta's attribution lines; null before meta answers. */
  attribution: readonly AttributionLine[] | null;
}

function Leg({
  symbol,
  price,
  createdAt,
}: {
  symbol: string;
  price: Observed<Price> | null;
  createdAt: number;
}) {
  return (
    <span className={styles["item"]}>
      <span className={styles["label"]}>{symbol}</span>
      {price === null ? (
        <Unknown why="No CoinGecko price for this token" />
      ) : (
        <>
          <data
            className={styles["figure"]}
            value={price.value.value.toString()}
            title={sourceLine(price.source)}
          >
            {formatPrice(price.value)}
          </data>
          <span className={styles["source"]}>
            {sourceName(price.source.id)} ·{" "}
            <Age
              ms={ageAtQuote(price, createdAt)}
              why="The source gives no time"
              title="Age at quote"
            />
          </span>
        </>
      )}
    </span>
  );
}

/** Market out at CoinGecko's prices, each leg with its source and age, and the attribution. */
export function ReferenceLine({ book, tokens, attribution }: ReferenceLineProps) {
  const { reference, request, createdAt } = book;
  const sell = mintUnit(request.sell, tokens);
  const buy = mintUnit(request.buy, tokens);
  const lines = tradeAttribution(attribution, referenceSources(reference));
  return (
    <div className={styles["line"]}>
      <span className={styles["item"]}>
        <span className={styles["label"]}>Market</span>
        <Amount
          raw={reference.marketOut}
          decimals={buy.decimals}
          symbol={buy.symbol}
          why="No market price for this pair"
        />
      </span>
      <Leg symbol={sell.symbol ?? "Sell"} price={reference.sell} createdAt={createdAt} />
      <Leg symbol={buy.symbol ?? "Buy"} price={reference.buy} createdAt={createdAt} />
      {lines.length > 0 ? (
        <span className={styles["attribution"]}>
          {lines.map((line) => (
            <ExternalLink key={`${line.text} ${line.href}`} href={line.href}>
              {line.text}
            </ExternalLink>
          ))}
        </span>
      ) : null}
    </div>
  );
}
