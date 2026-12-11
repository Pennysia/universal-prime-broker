"use client";

import Link from "next/link";
import { type EnrichedToken, formatCompact, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { DotSpark } from "../visuals/DotSpark";
import { WalletButton } from "../wallet/WalletButton";
import styles from "./pages.module.css";
import type { PortfolioSummary } from "./portfolio-math";
import { StarButton } from "./TokenCard";

export interface HoldingsPanelProps {
  readonly connected: boolean;
  readonly summary: PortfolioSummary | null;
  readonly loadError: boolean;
  readonly watchlistCount: number;
}

export function HoldingsPanel({
  connected,
  summary,
  loadError,
  watchlistCount,
}: HoldingsPanelProps) {
  return (
    <section
      id="portfolio-panel-holdings"
      role="tabpanel"
      aria-labelledby="portfolio-tab-holdings"
      className={styles["page"]}
    >
      {!connected ? (
        <div className={styles["emptyPanel"]}>
          <h2 className={styles["emptyTitle"]}>Connect a wallet to view your holdings</h2>
          <p className={styles["emptyBody"]}>
            Pennysia reads native SOL and reviewed SPL token balances directly from Solana RPC with
            zero custody. Nothing is signed and nothing leaves your wallet.
          </p>
          <WalletButton />
        </div>
      ) : (
        <>
          <dl className={styles["stats"]}>
            <div className={styles["stat"]}>
              <dt>Total reviewed value</dt>
              <dd className={styles["statValue"]}>
                {summary === null ? "—" : formatUsd(summary.totalReviewedUsd)}
              </dd>
              <dd className={styles["statNote"]}>SOL + reviewed SPL tokens with live prices</dd>
            </div>
            <div className={styles["stat"]}>
              <dt>SOL balance</dt>
              <dd className={styles["statValue"]}>
                {summary === null ? "—" : summary.solBalanceText}
              </dd>
              <dd className={styles["statNote"]}>Native + wrapped SOL</dd>
            </div>
            <div className={styles["stat"]}>
              <dt>Held tokens</dt>
              <dd className={styles["statValue"]}>
                {summary === null ? "—" : String(summary.holdings.length)}
              </dd>
              <dd className={styles["statNote"]}>Non-zero reviewed balances</dd>
            </div>
            <div className={styles["stat"]}>
              <dt>Watchlist</dt>
              <dd className={styles["statValue"]}>{watchlistCount}</dd>
              <dd className={styles["statNote"]}>Saved locally in this browser</dd>
            </div>
          </dl>

          {loadError && summary === null ? (
            <p className={styles["notice"]} role="alert">
              Could not load balances from Solana RPC right now. Your funds are unaffected.
            </p>
          ) : summary === null ? (
            <div className={styles["emptyPanel"]} role="status">
              <p className={styles["emptyBody"]}>Loading balances from Solana RPC…</p>
            </div>
          ) : summary.holdings.length === 0 ? (
            <div className={styles["emptyPanel"]}>
              <h2 className={styles["emptyTitle"]}>No reviewed tokens held</h2>
              <p className={styles["emptyBody"]}>
                This wallet currently holds zero balance across Pennysia&apos;s reviewed Solana
                tokens.
              </p>
              <Link href="/" className={styles["ghostLink"]}>
                Explore tokens →
              </Link>
            </div>
          ) : (
            <>
              <div className={styles["tableWrap"]}>
                <table className={styles["table"]}>
                  <thead>
                    <tr>
                      <th scope="col">Token</th>
                      <th scope="col" className={styles["num"]}>
                        Balance
                      </th>
                      <th scope="col" className={styles["num"]}>
                        USD Price
                      </th>
                      <th scope="col" className={styles["num"]}>
                        24h
                      </th>
                      <th scope="col" className={styles["num"]}>
                        Position Value
                      </th>
                      <th scope="col" className={styles["num"]}>
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.holdings.map((row) => (
                      <tr key={row.token.mint}>
                        <td>
                          <Link href={tokenPath(row.token.symbol)} className={styles["tokenCell"]}>
                            <span className={styles["logo28"]}>
                              <TokenLogo
                                url={row.token.logoUrl}
                                mint={row.token.mint}
                                symbol={row.token.symbol}
                                size={32}
                              />
                            </span>
                            <span className={styles["tokenCellText"]}>
                              <span className={styles["tokenName"]}>{row.token.name}</span>
                              <span className={styles["tokenSub"]}>{row.token.symbol}</span>
                            </span>
                          </Link>
                        </td>
                        <td className={styles["num"]}>{row.balanceText}</td>
                        <td className={styles["num"]}>{formatUsd(row.token.priceUsd)}</td>
                        <td className={styles["num"]}>
                          <ChangeBadge value={row.token.change24hPct} variant="arrow" />
                        </td>
                        <td className={styles["num"]}>{formatUsd(row.valueUsd)}</td>
                        <td className={styles["num"]}>
                          <Link href={tokenPath(row.token.symbol)} className={styles["actionLink"]}>
                            Swap →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {summary.unpricedCount > 0 ? (
                <p className={styles["footNote"]}>
                  {summary.unpricedCount}{" "}
                  {summary.unpricedCount === 1 ? "holding has" : "holdings have"} no live price
                  right now and {summary.unpricedCount === 1 ? "is" : "are"} excluded from the
                  total.
                </p>
              ) : null}
            </>
          )}
        </>
      )}
    </section>
  );
}

export function WatchlistTabPanel({
  savedTokens,
  onToggle,
}: {
  readonly savedTokens: readonly EnrichedToken[];
  readonly onToggle: (mint: string) => void;
}) {
  return (
    <section
      id="portfolio-panel-watchlist"
      role="tabpanel"
      aria-labelledby="portfolio-tab-watchlist"
      className={styles["page"]}
    >
      {savedTokens.length === 0 ? (
        <div className={styles["emptyPanel"]}>
          <h2 className={styles["emptyTitle"]}>Nothing on your watchlist yet</h2>
          <p className={styles["emptyBody"]}>
            Star any reviewed token on the Watchlist or Category pages to track its live price and
            24-hour trend here.
          </p>
          <div className={styles["quickRow"]}>
            <Link href="/bookmarks" className={styles["primaryLink"]}>
              Manage watchlist
            </Link>
            <Link href="/" className={styles["ghostLink"]}>
              Explore tokens
            </Link>
          </div>
        </div>
      ) : (
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th scope="col">Token</th>
                <th scope="col" className={styles["num"]}>
                  Price
                </th>
                <th scope="col" className={styles["num"]}>
                  24h
                </th>
                <th scope="col" className={styles["num"]}>
                  24h Volume
                </th>
                <th scope="col" className={styles["num"]}>
                  Trend
                </th>
                <th scope="col" className={styles["num"]}>
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {savedTokens.map((token) => (
                <tr key={token.mint}>
                  <td>
                    <Link href={tokenPath(token.symbol)} className={styles["tokenCell"]}>
                      <span className={styles["logo28"]}>
                        <TokenLogo
                          url={token.logoUrl}
                          mint={token.mint}
                          symbol={token.symbol}
                          size={32}
                        />
                      </span>
                      <span className={styles["tokenCellText"]}>
                        <span className={styles["tokenName"]}>{token.name}</span>
                        <span className={styles["tokenSub"]}>{token.symbol}</span>
                      </span>
                    </Link>
                  </td>
                  <td className={styles["num"]}>{formatUsd(token.priceUsd)}</td>
                  <td className={styles["num"]}>
                    <ChangeBadge value={token.change24hPct} variant="arrow" />
                  </td>
                  <td className={styles["num"]}>{formatCompact(token.volume24hUsd)}</td>
                  <td className={cx(styles["num"], styles["sparkCell"])}>
                    <DotSpark
                      values={token.sparkline24h ?? token.sparkline7d}
                      change={token.change24hPct}
                      size="mini"
                      label={`${token.symbol} 24h trend`}
                    />
                  </td>
                  <td className={styles["num"]}>
                    <div className={styles["headerActions"]}>
                      <Link href={tokenPath(token.symbol)} className={styles["actionLink"]}>
                        Trade →
                      </Link>
                      <StarButton
                        symbol={token.symbol}
                        saved
                        onToggle={() => onToggle(token.mint)}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
