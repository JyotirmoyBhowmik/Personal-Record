import React, { useCallback, useEffect, useState } from 'react';
import { History, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../../lib/csrf-client';
import { Button, Card, Input } from '../ui/primitives';

export const RecordHistoryAdminCard: React.FC = () => {
  const [totalVersions, setTotalVersions] = useState(0);
  const [expiredBeyond90, setExpiredBeyond90] = useState(0);
  const [olderThanDays, setOlderThanDays] = useState(90);
  const [stepUpPassword, setStepUpPassword] = useState('');
  const [loading, setLoading] = useState(true);
  const [purging, setPurging] = useState(false);

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/record-versions?limit=1');
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        stats?: { totalVersions: number; expiredBeyond90Days: number };
      };
      if (data.ok && data.stats) {
        setTotalVersions(data.stats.totalVersions);
        setExpiredBeyond90(data.stats.expiredBeyond90Days);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const handlePurge = async () => {
    if (!stepUpPassword.trim()) {
      toast.error('Enter your admin step-up password to purge record history.');
      return;
    }
    setPurging(true);
    try {
      const res = await apiFetch('/api/record-versions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          olderThanDays,
          stepUpPassword,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        deletedCount?: number;
        remainingCount?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Purge failed.');
      }
      toast.success(
        `Purged ${data.deletedCount ?? 0} record version snapshot(s). ${data.remainingCount ?? 0} remaining.`,
      );
      setStepUpPassword('');
      await loadStats();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to purge record versions.');
    } finally {
      setPurging(false);
    }
  };

  return (
    <Card className="p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <History className="h-5 w-5 text-primary" />
          <h2 className="text-sm font-bold text-foreground">
            Record Version History Retention (90-Day Policy · Step-Up)
          </h2>
        </div>
        <span className="text-xs font-mono text-muted-foreground">
          {loading ? '...' : `${totalVersions} snapshots (${expiredBeyond90} > 90d)`}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        Snapshots in <code>record_versions</code> power per-module History &amp; Undo. Purge snapshots older than N days (default 90 days; set 0 to clear all history).
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
        <div className="flex items-center gap-2">
          <Input
            type="number"
            min={0}
            max={3650}
            value={olderThanDays}
            onChange={(e) => setOlderThanDays(Math.max(0, Number(e.target.value) || 0))}
            className="w-24"
            aria-label="Retention threshold in days"
          />
          <span className="text-xs text-muted-foreground">days</span>
        </div>
        <Input
          type="password"
          value={stepUpPassword}
          onChange={(e) => setStepUpPassword(e.target.value)}
          placeholder="Step-up admin password"
          aria-label="Step-up admin password for record history purge"
        />
        <Button size="sm" variant="outline" disabled={purging} onClick={() => void handlePurge()}>
          {purging ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
          <span>{purging ? 'Purging...' : 'Purge History'}</span>
        </Button>
      </div>
    </Card>
  );
};
