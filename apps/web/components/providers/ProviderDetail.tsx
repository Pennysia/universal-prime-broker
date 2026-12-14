"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useResource } from "../../lib/api/useResource";
import { type ProviderProfile, tokenPath } from "../../lib/providers/catalog";
import { ProviderLogo } from "../ui/ProviderLogo";
import { TokenLogo } from "../ui/TokenLogo";
import styles from "./providers.module.css";

const ICON_PATHS = {
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
    </>
  ),
  x: <path d="M4 4l16 16M20 4L4 20" />,
  docs: (
    <>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" />
      <path d="M8 7.5h8M8 11h6" />
    </>
  ),
} as const;

function ExternalButton({
  href,
  label,
  icon,
}: {
  href: string;
  label: string;
  icon: keyof typeof ICON_PATHS;
}) {
  return (
    <a className={styles["extBtn"]} href={href} target="_blank" rel="noopener noreferrer">
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {ICON_PATHS[icon]}
      </svg>
      <span>{label}</span>
    </a>
  );
}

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
          <ExternalButton href={profile.site} label="Website" icon="globe" />
          {profile.x === undefined ? null : (
            <ExternalButton href={`https://x.com/${profile.x}`} label={`@${profile.x}`} icon="x" />
          )}
          {profile.docs === undefined ? null : (
            <ExternalButton href={profile.docs} label="Docs" icon="docs" />
          )}
        </nav>
      </header>

      <p className={styles["aboutFull"]}>{profile.summary}</p>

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
        <h2 id="diff-heading" className={styles["sectionHeading"]}>
          How it&apos;s different
        </h2>
        <dl className={styles["facts"]}>
          {profile.differences.map((d) => (
            <div key={d.label} className={styles["factRow"]}>
              <dt>{d.label}</dt>
              <dd>{d.text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={styles["section"]} aria-labelledby="how-heading">
        <h2 id="how-heading" className={styles["sectionHeading"]}>
          How Pennysia uses it
        </h2>
        <dl className={styles["facts"]}>
          <div className={styles["factRow"]}>
            <dt>Instruction check</dt>
            <dd>
              Pennysia accepts only one swap instruction from {profile.name}, checks it against an
              explicit program allowlist, and refuses foreign signers, sponsors, or delegate
              approvals.
            </dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>Simulation</dt>
            <dd>
              The composed transaction is simulated on Solana RPC before your wallet is asked to
              sign, and only the exact stored message bytes can be submitted.
            </dd>
          </div>
          <div className={styles["factRow"]}>
            <dt>Ranking</dt>
            <dd>
              Offers from {profile.name} compete side by side with every other enabled provider,
              ranked by what reaches your wallet after priority fees and account rent.
            </dd>
          </div>
        </dl>
      </section>

      <section className={styles["section"]} aria-labelledby="trade-tokens-heading">
        <h2 id="trade-tokens-heading" className={styles["sectionHeading"]}>
          Trade reviewed tokens
        </h2>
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
        <Link href="/how-it-works">Guide &amp; FAQ</Link> ·{" "}
        <Link href="/providers#status">Live status</Link>
      </p>
    </article>
  );
}
