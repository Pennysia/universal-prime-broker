"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useState } from "react";
import { cx } from "../../lib/ui/cx";
import { ThemeToggle } from "../shell/ThemeToggle";
import { AdminAuthGate } from "./AdminAuthGate";
import { AdminConfirmBar } from "./AdminConfirmBar";
import styles from "./AdminConsole.module.css";
import { AdminProvider, useAdmin } from "./AdminContext";
import shell from "./AdminShell.module.css";

interface NavDef {
  readonly href: string;
  readonly label: string;
  readonly exact?: boolean;
}

const NAV_ITEMS: readonly NavDef[] = [
  { href: "/admin", label: "Overview", exact: true },
  { href: "/admin/integrations", label: "Integrations" },
  { href: "/admin/rules", label: "Policy & Rules" },
  { href: "/admin/system", label: "System & Health" },
  { href: "/admin/audit", label: "Audit Log" },
];

function sectionTitle(pathname: string): string {
  if (pathname.startsWith("/admin/integrations")) return "Integrations";
  if (pathname.startsWith("/admin/rules")) return "Policy & Rules";
  if (pathname.startsWith("/admin/system")) return "System & Health";
  if (pathname.startsWith("/admin/audit")) return "Audit Log";
  return "Overview";
}

function AdminShellFrame({ children }: { readonly children: ReactNode }) {
  const pathname = usePathname() ?? "/admin";
  const admin = useAdmin();
  const [drawerOpen, setDrawerOpen] = useState(false);

  if (admin.snapshot === null || admin.kpis === null) {
    return (
      <div className={shell["gateShell"]}>
        <header className={shell["gateTop"]}>
          <div className={shell["brandLink"]}>
            <span className={shell["brandMark"]}>P</span>
            <div className={shell["brandCopy"]}>
              <span className={shell["brandName"]}>Pennysia</span>
              <span className={shell["brandTag"]}>Ops Console</span>
            </div>
          </div>
          <div className={shell["topActions"]}>
            <ThemeToggle />
            <Link href="/" className={shell["footBtn"]}>
              Public App ↗
            </Link>
          </div>
        </header>
        <main id="main" className={shell["gateMain"]}>
          <AdminAuthGate
            busy={admin.authBusy}
            errorKind={admin.gateError?.kind ?? null}
            errorMessage={admin.gateError?.message ?? null}
            onUnlock={admin.unlock}
          />
        </main>
      </div>
    );
  }

  const { snapshot } = admin;
  const paused = snapshot.rules.ordersPaused;

  const badgeFor = (href: string): { value: number; warn?: boolean } | null => {
    if (href === "/admin/integrations") return { value: snapshot.integrations.length };
    if (href === "/admin/rules") {
      return { value: snapshot.overrides.length, warn: snapshot.overrides.length > 0 };
    }
    if (href === "/admin/audit") return { value: snapshot.audit.length };
    return null;
  };

  return (
    <div className={shell["shell"]}>
      {drawerOpen ? (
        <div className={shell["scrim"]} onClick={() => setDrawerOpen(false)} aria-hidden="true" />
      ) : null}

      <aside
        className={cx(shell["sidebar"], drawerOpen && shell["sidebarOpen"])}
        aria-label="Admin console navigation"
      >
        <div className={shell["sidebarHead"]}>
          <Link href="/admin" className={shell["brandLink"]} onClick={() => setDrawerOpen(false)}>
            <span className={shell["brandMark"]}>P</span>
            <div className={shell["brandCopy"]}>
              <span className={shell["brandName"]}>Pennysia</span>
              <span className={shell["brandTag"]}>Ops Console</span>
            </div>
          </Link>
          <button
            type="button"
            className={shell["closeMobileBtn"]}
            onClick={() => setDrawerOpen(false)}
            aria-label="Close navigation"
          >
            ✕
          </button>
        </div>

        <div className={shell["sidebarStatus"]}>
          <span className={shell["statusLabel"]}>
            <span className={paused ? shell["dotPaused"] : shell["dotOk"]} aria-hidden="true" />
            {paused ? "Orders Paused" : "Operational"}
          </span>
          <span className={shell["envChip"]}>{snapshot.system.nodeEnv}</span>
        </div>

        <nav className={shell["navSection"]}>
          <div className={shell["navHeading"]}>Control Plane</div>
          {NAV_ITEMS.map((item) => {
            const active = item.exact
              ? pathname === item.href
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
            const badge = badgeFor(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setDrawerOpen(false)}
                aria-current={active ? "page" : undefined}
                className={cx(shell["navItem"], active && shell["navItemActive"])}
              >
                <span>{item.label}</span>
                {badge !== null ? (
                  <span className={cx(shell["navBadge"], badge.warn && shell["navBadgeWarn"])}>
                    {badge.value}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>

        <div className={shell["sidebarFoot"]}>
          <div className={shell["footRow"]}>
            <ThemeToggle />
            <Link href="/" className={shell["footBtn"]}>
              App ↗
            </Link>
          </div>
          <button type="button" onClick={admin.lock} className={shell["footBtn"]}>
            Lock Console
          </button>
        </div>
      </aside>

      <div className={shell["mainCol"]}>
        <header className={shell["topBar"]}>
          <div className={shell["topLeft"]}>
            <button
              type="button"
              className={shell["menuBtn"]}
              onClick={() => setDrawerOpen(true)}
              aria-label="Open admin navigation"
            >
              ☰
            </button>
            <div className={shell["breadcrumb"]}>
              <span className={shell["crumbRoot"]}>Console</span>
              <span className={shell["crumbSep"]} aria-hidden="true">
                /
              </span>
              <h1 className={shell["pageTitle"]}>{sectionTitle(pathname)}</h1>
            </div>
          </div>

          <div className={shell["topActions"]}>
            <button
              type="button"
              disabled={admin.actionBusy}
              onClick={() => admin.setConfirming("pause_orders")}
              className={cx(styles["btn"], paused ? styles["btnPositive"] : styles["btnDanger"])}
            >
              {paused ? "Resume Orders" : "Pause Orders"}
            </button>
            <button
              type="button"
              disabled={admin.actionBusy || snapshot.overrides.length === 0}
              onClick={() => admin.setConfirming("reset_defaults")}
              className={styles["btn"]}
            >
              Reset Defaults
            </button>
            <button
              type="button"
              disabled={admin.actionBusy}
              onClick={admin.refresh}
              className={styles["btn"]}
            >
              Refresh
            </button>
          </div>
        </header>

        <main id="main" className={shell["content"]}>
          <AdminConfirmBar />
          {children}
        </main>
      </div>
    </div>
  );
}

export function AdminShell({ children }: { readonly children: ReactNode }) {
  return (
    <AdminProvider>
      <AdminShellFrame>{children}</AdminShellFrame>
    </AdminProvider>
  );
}
