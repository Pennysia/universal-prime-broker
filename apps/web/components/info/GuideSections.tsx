"use client";

import Link from "next/link";
import { type ReactNode, useId, useState } from "react";
import styles from "./GuidePage.module.css";
import {
  buildMethodologyRows,
  FAQ_ROWS,
  FEE_ROWS,
  OVERVIEW_CARDS,
  SAFETY_ROWS,
  TROUBLE_ROWS,
} from "./guide-content";

function Chevron({
  className,
  expanded,
}: {
  readonly className?: string;
  readonly expanded?: boolean;
}) {
  return (
    <svg
      className={className}
      data-expanded={expanded === undefined ? undefined : expanded ? "true" : "false"}
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="m3 4.5 3 3 3-3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ExpandableArea({
  preview,
  more,
  sectionLabel,
}: {
  readonly preview: ReactNode;
  readonly more: ReactNode;
  readonly sectionLabel: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const regionId = useId();
  return (
    <div className={styles["expandBlock"]}>
      {preview}
      <div
        id={regionId}
        className={styles["collapseWrap"]}
        data-expanded={expanded ? "true" : "false"}
        aria-hidden={!expanded}
      >
        <div className={styles["collapseInner"]}>{more}</div>
      </div>
      <div className={styles["toggleRow"]}>
        <button
          type="button"
          className={styles["toggleBtn"]}
          aria-expanded={expanded}
          aria-controls={regionId}
          aria-label={expanded ? `Show less in ${sectionLabel}` : `Show more in ${sectionLabel}`}
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span>{expanded ? "Show Less" : "Show More"}</span>
          <Chevron className={styles["toggleChev"] ?? ""} expanded={expanded} />
        </button>
      </div>
    </div>
  );
}

function FactList({
  rows,
  cont = false,
}: {
  readonly rows: readonly (readonly [string, string])[];
  readonly cont?: boolean;
}) {
  return (
    <dl className={cont ? styles["factsCont"] : styles["facts"]}>
      {rows.map(([label, desc]) => (
        <div key={label} className={styles["factRow"]}>
          <dt>{label}</dt>
          <dd>{desc}</dd>
        </div>
      ))}
    </dl>
  );
}

function FeeList({
  rows,
  cont = false,
}: {
  readonly rows: readonly (readonly [string, string, string, boolean])[];
  readonly cont?: boolean;
}) {
  return (
    <dl className={cont ? styles["factsCont"] : styles["facts"]}>
      {rows.map(([label, val, rest, pos]) => (
        <div key={label} className={styles["factRow"]}>
          <dt>{label}</dt>
          <dd>
            <span className={pos ? styles["factPos"] : styles["factVal"]}>{val}</span>
            {rest}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function FaqList({
  rows,
  cont = false,
}: {
  readonly rows: readonly (readonly [string, string])[];
  readonly cont?: boolean;
}) {
  return (
    <div className={cont ? styles["faqCont"] : styles["faq"]}>
      {rows.map(([q, a]) => (
        <details key={q} className={styles["faqItem"]}>
          <summary className={styles["faqQ"]}>
            <span>{q}</span>
            <Chevron className={styles["chev"] ?? ""} />
          </summary>
          <div className={styles["faqA"]}>
            <p>{a}</p>
          </div>
        </details>
      ))}
    </div>
  );
}

/** Vertically stacked Guide & FAQ sections with smooth Show More / Show Less expansion. */
export function GuideStackedSections({
  spotCount,
  perpsCount,
}: {
  readonly spotCount: number;
  readonly perpsCount: number;
}) {
  const methodologyRows = buildMethodologyRows(spotCount, perpsCount);

  return (
    <div className={styles["sections"]}>
      <section id="overview" className={styles["section"]} aria-labelledby="guide-overview-h">
        <h2 id="guide-overview-h" className={styles["sectionHeading"]}>
          How it works
        </h2>
        <div className={styles["cards3"]}>
          {OVERVIEW_CARDS.map((card) => (
            <div key={card.title} className={styles["surfaceCard"]}>
              <h3>{card.title}</h3>
              <p>{card.body}</p>
              <Link href={card.href} className={styles["cardLink"]}>
                {card.cta}
              </Link>
            </div>
          ))}
        </div>
      </section>

      <section id="safety" className={styles["section"]} aria-labelledby="guide-safety-h">
        <h2 id="guide-safety-h" className={styles["sectionHeading"]}>
          Safety &amp; Fees
        </h2>
        <div className={styles["twoCol"]}>
          <div className={styles["groupHead"]}>
            <h3>Safety guarantees</h3>
            <ExpandableArea
              sectionLabel="Safety guarantees"
              preview={<FactList rows={SAFETY_ROWS.slice(0, 2)} />}
              more={<FactList rows={SAFETY_ROWS.slice(2)} cont />}
            />
          </div>
          <div id="fees" className={styles["groupHead"]}>
            <h3>Fees &amp; pricing</h3>
            <ExpandableArea
              sectionLabel="Fees & pricing"
              preview={<FeeList rows={FEE_ROWS.slice(0, 2)} />}
              more={<FeeList rows={FEE_ROWS.slice(2)} cont />}
            />
          </div>
        </div>
      </section>

      <section id="methodology" className={styles["section"]} aria-labelledby="guide-methodology-h">
        <h2 id="guide-methodology-h" className={styles["sectionHeading"]}>
          Methodology
        </h2>
        <ExpandableArea
          sectionLabel="Methodology"
          preview={<FactList rows={methodologyRows.slice(0, 2)} />}
          more={<FactList rows={methodologyRows.slice(2)} cont />}
        />
      </section>

      <section id="faq" className={styles["section"]} aria-labelledby="guide-faq-h">
        <h2 id="guide-faq-h" className={styles["sectionHeading"]}>
          FAQ &amp; Troubleshooting
        </h2>
        <div className={styles["twoCol"]}>
          <div className={styles["groupHead"]}>
            <h3>Common questions</h3>
            <ExpandableArea
              sectionLabel="Common questions"
              preview={<FaqList rows={FAQ_ROWS.slice(0, 2)} />}
              more={<FaqList rows={FAQ_ROWS.slice(2)} cont />}
            />
          </div>
          <div id="trouble" className={styles["groupHead"]}>
            <h3>Troubleshooting</h3>
            <ExpandableArea
              sectionLabel="Troubleshooting"
              preview={<FactList rows={TROUBLE_ROWS.slice(0, 2)} />}
              more={<FactList rows={TROUBLE_ROWS.slice(2)} cont />}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
