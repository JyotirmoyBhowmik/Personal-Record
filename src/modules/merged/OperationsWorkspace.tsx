import React from 'react';
import { useLocation } from 'react-router-dom';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import { RunbookAssistantModule } from '../professional/RunbookAssistantModule';
import { NetworkChangePlannerModule } from '../professional/NetworkChangePlannerModule';
import { DrReadinessModule } from '../professional/DrReadinessModule';

type OperationsTab = 'runbooks' | 'changes' | 'dr';

function resolveOperationsTab(search: string): OperationsTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'changes') return 'changes';
  if (tab === 'dr') return 'dr';
  return 'runbooks';
}

export const OperationsWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveOperationsTab(location.search);

  return (
    <ModuleShell moduleId="operations">
      <EmbeddedModuleProvider>
        {activeTab === 'runbooks' && <RunbookAssistantModule />}
        {activeTab === 'changes' && <NetworkChangePlannerModule />}
        {activeTab === 'dr' && <DrReadinessModule />}
      </EmbeddedModuleProvider>
    </ModuleShell>
  );
};

export default OperationsWorkspace;
