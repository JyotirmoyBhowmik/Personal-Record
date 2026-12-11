import React from 'react';
import { useLocation } from 'react-router-dom';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import { IacDriftCostModule } from '../professional/IacDriftCostModule';
import { StructuredCollectionPanel } from '../shared/StructuredRecordModule';

export const IacFinopsWorkspace: React.FC = () => {
  const location = useLocation();
  const tab = new URLSearchParams(location.search).get('tab');
  const activeTab = tab === 'budgets' ? 'budgets' : 'drift';

  return (
    <ModuleShell moduleId="iac-drift-cost">
      <EmbeddedModuleProvider>
        {activeTab === 'drift' && <IacDriftCostModule />}
        {activeTab === 'budgets' && (
          <StructuredCollectionPanel
            apiSlug="finops-budgets"
            itemLabel="FinOps Budget"
            primaryField="budgetName"
            subtitleField="provider"
            fields={[
              { key: 'budgetName', label: 'Budget Name', kind: 'text', required: true, placeholder: 'Production AWS Monthly Guardrail' },
              {
                key: 'provider',
                label: 'Cloud Provider',
                kind: 'select',
                options: [
                  { value: 'aws', label: 'AWS' },
                  { value: 'gcp', label: 'GCP' },
                  { value: 'azure', label: 'Azure' },
                  { value: 'vercel', label: 'Vercel / Neon' },
                  { value: 'cloudflare', label: 'Cloudflare' },
                ],
                defaultValue: 'aws',
              },
              { key: 'environment', label: 'Environment', kind: 'text', defaultValue: 'production' },
              { key: 'monthlyLimitUsd', label: 'Monthly Limit (USD)', kind: 'number', required: true },
              { key: 'currentSpendUsd', label: 'Current Spend (USD)', kind: 'number', defaultValue: 0 },
              { key: 'alertThresholdPct', label: 'Alert Threshold (%)', kind: 'number', defaultValue: 80 },
              { key: 'periodMonth', label: 'Billing Month (YYYY-MM)', kind: 'text', defaultValue: '2026-12' },
              {
                key: 'status',
                label: 'Status',
                kind: 'select',
                options: [
                  { value: 'healthy', label: 'Healthy' },
                  { value: 'warning', label: 'Warning' },
                  { value: 'breached', label: 'Breached' },
                ],
                defaultValue: 'healthy',
              },
            ]}
            beforeSave={(draft) => {
              const limit = Number(draft.monthlyLimitUsd ?? 0);
              const spend = Number(draft.currentSpendUsd ?? 0);
              const thresh = Number(draft.alertThresholdPct ?? 80);
              const pct = limit > 0 ? (spend / limit) * 100 : 0;
              return {
                status: pct >= 100 ? 'breached' : pct >= thresh ? 'warning' : 'healthy',
              };
            }}
            metrics={[
              {
                label: 'Total Monthly Limit',
                compute: (rows) =>
                  `$${rows.reduce((s, r) => s + Number(r.monthlyLimitUsd ?? 0), 0).toFixed(2)}`,
              },
              {
                label: 'Current Spend',
                compute: (rows) =>
                  `$${rows.reduce((s, r) => s + Number(r.currentSpendUsd ?? 0), 0).toFixed(2)}`,
              },
              {
                label: 'Warning / Breached',
                compute: (rows) =>
                  String(rows.filter((r) => r.status === 'warning' || r.status === 'breached').length),
              },
              { label: 'Budgets', compute: (rows) => String(rows.length) },
            ]}
          />
        )}
      </EmbeddedModuleProvider>
    </ModuleShell>
  );
};

export default IacFinopsWorkspace;
