"use client";

import { useEffect, useState } from "react";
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

const MAX_THEMES = 20;

/** Compact Onchain Category theme dropdown rendered inline in the Pools toolbar (CoinGecko Analyst+). */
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
        if (Array.isArray(body.categories)) setCategories(body.categories.slice(0, MAX_THEMES));
        if (body.tierRequired === "analyst" || body.reason === "plan_error") {
          setTierRequired("analyst");
        }
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [initialCategories, fetchFn]);

  if (tierRequired === "analyst" && categories.length === 0) {
    return (
      <span
        className={styles["catHint"]}
        title="Onchain category themes require CoinGecko Analyst tier"
      >
        Themes (Analyst+)
      </span>
    );
  }

  if (categories.length === 0) return null;

  return (
    <label className={styles["dropdownControl"]}>
      <span className={styles["dropdownLabel"]}>Themes</span>
      <select
        className={styles["dropdownSelect"]}
        aria-label="Onchain category themes"
        value={activeCategoryId ?? ""}
        disabled={loading}
        onChange={(e) => onSelectCategory(e.target.value === "" ? null : e.target.value)}
      >
        <option value="">All Pools</option>
        {categories.map((cat) => (
          <option key={cat.id} value={cat.id}>
            {cat.name}
          </option>
        ))}
      </select>
    </label>
  );
}
