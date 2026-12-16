import styles from "./PageSkeletons.module.css";
import { SkeletonBlock, SkeletonCardList, SkeletonStatGrid, SkeletonTable } from "./Skeleton";

const QUAD = ["q0", "q1", "q2", "q3"] as const;
const FIVE = ["f0", "f1", "f2", "f3", "f4"] as const;
const TEN = ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9"] as const;
const PILLS = ["p0", "p1", "p2", "p3", "p4", "p5"] as const;

function SkeletonMain({
  label,
  children,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
}) {
  return (
    <main id="main" tabIndex={-1} role="status" aria-busy="true">
      <span className={styles["srOnly"]}>{label}</span>
      <div className={styles["stack"]}>{children}</div>
    </main>
  );
}

/** Root / Home route loading skeleton matching Storefront hero + market health + cards. */
export function HomePageSkeleton() {
  return (
    <SkeletonMain label="Loading page…">
      <section className={styles["heroCard"]} aria-hidden="true">
        <div className={styles["heroCol"]}>
          <SkeletonBlock width="w40" height="hSm" shape="pill" />
          <SkeletonBlock width="w80" height="hLg" />
          <SkeletonBlock width="w65" height="hSm" />
          <SkeletonBlock width="w50" height="hSm" />
        </div>
        <SkeletonBlock width="w100" height="hChart" shape="card" />
      </section>

      <div className={styles["splitRow"]} aria-hidden="true">
        <div className={styles["panelCard"]}>
          <SkeletonBlock width="w30" height="hMd" />
          <SkeletonBlock width="w100" height="hChart" shape="card" />
        </div>
        <div className={styles["panelCard"]}>
          <SkeletonBlock width="w40" height="hMd" />
          <SkeletonTable rows={5} label="Loading trending tokens…" compact />
        </div>
      </div>

      <div className={styles["tokenGrid"]} aria-hidden="true">
        {FIVE.map((k) => (
          <div key={k} className={styles["tokenCard"]}>
            <div className={styles["tokenHead"]}>
              <SkeletonBlock avatar="sm" />
              <SkeletonBlock width="w50" height="hSm" />
            </div>
            <SkeletonBlock width="w65" height="hMd" />
            <SkeletonBlock width="w100" shape="card" className={styles["sparkBox"]} />
          </div>
        ))}
      </div>
    </SkeletonMain>
  );
}

/** Explore route loading skeleton: 4 discovery cards + tabs + pills + 5 stats + token grid. */
export function ExplorePageSkeleton() {
  return (
    <SkeletonMain label="Loading Explore tokens…">
      <div className={styles["quadGrid"]} aria-hidden="true">
        {QUAD.map((k) => (
          <div key={k} className={styles["panelCard"]}>
            <SkeletonBlock width="w50" height="hSm" />
            <SkeletonBlock width="w100" height="hSm" />
            <SkeletonBlock width="w80" height="hSm" />
            <SkeletonBlock width="w80" height="hSm" />
          </div>
        ))}
      </div>

      <div className={styles["barRow"]} aria-hidden="true">
        {PILLS.map((k) => (
          <SkeletonBlock key={k} shape="pill" className={styles["pillMd"]} />
        ))}
      </div>

      <div className={styles["flatStatStrip"]} aria-hidden="true">
        {FIVE.map((k) => (
          <div key={k} className={styles["flatStatCard"]}>
            <SkeletonBlock width="w50" height="hXs" />
            <SkeletonBlock width="w65" height="hMd" />
          </div>
        ))}
      </div>

      <div className={styles["tokenGrid"]} aria-hidden="true">
        {TEN.map((k) => (
          <div key={k} className={styles["tokenCard"]}>
            <div className={styles["tokenHead"]}>
              <SkeletonBlock avatar="sm" />
              <SkeletonBlock width="w65" height="hSm" />
            </div>
            <SkeletonBlock width="w50" height="hMd" />
            <SkeletonBlock width="w100" shape="card" className={styles["sparkBox"]} />
          </div>
        ))}
      </div>
    </SkeletonMain>
  );
}

