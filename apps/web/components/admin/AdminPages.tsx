"use client";

import { useAdmin } from "./AdminContext";
import { AuditLogPanel } from "./AuditLogPanel";
import { FeaturesCatalogPanel } from "./FeaturesCatalogPanel";
import { IntegrationsPanel } from "./IntegrationsPanel";
import { RulesPanel } from "./RulesPanel";
import { SystemHealthPanel } from "./SystemHealthPanel";

export function AdminIntegrationsView() {
  const admin = useAdmin();
  if (admin.snapshot === null) return null;
  return (
    <IntegrationsPanel
      integrations={admin.snapshot.integrations}
      busyId={admin.toggleBusyId}
      onToggle={admin.toggleProvider}
    />
  );
}

export function AdminFeaturesView() {
  const admin = useAdmin();
  if (admin.snapshot === null) return null;
  return (
    <FeaturesCatalogPanel
      features={admin.snapshot.features ?? []}
      rules={admin.snapshot.rules}
      overrides={admin.snapshot.overrides}
    />
  );
}

export function AdminRulesView() {
  const admin = useAdmin();
  if (admin.snapshot === null || admin.kpis === null) return null;
  return (
    <RulesPanel
      rules={admin.snapshot.rules}
      defaults={admin.snapshot.defaults}
      overrides={admin.snapshot.overrides}
      perpsVenueIds={admin.kpis.perpsIds}
      saving={admin.actionBusy}
      serverError={admin.rulesError}
      onSave={admin.saveRules}
    />
  );
}

export function AdminSystemView() {
  const admin = useAdmin();
  if (admin.snapshot === null) return null;
  return (
    <SystemHealthPanel
      system={admin.snapshot.system}
      uptimeSec={admin.snapshot.uptimeSec}
      generatedAt={admin.snapshot.generatedAt}
      rules={admin.snapshot.rules}
      defaults={admin.snapshot.defaults}
      overrides={admin.snapshot.overrides}
    />
  );
}

export function AdminAuditView() {
  const admin = useAdmin();
  if (admin.snapshot === null) return null;
  return <AuditLogPanel audit={admin.snapshot.audit} />;
}
