import React, { useCallback, useEffect, useState } from 'react';
import { BellRing, Loader2, Mail, Moon, Save, Send } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../../lib/csrf-client';
import {
  DEFAULT_NOTIFICATION_PREFS_V2,
  NOTIFICATION_RULE_MODULES,
  type NotificationPreferencesV2,
} from '../../lib/notifications-centre-shared';
import { Button, Card, Input } from '../ui/primitives';

export const NotificationRulesPanel: React.FC = () => {
  const [prefs, setPrefs] = useState<NotificationPreferencesV2>(DEFAULT_NOTIFICATION_PREFS_V2);
  const [pushCount, setPushCount] = useState(0);
  const [vapidConfigured, setVapidConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sendingDigest, setSendingDigest] = useState<'daily' | 'weekly' | null>(null);

  const loadPrefs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/notifications');
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        preferences?: NotificationPreferencesV2;
        pushSubscriptionCount?: number;
        vapidPublicKey?: string | null;
      };
      if (data.ok && data.preferences) {
        setPrefs(data.preferences);
        setPushCount(data.pushSubscriptionCount ?? 0);
        setVapidConfigured(Boolean(data.vapidPublicKey));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPrefs();
  }, [loadPrefs]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/notifications', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preferences: prefs }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not save notification preferences.');
      }
      toast.success('Notification rules, digests, and quiet hours saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleEnqueueDigest = async (frequency: 'daily' | 'weekly') => {
    setSendingDigest(frequency);
    try {
      const res = await apiFetch('/api/notifications', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'enqueue_digest', frequency }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        enqueued?: boolean;
        itemCount?: number;
        skippedReason?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not queue digest.');
      if (data.enqueued) {
        toast.success(`Queued ${frequency} digest email (${data.itemCount ?? 0} reminders).`);
      } else {
        toast.info(`Digest skipped (${data.skippedReason || 'no pending items'}).`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Digest queue failed.');
    } finally {
      setSendingDigest(null);
    }
  };

  const toggleRuleField = (
    slug: string,
    field: 'enabled' | 'inApp' | 'email' | 'push' | 'telegram',
  ) => {
    setPrefs((prev) => {
      const current = prev.perModuleRules[slug] ?? {
        enabled: true,
        inApp: true,
        email: true,
        push: false,
        telegram: false,
      };
      return {
        ...prev,
        perModuleRules: {
          ...prev.perModuleRules,
          [slug]: { ...current, [field]: !current[field] },
        },
      };
    });
  };

  return (
    <Card className="p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <BellRing className="h-5 w-5 text-primary" />
          <div>
            <h2 className="text-base font-bold text-foreground">
              Digests, Quiet Hours, Web Push &amp; Per-Module Rules
            </h2>
            <p className="text-xs text-muted-foreground">
              Configure daily/weekly email digests, quiet hours, optional browser Web Push, and per-module channels. Telegram stays off by default.
            </p>
          </div>
        </div>
        <Button size="sm" disabled={saving || loading} onClick={() => void handleSave()}>
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          <span>Save Rules</span>
        </Button>
      </div>

      {/* Digests, Push & Quiet Hours */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-3">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <Mail className="h-4 w-4 text-primary" />
            <span>Channels &amp; Digests</span>
          </div>
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span>Daily digest email</span>
            <input
              type="checkbox"
              checked={prefs.dailyDigestEnabled}
              onChange={(e) => setPrefs({ ...prefs, dailyDigestEnabled: e.target.checked })}
            />
          </label>
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span>Weekly digest email</span>
            <input
              type="checkbox"
              checked={prefs.weeklyDigestEnabled}
              onChange={(e) => setPrefs({ ...prefs, weeklyDigestEnabled: e.target.checked })}
            />
          </label>
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span>
              Browser Web Push ({pushCount} device{pushCount === 1 ? '' : 's'}
              {!vapidConfigured ? ' · VAPID env needed' : ''})
            </span>
            <input
              type="checkbox"
              checked={prefs.webPushEnabled}
              onChange={(e) => setPrefs({ ...prefs, webPushEnabled: e.target.checked })}
            />
          </label>
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span>Telegram bot alerts (optional, off by default)</span>
            <input
              type="checkbox"
              checked={prefs.telegramEnabled}
              onChange={(e) => setPrefs({ ...prefs, telegramEnabled: e.target.checked })}
            />
          </label>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              size="sm"
              variant="outline"
              disabled={sendingDigest !== null}
              onClick={() => void handleEnqueueDigest('daily')}
            >
              <Send className="h-3 w-3" />
              <span>Queue Daily Digest</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={sendingDigest !== null}
              onClick={() => void handleEnqueueDigest('weekly')}
            >
              <Send className="h-3 w-3" />
              <span>Queue Weekly Digest</span>
            </Button>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-3">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <Moon className="h-4 w-4 text-primary" />
            <span>Quiet Hours</span>
          </div>
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span>Suppress outbound digests &amp; push during quiet hours</span>
            <input
              type="checkbox"
              checked={prefs.quietHours.enabled}
              onChange={(e) =>
                setPrefs({
                  ...prefs,
                  quietHours: { ...prefs.quietHours, enabled: e.target.checked },
                })
              }
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-muted-foreground mb-1">Start (24h)</label>
              <Input
                type="time"
                value={prefs.quietHours.start}
                onChange={(e) =>
                  setPrefs({
                    ...prefs,
                    quietHours: { ...prefs.quietHours, start: e.target.value },
                  })
                }
              />
            </div>
            <div>
              <label className="block text-[11px] text-muted-foreground mb-1">End (24h)</label>
              <Input
                type="time"
                value={prefs.quietHours.end}
                onChange={(e) =>
                  setPrefs({
                    ...prefs,
                    quietHours: { ...prefs.quietHours, end: e.target.value },
                  })
                }
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] text-muted-foreground mb-1">Timezone</label>
            <Input
              value={prefs.quietHours.timezone}
              onChange={(e) =>
                setPrefs({
                  ...prefs,
                  quietHours: { ...prefs.quietHours, timezone: e.target.value },
                })
              }
              placeholder="Asia/Kolkata"
            />
          </div>
        </div>
      </div>

      {/* Per-module channel matrix */}
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-xs">
          <thead className="bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-semibold">Module</th>
              <th className="px-3 py-2 text-center font-semibold">Active</th>
              <th className="px-3 py-2 text-center font-semibold">In-App</th>
              <th className="px-3 py-2 text-center font-semibold">Email Digest</th>
              <th className="px-3 py-2 text-center font-semibold">Web Push</th>
              <th className="px-3 py-2 text-center font-semibold">Telegram</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {NOTIFICATION_RULE_MODULES.map((m) => {
              const r = prefs.perModuleRules[m.slug] ?? {
                enabled: true,
                inApp: true,
                email: true,
                push: false,
                telegram: false,
              };
              return (
                <tr key={m.slug} className="hover:bg-muted/20">
                  <td className="px-3 py-2 font-medium text-foreground">{m.label}</td>
                  {(['enabled', 'inApp', 'email', 'push', 'telegram'] as const).map((field) => (
                    <td key={field} className="px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        checked={r[field]}
                        onChange={() => toggleRuleField(m.slug, field)}
                        aria-label={`${m.label} ${field}`}
                      />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
};
