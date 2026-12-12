"use client";

import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import { useEffect, useState } from "react";
import { cx } from "../../lib/ui/cx";
import { Badge, type BadgeTone } from "../ui/Badge";
import s from "./CrossChainIntentPanel.module.css";

export type IntentSolverId = "mayan" | "debridge" | "lifi" | "relay";
export type IntentOutcomeStatus = "ok" | "no_route" | "timeout" | "rate_limited" | "unavailable";

export interface IntentChainConfig {
  readonly id: string;
  readonly name: string;
  readonly kind: "solana" | "evm";
  readonly native?: string;
  readonly usdc: string;
}

export interface IntentOffer {
  readonly solver: IntentSolverId;
  readonly amountOutRaw: string;
  readonly etaSec: number | null;
  readonly feeUsd: string | null;
  readonly protocol: string;
}

export interface IntentQuoteBook {
  readonly fromChain: string;
  readonly toChain: string;
  readonly offers: readonly IntentOffer[];
  readonly outcomes: readonly {
    readonly solver: IntentSolverId;
    readonly status: IntentOutcomeStatus;
  }[];
}

export interface CrossChainIntentPanelProps {
  readonly initialOpen?: boolean;
  readonly initialChains?: readonly IntentChainConfig[];
  readonly initialBook?: IntentQuoteBook | null;
  readonly initialError?: string | null;
  readonly fetchFn?: typeof fetch;
}

type PresetId = "100" | "500" | "1000" | "1sol";
const PRESETS: readonly (readonly [PresetId, string])[] = [
  ["100", "$100"],
  ["500", "$500"],
  ["1000", "$1,000"],
  ["1sol", "1 SOL"],
];
const SOLVERS: Record<IntentSolverId, string> = {
  mayan: "Mayan Swift",
  debridge: "deBridge DLN",
  lifi: "LI.FI",
  relay: "Relay",
};
const TONES: Record<IntentOutcomeStatus, BadgeTone> = {
  ok: "positive",
  no_route: "neutral",
  timeout: "warn",
  rate_limited: "warn",
  unavailable: "negative",
};
const defaultFetch: typeof fetch = (input, init) => fetch(input, init);
const usdcDec = (chain: string): number => (chain === "bsc" ? 18 : 6);
const presetRaw = (p: PresetId, c: string): string =>
  p === "1sol" ? "1000000000" : (BigInt(p) * 10n ** BigInt(usdcDec(c))).toString();

function fmtOut(raw: string, dec: number): string {
  if (!/^\d+$/.test(raw)) return "—";
  const [w = "0", f = ""] = toDecimalString(BigInt(raw), dec).split(".");
  const g = w.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const t = f.slice(0, 4).replace(/0+$/, "");
  return t ? `${g}.${t} USDC` : `${g} USDC`;
}

function fmtFee(fee: string | null): string {
  const p = fee === null ? null : parseDecimal(fee.trim(), 2, "truncate");
  return p?.ok ? `$${p.value / 100n}.${(p.value % 100n).toString().padStart(2, "0")}` : "—";
}

function fmtEta(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec) || sec < 0) return "—";
  const r = Math.round(sec);
  return r < 60 ? `~${r}s` : `~${Math.floor(r / 60)}m ${r % 60}s`;
}

function rankOffers(offers: readonly IntentOffer[]): IntentOffer[] {
  return [...offers].sort((a, b) => {
    const [okA, okB] = [/^\d+$/.test(a.amountOutRaw), /^\d+$/.test(b.amountOutRaw)];
    if (!okA || !okB) return okA ? -1 : okB ? 1 : 0;
    const d = BigInt(b.amountOutRaw) - BigInt(a.amountOutRaw);
    return d > 0n ? 1 : d < 0n ? -1 : 0;
  });
}

