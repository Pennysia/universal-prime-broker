"use client";

import { useEffect, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./Screener.module.css";
import type { OnchainCategoriesApiResponse, OnchainCategoryWire } from "./screener-coins-types";

export interface ScreenerCategoryPillsProps {
  readonly activeCategoryId: string | null;
  readonly loading: boolean;
  readonly onSelectCategory: (categoryId: string | null) => void;
  readonly initialCategories?: readonly OnchainCategoryWire[] | null;
  readonly initialTierRequired?: "analyst" | null;
  readonly fetchFn?: typeof fetch;
}

const MAX_PILLS = 12;

/** Onchain Category theme pills rendered above the Pools table (CoinGecko Analyst+). */
export function ScreenerCategoryPills({
  activeCategoryId,
  loading,
  onSelectCategory,
  initialCategories,
  initialTierRequired = null,
  fetchFn = fetch,
}: ScreenerCategoryPillsProps) {
  const [categories, setCategories] = useState<readonly OnchainCategoryWire[]>(
    initialCategories ?? [],
  );
  const [tierRequired, setTierRequired] = useState<"analyst" | null>(initialTierRequired);

  useEffect(() => {
    if (initialCategories !== undefined) return;
    const ctrl = new AbortController();
    void fetchFn("/api/v1/market/onchain-categories", {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<OnchainCategoriesApiResponse>) : null))
      .then((body) => {
        if (ctrl.signal.aborted || body === null) return;
        if (Array.isArray(body.categories)) setCategories(body.categories.slice(0, MAX_PILLS));
        if (body.tierRequired === "analyst" || body.reason === "plan_error") {
          setTierRequired("analyst");
        }
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [initialCategories, fetchFn]);

  if (tierRequired === "analyst" && categories.length === 0) {
    return (
      <section className={styles["catBar"]} aria-label="Onchain category themes">
        <span className={styles["catLabel"]}>Themes</span>
        <span className={styles["catHint"]}>
          Onchain category themes require CoinGecko Analyst tier.
        </span>
      </section>
    );
  }

  if (categories.length === 0) return null;

  return (
    <section className={styles["catBar"]} aria-label="Onchain category themes">
      <span className={styles["catLabel"]}>Themes</span>
      <button
        type="button"
        aria-pressed={activeCategoryId === null}
        disabled={loading}
        className={cx(styles["catPill"], activeCategoryId === null && styles["catPillActive"])}
        onClick={() => onSelectCategory(null)}
      >
        All Pools
      </button>
      {categories.map((cat) => {
        const active = activeCategoryId === cat.id;
        return (
          <button
            key={cat.id}
            type="button"
            aria-pressed={active}
            disabled={loading}
            title={cat.description ?? cat.name}
            className={cx(styles["catPill"], active && styles["catPillActive"])}
            onClick={() => onSelectCategory(active ? null : cat.id)}
          >
            {cat.name}
          </button>
        );
      })}
    </section>
  );
}
