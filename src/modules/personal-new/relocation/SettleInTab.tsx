import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card, SegmentedTabs } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import { SettleInKycPanel } from './SettleInKycPanel';
import { SettleInLocalLifePanel } from './SettleInLocalLifePanel';
import { SettleInUtilitiesNetworkPanel } from './SettleInUtilitiesNetworkPanel';
import type { SettleInBundleResponse } from './settleJoiningTypes';

type SettleSubTab = 'kyc' | 'utilities_network' | 'local_life';

interface Props {
  planId: string;
  onParentRefresh?: () => Promise<void>;
}

export const SettleInTab: React.FC<Props> = ({ planId, onParentRefresh }) => {
  const [subTab, setSubTab] = useState<SettleSubTab>('kyc');
  const [loading, setLoading] = useState(true);
  const [bundle, setBundle] = useState<SettleInBundleResponse | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/relocation/settle-in?planId=${encodeURIComponent(planId)}`, {
        method: 'GET',
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Unable to load Settle-in workspace.');
        return;
      }
      setBundle(data as SettleInBundleResponse);
    } catch {
      toast.error('Network error loading Settle-in workspace.');
    } finally {
      setLoading(false);
    }
  }, [planId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (loading && !bundle) {
    return (
      <div className="space-y-3 animate-pulse">
        <div className="h-12 rounded-lg bg-muted" />
        <div className="h-64 rounded-lg bg-muted" />
      </div>
    );
  }

  if (!bundle) {
    return (
      <Card className="p-6 text-sm text-muted-foreground">
        Unable to load Settle-in data for this relocation plan.
      </Card>
    );
  }

  const verifiedKycCount = bundle.kycEntries.filter((e) => e.status === 'verified').length;

  return (
    <div className="space-y-4">
      <SegmentedTabs<SettleSubTab>
        value={subTab}
        onChange={setSubTab}
        options={[
          { value: 'kyc', label: `Address & KYC (${verifiedKycCount}/${bundle.kycEntries.length})` },
          { value: 'utilities_network', label: 'Utilities & Home Network' },
          { value: 'local_life', label: 'Local Life, Health & School' },
        ]}
      />

      {subTab === 'kyc' && (
        <SettleInKycPanel
          key={`kyc-${planId}`}
          planId={planId}
          entries={bundle.kycEntries}
          autoTaskPreviews={bundle.autoTaskPreviews}
          onRefresh={loadData}
          onParentRefresh={onParentRefresh}
        />
      )}

      {subTab === 'utilities_network' && (
        <SettleInUtilitiesNetworkPanel
          key={`util-${planId}`}
          planId={planId}
          utilities={bundle.settleInPlan.utilities_services}
          homeNetwork={bundle.settleInPlan.home_network_plan}
          assetDevices={bundle.linkedData.assetDevices}
          ipamSites={bundle.linkedData.ipamSites}
          ipamSubnets={bundle.linkedData.ipamSubnets}
          onRefresh={loadData}
          onParentRefresh={onParentRefresh}
        />
      )}

      {subTab === 'local_life' && (
        <SettleInLocalLifePanel
          key={`local-${planId}`}
          planId={planId}
          destCity={bundle.plan.dest_city}
          destState={bundle.plan.dest_state}
          localLife={bundle.settleInPlan.local_life}
          stateLocalRule={bundle.stateLocalRule}
          healthDoctors={bundle.linkedData.healthDoctors}
          onRefresh={loadData}
        />
      )}
    </div>
  );
};
