"use client";

import { useState } from "react";
import styles from "./TokenSentimentCard.module.css";

const DESC_PREVIEW_CHARS = 280;

function previewDescription(text: string): string {
  if (text.length <= DESC_PREVIEW_CHARS) return text;
  const cut = text.slice(0, DESC_PREVIEW_CHARS);
  const space = cut.lastIndexOf(" ");
  return `${(space > 140 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export interface TokenOverviewBlockProps {
  readonly description: string | null;
  readonly categories: readonly string[];
  readonly links: readonly { readonly label: string; readonly href: string }[];
}

/** Expandable CoinGecko description, category chips, and project external links. */
export function TokenOverviewBlock({ description, categories, links }: TokenOverviewBlockProps) {
  const [expanded, setExpanded] = useState(false);

  if (description === null && categories.length === 0 && links.length === 0) return null;

  const isLong = description !== null && description.length > DESC_PREVIEW_CHARS;
  const shown =
    description === null
      ? null
      : expanded || !isLong
        ? description
        : previewDescription(description);

  return (
    <div className={styles["overviewBlock"]}>
      {shown !== null ? (
        <div className={styles["descWrap"]}>
          <p className={styles["desc"]}>{shown}</p>
          {isLong ? (
            <button
              type="button"
              className={styles["moreBtn"]}
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? "Show less" : "Read more"}
            </button>
          ) : null}
        </div>
      ) : null}
      {categories.length > 0 ? (
        <ul className={styles["tags"]} aria-label="CoinGecko categories">
          {categories.map((cat) => (
            <li key={cat} className={styles["tag"]}>
              {cat}
            </li>
          ))}
        </ul>
      ) : null}
      {links.length > 0 ? (
        <div className={styles["links"]}>
          {links.map((item) => (
            <a
              key={item.label}
              href={item.href}
              target="_blank"
              rel="noopener noreferrer"
              className={styles["linkPill"]}
            >
              {item.label} ↗
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}
