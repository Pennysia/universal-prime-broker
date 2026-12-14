"use client";

import { useEffect, useState } from "react";
import { PROVIDER_PROFILES } from "../../lib/providers/catalog";
import { PERPS_VENUE_META } from "../../lib/providers/perps-meta";
import { cx } from "../../lib/ui/cx";
import { CategoryMenu } from "../home/MarketTools";
import { buildFaqTopics, type FaqTopic, type FaqTopicId, resolveFaqTopic } from "./faq-topics";
import styles from "./GuidePage.module.css";

const SPOT_COUNT = PROVIDER_PROFILES.length;
const PERPS_COUNT = PERPS_VENUE_META.length;
const TOPICS = buildFaqTopics(SPOT_COUNT, PERPS_COUNT);
const MOBILE_OPTIONS: readonly { readonly id: FaqTopicId | "all"; readonly label: string }[] = [
  { id: "all", label: "All Topics" },
  ...TOPICS.map((t) => ({ id: t.id, label: t.label })),
];

export interface GuidePageViewProps {
  readonly initialTopic?: FaqTopicId | "all";
}

function TopicArticles({ topic }: { readonly topic: FaqTopic }) {
  return (
    <div className={styles["articleStack"]}>
      {topic.entries.map((entry) => (
        <section
          key={entry.id}
          id={entry.id}
          className={styles["article"]}
          aria-labelledby={`faq-q-${entry.id}`}
        >
          <h2 id={`faq-q-${entry.id}`} className={styles["question"]}>
            {entry.question}
          </h2>
          <p className={styles["answer"]}>{entry.answer}</p>

          {entry.steps !== undefined && entry.steps.length > 0 ? (
            <ol className={styles["steps"]}>
              {entry.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          ) : null}

          {entry.facts !== undefined && entry.facts.length > 0 ? (
            <dl className={styles["facts"]}>
              {entry.facts.map(([label, detail]) => (
                <div key={label} className={styles["factRow"]}>
                  <dt>{label}</dt>
                  <dd>{detail}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </section>
      ))}
    </div>
  );
}

/** Uniswap-style two-column Guide & FAQ: sticky topic sidebar on left, full Q&A articles on right. */
export function GuidePageView({ initialTopic = "faq" }: GuidePageViewProps = {}) {
  const [selected, setSelected] = useState<FaqTopicId | "all">(initialTopic);
  const [subOpen, setSubOpen] = useState(true);

  const activeTopic =
    selected === "all" ? null : (TOPICS.find((t) => t.id === selected) ?? TOPICS[0] ?? null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => {
      if (window.location.search.length > 1 || window.location.hash.length > 1) {
        setSelected(resolveFaqTopic(window.location.search, window.location.hash));
      }
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const chooseTopic = (next: FaqTopicId | "all") => {
    setSelected(next);
    setSubOpen(true);
    if (typeof window === "undefined") return;
    const nextUrl = next === "faq" ? "/how-it-works" : `/how-it-works?topic=${next}`;
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState(null, "", nextUrl);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div className={styles["layout"]}>
      <div className={styles["mobileBar"]}>
        <CategoryMenu options={MOBILE_OPTIONS} value={selected} onChange={chooseTopic} />
        <span className={styles["mobileCount"]}>
          {activeTopic !== null
            ? `${activeTopic.entries.length} ${activeTopic.entries.length === 1 ? "article" : "articles"}`
            : `${TOPICS.length} topics`}
        </span>
      </div>

      <aside className={styles["sidebar"]} aria-label="FAQ topics">
        <button
          type="button"
          className={cx(styles["allTopicsBtn"], selected === "all" && styles["allTopicsActive"])}
          aria-pressed={selected === "all"}
          onClick={() => chooseTopic("all")}
        >
          <span aria-hidden="true">‹</span>
          <span>All Topics</span>
        </button>

        <ul className={styles["topicList"]}>
          {TOPICS.map((topic) => {
            const isActive = activeTopic?.id === topic.id;
            return (
              <li key={topic.id} className={styles["topicItem"]}>
                <div className={styles["topicBtnRow"]}>
                  <button
                    type="button"
                    className={cx(styles["topicBtn"], isActive && styles["topicBtnActive"])}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => chooseTopic(topic.id)}
                  >
                    <span>{topic.label}</span>
                  </button>
                  {isActive ? (
                    <button
                      type="button"
                      className={styles["subToggle"]}
                      aria-expanded={subOpen}
                      aria-label={
                        subOpen
                          ? `Collapse ${topic.label} questions`
                          : `Expand ${topic.label} questions`
                      }
                      onClick={() => setSubOpen((prev) => !prev)}
                    >
                      <svg
                        className={cx(styles["chev"], subOpen && styles["chevOpen"])}
                        width="13"
                        height="13"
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
                    </button>
                  ) : null}
                </div>

                {isActive && subOpen ? (
                  <ul className={styles["subList"]} aria-label={`${topic.label} questions`}>
                    {topic.entries.map((entry) => (
                      <li key={entry.id}>
                        <a href={`#${entry.id}`} className={styles["subLink"]}>
                          {entry.question}
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      </aside>

      <article className={styles["content"]}>
        <nav className={styles["breadcrumb"]} aria-label="Breadcrumb">
          <button type="button" className={styles["crumbBtn"]} onClick={() => chooseTopic("all")}>
            Guide &amp; FAQ
          </button>
          <span className={styles["crumbSep"]} aria-hidden="true">
            ›
          </span>
          <span className={styles["crumbCurrent"]}>
            {activeTopic !== null ? activeTopic.label : "All Topics"}
          </span>
        </nav>

        {activeTopic !== null ? (
          <>
            <header className={styles["topicHeader"]}>
              <h1 className={styles["title"]}>{activeTopic.label}</h1>
              <p className={styles["subtitle"]}>{activeTopic.subtitle}</p>
            </header>
            <TopicArticles topic={activeTopic} />
          </>
        ) : (
          <>
            <header className={styles["topicHeader"]}>
              <h1 className={styles["title"]}>All Topics</h1>
              <p className={styles["subtitle"]}>
                Browse questions and guides across {SPOT_COUNT} spot sources, {PERPS_COUNT}{" "}
                perpetual venues, security guarantees, and fill audits.
              </p>
            </header>
            <div className={styles["topicGrid"]}>
              {TOPICS.map((topic) => (
                <button
                  key={topic.id}
                  type="button"
                  className={styles["topicCard"]}
                  onClick={() => chooseTopic(topic.id)}
                >
                  <span className={styles["topicCardHead"]}>
                    <span className={styles["topicCardTitle"]}>{topic.label}</span>
                    <span className={styles["topicCardCount"]}>
                      {topic.entries.length} {topic.entries.length === 1 ? "Q&A" : "Q&As"}
                    </span>
                  </span>
                  <span className={styles["topicCardDesc"]}>{topic.subtitle}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </article>
    </div>
  );
}