/** Token product route skeleton matching the 2-column institutional chart + sticky swap panel. */
export function TokenPageSkeleton() {
  return (
    <SkeletonMain label="Loading token page…">
      <div className={styles["barRow"]} aria-hidden="true">
        <SkeletonBlock width="w20" height="hXs" />
      </div>

      <div className={styles["tokenProduct"]} aria-hidden="true">
        <div className={styles["tokenMain"]}>
          <div className={styles["panelCard"]}>
            <div className={styles["tokenHead"]}>
              <SkeletonBlock avatar="md" />
              <SkeletonBlock width="w30" height="hMd" />
            </div>
            <SkeletonBlock width="w40" height="hLg" />
            <SkeletonBlock width="w100" height="hChart" shape="card" />
          </div>

          <div className={styles["panelCard"]}>
            <div className={styles["barRow"]}>
              {PILLS.slice(0, 5).map((k) => (
                <SkeletonBlock key={k} shape="pill" className={styles["pillSm"]} />
              ))}
            </div>
            <SkeletonTable rows={4} label="Loading token details…" compact />
          </div>
        </div>

        <aside className={styles["swapCard"]}>
          <div className={styles["barRow"]}>
            <SkeletonBlock width="w30" height="hMd" shape="pill" />
            <SkeletonBlock width="w30" height="hMd" shape="pill" />
          </div>
          <SkeletonBlock width="w100" shape="card" className={styles["inputWell"]} />
          <SkeletonBlock width="w100" shape="card" className={styles["inputWell"]} />
          <SkeletonBlock width="w65" height="hSm" />
          <SkeletonBlock width="w100" shape="pill" className={styles["ctaBar"]} />
        </aside>
      </div>
    </SkeletonMain>
  );
}

/** Perps Analytics route skeleton: global underlyings strip + symbol tabs + orderbook & table. */
export function PerpsPageSkeleton() {
  return (
    <SkeletonMain label="Loading Perps Analytics…">
      <SkeletonBlock width="w30" height="hLg" />
      <SkeletonCardList cards={4} label="Loading global underlyings…" />
      <div className={styles["barRow"]} aria-hidden="true">
        {PILLS.map((k) => (
          <SkeletonBlock key={k} shape="pill" className={styles["pillSm"]} />
        ))}
      </div>
      <div className={styles["panelCard"]} aria-hidden="true">
        <SkeletonTable rows={6} label="Loading live perpetual markets…" />
      </div>
    </SkeletonMain>
  );
}

/** Profile & Portfolio route skeleton: header + tabs + equity/sparkline hero + holdings table. */
export function ProfilePageSkeleton() {
  return (
    <SkeletonMain label="Loading profile…">
      <div className={styles["tokenHead"]} aria-hidden="true">
        <SkeletonBlock avatar="md" />
        <SkeletonBlock width="w30" height="hLg" />
      </div>
      <div className={styles["barRow"]} aria-hidden="true">
        {PILLS.slice(0, 4).map((k) => (
          <SkeletonBlock key={k} shape="pill" className={styles["pillMd"]} />
        ))}
      </div>
      <div className={styles["profileHero"]} aria-hidden="true">
        <div className={styles["heroCol"]}>
          <SkeletonBlock width="w40" height="hXs" />
          <SkeletonBlock width="w65" height="hLg" />
          <SkeletonBlock width="w50" height="hSm" />
        </div>
        <SkeletonBlock width="w100" shape="card" className={styles["chartMini"]} />
      </div>
      <div className={styles["panelCard"]} aria-hidden="true">
        <SkeletonTable rows={5} label="Loading holdings…" />
      </div>
    </SkeletonMain>
  );
}

/** New Tokens launchpad sniper route skeleton. */
export function NewTokensPageSkeleton() {
  return (
    <SkeletonMain label="Loading New Tokens feed…">
      <SkeletonBlock width="w30" height="hLg" />
      <div className={styles["barRow"]} aria-hidden="true">
        {PILLS.slice(0, 5).map((k) => (
          <SkeletonBlock key={k} shape="pill" className={styles["pillSm"]} />
        ))}
      </div>
      <div className={styles["panelCard"]} aria-hidden="true">
        <SkeletonTable rows={7} label="Loading live token launches…" />
      </div>
    </SkeletonMain>
  );
}

/** Detail / utility page skeleton (Providers, Wallet, Order, Report, Compare, Status, Bookmarks). */
export function EntityDetailSkeleton() {
  return (
    <SkeletonMain label="Loading page…">
      <SkeletonBlock width="w40" height="hLg" />
      <SkeletonStatGrid count={4} label="Loading summary metrics…" />
      <div className={styles["panelCard"]} aria-hidden="true">
        <SkeletonTable rows={6} label="Loading details…" />
      </div>
    </SkeletonMain>
  );
}

/** Admin Ops Console route skeleton (rendered inside AdminShell). */
export function AdminPageSkeleton() {
  return (
    <div className={styles["adminWrap"]} role="status" aria-busy="true">
      <span className={styles["srOnly"]}>Loading Ops Console…</span>
      <SkeletonBlock width="w30" height="hLg" />
      <div className={styles["adminKpis"]} aria-hidden="true">
        {QUAD.map((k) => (
          <div key={k} className={styles["panelCard"]}>
            <SkeletonBlock width="w50" height="hXs" />
            <SkeletonBlock width="w65" height="hLg" />
          </div>
        ))}
      </div>
      <div className={styles["panelCard"]} aria-hidden="true">
        <SkeletonTable rows={6} label="Loading console records…" />
      </div>
    </div>
  );
}
