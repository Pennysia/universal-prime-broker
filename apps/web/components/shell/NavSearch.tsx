"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { PROVIDER_PROFILES, providerPath, tokenPath } from "../../lib/providers/catalog";
import { usePopover } from "../../lib/trade/use-popover";
import { ProviderLogo } from "../ui/ProviderLogo";
import { TokenLogo } from "../ui/TokenLogo";
import styles from "./NavSearch.module.css";

const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const QUICK_PAGES = [
  { href: "/", label: "Store", hint: "Browse Solana markets and tokens" },
  { href: "/swap", label: "Swap", hint: "Compare quotes and trade spot" },
  { href: "/report", label: "Fill Report", hint: "Audit a wallet's past swaps" },
  { href: "/compare", label: "Compare", hint: "Side-by-side provider quotes" },
  { href: "/portfolio", label: "Portfolio", hint: "Connected wallet balances and holdings" },
  { href: "/bookmarks", label: "Watchlist", hint: "Saved and bookmarked tokens" },
  { href: "/providers", label: "Providers", hint: "All 11 liquidity sources" },
  { href: "/category/trending", label: "Trending", hint: "Top moving Solana tokens" },
  { href: "/category/tokens", label: "Tokens", hint: "All reviewed Solana tokens" },
  { href: "/category/stables", label: "Stablecoins", hint: "USDC, USDT, and dollar pegs" },
  { href: "/category/memes", label: "Memes", hint: "BONK, WIF, and meme coins" },
  { href: "/category/lsts", label: "LSTs", hint: "Liquid staking tokens like mSOL" },
  { href: "/how-it-works", label: "How it works", hint: "Safety, fees, and ranking" },
  { href: "/methodology", label: "Methodology", hint: "Reference prices and guards" },
  { href: "/status", label: "Data status", hint: "Live providers and CoinGecko plan" },
  { href: "/help", label: "Help & FAQ", hint: "Answers and troubleshooting" },
] as const;

/** Center topbar search: tokens, providers, pages, or paste a wallet address for Fill Report. */
export function NavSearch() {
  const router = useRouter();
  const { open, setOpen, ref } = usePopover();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const trimmed = query.trim();
  const lower = trimmed.toLowerCase();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);

  const isWallet = SOLANA_ADDRESS.test(trimmed) && !REVIEWED_TOKENS.some((t) => t.mint === trimmed);

  const tokens = useMemo(() => {
    if (lower === "") return REVIEWED_TOKENS.slice(0, 6);
    return REVIEWED_TOKENS.filter(
      (t) =>
        t.symbol.toLowerCase().includes(lower) ||
        t.name.toLowerCase().includes(lower) ||
        t.mint.toLowerCase().includes(lower),
    ).slice(0, 6);
  }, [lower]);

  const providers = useMemo(() => {
    if (lower === "") return PROVIDER_PROFILES.slice(0, 4);
    return PROVIDER_PROFILES.filter(
      (p) => p.name.toLowerCase().includes(lower) || p.id.toLowerCase().includes(lower),
    ).slice(0, 4);
  }, [lower]);

  const pages = useMemo(() => {
    if (lower === "") return [];
    return QUICK_PAGES.filter(
      (p) => p.label.toLowerCase().includes(lower) || p.hint.toLowerCase().includes(lower),
    ).slice(0, 4);
  }, [lower]);

  const firstHref = isWallet
    ? `/report?wallet=${encodeURIComponent(trimmed)}`
    : tokens[0]
      ? tokenPath(tokens[0].symbol)
      : providers[0]
        ? providerPath(providers[0].id)
        : (pages[0]?.href ?? null);

  const close = () => {
    setOpen(false);
    setQuery("");
  };

  return (
    <div className={styles["wrap"]} ref={ref}>
      <label className={styles["box"]}>
        <svg
          className={styles["icon"]}
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <span className={styles["srOnly"]}>Search tokens, providers, or wallet</span>
        <input
          ref={inputRef}
          type="search"
          className={styles["input"]}
          value={query}
          placeholder="Search tokens, providers, or paste wallet…"
          autoComplete="off"
          spellCheck={false}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value.slice(0, 64));
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && firstHref !== null) {
              e.preventDefault();
              close();
              router.push(firstHref);
            }
          }}
        />
        {trimmed === "" ? <kbd className={styles["kbd"]}>/</kbd> : null}
      </label>

      {open ? (
        <div className={styles["panel"]} role="listbox" aria-label="Search results">
          {isWallet ? (
            <Link
              href={`/report?wallet=${encodeURIComponent(trimmed)}`}
              className={styles["row"]}
              onClick={close}
            >
              <span className={styles["primary"]}>Audit wallet in Fill Report</span>
              <span className={styles["mono"]}>
                {trimmed.slice(0, 6)}…{trimmed.slice(-4)}
              </span>
            </Link>
          ) : null}

          {tokens.length > 0 ? (
            <div className={styles["section"]}>
              <div className={styles["sectionLabel"]}>
                {lower === "" ? "Reviewed tokens" : "Tokens"}
              </div>
              {tokens.map((t) => (
                <Link
                  key={t.mint}
                  href={tokenPath(t.symbol)}
                  className={styles["row"]}
                  onClick={close}
                >
                  <TokenLogo url={t.logoUrl} mint={t.mint} symbol={t.symbol} size={24} />
                  <span className={styles["rowText"]}>
                    <span className={styles["primary"]}>{t.name}</span>
                    <span className={styles["secondary"]}>{t.symbol}</span>
                  </span>
                  <span className={styles["badge"]}>Trade</span>
                </Link>
              ))}
            </div>
          ) : null}

          {providers.length > 0 ? (
            <div className={styles["section"]}>
              <div className={styles["sectionLabel"]}>Providers</div>
              {providers.map((p) => (
                <Link
                  key={p.id}
                  href={providerPath(p.id)}
                  className={styles["row"]}
                  onClick={close}
                >
                  <ProviderLogo provider={p.id} label={p.name} size={22} />
                  <span className={styles["rowText"]}>
                    <span className={styles["primary"]}>{p.name}</span>
                    <span className={styles["secondary"]}>{p.kindLabel}</span>
                  </span>
                  <span className={styles["badge"]}>{p.keyed ? "API key" : "Keyless"}</span>
                </Link>
              ))}
            </div>
          ) : null}

          {pages.length > 0 ? (
            <div className={styles["section"]}>
              <div className={styles["sectionLabel"]}>Pages</div>
              {pages.map((p) => (
                <Link key={p.href} href={p.href} className={styles["row"]} onClick={close}>
                  <span className={styles["rowText"]}>
                    <span className={styles["primary"]}>{p.label}</span>
                    <span className={styles["secondary"]}>{p.hint}</span>
                  </span>
                </Link>
              ))}
            </div>
          ) : null}

          {!isWallet && tokens.length === 0 && providers.length === 0 && pages.length === 0 ? (
            <p className={styles["empty"]}>
              No reviewed token or provider matches &ldquo;{trimmed}&rdquo;.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
