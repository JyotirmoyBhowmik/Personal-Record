import React, { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  Bell,
  Plus,
  Trash2,
  TrendingUp,
  Upload,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { EmbeddedModuleProvider, ModuleShell } from '../../components/layout/ModuleShell';
import { Badge, Button, Card, Input, Label, Select, Textarea } from '../../components/ui/primitives';
import { IacDriftCostModule } from '../professional/IacDriftCostModule';
import { usePostgresCollection } from '../../hooks/usePostgresCollection';
import { apiFetch } from '../../lib/csrf-client';
import { computeFinopsRunRateForecast } from '../../lib/engines/professionalModulesEngine';

interface FinopsBudgetRow {
  id: string;
  budgetName: string;
  provider: string;
  cloudAccount?: string | null;
  costTag?: string | null;
  environment: string;
  monthlyLimitUsd: number | string;
  currentSpendUsd: number | string;
  actualSpendUsd?: number | string;
  forecastSpendUsd?: number | string;
  alertThresholdPct: number | string;
  periodMonth: string;
  lastImportAt?: string | null;
  status: 'healthy' | 'warning' | 'breached';
}

const FinopsBudgetsPanel: React.FC = () => {
  const col = usePostgresCollection<FinopsBudgetRow>('finops-budgets', { pageSize: 100 });

  const [form, setForm] = useState({
    budgetName: '',
    provider: 'aws',
    cloudAccount: '',
    costTag: 'env:prod',
    environment: 'production',
    monthlyLimitUsd: '1000',
    currentSpendUsd: '0',
    alertThresholdPct: '80',
    periodMonth: new Date().toISOString().slice(0, 7),
  });

  // Cost export uploader
  const [importBudgetId, setImportBudgetId] = useState('');
  const [importFormat, setImportFormat] = useState<'csv' | 'json'>('csv');
  const [importRaw, setImportRaw] = useState('');
  const [dayOfMonth, setDayOfMonth] = useState(String(new Date().getUTCDate()));
  const [importing, setImporting] = useState(false);

  const todayDay = Math.max(1, Number(dayOfMonth) || new Date().getUTCDate());
  const daysInCurrentMonth = new Date(
    Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 0),
  ).getUTCDate();

  const enriched = useMemo(
    () =>
      col.items.map((b) => {
        const actual = Number(b.actualSpendUsd ?? b.currentSpendUsd ?? 0);
        const limit = Number(b.monthlyLimitUsd ?? 0);
        const threshold = Number(b.alertThresholdPct ?? 80);
        const computed = computeFinopsRunRateForecast({
          actualSpendUsd: actual,
          monthlyLimitUsd: limit,
          alertThresholdPct: threshold,
          dayOfMonth: todayDay,
          daysInMonth: daysInCurrentMonth,
        });
        const storedForecast = Number(b.forecastSpendUsd ?? 0);
        return {
          ...b,
          actual,
          limit,
          forecast: storedForecast > 0 ? storedForecast : computed.forecastSpendUsd,
          dailyRunRate: computed.dailyRunRateUsd,
          utilizationPct: computed.utilizationPct,
          forecastPct:
            limit > 0
              ? Number((((storedForecast > 0 ? storedForecast : computed.forecastSpendUsd) / limit) * 100).toFixed(1))
              : 0,
        };
      }),
    [col.items, todayDay, daysInCurrentMonth],
  );

  const totals = useMemo(() => {
    const limit = enriched.reduce((s, b) => s + b.limit, 0);
    const actual = enriched.reduce((s, b) => s + b.actual, 0);
    const forecast = enriched.reduce((s, b) => s + b.forecast, 0);
    const alerts = enriched.filter((b) => b.status === 'warning' || b.status === 'breached').length;
    return { limit, actual, forecast, alerts };
  }, [enriched]);

  const handleCreateBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.budgetName.trim()) return toast.error('Budget name is required.');
    const limit = Number(form.monthlyLimitUsd || 0);
    const actual = Number(form.currentSpendUsd || 0);
    const threshold = Number(form.alertThresholdPct || 80);
    const forecast = computeFinopsRunRateForecast({
      actualSpendUsd: actual,
      monthlyLimitUsd: limit,
      alertThresholdPct: threshold,
      dayOfMonth: todayDay,
      daysInMonth: daysInCurrentMonth,
    });
    await col.createItem({
      budgetName: form.budgetName.trim(),
      provider: form.provider,
      cloudAccount: form.cloudAccount.trim() || null,
      costTag: form.costTag.trim() || null,
      environment: form.environment.trim() || 'production',
      monthlyLimitUsd: limit,
      currentSpendUsd: actual,
      actualSpendUsd: actual,
      forecastSpendUsd: forecast.forecastSpendUsd,
      alertThresholdPct: threshold,
      periodMonth: form.periodMonth,
      status: forecast.status,
    });
    setForm((prev) => ({ ...prev, budgetName: '', currentSpendUsd: '0' }));
    toast.success('FinOps monthly budget created.');
  };

  const handleImportCosts = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = importBudgetId || col.items[0]?.id;
    if (!targetId) return toast.error('Create or select a FinOps budget first.');
    if (!importRaw.trim()) return toast.error('Paste or upload a CSV/JSON cost export.');
    setImporting(true);
    try {
      const res = await apiFetch('/api/finops/import-costs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          budgetId: targetId,
          format: importFormat,
          rawContent: importRaw,
          dayOfMonth: todayDay,
          daysInMonth: daysInCurrentMonth,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        importSummary?: { rowCount: number; totalUsd: number };
        forecast?: { forecastSpendUsd: number; status: string };
        error?: { message?: string };
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.error?.message || `Import failed (HTTP ${res.status})`);
      }
      toast.success(
        `Imported ${json.importSummary?.rowCount ?? 0} cost rows ($${json.importSummary?.totalUsd?.toFixed(2)}). EOM Forecast: $${json.forecast?.forecastSpendUsd?.toFixed(2)} (${json.forecast?.status}).`,
      );
      setImportRaw('');
      await col.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Cost import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    const text = await file.text();
    setImportFormat(file.name.toLowerCase().endsWith('.json') ? 'json' : 'csv');
    setImportRaw(text);
  };

  return (
    <div className="space-y-5">
      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="p-3">
          <div className="text-[11px] text-muted-foreground">Monthly Limit</div>
          <div className="text-lg font-semibold tabular-nums">${totals.limit.toFixed(2)}</div>
        </Card>
        <Card className="p-3">
          <div className="text-[11px] text-muted-foreground">Actual Spend</div>
          <div className="text-lg font-semibold tabular-nums">${totals.actual.toFixed(2)}</div>
        </Card>
        <Card className="p-3">
          <div className="text-[11px] text-muted-foreground">Run-Rate Forecast</div>
          <div className={`text-lg font-semibold tabular-nums ${totals.forecast > totals.limit && totals.limit > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
            ${totals.forecast.toFixed(2)}
          </div>
        </Card>
        <Card className="p-3">
          <div className="text-[11px] text-muted-foreground">Active Alerts (Reminder Engine)</div>
          <div className={`text-lg font-semibold tabular-nums ${totals.alerts > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
            {totals.alerts}
          </div>
        </Card>
      </div>

      {totals.alerts > 0 && (
        <Card className="p-3 border-amber-500/40 bg-amber-500/5 flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400">
          <Bell className="h-4 w-4 shrink-0" />
          <span>
            {totals.alerts} cloud budget(s) have crossed their alert threshold or forecast limit and are automatically surfaced in Calendar &amp; Reminders.
          </span>
        </Card>
      )}

      {/* Actual vs Forecast vs Limit Chart */}
      {enriched.length > 0 && (
        <Card className="p-4 space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <TrendingUp className="h-4 w-4 text-primary" />
            <span>Actual vs Run-Rate Forecast vs Monthly Limit (USD)</span>
          </div>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={enriched}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                <XAxis dataKey="budgetName" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val) => `$${Number(val ?? 0).toFixed(2)}`} />
                <Bar dataKey="actual" name="Actual Spend" fill="#3b82f6" radius={[3, 3, 0, 0]} />
                <Bar dataKey="forecast" name="Run-Rate Forecast" fill="#f59e0b" radius={[3, 3, 0, 0]} />
                <Bar dataKey="limit" name="Monthly Limit" fill="#10b981" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Create Monthly Budget */}
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-semibold text-foreground">Add Cloud Budget (Account / Cost Tag)</h3>
          <form onSubmit={(e) => void handleCreateBudget(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Input
              value={form.budgetName}
              onChange={(e) => setForm({ ...form, budgetName: e.target.value })}
              placeholder="Budget Name (AWS Prod Core)"
              required
            />
            <Select value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })}>
              <option value="aws">AWS</option>
              <option value="gcp">GCP</option>
              <option value="azure">Azure</option>
              <option value="vercel">Vercel / Neon</option>
              <option value="cloudflare">Cloudflare</option>
            </Select>
            <Input
              value={form.cloudAccount}
              onChange={(e) => setForm({ ...form, cloudAccount: e.target.value })}
              placeholder="Cloud Account ID / Project"
            />
            <Input
              value={form.costTag}
              onChange={(e) => setForm({ ...form, costTag: e.target.value })}
              placeholder="Cost Tag (e.g. team:platform)"
            />
            <Input
              type="number"
              step="0.01"
              value={form.monthlyLimitUsd}
              onChange={(e) => setForm({ ...form, monthlyLimitUsd: e.target.value })}
              placeholder="Monthly Limit (USD)"
              required
            />
            <Input
              type="number"
              value={form.alertThresholdPct}
              onChange={(e) => setForm({ ...form, alertThresholdPct: e.target.value })}
              placeholder="Alert Threshold %"
            />
            <Input
              value={form.periodMonth}
              onChange={(e) => setForm({ ...form, periodMonth: e.target.value })}
              placeholder="YYYY-MM"
            />
            <Button type="submit" size="sm">
              <Plus className="h-3.5 w-3.5" />
              <span>Save Budget</span>
            </Button>
          </form>
        </Card>

        {/* Upload Cost Export (CSV/JSON) */}
        <Card className="p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Upload className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">Import Cost Export (CSV / JSON) &amp; Run-Rate Forecast</h3>
          </div>
          <form onSubmit={(e) => void handleImportCosts(e)} className="space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <Select value={importBudgetId} onChange={(e) => setImportBudgetId(e.target.value)}>
                {col.items.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.budgetName}
                  </option>
                ))}
              </Select>
              <Select value={importFormat} onChange={(e) => setImportFormat(e.target.value as 'csv' | 'json')}>
                <option value="csv">CSV Export</option>
                <option value="json">JSON Export</option>
              </Select>
              <Input
                type="number"
                min={1}
                max={31}
                value={dayOfMonth}
                onChange={(e) => setDayOfMonth(e.target.value)}
                placeholder="Days Elapsed"
                title="Days elapsed in billing month for run-rate forecast"
              />
            </div>
            <Input
              type="file"
              accept=".csv,.json,text/csv,application/json"
              onChange={(e) => void handleFileUpload(e.target.files?.[0] ?? null)}
            />
            <Textarea
              rows={3}
              value={importRaw}
              onChange={(e) => setImportRaw(e.target.value)}
              className="font-mono text-xs"
              placeholder={'service,cost\nEC2,245.50\nRDS,180.00\nS3,32.10'}
            />
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={importing || col.items.length === 0}>
                <Upload className="h-3.5 w-3.5" />
                <span>{importing ? 'Importing...' : 'Apply Actual & Forecast'}</span>
              </Button>
            </div>
          </form>
        </Card>
      </div>

      {/* Budgets Table */}
      <Card className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Budget / Account / Tag</th>
              <th className="px-3 py-2">Limit</th>
              <th className="px-3 py-2">Actual</th>
              <th className="px-3 py-2">Daily Run-Rate</th>
              <th className="px-3 py-2">EOM Forecast</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {enriched.map((b) => (
              <tr key={b.id} className="hover:bg-muted/20">
                <td className="px-3 py-2">
                  <div className="font-semibold text-foreground">{b.budgetName}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {b.provider.toUpperCase()} {b.cloudAccount ? `· ${b.cloudAccount}` : ''} {b.costTag ? `· ${b.costTag}` : ''} · {b.periodMonth}
                  </div>
                </td>
                <td className="px-3 py-2 font-mono tabular-nums">${b.limit.toFixed(2)}</td>
                <td className="px-3 py-2 font-mono tabular-nums">
                  ${b.actual.toFixed(2)} ({b.utilizationPct}%)
                </td>
                <td className="px-3 py-2 font-mono tabular-nums">${b.dailyRunRate.toFixed(2)}/d</td>
                <td className="px-3 py-2 font-mono font-semibold tabular-nums">
                  ${b.forecast.toFixed(2)} ({b.forecastPct}%)
                </td>
                <td className="px-3 py-2">
                  <Badge tone={b.status === 'breached' ? 'danger' : b.status === 'warning' ? 'warn' : 'ok'}>
                    {b.status === 'breached' && <AlertTriangle className="h-3 w-3 inline mr-1" />}
                    {b.status}
                  </Badge>
                </td>
                <td className="px-3 py-2 text-right">
                  <Button type="button" size="sm" variant="ghost" onClick={() => void col.deleteItem(b.id)}>
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
};

export const IacFinopsWorkspace: React.FC = () => {
  const location = useLocation();
  const initialTab = new URLSearchParams(location.search).get('tab') === 'budgets' ? 'budgets' : 'drift';
  const [activeTab, setActiveTab] = useState<'drift' | 'budgets'>(initialTab);

  return (
    <ModuleShell moduleId="iac-drift-cost">
      <div className="space-y-4">
        <div className="flex gap-2 border-b border-border pb-2">
          <Button type="button" size="sm" variant={activeTab === 'drift' ? 'default' : 'outline'} onClick={() => setActiveTab('drift')}>
            IaC Drift &amp; Cost Guard
          </Button>
          <Button type="button" size="sm" variant={activeTab === 'budgets' ? 'default' : 'outline'} onClick={() => setActiveTab('budgets')}>
            FinOps Budgets &amp; Run-Rate Forecast
          </Button>
        </div>
        <EmbeddedModuleProvider>
          {activeTab === 'drift' ? <IacDriftCostModule /> : <FinopsBudgetsPanel />}
        </EmbeddedModuleProvider>
      </div>
    </ModuleShell>
  );
};

export default IacFinopsWorkspace;
