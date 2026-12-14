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

/** Uniswap-style two-column FAQ: sticky expandable topic sidebar on left, full Q&A articles on right. */
export function GuidePageView({ initialTopic = "faq" }: GuidePageViewProps = {}) {
  const [selected, setSelected] = useState<FaqTopicId | "all">(initialTopic);
  const [openTopics, setOpenTopics] = useState<ReadonlySet<FaqTopicId>>(
    () => new Set(initialTopic === "all" ? [] : [initialTopic]),
  );

  const activeTopic =
    selected === "all" ? null : (TOPICS.find((t) => t.id === selected) ?? TOPICS[0] ?? null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => {
      if (window.location.search.length > 1 || window.location.hash.length > 1) {
        const next = resolveFaqTopic(window.location.search, window.location.hash);
        setSelected(next);
        if (next !== "all") {
          setOpenTopics((prev) => new Set(prev).add(next));
        }
      }
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const syncUrl = (next: FaqTopicId | "all") => {
    if (typeof window === "undefined") return;
    const nextUrl = next === "faq" ? "/faq" : `/faq?topic=${next}`;
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState(null, "", nextUrl);
    }
  };

  const toggleDropdown = (id: FaqTopicId) => {
    setOpenTopics((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const chooseTopic = (next: FaqTopicId | "all", scrollTop = true) => {
    if (next !== "all" && next === selected) {
      toggleDropdown(next);
      return;
    }
    setSelected(next);
    if (next !== "all") {
      setOpenTopics((prev) => new Set(prev).add(next));
    }
    syncUrl(next);
    if (scrollTop && typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const jumpToQuestion = (topicId: FaqTopicId, entryId: string) => {
    if (selected !== topicId) {
      setSelected(topicId);
      setOpenTopics((prev) => new Set(prev).add(topicId));
      syncUrl(topicId);
      if (typeof window !== "undefined") {
        window.requestAnimationFrame(() => {
          document.getElementById(entryId)?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
    }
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
            const isOpen = openTopics.has(topic.id);
            const panelId = `faq-sub-${topic.id}`;
            return (
              <li key={topic.id} className={styles["topicItem"]}>
                <div className={styles["topicBtnRow"]}>
                  <button
                    type="button"
                    className={cx(styles["topicBtn"], isActive && styles["topicBtnActive"])}
                    aria-current={isActive ? "page" : undefined}
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => chooseTopic(topic.id)}
                  >
                    <span className={styles["topicLabel"]}>{topic.label}</span>
                  </button>
                  <button
                    type="button"
                    className={styles["subToggle"]}
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    aria-label={
                      isOpen ? `Collapse ${topic.label} menu` : `Expand ${topic.label} menu`
                    }
                    onClick={() => toggleDropdown(topic.id)}
                  >
                    <svg
                      className={cx(styles["chev"], isOpen && styles["chevOpen"])}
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
                </div>

                <div
                  id={panelId}
                  className={styles["subWrap"]}
                  data-open={isOpen ? "true" : "false"}
                  aria-hidden={!isOpen}
                >
                  <div className={styles["subInner"]}>
                    <ul className={styles["subList"]} aria-label={`${topic.label} questions`}>
                      {topic.entries.map((entry) => (
                        <li key={entry.id}>
                          <a
                            href={`#${entry.id}`}
                            tabIndex={isOpen ? 0 : -1}
                            className={styles["subLink"]}
                            onClick={() => jumpToQuestion(topic.id, entry.id)}
                          >
                            {entry.question}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </aside>

      <article className={styles["content"]}>
        <nav className={styles["breadcrumb"]} aria-label="Breadcrumb">
          <button type="button" className={styles["crumbBtn"]} onClick={() => chooseTopic("all")}>
            FAQ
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
