"use client";

import type { AdminPatch, AdminSnapshot, AdminToggleSourceKind } from "@upb/core/contract/admin";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type AdminClient,
  AdminClientError,
  adminApi,
  clearToken,
  getStoredToken,
  setStoredToken,
} from "../../lib/admin/client";
import { cx } from "../../lib/ui/cx";
import { AdminAuthGate, type AuthGateErrorKind } from "./AdminAuthGate";
import styles from "./AdminConsole.module.css";
import { AdminHeader, type AdminKpis, type PendingConfirm } from "./AdminHeader";
import { AuditLogPanel } from "./AuditLogPanel";
import { IntegrationsPanel } from "./IntegrationsPanel";
import { RulesPanel } from "./RulesPanel";
import { SystemHealthPanel } from "./SystemHealthPanel";

export type AdminTabId = "integrations" | "rules" | "system" | "audit";

export interface AdminConsoleProps {
  readonly client?: AdminClient;
  readonly initialSnapshot?: AdminSnapshot | null;
  readonly initialToken?: string | null;
  readonly initialTab?: AdminTabId;
}

function classifyGateError(error: unknown): { kind: AuthGateErrorKind; message: string } {
  if (error instanceof AdminClientError) {
    if (error.code === "invalid_token") return { kind: "invalid_token", message: error.message };
    if (error.code === "not_configured") return { kind: "not_configured", message: error.message };
    return { kind: "other", message: error.message };
  }
  return { kind: "other", message: "Unexpected error contacting Admin API." };
}

function summarizeKpis(snapshot: AdminSnapshot): AdminKpis {
  const spot = snapshot.integrations.filter(
    (i) =>
      i.category === "spot_aggregator" ||
      i.category === "spot_escrow" ||
      i.category === "spot_direct_amm",
  );
  const perps = snapshot.integrations.filter((i) => i.category === "perps_venue");
  const infra = snapshot.integrations.filter((i) => i.category === "infrastructure");
  return {
    spotActive: spot.filter((i) => i.active && !i.paused).length,
    spotTotal: spot.length,
    perpsActive: perps.filter((i) => i.active && !i.paused).length,
    perpsTotal: perps.length,
    perpsIds: perps.map((i) => i.id),
    infraConfigured: infra.filter((i) => i.authStatus !== "missing_key").length,
    infraTotal: infra.length,
  };
}

/**
 * Operator-grade Admin Console: Bearer auth gate, Top Operator Bar with kill switch & reset,
 * Overview KPI Strip, and 4 live panels (Integrations, Rules & Variables, System & Health, Audit Log).
 */
