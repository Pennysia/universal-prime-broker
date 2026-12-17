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
  readonly icon: "overview" | "integrations" | "features" | "rules" | "system" | "audit";
  readonly exact?: boolean;
}

const NAV_ITEMS: readonly NavDef[] = [
  { href: "/admin", label: "Overview", icon: "overview", exact: true },
  { href: "/admin/integrations", label: "Integrations", icon: "integrations" },
  { href: "/admin/features", label: "Features", icon: "features" },
  { href: "/admin/rules", label: "Rules", icon: "rules" },
  { href: "/admin/system", label: "System", icon: "system" },
  { href: "/admin/audit", label: "Audit", icon: "audit" },
];

function NavIcon({ kind }: { readonly kind: NavDef["icon"] }) {
  return (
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
      {kind === "overview" ? (
        <>
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </>
      ) : null}
      {kind === "integrations" ? (
        <>
          <path d="M12 2v6" />
          <path d="M12 16v6" />
          <path d="M4.93 4.93l4.24 4.24" />
          <path d="M14.83 14.83l4.24 4.24" />
          <circle cx="12" cy="12" r="3" />
        </>
      ) : null}
      {kind === "features" ? (
        <>
          <polygon points="12 2 2 7 12 12 22 7 12 2" />
          <polyline points="2 12 12 17 22 12" />
          <polyline points="2 17 12 22 22 17" />
        </>
      ) : null}
      {kind === "rules" ? (
        <>
          <line x1="4" y1="6" x2="20" y2="6" />
          <line x1="4" y1="12" x2="20" y2="12" />
          <line x1="4" y1="18" x2="20" y2="18" />
          <circle cx="9" cy="6" r="2" fill="currentColor" />
          <circle cx="15" cy="12" r="2" fill="currentColor" />
          <circle cx="11" cy="18" r="2" fill="currentColor" />
        </>
      ) : null}
      {kind === "system" ? <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" /> : null}
      {kind === "audit" ? (
        <>
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="8" y1="13" x2="16" y2="13" />
          <line x1="8" y1="17" x2="13" y2="17" />
        </>
      ) : null}
    </svg>
  );
}

function sectionTitle(pathname: string): string {
  if (pathname.startsWith("/admin/integrations")) return "Integrations";
  if (pathname.startsWith("/admin/features")) return "Features & Config";
  if (pathname.startsWith("/admin/rules")) return "Rules & Limits";
  if (pathname.startsWith("/admin/system")) return "System";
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
              App ↗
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
    if (href === "/admin/features" && (snapshot.features?.length ?? 0) > 0) {
      return { value: snapshot.features?.length ?? 0 };
    }
    if (href === "/admin/rules" && snapshot.overrides.length > 0) {
      return { value: snapshot.overrides.length, warn: true };
    }
    if (href === "/admin/audit" && snapshot.audit.length > 0) {
      return { value: snapshot.audit.length };
    }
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
              <span className={shell["brandTag"]}>Ops</span>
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
          <div className={shell["navHeading"]}>Console</div>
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
                <span className={shell["navIcon"]}>
                  <NavIcon kind={item.icon} />
                </span>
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
          <ThemeToggle />
          <Link href="/" className={shell["footBtn"]}>
            App ↗
          </Link>
          <button type="button" onClick={admin.lock} className={shell["footBtn"]}>
            Lock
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
            <h1 className={shell["pageTitle"]}>{sectionTitle(pathname)}</h1>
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
            {snapshot.overrides.length > 0 ? (
              <button
                type="button"
                disabled={admin.actionBusy}
                onClick={() => admin.setConfirming("reset_defaults")}
                className={styles["btn"]}
              >
                Reset ({snapshot.overrides.length})
              </button>
            ) : null}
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
