"use client";

import { DASH } from "@upb/core/format";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { EnrichedToken } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import type { WalletSigner } from "../../lib/wallet/signing";
import { WalletContext } from "../../lib/wallet/WalletProvider";
import { WalletButton } from "../wallet/WalletButton";
import { BundleLegsTable } from "./BundleLegsTable";
import { executeBundleCheckout, fetchBundleQuotes } from "./bundle-exec";
import {
  BUNDLE_PRESETS_USD,
  type BundleLegState,
  estimateSolCushion,
  formatUsdcLeg,
  initialBundleLegs,
  parseBundleTotalUsdc,
} from "./bundle-math";
import styles from "./pages.module.css";

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);
const noSub = () => () => {};
const noSnap = () => null;

export interface BundleBuyCardProps {
  readonly title: string;
  readonly tokens: readonly EnrichedToken[];
  readonly defaultTotalUsd?: string;
  readonly initialLegs?: readonly BundleLegState[];
  readonly signerOverride?: WalletSigner | null;
  readonly fetchFn?: typeof fetch;
}

/** Interactive One-Checkout Equal-Weight Basket widget mounted inside CategoryBundleCard. */
export function BundleBuyCard({
  title,
  tokens,
  defaultTotalUsd = "100",
  initialLegs,
  signerOverride,
  fetchFn = defaultFetch,
}: BundleBuyCardProps) {
  const walletCtx = useContext(WalletContext);
  const walletState = useSyncExternalStore(
    walletCtx?.store.subscribe ?? noSub,
    walletCtx?.store.get ?? noSnap,
    walletCtx?.store.get ?? noSnap,
  );
  const liveSigner =
    walletCtx !== null && walletState?.status === "connected" ? walletCtx.store.signer() : null;
  const signer = signerOverride !== undefined ? signerOverride : liveSigner;

  const [amountInput, setAmountInput] = useState(defaultTotalUsd);
  const [hasPreviewed, setHasPreviewed] = useState(initialLegs !== undefined);
  const [autoQuote, setAutoQuote] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const parsed = useMemo(
    () => parseBundleTotalUsdc(amountInput, tokens.length),
    [amountInput, tokens.length],
  );
  const cushion = useMemo(() => estimateSolCushion(tokens.length), [tokens.length]);

  const [legs, setLegs] = useState<readonly BundleLegState[]>(
    () => initialLegs ?? initialBundleLegs(tokens, parsed.ok ? parsed.parts : []),
  );
  const abortRef = useRef<AbortController | null>(null);
  const lastQuotedKeyRef = useRef<string | null>(null);
  const takerAddress = signer?.address ?? null;

  const runQuotes = useCallback(
    async (parts: readonly bigint[], quoteKey: string) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      lastQuotedKeyRef.current = quoteKey;
      setHasPreviewed(true);
      setQuoting(true);
      setStatusError(null);
      setStatusMessage(null);
      setLegs(
        initialBundleLegs(tokens, parts).map((leg) => ({
          ...leg,
          phase: "quoting",
        })),
      );
      try {
        const quoted = await fetchBundleQuotes({
          tokens,
          parts,
          taker: takerAddress,
          onProgress: (partial) => {
            if (!ctrl.signal.aborted) setLegs(partial);
          },
          fetchFn,
          signal: ctrl.signal,
        });
        if (!ctrl.signal.aborted) {
          setLegs(quoted);
        }
      } catch {
        if (!ctrl.signal.aborted) {
          setStatusError("Could not refresh quotes right now.");
        }
      } finally {
        if (!ctrl.signal.aborted) setQuoting(false);
      }
    },
    [fetchFn, takerAddress, tokens],
  );

  const quoteKey = parsed.ok ? `${parsed.totalRaw.toString()}:${takerAddress ?? ""}` : null;

  useEffect(() => {
    if (!autoQuote || executing || !parsed.ok || quoteKey === null) return;
    if (lastQuotedKeyRef.current === quoteKey) return;
    const timer = window.setTimeout(() => {
      void runQuotes(parsed.parts, quoteKey);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [autoQuote, executing, parsed, quoteKey, runQuotes]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const handlePreset = (preset: string) => {
    setAmountInput(preset);
    setAutoQuote(true);
    setStatusError(null);
    setStatusMessage(null);
  };

  const handleAmountChange = (next: string) => {
    setAmountInput(next);
    if (hasPreviewed) setAutoQuote(true);
    setStatusError(null);
    setStatusMessage(null);
  };

  const handlePreviewClick = () => {
    if (!parsed.ok || executing || quoteKey === null) return;
    setAutoQuote(true);
    void runQuotes(parsed.parts, quoteKey);
  };

  const handleBuy = async () => {
    if (signer === null || !parsed.ok || executing || quoting) return;
    setExecuting(true);
    setStatusError(null);
    setStatusMessage(null);
    try {
      const result = await executeBundleCheckout({
        legs,
        signer,
        fetchFn,
        onUpdate: (next) => setLegs(next),
      });
      if (result.ok) {
        setStatusMessage(
          `Submitted ${result.submittedCount} swaps for ${title}. Track each transaction on Solscan below.`,
        );
      } else {
        setStatusError(result.summaryError ?? "Bundle checkout did not complete.");
      }
    } finally {
      setExecuting(false);
    }
  };

  const quotedReadyCount = legs.filter((l) => l.phase === "quoted").length;
  const allQuotedReady = quotedReadyCount === tokens.length && tokens.length > 0;
  const perLegText =
    parsed.ok && parsed.parts[0] !== undefined ? formatUsdcLeg(parsed.parts[0]) : DASH;

  return (
    <div className={styles["bundleCheckout"]}>
      <div className={styles["bundleControls"]}>
        <label className={styles["bundleInputWrap"]}>
          <span className={styles["bundleInputLabel"]}>Total USDC</span>
          <span className={styles["bundleInputBox"]}>
            <span className={styles["bundleDollar"]} aria-hidden="true">
              $
            </span>
            <input
              type="text"
              inputMode="decimal"
              className={styles["bundleInput"]}
              value={amountInput}
              disabled={executing}
              onChange={(e) => handleAmountChange(e.target.value)}
              aria-label={`Total USDC for ${title}`}
            />
            <span className={styles["bundleUnit"]}>USDC</span>
          </span>
        </label>

        <fieldset className={styles["bundlePresets"]} aria-label="Preset USDC totals">
          {BUNDLE_PRESETS_USD.map((preset) => (
            <button
              key={preset}
              type="button"
              disabled={executing}
              className={cx(
                styles["bundlePresetBtn"],
                amountInput.trim() === preset && styles["bundlePresetActive"],
              )}
              onClick={() => handlePreset(preset)}
            >
              ${preset}
            </button>
          ))}
        </fieldset>

        <div className={styles["bundleCtaGroup"]}>
          <button
            type="button"
            className={styles["ghostBtn"]}
            disabled={!parsed.ok || executing || quoting}
            onClick={handlePreviewClick}
          >
            {quoting ? "Quoting…" : hasPreviewed ? "Refresh quotes" : "Preview quotes"}
          </button>

          {signer !== null ? (
            <button
              type="button"
              className={styles["primaryBtn"]}
              disabled={!parsed.ok || executing || quoting || !allQuotedReady}
              onClick={() => void handleBuy()}
            >
              {executing ? "Signing & submitting…" : `Buy ${tokens.length}-token bundle`}
            </button>
          ) : walletCtx?.auth.openSignIn != null ? (
            <button
              type="button"
              className={styles["primaryBtn"]}
              onClick={() => walletCtx.auth.openSignIn?.()}
            >
              Sign in to buy bundle
            </button>
          ) : walletCtx !== null ? (
            <WalletButton />
          ) : (
            <button type="button" className={styles["primaryBtn"]} disabled>
              Connect wallet to buy
            </button>
          )}
        </div>
      </div>

      <div className={styles["bundleCushionRow"]}>
        <span>
          Equal split: <strong>{perLegText}</strong> per token ({tokens.length} legs, 0.50% max
          slippage)
        </span>
        <span>
          SOL cushion: <strong>~{cushion.totalText}</strong> ({cushion.feeText} est. fees +{" "}
          {cushion.rentText} refundable rent)
        </span>
      </div>

      {!parsed.ok ? (
        <p className={styles["bundleWarn"]} role="alert">
          {parsed.message}
        </p>
      ) : null}
      {statusError !== null ? (
        <p className={styles["bundleWarn"]} role="alert">
          {statusError}
        </p>
      ) : null}
      {statusMessage !== null ? (
        <p className={styles["bundleOk"]} role="status">
          {statusMessage}
        </p>
      ) : null}

      {hasPreviewed ? <BundleLegsTable tokens={tokens} legs={legs} /> : null}
    </div>
  );
}
