import React from 'react';
import { useLocation } from 'react-router-dom';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import { FdSipLadderModule } from '../personal/FdSipLadderModule';
import { PortfolioTrackerModule } from '../personal/PortfolioTrackerModule';
import { StructuredCollectionPanel } from '../shared/StructuredRecordModule';
import { formatINR } from '../../lib/utils';

type InvestTab = 'fds-sips' | 'mutual-funds' | 'goals';

function resolveInvestTab(search: string): InvestTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'mutual-funds') return 'mutual-funds';
  if (tab === 'goals') return 'goals';
  return 'fds-sips';
}

export const InvestmentsWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveInvestTab(location.search);

  return (
    <ModuleShell moduleId="investments">
      <EmbeddedModuleProvider>
        {activeTab === 'fds-sips' && <FdSipLadderModule />}
        {activeTab === 'mutual-funds' && <PortfolioTrackerModule />}
        {activeTab === 'goals' && (
          <StructuredCollectionPanel
            apiSlug="investment-goals"
            isSensitive
            itemLabel="Investment Goal"
            primaryField="title"
            subtitleField="priority"
            fields={[
              { key: 'title', label: 'Goal Name', kind: 'text', required: true, placeholder: 'Emergency Fund / House Down Payment' },
              { key: 'targetAmount', label: 'Target Amount (INR)', kind: 'number', required: true },
              { key: 'allocatedAmount', label: 'Allocated Amount (INR)', kind: 'number', defaultValue: 0 },
              { key: 'targetDate', label: 'Target Date', kind: 'date' },
              {
                key: 'priority',
                label: 'Priority',
                kind: 'select',
                options: [
                  { value: 'low', label: 'Low' },
                  { value: 'medium', label: 'Medium' },
                  { value: 'high', label: 'High' },
                  { value: 'critical', label: 'Critical' },
                ],
                defaultValue: 'medium',
              },
              {
                key: 'status',
                label: 'Status',
                kind: 'select',
                options: [
                  { value: 'active', label: 'Active' },
                  { value: 'achieved', label: 'Achieved' },
                  { value: 'paused', label: 'Paused' },
                ],
                defaultValue: 'active',
              },
            ]}
            metrics={[
              {
                label: 'Total Target',
                compute: (rows) =>
                  formatINR(rows.reduce((s, r) => s + Number(r.targetAmount ?? 0), 0)),
              },
              {
                label: 'Allocated So Far',
                compute: (rows) =>
                  formatINR(rows.reduce((s, r) => s + Number(r.allocatedAmount ?? 0), 0)),
              },
              {
                label: 'Overall Funding',
                compute: (rows) => {
                  const target = rows.reduce((s, r) => s + Number(r.targetAmount ?? 0), 0);
                  const alloc = rows.reduce((s, r) => s + Number(r.allocatedAmount ?? 0), 0);
                  return target > 0 ? `${Math.min(100, Math.round((alloc / target) * 100))}%` : '0%';
                },
              },
              {
                label: 'Active Goals',
                compute: (rows) => String(rows.filter((r) => r.status === 'active').length),
              },
            ]}
          />
        )}
      </EmbeddedModuleProvider>
    </ModuleShell>
  );
};

export default InvestmentsWorkspace;
