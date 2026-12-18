"use client";

import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import { useEffect, useState } from "react";
import styles from "./DepositBridgeView.module.css";

const EVM_CHAINS = [
  { id: "base", name: "Base", usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", dec: 6 },
  { id: "arbitrum", name: "Arbitrum", usdc: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", dec: 6 },
  { id: "ethereum", name: "Ethereum", usdc: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", dec: 6 },
  { id: "optimism", name: "Optimism", usdc: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", dec: 6 },
  { id: "polygon", name: "Polygon", usdc: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", dec: 6 },
] as const;

const SOLANA_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const EVM_ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

interface BridgeQuoteOffer {
  readonly solver: string;
  readonly amountOutRaw: string;
  readonly etaSec: number | null;
  readonly feeUsd: string | null;
}

interface DepositSession {
  readonly requestId: string;
  readonly depositAddress: string;
  readonly expectedOutRaw: string | null;
  readonly feeUsd: string | null;
  readonly etaSec: number | null;
  readonly chainName: string;
  readonly amountLabel: string;
}

export interface DepositBridgeViewProps {
  readonly solanaAddress: string;
  readonly fetchFn?: typeof fetch;
}

function fmtUsdc(raw: string | null): string {
  if (raw === null || !/^\d+$/.test(raw)) return "—";
  const [w = "0", f = ""] = toDecimalString(BigInt(raw), 6).split(".");
  const trim = f.slice(0, 2).replace(/0+$/, "");
  return trim ? `${w}.${trim} USDC` : `${w} USDC`;
}

/** Bridge USDC from EVM chains (Base, Arbitrum, Ethereum, Optimism, Polygon) to Solana USDC. */
export function DepositBridgeView({ solanaAddress, fetchFn = fetch }: DepositBridgeViewProps) {
  const [chainId, setChainId] = useState<string>("base");
  const [amountUsd, setAmountUsd] = useState<string>("100");
  const [refundTo, setRefundTo] = useState<string>("");
  const [offers, setOffers] = useState<readonly BridgeQuoteOffer[]>([]);
  const [loading, setLoading] = useState(false);
  const [session, setSession] = useState<DepositSession | null>(null);
  const [bridgeStatus, setBridgeStatus] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chain = EVM_CHAINS.find((c) => c.id === chainId) ?? EVM_CHAINS[0];
  const parsedAmt = parseDecimal(amountUsd.trim(), chain.dec, "refuse");
  const rawAmt = parsedAmt.ok && parsedAmt.value > 0n ? parsedAmt.value.toString() : null;

  useEffect(() => {
    setOffers([]);
    if (rawAmt === null) return;
    const ctrl = new AbortController();
    const qs = new URLSearchParams({
      fromChain: chain.id,
      toChain: "solana",
      fromToken: chain.usdc,
      toToken: SOLANA_USDC,
      amount: rawAmt,
      slippageBps: "100",
      wallet: solanaAddress,
    });
    const timer = window.setTimeout(() => {
      fetchFn(`/api/v1/intents/quote?${qs.toString()}`, { signal: ctrl.signal })
        .then((res) => (res.ok ? (res.json() as Promise<{ offers?: BridgeQuoteOffer[] }>) : null))
        .then((body) => {
          if (!ctrl.signal.aborted) {
            setOffers(Array.isArray(body?.offers) ? body.offers.slice(0, 3) : []);
          }
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setOffers([]);
        });
    }, 350);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [chain.id, chain.usdc, rawAmt, solanaAddress, fetchFn]);

  useEffect(() => {
    if (session === null) return;
    let active = true;
    let timer: number | null = null;
    const terminal = new Set(["success", "failed", "refunded"]);
    const poll = async () => {
      try {
        const res = await fetchFn(
          `/api/v1/intents/status?solver=relay&requestId=${encodeURIComponent(session.requestId)}`,
        );
        if (!res.ok || !active) return;
        const body = (await res.json()) as { status?: string };
        if (active && typeof body.status === "string") {
          setBridgeStatus(body.status);
          if (terminal.has(body.status) && timer !== null) {
            window.clearInterval(timer);
            timer = null;
          }
        }
      } catch {
        // Keep polling quietly.
      }
    };
    void poll();
    timer = window.setInterval(() => void poll(), 5_000);
    return () => {
      active = false;
      if (timer !== null) window.clearInterval(timer);
    };
  }, [session, fetchFn]);

  const handleCreateDeposit = async () => {
    if (rawAmt === null) return setError("Enter a positive USDC amount.");
    if (!EVM_ADDR_RE.test(refundTo.trim())) {
      return setError("Enter your 0x EVM address for automatic refund safety.");
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetchFn("/api/v1/intents/deposit-address", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          fromChain: chain.id,
          amount: rawAmt,
          recipient: solanaAddress,
          refundTo: refundTo.trim(),
        }),
      });
      const body = (await res.json().catch(() => null)) as
        | (DepositSession & { error?: { message?: string } })
        | null;
      if (!res.ok || !body?.depositAddress) {
        throw new Error(
          body?.error?.message ?? `Could not create bridge address (HTTP ${res.status})`,
        );
      }
      setSession({
        requestId: body.requestId,
        depositAddress: body.depositAddress,
        expectedOutRaw: body.expectedOutRaw ?? null,
        feeUsd: body.feeUsd ?? null,
        etaSec: body.etaSec ?? null,
        chainName: chain.name,
        amountLabel: `${amountUsd.trim()} USDC`,
      });
      setBridgeStatus("waiting");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create bridge deposit address.");
    } finally {
      setLoading(false);
    }
  };

  if (session !== null) {
    return (
      <div className={styles["stack"]}>
        <div className={styles["box"]}>
          <span className={styles["label"]}>
            Send exactly {session.amountLabel} on {session.chainName} to:
          </span>
          <code className={styles["addr"]}>{session.depositAddress}</code>
          <div className={styles["row"]}>
            <button
              type="button"
              className={styles["primaryBtn"]}
              onClick={() => {
                void navigator.clipboard?.writeText(session.depositAddress);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1800);
              }}
            >
              {copied ? "Copied!" : "Copy deposit address"}
            </button>
            <button type="button" className={styles["ghostBtn"]} onClick={() => setSession(null)}>
              New quote
            </button>
          </div>
          <p className={styles["meta"]} role="status">
            Status: <strong>{bridgeStatus ?? "waiting"}</strong> · Est. receive{" "}
            {fmtUsdc(session.expectedOutRaw)}
            {session.etaSec !== null ? ` (~${session.etaSec}s)` : ""}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={styles["stack"]}>
      <div className={styles["grid2"]}>
        <label className={styles["field"]}>
          <span className={styles["label"]}>From network</span>
          <select
            className={styles["input"]}
            value={chainId}
            onChange={(e) => setChainId(e.target.value)}
          >
            {EVM_CHAINS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} (USDC)
              </option>
            ))}
          </select>
        </label>
        <label className={styles["field"]}>
          <span className={styles["label"]}>Amount (USDC)</span>
          <input
            type="text"
            inputMode="decimal"
            className={styles["input"]}
            value={amountUsd}
            onChange={(e) => setAmountUsd(e.target.value.replace(/[^0-9.]/g, "").slice(0, 10))}
          />
        </label>
      </div>

      {offers.length > 0 ? (
        <ul className={styles["quotes"]} aria-label="Live bridge quotes">
          {offers.map((o) => (
            <li key={o.solver} className={styles["quoteRow"]}>
              <span className={styles["solver"]}>{o.solver}</span>
              <span className={styles["out"]}>
                {fmtUsdc(o.amountOutRaw)}
                {o.etaSec !== null ? ` · ~${o.etaSec}s` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <label className={styles["field"]}>
        <span className={styles["label"]}>Your EVM refund address (0x…)</span>
        <input
          type="text"
          className={styles["input"]}
          placeholder="0x..."
          value={refundTo}
          onChange={(e) => setRefundTo(e.target.value)}
        />
      </label>

      {error !== null ? (
        <p className={styles["err"]} role="alert">
          {error}
        </p>
      ) : null}

      <button
        type="button"
        className={styles["primaryBtn"]}
        disabled={loading || rawAmt === null}
        onClick={() => void handleCreateDeposit()}
      >
        {loading ? "Generating deposit address…" : `Get ${chain.name} deposit address`}
      </button>
    </div>
  );
}
