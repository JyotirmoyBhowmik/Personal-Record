import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card, SegmentedTabs } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import { JoiningAccessPlanPanel } from './JoiningAccessPlanPanel';
import { JoiningOnboardingPanel } from './JoiningOnboardingPanel';
import type { JoiningBundleResponse } from './settleJoiningTypes';

type JoiningSubTab = 'onboarding' | 'access_log' | 'plan_30_60_90';

interface Props {
  planId: string;
}

export const JoiningAccessTab: React.FC<Props> = ({ planId }) => {
  const [subTab, setSubTab] = useState<JoiningSubTab>('onboarding');
  const [loading, setLoading] = useState(true);
  const [bundle, setBundle] = useState<JoiningBundleResponse | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/relocation/joining?planId=${encodeURIComponent(planId)}`, {
        method: 'GET',
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Unable to load Joining & Access workspace.');
        return;
      }
      setBundle(data as JoiningBundleResponse);
    } catch {
      toast.error('Network error loading Joining & Access workspace.');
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
        Unable to load Joining &amp; Access data for this relocation plan.
      </Card>
    );
  }

  const overdueLabel =
    bundle.accessSummary.overdueCount > 0
      ? ` · ${bundle.accessSummary.overdueCount} overdue`
      : '';

  return (
    <div className="space-y-4">
      <SegmentedTabs<JoiningSubTab>
        value={subTab}
        onChange={setSubTab}
        options={[
          { value: 'onboarding', label: 'Before Joining, BGV & Day 1/Week 1' },
          {
            value: 'access_log',
            label: `Access Request Log (${bundle.accessSummary.total}${overdueLabel})`,
          },
          { value: 'plan_30_60_90', label: '30-60-90 Plan' },
        ]}
      />

      {subTab === 'onboarding' && (
        <JoiningOnboardingPanel
          key={`onb-${planId}`}
          planId={planId}
          beforeJoiningDocs={bundle.joiningPlan.before_joining_docs}
          bgvTracker={bundle.joiningPlan.bgv_tracker}
          dayOneWeekOne={bundle.joiningPlan.day_one_week_one}
          insuranceEnrolmentDeadline={bundle.joiningPlan.insurance_enrolment_deadline}
          itRoleMode={bundle.joiningPlan.it_role_mode}
          itPrivilegedAccess={bundle.joiningPlan.it_privileged_access}
          linkedSummary={bundle.linkedSummary}
          onRefresh={loadData}
        />
      )}

      {subTab === 'access_log' && (
        <JoiningAccessPlanPanel
          key={`acc-${planId}`}
          mode="access_log"
          planId={planId}
          accessRequests={bundle.accessRequests}
          plan306090={bundle.joiningPlan.plan_30_60_90}
          recentJournalEntries={bundle.linkedSummary.recentJournalEntries}
          onRefresh={loadData}
        />
      )}

      {subTab === 'plan_30_60_90' && (
        <JoiningAccessPlanPanel
          key={`p306090-${planId}`}
          mode="plan_30_60_90"
          planId={planId}
          accessRequests={bundle.accessRequests}
          plan306090={bundle.joiningPlan.plan_30_60_90}
          recentJournalEntries={bundle.linkedSummary.recentJournalEntries}
          onRefresh={loadData}
        />
      )}
    </div>
  );
};
