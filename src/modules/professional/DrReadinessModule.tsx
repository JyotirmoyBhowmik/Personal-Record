import React, { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Input, Label, Select, StatusText } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { daysUntil, formatDate, generateId } from '../../lib/utils';

interface DrApp {
  id: string;
  name: string;
  tier: 'Tier-0' | 'Tier-1' | 'Tier-2';
  targetRtoMin: number;
  actualRtoMin: number;
  targetRpoMin: number;
  actualRpoMin: number;
  lastFailoverTest: string;
  backupHealth: 'Verified' | 'Warning' | 'Failed';
}

const DEFAULT_APPS: DrApp[] = [
  { id: 'dr1', name: 'Core Identity & Active Directory', tier: 'Tier-0', targetRtoMin: 15, actualRtoMin: 12, targetRpoMin: 5, actualRpoMin: 5, lastFailoverTest: '2026-10-14', backupHealth: 'Verified' },
  { id: 'dr2', name: 'Payment Gateway & API Hub', tier: 'Tier-0', targetRtoMin: 30, actualRtoMin: 42, targetRpoMin: 5, actualRpoMin: 5, lastFailoverTest: '2026-09-01', backupHealth: 'Verified' },
  { id: 'dr3', name: 'Internal ERP & Billing DB', tier: 'Tier-1', targetRtoMin: 120, actualRtoMin: 95, targetRpoMin: 60, actualRpoMin: 30, lastFailoverTest: '2026-02-10', backupHealth: 'Warning' },
];

export const DrReadinessModule: React.FC = () => {
  const { data: apps, setData, replace } = useModuleState<DrApp[]>('dr-readiness', DEFAULT_APPS);
  const [form, setForm] = useState<Omit<DrApp, 'id'>>({
    name: '',
    tier: 'Tier-1',
    targetRtoMin: 60,
    actualRtoMin: 45,
    targetRpoMin: 15,
    actualRpoMin: 15,
    lastFailoverTest: new Date().toISOString().slice(0, 10),
    backupHealth: 'Verified',
  });

  const stats = useMemo(() => {
    const rtoBreach = apps.filter((a) => a.actualRtoMin > a.targetRtoMin).length;
    const rpoBreach = apps.filter((a) => a.actualRpoMin > a.targetRpoMin).length;
    const staleDrills = apps.filter((a) => Math.abs(daysUntil(a.lastFailoverTest)) > 180).length;
    const healthyBackups = apps.filter((a) => a.backupHealth === 'Verified').length;
    return { rtoBreach, rpoBreach, staleDrills, healthyBackups };
  }, [apps]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setData((prev) => [...prev, { ...form, id: generateId() }]);
    setForm((f) => ({ ...f, name: '' }));
  };

  return (
    <ModuleShell
      moduleId="dr-readiness"
      exportData={apps}
      onImportData={(inc) => {
        if (Array.isArray(inc)) void replace(inc as DrApp[]);
      }}
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Applications Tracked</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{apps.length}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">RTO / RPO Breaches</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
            {stats.rtoBreach + stats.rpoBreach}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Stale Drills (&gt;180d)</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {stats.staleDrills}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Verified Backups</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {stats.healthyBackups}/{apps.length}
          </div>
        </Card>
      </div>

      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground mb-3">Register Workload DR Profile</h2>
        <form onSubmit={handleAdd} className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 items-end">
          <div className="col-span-2">
            <Label htmlFor="dr-name">Application</Label>
            <Input id="dr-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div>
            <Label htmlFor="dr-tier">Tier</Label>
            <Select id="dr-tier" value={form.tier} onChange={(e) => setForm({ ...form, tier: e.target.value as DrApp['tier'] })}>
              <option value="Tier-0">Tier-0</option>
              <option value="Tier-1">Tier-1</option>
              <option value="Tier-2">Tier-2</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="dr-trto">Target RTO (m)</Label>
            <Input id="dr-trto" type="number" value={form.targetRtoMin} onChange={(e) => setForm({ ...form, targetRtoMin: Number(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="dr-arto">Actual RTO (m)</Label>
            <Input id="dr-arto" type="number" value={form.actualRtoMin} onChange={(e) => setForm({ ...form, actualRtoMin: Number(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="dr-trpo">Target RPO (m)</Label>
            <Input id="dr-trpo" type="number" value={form.targetRpoMin} onChange={(e) => setForm({ ...form, targetRpoMin: Number(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="dr-date">Last Failover</Label>
            <Input id="dr-date" type="date" value={form.lastFailoverTest} onChange={(e) => setForm({ ...form, lastFailoverTest: e.target.value })} />
          </div>
          <Button type="submit" className="w-full">
            <Plus className="h-4 w-4" />
            Add
          </Button>
        </form>
      </Card>

      {apps.length === 0 ? (
        <EmptyState title="No DR applications registered" description="Add workloads with RTO/RPO targets and failover drill dates." />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Application</th>
                  <th className="px-4 py-2.5 text-right font-medium">RTO (Actual / Target)</th>
                  <th className="px-4 py-2.5 text-right font-medium">RPO (Actual / Target)</th>
                  <th className="px-4 py-2.5 text-left font-medium">Last Failover Drill</th>
                  <th className="px-4 py-2.5 text-left font-medium">Backup Health</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {apps.map((a) => {
                  const rtoOk = a.actualRtoMin <= a.targetRtoMin;
                  const rpoOk = a.actualRpoMin <= a.targetRpoMin;
                  const ageDays = Math.max(0, -daysUntil(a.lastFailoverTest));
                  return (
                    <tr key={a.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{a.name}</div>
                        <div className="text-xs text-muted-foreground">{a.tier}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        <StatusText tone={rtoOk ? 'ok' : 'danger'}>
                          {a.actualRtoMin}m / {a.targetRtoMin}m
                        </StatusText>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        <StatusText tone={rpoOk ? 'ok' : 'danger'}>
                          {a.actualRpoMin}m / {a.targetRpoMin}m
                        </StatusText>
                      </td>
                      <td className="px-4 py-3 text-xs font-mono tabular-nums">
                        <div>{formatDate(a.lastFailoverTest)}</div>
                        <StatusText tone={ageDays > 180 ? 'warn' : 'ok'}>{ageDays}d ago</StatusText>
                      </td>
                      <td className="px-4 py-3">
                        <Select
                          aria-label={`Backup health for ${a.name}`}
                          value={a.backupHealth}
                          onChange={(e) =>
                            setData((p) =>
                              p.map((x) => (x.id === a.id ? { ...x, backupHealth: e.target.value as DrApp['backupHealth'] } : x)),
                            )
                          }
                          className="h-8 text-xs w-28"
                        >
                          <option value="Verified">Verified</option>
                          <option value="Warning">Warning</option>
                          <option value="Failed">Failed</option>
                        </Select>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button variant="ghost" size="sm" onClick={() => setData((p) => p.filter((x) => x.id !== a.id))} aria-label={`Delete ${a.name}`}>
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </ModuleShell>
  );
};
