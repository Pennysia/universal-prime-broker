"use client";

import Link from "next/link";
import { useResource } from "../../lib/api/useResource";
import { PROVIDER_PROFILES, providerPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { ProviderLogo } from "../ui/ProviderLogo";
import styles from "./info.module.css";

function lamportsToSol(raw: bigint | null): string {
  if (raw === null) return "—";
  const whole = raw / 1_000_000_000n;
  const frac = (raw % 1_000_000_000n).toString().padStart(9, "0").slice(0, 6);
  return `${whole.toString()}.${frac} SOL`;
}

/** Live service status powered by /api/v1/meta: CoinGecko tier, capabilities, rent, and all 11 providers. */
export function StatusView() {
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  const data = meta.data;
  const byId = new Map((data?.providers ?? []).map((p) => [p.id, p]));
  const activeProviders = data ? data.providers.filter((p) => p.enabled).length : null;

  return (
    <article className={styles["wide"]}>
      <header className={styles["header"]}>
        <h1>Data status</h1>
        <p className={styles["lede"]}>
          Live status read directly from <code>/api/v1/meta</code>: CoinGecko plan tier, server
          capabilities, live Solana account rent, and every swap provider&apos;s readiness.
        </p>
      </header>

      {meta.error !== null ? (
        <p className={styles["warnBox"]} role="alert">
          The API service is not responding right now. Live provider and market status cannot be
          confirmed.
        </p>
      ) : null}

      <dl className={styles["stats"]}>
        <div className={styles["stat"]}>
          <dt>CoinGecko plan</dt>
          <dd className={styles["statVal"]}>{data?.plan.label ?? "Checking…"}</dd>
          <dd className={styles["statNote"]}>
            State: {data ? data.plan.state : "—"} · Precision: {data?.plan.precision ?? "—"}
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Active providers</dt>
          <dd className={styles["statVal"]}>
            {activeProviders === null ? "—" : `${activeProviders} / ${PROVIDER_PROFILES.length}`}
          </dd>
          <dd className={styles["statNote"]}>
            Keyless providers run immediately; keyed ones enable when keys are set
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Order execution</dt>
          <dd className={styles["statVal"]}>
            {data === null ? "—" : data.capabilities.orders ? "Ready" : "Unavailable"}
          </dd>
          <dd className={styles["statNote"]}>
            Sender fast-lane: {data?.capabilities.sender ? "Enabled" : "Standard RPC"}
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt>SPL account rent (live RPC)</dt>
          <dd className={styles["statVal"]}>{lamportsToSol(data?.rent["spl-token"] ?? null)}</dd>
          <dd className={styles["statNote"]}>
            Token-2022: {lamportsToSol(data?.rent["token-2022"] ?? null)}
          </dd>
        </div>
      </dl>

      <section className={styles["section"]} aria-labelledby="providers-status-heading">
        <h2 id="providers-status-heading">Liquidity providers</h2>
        <div className={styles["tableWrap"]}>
          <table className={styles["table"]}>
            <thead>
              <tr>
                <th scope="col">Provider</th>
                <th scope="col">Type</th>
                <th scope="col">Credentials</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {PROVIDER_PROFILES.map((p) => {
                const live = byId.get(p.id);
                const enabled = live?.enabled === true;
                const label =
                  live === undefined
                    ? "Checking…"
                    : enabled
                      ? "Live"
                      : live.needsKey
                        ? "Needs API key"
                        : "Off";
                return (
                  <tr key={p.id}>
                    <td>
                      <Link href={providerPath(p.id)} className={styles["providerCell"]}>
                        <ProviderLogo provider={p.id} label={p.name} size={22} />
                        {p.name}
                      </Link>
                    </td>
                    <td>{p.kindLabel}</td>
                    <td>{p.keyed ? "API key required" : "Keyless"}</td>
                    <td>
                      <span
                        className={cx(
                          styles["pill"],
                          enabled
                            ? styles["pillUp"]
                            : live?.needsKey === true
                              ? styles["pillWarn"]
                              : styles["pillMuted"],
                        )}
                      >
                        {label}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <p className={styles["linksRow"]}>
        <Link href="/methodology">Data &amp; methodology</Link> ·{" "}
        <Link href="/explore?tab=providers">Providers directory</Link> ·{" "}
        <Link href="/">Back to Trade</Link>
      </p>
    </article>
  );
}
