"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { Fragment } from "react";
import { useResource } from "../../lib/api/useResource";
import { type ProviderProfile, tokenPath } from "../../lib/providers/catalog";
import { ProviderLogo } from "../ui/ProviderLogo";
import { TokenLogo } from "../ui/TokenLogo";
import styles from "./providers.module.css";

/** Single provider detail page: live status, official links, differences, and security model. */
export function ProviderDetail({ profile }: { profile: ProviderProfile }) {
  const meta = useResource("meta", (api, signal) => api.meta({ signal }));
  const live = meta.data?.providers.find((p) => p.id === profile.id) ?? null;

  const statusText =
    live === null
      ? "Checking…"
      : live.enabled
        ? "Quoting"
        : live.needsKey
          ? "Needs API key"
          : "Off";

  const statusDetail =
    live === null
      ? "Reading live status from /api/v1/meta"
      : live.enabled
        ? "Active and competing on live swaps on this server"
        : live.needsKey
          ? "Activates automatically once its API key is set in .env"
          : "Disabled on this server";

  return (
    <article className={styles["page"]}>
      <nav className={styles["crumbs"]} aria-label="Breadcrumb">
        <Link href="/providers">Providers</Link>
        <span aria-hidden="true">/</span>
        <span className={styles["crumbCurrent"]} aria-current="page">
          {profile.name}
        </span>
      </nav>

      <header className={styles["detailHead"]}>
        <ProviderLogo provider={profile.id} label={profile.name} size={48} />
        <div className={styles["detailId"]}>
          <h1>{profile.name}</h1>
          <p className={styles["detailKind"]}>{profile.kindLabel}</p>
        </div>
        <nav className={styles["extLinks"]} aria-label={`${profile.name} external links`}>
          <a
            href={profile.site}
            target="_blank"
            rel="noopener noreferrer"
            className={styles["extBtn"]}
          >
            Website ↗
          </a>
          {profile.x === undefined ? null : (
            <a
              href={`https://x.com/${profile.x}`}
              target="_blank"
              rel="noopener noreferrer"
              className={styles["extBtn"]}
            >
              @{profile.x} ↗
            </a>
          )}
          {profile.docs === undefined ? null : (
            <a
              href={profile.docs}
              target="_blank"
              rel="noopener noreferrer"
              className={styles["extBtn"]}
            >
              Docs ↗
            </a>
          )}
        </nav>
      </header>

      <p className={styles["lede"]}>{profile.summary}</p>

      <dl className={styles["stats"]}>
        <div className={styles["stat"]}>
          <dt>Status</dt>
          <dd className={styles["statValue"]}>{statusText}</dd>
          <dd className={styles["statNote"]}>{statusDetail}</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Access</dt>
          <dd className={styles["statValue"]}>{profile.keyed ? "API key" : "Keyless"}</dd>
          <dd className={styles["statNote"]}>
            {profile.keyed
              ? "Server-side credentials only; never exposed to the browser"
              : "Works without credentials"}
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt>On-chain guard</dt>
          <dd className={styles["statValue"]}>Enforced</dd>
          <dd className={styles["statNote"]}>
            Minimum output asserted on-chain and simulated before you sign
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Platform fee</dt>
          <dd className={styles["statValue"]}>0%</dd>
          <dd className={styles["statNote"]}>No Pennysia fee; ranked purely on net output</dd>
        </div>
      </dl>

      <section className={styles["section"]} aria-labelledby="diff-heading">
        <h2 id="diff-heading">How it&apos;s different</h2>
        <dl className={styles["facts"]}>
          {profile.differences.map((d) => (
            <Fragment key={d.label}>
              <dt>{d.label}</dt>
              <dd>{d.text}</dd>
            </Fragment>
          ))}
        </dl>
      </section>

      <section className={styles["section"]} aria-labelledby="how-heading">
        <h2 id="how-heading">How Pennysia uses it</h2>
        <dl className={styles["facts"]}>
          <dt>Instruction check</dt>
          <dd>
            Pennysia accepts only one swap instruction from {profile.name}, checks it against an
            explicit program allowlist, and refuses foreign signers, sponsors, or delegate
            approvals.
          </dd>
          <dt>Simulation</dt>
          <dd>
            The composed transaction is simulated on Solana RPC before your wallet is asked to sign,
            and only the exact stored message bytes can be submitted.
          </dd>
          <dt>Ranking</dt>
          <dd>
            Offers from {profile.name} compete side by side with every other enabled provider,
            ranked by what reaches your wallet after priority fees and account rent.
          </dd>
        </dl>
      </section>

      <section className={styles["section"]} aria-labelledby="trade-tokens-heading">
        <h2 id="trade-tokens-heading">Trade reviewed tokens</h2>
        <ul className={styles["tokens"]}>
          {REVIEWED_TOKENS.map((t) => (
            <li key={t.mint}>
              <Link href={tokenPath(t.symbol)} className={styles["tokenPill"]}>
                <TokenLogo url={t.logoUrl} mint={t.mint} symbol={t.symbol} size={20} />
                {t.symbol}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <p className={styles["footNote"]}>
        <Link href="/providers">All providers</Link> ·{" "}
        <Link href="/how-it-works">How it works</Link> · <Link href="/status">Data status</Link>
      </p>
    </article>
  );
}
