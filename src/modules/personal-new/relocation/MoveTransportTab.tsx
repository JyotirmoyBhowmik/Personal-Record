import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, SegmentedTabs } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import { formatINR } from '../../../lib/utils';
import { MoveInventoryPanel } from './MoveInventoryPanel';
import { MoveMoversPanel } from './MoveMoversPanel';
import { MovePackingPanel } from './MovePackingPanel';
import { MoveStayInsurancePanel } from './MoveStayInsurancePanel';
import { MoveTransportSubPanel } from './MoveTransportSubPanel';
import type { MoveTransportBundle } from './moveTypes';

type MoveSubTab = 'inventory' | 'packing' | 'movers' | 'transport' | 'temp_stay' | 'insurance';

interface Props {
  planId: string;
  onParentRefresh?: () => Promise<void>;
}

export const MoveTransportTab: React.FC<Props> = ({ planId, onParentRefresh }) => {
  const [subTab, setSubTab] = useState<MoveSubTab>('inventory');
  const [loading, setLoading] = useState(true);
  const [bundle, setBundle] = useState<MoveTransportBundle | null>(null);
  const [syncingCosts, setSyncingCosts] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(
        `/api/relocation/move-transport?planId=${encodeURIComponent(planId)}`,
        { method: 'GET' },
      );
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Unable to load Move & Transport workspace.');
        return;
      }
      setBundle(data as MoveTransportBundle);
    } catch {
      toast.error('Network error loading Move & Transport data.');
    } finally {
      setLoading(false);
    }
  }, [planId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSavePlanPatch = useCallback(
    async (patch: Record<string, unknown>, successMsg?: string): Promise<boolean> => {
      try {
        const res = await apiFetch('/api/relocation/move-transport', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'upsert_move_plan',
            planId,
            ...patch,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          toast.error(data.error?.message || 'Could not save Move & Transport changes.');
          return false;
        }
        if (successMsg) toast.success(successMsg);
        await loadData();
        return true;
      } catch {
        toast.error('Network error saving Move & Transport changes.');
        return false;
      }
    },
    [planId, loadData],
  );

  const handleSyncCosts = async () => {
    setSyncingCosts(true);
    try {
      const res = await apiFetch('/api/relocation/move-transport', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'sync_costs_to_relocation_costs',
          planId,
          who_pays: 'self',
          reimbursable: true,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not sync costs to Relocation Costs.');
        return;
      }
      toast.success(
        `Synced ${data.syncedCount} Move & Transport cost line(s) into Relocation Costs.`,
      );
      await loadData();
      if (onParentRefresh) await onParentRefresh();
    } catch {
      toast.error('Network error syncing costs.');
    } finally {
      setSyncingCosts(false);
    }
  };

  if (loading && !bundle) {
    return (
      <div className="space-y-3 animate-pulse">
        <div className="h-20 rounded-lg bg-muted" />
        <div className="h-64 rounded-lg bg-muted" />
      </div>
    );
  }

  if (!bundle) {
    return (
      <Card className="p-6 text-sm text-muted-foreground">
        Unable to load Move &amp; Transport data for this plan.
      </Card>
    );
  }

  const syncedTotalEstimate = bundle.linkedModules.syncedCosts.reduce((s, c) => s + c.estimate, 0);

  return (
    <div className="space-y-5">
      {/* Section header + Sync to Relocation Costs primary action */}
      <Card className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="text-sm font-semibold text-foreground flex items-center gap-2">
            <Truck className="h-4 w-4 text-primary" />
            <span>Move &amp; Transport Logistics</span>
          </div>
          <p className="text-xs text-muted-foreground">
            {bundle.plan.origin_city || 'Origin'} → {bundle.plan.dest_city || 'Destination'} ·{' '}
            {bundle.linkedModules.syncedCosts.length} cost line(s) synced to Relocation Costs (
            <span className="font-mono tabular-nums">{formatINR(syncedTotalEstimate)}</span> est.)
          </p>
        </div>

        <Button size="sm" onClick={() => void handleSyncCosts()} disabled={syncingCosts}>
          <RefreshCw className={`h-3.5 w-3.5 ${syncingCosts ? 'animate-spin' : ''}`} />
          <span>{syncingCosts ? 'Syncing Costs...' : 'Sync All Costs to Relocation Costs'}</span>
        </Button>
      </Card>

      <SegmentedTabs<MoveSubTab>
        value={subTab}
        onChange={setSubTab}
        options={[
          { value: 'inventory', label: `1. Move / Sell / Buy (${bundle.items.length})` },
          { value: 'packing', label: `2. Packing (${bundle.boxes.length})` },
          { value: 'movers', label: `3. Movers & Quotes (${bundle.quotes.length})` },
          { value: 'transport', label: '4. Transport' },
          {
            value: 'temp_stay',
            label:
              bundle.stayTimeline.warnings.length > 0
                ? `5. Temp Stay (${bundle.stayTimeline.warnings.length} alert${bundle.stayTimeline.warnings.length === 1 ? '' : 's'})`
                : '5. Temp Stay',
          },
          { value: 'insurance', label: `6. Insurance & Claims (${bundle.movePlan.insurance_claims.damageLog.length})` },
        ]}
      />

      {subTab === 'inventory' && (
        <MoveInventoryPanel
          key={bundle.movePlan.id}
          bundle={bundle}
          onRefresh={loadData}
          onSavePlanPatch={handleSavePlanPatch}
        />
      )}
      {subTab === 'packing' && (
        <MovePackingPanel
          key={bundle.movePlan.id}
          bundle={bundle}
          onRefresh={loadData}
          onSavePlanPatch={handleSavePlanPatch}
        />
      )}
      {subTab === 'movers' && (
        <MoveMoversPanel
          key={bundle.movePlan.id}
          bundle={bundle}
          onRefresh={loadData}
          onSavePlanPatch={handleSavePlanPatch}
        />
      )}
      {subTab === 'transport' && (
        <MoveTransportSubPanel
          key={bundle.movePlan.id}
          bundle={bundle}
          onSavePlanPatch={handleSavePlanPatch}
        />
      )}
      {subTab === 'temp_stay' && (
        <MoveStayInsurancePanel
          key={`${bundle.movePlan.id}-stay`}
          mode="temp_stay"
          bundle={bundle}
          onSavePlanPatch={handleSavePlanPatch}
        />
      )}
      {subTab === 'insurance' && (
        <MoveStayInsurancePanel
          key={`${bundle.movePlan.id}-ins`}
          mode="insurance"
          bundle={bundle}
          onSavePlanPatch={handleSavePlanPatch}
        />
      )}
    </div>
  );
};