export function AdminConsole({
  client = adminApi,
  initialSnapshot = null,
  initialToken = null,
  initialTab = "integrations",
}: AdminConsoleProps) {
  const [token, setToken] = useState<string | null>(initialToken);
  const [snapshot, setSnapshot] = useState<AdminSnapshot | null>(initialSnapshot);
  const [tab, setTab] = useState<AdminTabId>(initialTab);
  const [authBusy, setAuthBusy] = useState(false);
  const [gateError, setGateError] = useState<{ kind: AuthGateErrorKind; message: string } | null>(
    null,
  );
  const [actionBusy, setActionBusy] = useState(false);
  const [toggleBusyId, setToggleBusyId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<PendingConfirm>(null);
  const [statusNotice, setStatusNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(
    null,
  );
  const [rulesError, setRulesError] = useState<string | null>(null);

  const lockConsole = useCallback((error?: { kind: AuthGateErrorKind; message: string }) => {
    clearToken();
    setToken(null);
    setSnapshot(null);
    setConfirming(null);
    setStatusNotice(null);
    setRulesError(null);
    setGateError(error ?? null);
  }, []);

  const fetchSnapshot = useCallback(
    async (bearer: string, persistToken: boolean) => {
      setAuthBusy(true);
      setGateError(null);
      try {
        const next = await client.getState(bearer);
        if (persistToken) setStoredToken(bearer);
        setToken(bearer);
        setSnapshot(next);
      } catch (error) {
        const classified = classifyGateError(error);
        if (classified.kind === "invalid_token") clearToken();
        setToken(null);
        setSnapshot(null);
        setGateError(classified);
      } finally {
        setAuthBusy(false);
      }
    },
    [client],
  );

  useEffect(() => {
    if (initialSnapshot !== null) return;
    const saved = initialToken ?? getStoredToken();
    if (saved !== null) void fetchSnapshot(saved, false);
  }, [fetchSnapshot, initialSnapshot, initialToken]);

  const handleMutationError = useCallback(
    (error: unknown, forRules = false) => {
      if (error instanceof AdminClientError && error.code === "invalid_token") {
        lockConsole({ kind: "invalid_token", message: error.message });
        return;
      }
      const message = error instanceof Error ? error.message : "Operator action failed.";
      if (forRules) setRulesError(message);
      setStatusNotice({ tone: "err", text: message });
    },
    [lockConsole],
  );

  const runAction = async (
    work: () => Promise<AdminSnapshot>,
    successText: string,
    forRules = false,
  ) => {
    if (actionBusy) return;
    setActionBusy(true);
    setConfirming(null);
    setStatusNotice(null);
    if (forRules) setRulesError(null);
    try {
      setSnapshot(await work());
      setStatusNotice({ tone: "ok", text: successText });
    } catch (error) {
      handleMutationError(error, forRules);
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleProvider = async (id: string, kind: AdminToggleSourceKind, paused: boolean) => {
    if (token === null || toggleBusyId !== null) return;
    setToggleBusyId(id);
    setStatusNotice(null);
    try {
      setSnapshot(await client.toggleProvider(token, { id, kind, paused }));
      setStatusNotice({ tone: "ok", text: `${id} ${paused ? "paused" : "enabled"} live.` });
    } catch (error) {
      handleMutationError(error);
    } finally {
      setToggleBusyId(null);
    }
  };

  const kpis = useMemo(() => (snapshot === null ? null : summarizeKpis(snapshot)), [snapshot]);

  if (snapshot === null || kpis === null) {
    return (
      <AdminAuthGate
        busy={authBusy}
        errorKind={gateError?.kind ?? null}
        errorMessage={gateError?.message ?? null}
        onUnlock={(candidate) => void fetchSnapshot(candidate, true)}
      />
    );
  }

  return (
    <div className={styles["console"]}>
      <AdminHeader
        snapshot={snapshot}
        kpis={kpis}
        actionBusy={actionBusy}
        confirming={confirming}
        statusNotice={statusNotice}
        onRequestConfirm={setConfirming}
        onConfirmOrdersPause={() => {
          if (token === null) return;
          const nextPaused = !snapshot.rules.ordersPaused;
          void runAction(
            () => client.setOrdersPaused(token, nextPaused),
            nextPaused ? "All new orders paused." : "Order execution resumed.",
          );
        }}
        onConfirmReset={() => {
          if (token === null) return;
          setRulesError(null);
          void runAction(
            () => client.reset(token),
            "Reset all runtime overrides to .env defaults.",
          );
        }}
        onRefresh={() => {
          if (token === null) return;
          void runAction(() => client.getState(token), "Snapshot refreshed.");
        }}
        onLock={() => lockConsole()}
        onDismissNotice={() => setStatusNotice(null)}
      />

      <div className={styles["tabBar"]} role="tablist" aria-label="Admin sections">
        {(
          [
            ["integrations", "Integrations", snapshot.integrations.length],
            ["rules", "Rules & Variables", snapshot.overrides.length],
            ["system", "System & Health", snapshot.system.rpcEndpointCount],
            ["audit", "Audit Log", snapshot.audit.length],
          ] as const
        ).map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={cx(styles["tabBtn"], tab === id && styles["tabBtnActive"])}
            onClick={() => setTab(id)}
          >
            <span>{label}</span>
            <span className={styles["tabCount"]}>{count}</span>
          </button>
        ))}
      </div>

      {tab === "integrations" ? (
        <IntegrationsPanel
          integrations={snapshot.integrations}
          busyId={toggleBusyId}
          onToggle={(id, kind, paused) => void handleToggleProvider(id, kind, paused)}
        />
      ) : null}

      {tab === "rules" ? (
        <RulesPanel
          rules={snapshot.rules}
          defaults={snapshot.defaults}
          overrides={snapshot.overrides}
          perpsVenueIds={kpis.perpsIds}
          saving={actionBusy}
          serverError={rulesError}
          onSave={async (patch: AdminPatch) => {
            if (token === null) return;
            await runAction(
              () => client.patchConfig(token, patch),
              "Policy rules saved and applied live.",
              true,
            );
          }}
        />
      ) : null}

      {tab === "system" ? (
        <SystemHealthPanel
          system={snapshot.system}
          uptimeSec={snapshot.uptimeSec}
          generatedAt={snapshot.generatedAt}
          rules={snapshot.rules}
          defaults={snapshot.defaults}
          overrides={snapshot.overrides}
        />
      ) : null}

      {tab === "audit" ? <AuditLogPanel audit={snapshot.audit} /> : null}
    </div>
  );
}