/** Collapsible cross-chain liquidity comparison panel querying all 4 live intent solvers. */
export function CrossChainIntentPanel(props: CrossChainIntentPanelProps = {}) {
  const { initialOpen = true, initialChains, initialBook = null, initialError = null } = props;
  const fetchFn = props.fetchFn ?? defaultFetch;
  const [open, setOpen] = useState(initialOpen);
  const [chains, setChains] = useState<readonly IntentChainConfig[]>(initialChains ?? []);
  const [fromChain, setFromChain] = useState("arbitrum");
  const [toChain, setToChain] = useState("solana");
  const [preset, setPreset] = useState<PresetId>("500");
  const [loading, setLoading] = useState(false);
  const [book, setBook] = useState<IntentQuoteBook | null>(initialBook);
  const [error, setError] = useState<string | null>(initialError);

  useEffect(() => {
    if (initialChains !== undefined) return;
    const ctrl = new AbortController();
    fetchFn("/api/v1/intents/chains", { signal: ctrl.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((d: { chains?: IntentChainConfig[] }) => {
        if (!Array.isArray(d.chains) || d.chains.length === 0) throw new Error();
        setChains(d.chains);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setError("Could not load supported cross-chain routes.");
      });
    return () => ctrl.abort();
  }, [fetchFn, initialChains]);

  const flip = () => {
    setFromChain(toChain);
    setToChain(fromChain);
    if (preset === "1sol" && toChain !== "solana") setPreset("500");
  };

  const pickPreset = (id: PresetId) => {
    setPreset(id);
    if (id === "1sol") {
      setFromChain("solana");
      if (toChain === "solana") setToChain("base");
    }
  };

  const compare = async () => {
    const src = chains.find((c) => c.id === fromChain);
    const dst = chains.find((c) => c.id === toChain);
    if (!src || !dst) return setError("Select supported source and destination chains first.");
    const fromToken = preset === "1sol" && src.native ? src.native : src.usdc;
    if (src.id === dst.id && fromToken === dst.usdc)
      return setError("Source and destination must differ.");
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        fromChain: src.id,
        toChain: dst.id,
        fromToken,
        toToken: dst.usdc,
        amount: presetRaw(preset, src.id),
        slippageBps: "100",
      });
      const res = await fetchFn(`/api/v1/intents/quote?${qs.toString()}`);
      if (!res.ok) throw new Error();
      setBook((await res.json()) as IntentQuoteBook);
    } catch {
      setBook(null);
      setError("Intent solvers unavailable right now. No quote synthesized.");
    } finally {
      setLoading(false);
    }
  };

  const chainField = (label: string, val: string, set: (v: string) => void) => (
    <label className={s["field"]}>
      <span className={s["label"]}>{label}</span>
      <select className={s["select"]} value={val} onChange={(e) => set(e.target.value)}>
        {chains.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );

  const ranked = book ? rankOffers(book.offers) : [];
  return (
    <section className={s["panel"]} aria-label="Cross-chain liquidity">
      <div className={cx(s["header"], !open && s["headerClosed"])}>
        <div className={s["titleGroup"]}>
          <h2 className={s["title"]}>Cross-chain liquidity · 4 intent solvers</h2>
          <span className={s["subtitle"]}>Mayan Swift · deBridge DLN · LI.FI · Relay</span>
        </div>
        <button
          type="button"
          className={s["toggle"]}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "Hide" : "Show"}
        </button>
      </div>
      {open ? (
        <div className={s["body"]}>
          <div className={s["controls"]}>
            {chainField("From chain", fromChain, setFromChain)}
            <button type="button" className={s["flipBtn"]} aria-label="Swap chains" onClick={flip}>
              ⇄
            </button>
            {chainField("To chain", toChain, setToChain)}
            <div className={s["presets"]}>
              {PRESETS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={cx(s["preset"], preset === id && s["presetActive"])}
                  onClick={() => pickPreset(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={s["quoteBtn"]}
              disabled={chains.length === 0 || loading}
              onClick={() => void compare()}
            >
              {loading ? "Quoting…" : "Compare intent solvers"}
            </button>
          </div>
          {error ? (
            <p className={s["error"]} role="alert">
              {error}
            </p>
          ) : null}
          {book ? (
            <>
              <div className={s["statusRow"]}>
                {book.outcomes.map((o) => (
                  <span key={o.solver} className={s["statusPill"]}>
                    <span>{SOLVERS[o.solver]}</span>
                    <Badge tone={TONES[o.status]}>{o.status}</Badge>
                  </span>
                ))}
              </div>
              {ranked.length > 0 ? (
                <div className={s["tableWrap"]}>
                  <table className={s["table"]}>
                    <thead>
                      <tr>
                        <th>Solver</th>
                        <th className={s["num"]}>Net output</th>
                        <th className={s["num"]}>ETA</th>
                        <th className={s["num"]}>Fee</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ranked.map((o, idx) => (
                        <tr key={o.solver} className={idx === 0 ? s["bestRow"] : undefined}>
                          <td>
                            <div className={s["solverCell"]}>
                              {idx === 0 ? <Badge tone="positive">#1 Best</Badge> : null}
                              <strong>{SOLVERS[o.solver]}</strong>
                              <span className={s["protocol"]}>{o.protocol}</span>
                            </div>
                          </td>
                          <td className={s["num"]}>
                            {fmtOut(o.amountOutRaw, usdcDec(book.toChain))}
                          </td>
                          <td className={s["num"]}>{fmtEta(o.etaSec)}</td>
                          <td className={s["num"]}>{fmtFee(o.feeUsd)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className={s["empty"]}>No cross-chain intent routes returned for this pair.</p>
              )}
            </>
          ) : !error ? (
            <p className={s["empty"]}>
              Pick chains and an amount, then compare live Mayan, deBridge, LI.FI, and Relay quotes.
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
