import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  Coins,
  DatabaseZap,
  Power,
  RefreshCw,
  ShieldBan,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../../lib/csrf-client';
import { Button, Card, Input } from '../ui/primitives';

interface AiModelInfo {
  id: string;
  label: string;
  tier: string;
  inputUsdPer1M: number;
  outputUsdPer1M: number;
  notes: string;
}

interface AiGovernanceDashboardData {
  config: {
    enabled: boolean;
    selectedModel: string;
    dailyLimit: number;
    dailyTokenBudget: number;
    monthlyLimit: number;
    monthlyTokenBudget: number;
    maxRequestChars: number;
    cacheEnabled: boolean;
    cacheTtlHours: number;
    apiKeyConfigured: boolean;
    modelCatalog: AiModelInfo[];
  };
  today: {
    calls: number;
    cacheHits: number;
    promptTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
  };
  month: {
    calls: number;
    cacheHits: number;
    promptTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
  };
  perModule: Array<{
    moduleId: string;
    calls: number;
    cacheHits: number;
    totalTokens: number;
    estimatedCostUsd: number;
  }>;
  cacheStats: {
    activeEntries: number;
    totalHits: number;
    totalTokensSaved: number;
  };
  recentLogs: Array<{
    id: string;
    moduleId: string;
    taskMode: string;
    model: string;
    promptTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    cacheHit: boolean;
    blockedReason: string | null;
    redacted: boolean;
    usageDate: string;
    createdAt: string;
  }>;
}

