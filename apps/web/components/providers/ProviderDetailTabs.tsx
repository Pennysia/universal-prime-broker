"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { type KeyboardEvent, useMemo, useRef, useState } from "react";
import { type ProviderProfile, tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { DeliveryRecordCard } from "../account/DeliveryRecordCard";
import { TokenLogo } from "../ui/TokenLogo";
import styles from "./providers.module.css";

export type ProviderDetailTabId = "overview" | "tokens" | "delivery";

const DETAIL_TABS: readonly { readonly id: ProviderDetailTabId; readonly label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "tokens", label: "Supported tokens" },
  { id: "delivery", label: "Delivery record" },
];

/** Tabbed Overview / Supported tokens / Delivery record panels for `/providers/[id]`. */
export function ProviderDetailTabs({
  profile,
  initialTab = "overview",
}: {
  readonly profile: ProviderProfile;
  readonly initialTab?: ProviderDetailTabId;
}) {
  const [tab, setTab] = useState<ProviderDetailTabId>(initialTab);
  const [tokenQuery, setTokenQuery] = useState("");
  const tabRefs = useRef<Partial<Record<ProviderDetailTabId, HTMLButtonElement | null>>>({});

  const filteredTokens = useMemo(() => {
    const q = tokenQuery.trim().toLowerCase();
    if (q === "") return REVIEWED_TOKENS;
    return REVIEWED_TOKENS.filter(
      (t) => t.symbol.toLowerCase().includes(q) || t.name.toLowerCase().includes(q),
    );
  }, [tokenQuery]);

  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const idx = Math.max(
      0,
      DETAIL_TABS.findIndex((item) => item.id === tab),
    );
    const total = DETAIL_TABS.length;
    const next =
      event.key === "ArrowRight"
        ? DETAIL_TABS[(idx + 1) % total]?.id
        : event.key === "ArrowLeft"
          ? DETAIL_TABS[(idx - 1 + total) % total]?.id
          : event.key === "Home"
            ? DETAIL_TABS[0]?.id
            : event.key === "End"
              ? DETAIL_TABS[total - 1]?.id
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className={styles["detailTabsWrap"]}>
      <div
        className={styles["detailTablist"]}
        role="tablist"
        aria-label={`${profile.name} details`}
        onKeyDown={onTabKeyDown}
      >
        {DETAIL_TABS.map(({ id, label }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              ref={(el) => {
                tabRefs.current[id] = el;
              }}
              id={`prov-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`prov-panel-${id}`}
              tabIndex={active ? 0 : -1}
              className={cx(styles["detailTab"], active && styles["detailTabOn"])}
              onClick={() => setTab(id)}
            >
              <span>{label}</span>
              {id === "tokens" ? (
                <span className={styles["detailTabCount"]}>{REVIEWED_TOKENS.length}</span>
              ) : null}
            </button>
          );
        })}
      </div>

      <section
        id="prov-panel-overview"
        role="tabpanel"
        aria-labelledby="prov-tab-overview"
        className={styles["detailPanel"]}
        hidden={tab !== "overview"}
      >
        <div className={styles["section"]}>
          <h2 className={styles["sectionHeading"]}>How it&apos;s different</h2>
          <dl className={styles["facts"]}>
            {profile.differences.map((d) => (
              <div key={d.label} className={styles["factRow"]}>
                <dt>{d.label}</dt>
                <dd>{d.text}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className={styles["section"]}>
          <h2 className={styles["sectionHeading"]}>How Pennysia uses it</h2>
          <dl className={styles["facts"]}>
            <div className={styles["factRow"]}>
              <dt>Instruction check</dt>
              <dd>
                Pennysia accepts only one swap instruction from {profile.name}, checks it against an
                explicit program allowlist, and refuses foreign signers, sponsors, or delegate
                approvals.
              </dd>
            </div>
            <div className={styles["factRow"]}>
              <dt>Simulation</dt>
              <dd>
                The composed transaction is simulated on Solana before your wallet is asked to sign,
                and only the exact stored message bytes can be submitted.
              </dd>
            </div>
            <div className={styles["factRow"]}>
              <dt>Ranking</dt>
              <dd>
                Offers from {profile.name} compete side by side with every other active provider,
                ranked by what reaches your wallet after network fees and account rent.
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section
        id="prov-panel-tokens"
        role="tabpanel"
        aria-labelledby="prov-tab-tokens"
        className={styles["detailPanel"]}
        hidden={tab !== "tokens"}
      >
        <div className={styles["tokenTabHead"]}>
          <h2 className={styles["sectionHeading"]}>Trade reviewed tokens</h2>
          <input
            type="search"
            value={tokenQuery}
            onChange={(e) => setTokenQuery(e.target.value)}
            placeholder="Filter tokens…"
            aria-label="Filter supported tokens"
            className={styles["tokenFilter"]}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        {filteredTokens.length === 0 ? (
          <div className={styles["empty"]}>
            No reviewed token matches &ldquo;{tokenQuery}&rdquo;.
          </div>
        ) : (
          <ul className={styles["tokens"]}>
            {filteredTokens.map((t) => (
              <li key={t.mint}>
                <Link href={tokenPath(t.symbol)} className={styles["tokenPill"]}>
                  <TokenLogo url={t.logoUrl} mint={t.mint} symbol={t.symbol} size={20} />
                  {t.symbol}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        id="prov-panel-delivery"
        role="tabpanel"
        aria-labelledby="prov-tab-delivery"
        className={styles["detailPanel"]}
        hidden={tab !== "delivery"}
      >
        <DeliveryRecordCard provider={profile.id} />
      </section>
    </div>
  );
}
