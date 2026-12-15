"use client";

import type { AdminPatch, AdminSnapshot, AdminToggleSourceKind } from "@upb/core/contract/admin";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  type AdminClient,
  AdminClientError,
  adminApi,
  clearToken,
  getStoredToken,
  setStoredToken,
} from "../../lib/admin/client";
import type { AuthGateErrorKind } from "./AdminAuthGate";
import type { AdminKpis, PendingConfirm } from "./AdminHeader";

export interface AdminContextValue {
  readonly snapshot: AdminSnapshot | null;
  readonly kpis: AdminKpis | null;
  readonly authBusy: boolean;
  readonly gateError: { readonly kind: AuthGateErrorKind; readonly message: string } | null;
  readonly actionBusy: boolean;
  readonly toggleBusyId: string | null;
  readonly confirming: PendingConfirm;
  readonly statusNotice: { readonly tone: "ok" | "err"; readonly text: string } | null;
  readonly rulesError: string | null;
  readonly unlock: (token: string) => void;
  readonly lock: () => void;
  readonly refresh: () => void;
  readonly setConfirming: (next: PendingConfirm) => void;
  readonly confirmOrdersPause: () => void;
  readonly confirmReset: () => void;
  readonly toggleProvider: (id: string, kind: AdminToggleSourceKind, paused: boolean) => void;
  readonly saveRules: (patch: AdminPatch) => Promise<void>;
  readonly dismissNotice: () => void;
}

const AdminContext = createContext<AdminContextValue | null>(null);

function classifyGateError(error: unknown): { kind: AuthGateErrorKind; message: string } {
  if (error instanceof AdminClientError) {
    if (error.code === "invalid_token") return { kind: "invalid_token", message: error.message };
    if (error.code === "not_configured") return { kind: "not_configured", message: error.message };
    return { kind: "other", message: error.message };
  }
  return { kind: "other", message: "Unexpected error contacting Admin API." };
}

export function summarizeAdminKpis(snapshot: AdminSnapshot): AdminKpis {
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

export interface AdminProviderProps {
  readonly client?: AdminClient;
  readonly initialSnapshot?: AdminSnapshot | null;
  readonly initialToken?: string | null;
  readonly children: React.ReactNode;
}

export function AdminProvider({
  client = adminApi,
  initialSnapshot = null,
  initialToken = null,
  children,
}: AdminProviderProps) {
  const [token, setToken] = useState<string | null>(initialToken);
  const [snapshot, setSnapshot] = useState<AdminSnapshot | null>(initialSnapshot);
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

  // Keep Admin Console synced with live API counters, fills, and rules every 30s while visible.
  useEffect(() => {
    if (initialSnapshot !== null || token === null || typeof window === "undefined") return;
    let active = true;
    const poll = () => {
      if (!active || document.visibilityState !== "visible") return;
      void client
        .getState(token)
        .then((next) => {
          if (active) setSnapshot(next);
        })
        .catch(() => {
          // Transient poll failures keep the current snapshot visible until manual refresh.
        });
    };
    const id = window.setInterval(poll, 30_000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [client, initialSnapshot, token]);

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

  const runAction = useCallback(
    async (work: () => Promise<AdminSnapshot>, successText: string, forRules = false) => {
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
    },
    [actionBusy, handleMutationError],
  );

  const toggleProvider = useCallback(
    (id: string, kind: AdminToggleSourceKind, paused: boolean) => {
      if (token === null || toggleBusyId !== null) return;
      void (async () => {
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
      })();
    },
    [client, handleMutationError, toggleBusyId, token],
  );

  const kpis = useMemo(() => (snapshot === null ? null : summarizeAdminKpis(snapshot)), [snapshot]);

  const value: AdminContextValue = {
    snapshot,
    kpis,
    authBusy,
    gateError,
    actionBusy,
    toggleBusyId,
    confirming,
    statusNotice,
    rulesError,
    unlock: (candidate) => void fetchSnapshot(candidate, true),
    lock: () => lockConsole(),
    refresh: () => {
      if (token === null) return;
      void runAction(() => client.getState(token), "Snapshot refreshed.");
    },
    setConfirming,
    confirmOrdersPause: () => {
      if (token === null || snapshot === null) return;
      const nextPaused = !snapshot.rules.ordersPaused;
      void runAction(
        () => client.setOrdersPaused(token, nextPaused),
        nextPaused ? "All new orders paused." : "Order execution resumed.",
      );
    },
    confirmReset: () => {
      if (token === null) return;
      setRulesError(null);
      void runAction(() => client.reset(token), "Reset all runtime overrides to .env defaults.");
    },
    toggleProvider,
    saveRules: async (patch: AdminPatch) => {
      if (token === null) return;
      await runAction(
        () => client.patchConfig(token, patch),
        "Policy rules saved and applied live.",
        true,
      );
    },
    dismissNotice: () => setStatusNotice(null),
  };

  return <AdminContext.Provider value={value}>{children}</AdminContext.Provider>;
}

export function useAdmin(): AdminContextValue {
  const ctx = useContext(AdminContext);
  if (ctx === null) throw new Error("useAdmin must be used inside AdminProvider");
  return ctx;
}