export const AiGovernancePanel: React.FC = () => {
  const [data, setData] = useState<AiGovernanceDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [enabled, setEnabled] = useState(true);
  const [selectedModel, setSelectedModel] = useState('gemini-4-hydrogen');
  const [dailyLimit, setDailyLimit] = useState('100');
  const [dailyTokenBudget, setDailyTokenBudget] = useState('100000');
  const [monthlyLimit, setMonthlyLimit] = useState('1500');
  const [monthlyTokenBudget, setMonthlyTokenBudget] = useState('2000000');
  const [maxRequestChars, setMaxRequestChars] = useState('16000');
  const [cacheEnabled, setCacheEnabled] = useState(true);
  const [cacheTtlHours, setCacheTtlHours] = useState('168');

  const syncForm = (d: AiGovernanceDashboardData) => {
    setEnabled(d.config.enabled);
    setSelectedModel(d.config.selectedModel);
    setDailyLimit(String(d.config.dailyLimit));
    setDailyTokenBudget(String(d.config.dailyTokenBudget));
    setMonthlyLimit(String(d.config.monthlyLimit));
    setMonthlyTokenBudget(String(d.config.monthlyTokenBudget));
    setMaxRequestChars(String(d.config.maxRequestChars));
    setCacheEnabled(d.config.cacheEnabled);
    setCacheTtlHours(String(d.config.cacheTtlHours));
  };

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/admin/ai');
      const json = (await res.json()) as { ok?: boolean; dashboard?: AiGovernanceDashboardData };
      if (res.ok && json.dashboard) {
        setData(json.dashboard);
        syncForm(json.dashboard);
      }
    } catch {
      toast.error('Failed to load AI governance metrics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/api/admin/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update-settings',
          enabled,
          selectedModel,
          dailyLimit: Number(dailyLimit) || 100,
          dailyTokenBudget: Number(dailyTokenBudget) || 100000,
          monthlyLimit: Number(monthlyLimit) || 1500,
          monthlyTokenBudget: Number(monthlyTokenBudget) || 2000000,
          maxRequestChars: Number(maxRequestChars) || 16000,
          cacheEnabled,
          cacheTtlHours: Number(cacheTtlHours) || 168,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        dashboard?: AiGovernanceDashboardData;
        error?: string;
      };
      if (res.ok && json.ok && json.dashboard) {
        setData(json.dashboard);
        syncForm(json.dashboard);
        toast.success('AI governance policies saved.');
      } else {
        toast.error(json.error || 'Failed to save AI governance settings.');
      }
    } catch {
      toast.error('Network error saving AI governance settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleGlobalKillSwitch = async () => {
    const nextEnabled = !enabled;
    setSaving(true);
    try {
      const res = await apiFetch('/api/admin/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update-settings',
          enabled: nextEnabled,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        dashboard?: AiGovernanceDashboardData;
        error?: string;
      };
      if (res.ok && json.ok && json.dashboard) {
        setData(json.dashboard);
        syncForm(json.dashboard);
        toast.success(nextEnabled ? 'AI features enabled.' : 'AI features globally disabled.');
      } else {
        toast.error(json.error || 'Could not update AI switch.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleClearCache = async () => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/admin/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear-cache' }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        deletedCount?: number;
        dashboard?: AiGovernanceDashboardData;
      };
      if (res.ok && json.ok && json.dashboard) {
        setData(json.dashboard);
        toast.success(`Cleared ${json.deletedCount ?? 0} cached redacted responses.`);
      } else {
        toast.error('Failed to clear AI cache.');
      }
    } finally {
      setSaving(false);
    }
  };

  const selectedModelInfo = data?.config.modelCatalog.find((m) => m.id === selectedModel);

  return (
    <Card className="p-5 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-primary" />
            <h2 className="text-base font-bold text-foreground">
              AI Governance, Cost Caps &amp; Redacted Cache
            </h2>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Track per-module usage &amp; estimated USD spend, enforce daily/monthly hard stops, select Gemini models, cache identical redacted inputs, or disable AI globally. Zero prompt/response text is ever recorded in logs.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant={enabled ? 'outline' : 'default'}
            size="sm"
            disabled={saving}
            onClick={() => void handleToggleGlobalKillSwitch()}
          >
            {enabled ? (
              <>
                <ShieldBan className="h-3.5 w-3.5 text-rose-600" />
                <span>Disable AI Globally</span>
              </>
            ) : (
              <>
                <Power className="h-3.5 w-3.5 text-emerald-500" />
                <span>Enable AI</span>
              </>
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void loadDashboard()}
            disabled={loading}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {!enabled && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 font-medium">
          AI features are globally disabled. Every `/api/ai` request is hard-blocked with HTTP 403 until re-enabled.
        </div>
      )}

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-1">
          <div className="flex items-center justify-between text-muted-foreground">
            <span>Today&apos;s Calls / Tokens</span>
            <Activity className="h-3.5 w-3.5" />
          </div>
          <div className="text-base font-bold font-mono text-foreground">
            {data?.today.calls ?? 0} / {data?.config.dailyLimit ?? 100}
          </div>
          <div className="text-[11px] font-mono text-muted-foreground">
            {(data?.today.totalTokens ?? 0).toLocaleString()} / {(data?.config.dailyTokenBudget ?? 100000).toLocaleString()} tok
          </div>
        </div>

        <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-1">
          <div className="flex items-center justify-between text-muted-foreground">
            <span>Month Calls / Tokens</span>
            <Activity className="h-3.5 w-3.5" />
          </div>
          <div className="text-base font-bold font-mono text-foreground">
            {data?.month.calls ?? 0} / {data?.config.monthlyLimit ?? 1500}
          </div>
          <div className="text-[11px] font-mono text-muted-foreground">
            {(data?.month.totalTokens ?? 0).toLocaleString()} / {(data?.config.monthlyTokenBudget ?? 2000000).toLocaleString()} tok
          </div>
        </div>

        <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-1">
          <div className="flex items-center justify-between text-muted-foreground">
            <span>Estimated Spend</span>
            <Coins className="h-3.5 w-3.5" />
          </div>
          <div className="text-base font-bold font-mono text-foreground">
            ${(data?.month.estimatedCostUsd ?? 0).toFixed(4)}
          </div>
          <div className="text-[11px] font-mono text-muted-foreground">
            Today: ${(data?.today.estimatedCostUsd ?? 0).toFixed(4)}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-1">
          <div className="flex items-center justify-between text-muted-foreground">
            <span>Redacted Cache</span>
            <DatabaseZap className="h-3.5 w-3.5" />
          </div>
          <div className="text-base font-bold font-mono text-foreground">
            {data?.cacheStats.totalHits ?? 0} hits
          </div>
          <div className="text-[11px] font-mono text-muted-foreground">
            {(data?.cacheStats.totalTokensSaved ?? 0).toLocaleString()} tok saved · {data?.cacheStats.activeEntries ?? 0} keys
          </div>
        </div>
      </div>

      {/* Policy & Model Form */}
      <form onSubmit={(e) => void handleSave(e)} className="grid grid-cols-1 md:grid-cols-3 gap-3 border-t border-border pt-4">
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-foreground mb-1">
            Active Gemini Model
          </label>
          <select
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
          >
            {(data?.config.modelCatalog ?? [
              { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (Default)', inputUsdPer1M: 0.15, outputUsdPer1M: 0.6, tier: 'balanced', notes: '' },
              { id: 'gemini-4-neon', label: 'Gemini 4 Neon', inputUsdPer1M: 1.25, outputUsdPer1M: 5.0, tier: 'reasoning', notes: '' },
              { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', inputUsdPer1M: 2.5, outputUsdPer1M: 10.0, tier: 'reasoning', notes: '' },
              { id: 'gemini-4-argon', label: 'Gemini 4 Argon', inputUsdPer1M: 0.3, outputUsdPer1M: 1.2, tier: 'multimodal', notes: '' },
              { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite', inputUsdPer1M: 0.075, outputUsdPer1M: 0.3, tier: 'lite', notes: '' },
            ]).map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} (${m.inputUsdPer1M}/1M in · ${m.outputUsdPer1M}/1M out)
              </option>
            ))}
          </select>
          {selectedModelInfo?.notes && (
            <p className="text-[11px] text-muted-foreground mt-1">{selectedModelInfo.notes}</p>
          )}
        </div>

        <div className="flex flex-col justify-between gap-2 rounded-md border border-border px-3 py-2 bg-muted/10">
          <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={cacheEnabled}
              onChange={(e) => setCacheEnabled(e.target.checked)}
              className="rounded border-input"
            />
            <span>Cache identical redacted prompts</span>
          </label>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">TTL (hours)</span>
            <Input
              type="number"
              min={1}
              max={720}
              value={cacheTtlHours}
              onChange={(e) => setCacheTtlHours(e.target.value)}
              className="w-24 h-7 text-xs"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-foreground mb-1">Daily Call Cap (Hard Stop)</label>
          <Input
            type="number"
            min={1}
            max={10000}
            value={dailyLimit}
            onChange={(e) => setDailyLimit(e.target.value)}
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-foreground mb-1">Daily Token Cap (Hard Stop)</label>
          <Input
            type="number"
            min={1000}
            max={50000000}
            value={dailyTokenBudget}
            onChange={(e) => setDailyTokenBudget(e.target.value)}
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-foreground mb-1">Max Input Chars</label>
          <Input
            type="number"
            min={500}
            max={200000}
            value={maxRequestChars}
            onChange={(e) => setMaxRequestChars(e.target.value)}
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-foreground mb-1">Monthly Call Cap (Hard Stop)</label>
          <Input
            type="number"
            min={1}
            max={200000}
            value={monthlyLimit}
            onChange={(e) => setMonthlyLimit(e.target.value)}
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-foreground mb-1">Monthly Token Cap (Hard Stop)</label>
          <Input
            type="number"
            min={1000}
            max={500000000}
            value={monthlyTokenBudget}
            onChange={(e) => setMonthlyTokenBudget(e.target.value)}
          />
        </div>

        <div className="flex items-end justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={() => void handleClearCache()}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear Cache</span>
          </Button>
          <Button type="submit" size="sm" disabled={saving}>
            {saving ? 'Saving...' : 'Save AI Policy'}
          </Button>
        </div>
      </form>

      {/* Per-Module Monthly Usage */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 border-t border-border pt-4">
        <div className="space-y-2">
          <div className="text-xs font-bold text-foreground">This Month by Module</div>
          {!data || data.perModule.length === 0 ? (
            <p className="text-xs text-muted-foreground">No AI calls recorded this month yet.</p>
          ) : (
            <div className="overflow-x-auto rounded border border-border">
              <table className="w-full text-xs">
                <thead className="bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-2.5 py-1.5 text-left font-medium">Module</th>
                    <th className="px-2.5 py-1.5 text-right font-medium">Calls</th>
                    <th className="px-2.5 py-1.5 text-right font-medium">Cached</th>
                    <th className="px-2.5 py-1.5 text-right font-medium">Tokens</th>
                    <th className="px-2.5 py-1.5 text-right font-medium">Est. Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.perModule.map((row) => (
                    <tr key={row.moduleId}>
                      <td className="px-2.5 py-1.5 font-mono text-foreground">{row.moduleId}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono">{row.calls}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono text-emerald-600 dark:text-emerald-400">
                        {row.cacheHits}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono">{row.totalTokens.toLocaleString()}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono">${row.estimatedCostUsd.toFixed(4)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="text-xs font-bold text-foreground">Recent AI Events (Zero-Text Telemetry)</div>
          {!data || data.recentLogs.length === 0 ? (
            <p className="text-xs text-muted-foreground">No usage events logged yet.</p>
          ) : (
            <div className="max-h-56 overflow-y-auto rounded border border-border divide-y divide-border text-xs">
              {data.recentLogs.slice(0, 15).map((log) => (
                <div key={log.id} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono font-medium text-foreground truncate">
                      {log.moduleId} · {log.taskMode}
                    </div>
                    <div className="text-[10px] text-muted-foreground font-mono">
                      {log.model} · {log.usageDate}
                    </div>
                  </div>
                  <div className="text-right shrink-0 font-mono text-[11px]">
                    {log.blockedReason ? (
                      <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300">
                        {log.blockedReason}
                      </span>
                    ) : log.cacheHit ? (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                        cache hit ($0)
                      </span>
                    ) : (
                      <span className="text-foreground">
                        {log.totalTokens.toLocaleString()} tok · ${log.estimatedCostUsd.toFixed(4)}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
};
