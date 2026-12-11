import React from 'react';
import { useLocation } from 'react-router-dom';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import { KitchenModule } from '../kitchen';
import { MealPlannerModule } from '../personal/MealPlannerModule';
import { ShoppingModule } from '../shopping';
import { StructuredCollectionPanel } from '../shared/StructuredRecordModule';

type KitchenTab = 'pantry' | 'meals' | 'shopping' | 'lpg';

function resolveKitchenTab(search: string): KitchenTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'meals') return 'meals';
  if (tab === 'shopping') return 'shopping';
  if (tab === 'lpg' || tab === 'gas') return 'lpg';
  return 'pantry';
}

export const KitchenWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveKitchenTab(location.search);

  return (
    <ModuleShell moduleId="kitchen">
      <EmbeddedModuleProvider>
        {activeTab === 'pantry' && <KitchenModule />}
        {activeTab === 'meals' && <MealPlannerModule />}
        {activeTab === 'shopping' && <ShoppingModule />}
        {activeTab === 'lpg' && (
          <StructuredCollectionPanel
            apiSlug="kitchen-lpg"
            itemLabel="LPG Cylinder"
            primaryField="cylinderLabel"
            subtitleField="status"
            fields={[
              { key: 'cylinderLabel', label: 'Cylinder Label', kind: 'text', required: true, defaultValue: 'Primary 14.2kg' },
              { key: 'connectedDate', label: 'Connected Date', kind: 'date', required: true },
              { key: 'emptyDate', label: 'Depleted Date', kind: 'date' },
              { key: 'costInr', label: 'Refill Cost (INR)', kind: 'number' },
              {
                key: 'status',
                label: 'Status',
                kind: 'select',
                options: [
                  { value: 'active', label: 'Active' },
                  { value: 'empty', label: 'Empty' },
                  { value: 'spare', label: 'Spare' },
                ],
                defaultValue: 'active',
              },
            ]}
            metrics={[
              { label: 'Cylinder Logs', compute: (rows) => String(rows.length) },
            ]}
          />
        )}
      </EmbeddedModuleProvider>
    </ModuleShell>
  );
};

export default KitchenWorkspace;
