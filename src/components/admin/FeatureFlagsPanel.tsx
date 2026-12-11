import React, { useCallback, useEffect, useState } from 'react';
import { Flag, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../../lib/csrf-client';
import type { FeatureFlagRecord, FeatureFlagState } from '../../lib/feature-flags-types';
import { useApp } from '../../context/AppContext';
import { REGISTRY } from '../../core/registry';
import { Button, Card, Input } from '../ui/primitives';

export const FeatureFlagsPanel: React.FC = () => {
  const { refreshFeatureFlags } = useApp();
  const [items, setItems] = useState<FeatureFlagRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const [newKey, setNewKey] = useState('');
  const [newModuleId, setNewModuleId] = useState('');
  const [newState, setNewState] = useState<FeatureFlagState>('beta');
  const [newDesc, setNewDesc] = useState('');

  const loadFlags = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/feature-flags');
      const json = (await res.json()) as { ok?: boolean; items?: FeatureFlagRecord[] };
      if (res.ok && Array.isArray(json.items)) {
        setItems(json.items);
      }
    } catch {
      toast.error('Failed to load feature flags.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFlags();
  }, [loadFlags]);

  const handleSaveFlag = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = newKey.trim() || newModuleId.trim();
    if (!key) {
      toast.error('Provide a flag key or pick a module.');
      return;
    }
    setSavingKey(key);
    try {
      const res = await apiFetch('/api/feature-flags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          flagKey: key,
          moduleId: newModuleId.trim() || null,
          state: newState,
          description: newDesc.trim(),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        items?: FeatureFlagRecord[];
        error?: string;
      };
      if (res.ok && json.ok && json.items) {
        setItems(json.items);
        setNewKey('');
        setNewModuleId('');
        setNewDesc('');
        await refreshFeatureFlags();
        window.dispatchEvent(new CustomEvent('pr:feature-flags-updated'));
        toast.success(`Feature flag "${key}" set to ${newState}.`);
      } else {
        toast.error(json.error || 'Failed to save feature flag.');
      }
    } finally {
      setSavingKey(null);
    }
  };

  const handleChangeState = async (item: FeatureFlagRecord, state: FeatureFlagState) => {
    setSavingKey(item.flagKey);
    try {
      const res = await apiFetch('/api/feature-flags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          flagKey: item.flagKey,
          moduleId: item.moduleId,
          state,
          description: item.description,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; items?: FeatureFlagRecord[]; error?: string };
      if (res.ok && json.ok && json.items) {
        setItems(json.items);
        await refreshFeatureFlags();
        window.dispatchEvent(new CustomEvent('pr:feature-flags-updated'));
        toast.success(`${item.flagKey} → ${state}`);
      } else {
        toast.error(json.error || 'Failed to update flag.');
      }
    } finally {
      setSavingKey(null);
    }
  };

  const handleDeleteFlag = async (flagKey: string) => {
    setSavingKey(flagKey);
    try {
      const res = await apiFetch(`/api/feature-flags?flagKey=${encodeURIComponent(flagKey)}`, {
        method: 'DELETE',
      });
      const json = (await res.json()) as { ok?: boolean; items?: FeatureFlagRecord[]; error?: string };
      if (res.ok && json.ok && json.items) {
        setItems(json.items);
        await refreshFeatureFlags();
        window.dispatchEvent(new CustomEvent('pr:feature-flags-updated'));
        toast.success(`Removed override for "${flagKey}" (defaults to Enabled).`);
      } else {
        toast.error(json.error || 'Failed to remove flag.');
      }
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Flag className="h-4 w-4 text-primary" />
            <h2 className="text-base font-bold text-foreground">Feature Flags</h2>
          </div>
          <p className="text-xs text-muted-foreground">
            Hide modules or mark them <strong>Beta</strong> live without redeploying. Overrides below apply immediately across the sidebar, group pages, and module headers.
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => void loadFlags()}
          disabled={loading}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
        </Button>
      </div>

      <form onSubmit={(e) => void handleSaveFlag(e)} className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
        <select
          value={newModuleId}
          onChange={(e) => {
            setNewModuleId(e.target.value);
            if (e.target.value && !newKey.trim()) {
              setNewKey(e.target.value);
            }
          }}
          className="h-9 rounded-md border border-input bg-background px-2 text-xs text-foreground"
        >
          <option value="">Target module (optional)...</option>
          {REGISTRY.map((m) => (
            <option key={m.id} value={m.id}>
              {m.title} ({m.id})
            </option>
          ))}
        </select>

        <Input
          value={newKey}
          onChange={(e) => setNewKey(e.target.value)}
          placeholder="flag-key (e.g. receipt-ocr-v2)"
        />

        <select
          value={newState}
          onChange={(e) => setNewState(e.target.value as FeatureFlagState)}
          className="h-9 rounded-md border border-input bg-background px-2 text-xs text-foreground"
        >
          <option value="enabled">Enabled</option>
          <option value="beta">Beta</option>
          <option value="hidden">Hidden</option>
        </select>

        <Input
          value={newDesc}
          onChange={(e) => setNewDesc(e.target.value)}
          placeholder="Notes (optional)"
        />

        <Button type="submit" size="sm" disabled={savingKey !== null}>
          <Plus className="h-3.5 w-3.5" />
          <span>Save Flag</span>
        </Button>
      </form>

      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          All modules currently default to Enabled. Create a flag above or pick a release state in the module table below.
        </p>
      ) : (
        <div className="overflow-x-auto rounded border border-border">
          <table className="w-full text-xs">
            <thead className="bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Flag Key</th>
                <th className="px-3 py-2 text-left font-medium">Module</th>
                <th className="px-3 py-2 text-left font-medium">State</th>
                <th className="px-3 py-2 text-left font-medium">Description</th>
                <th className="px-3 py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((item) => (
                <tr key={item.flagKey}>
                  <td className="px-3 py-2 font-mono font-medium text-foreground">{item.flagKey}</td>
                  <td className="px-3 py-2 font-mono text-muted-foreground">
                    {item.moduleId || 'global'}
                  </td>
                  <td className="px-3 py-2">
                    <select
                      value={item.state}
                      disabled={savingKey === item.flagKey}
                      onChange={(e) =>
                        void handleChangeState(item, e.target.value as FeatureFlagState)
                      }
                      className="h-7 rounded border border-input bg-background px-2 text-xs text-foreground"
                    >
                      <option value="enabled">Enabled</option>
                      <option value="beta">Beta</option>
                      <option value="hidden">Hidden</option>
                    </select>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{item.description || '—'}</td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      disabled={savingKey === item.flagKey}
                      onClick={() => void handleDeleteFlag(item.flagKey)}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-rose-600 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Reset</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
};
