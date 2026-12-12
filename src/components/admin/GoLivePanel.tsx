import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Play,
  RefreshCw,
  Rocket,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../../lib/csrf-client';
import type {
  GoLiveCheckItem,
  GoLiveCheckStatus,
  GoLiveDiagnosticsReport,
} from '../../lib/golive-diagnostics';
import { cn } from '../../lib/utils';
import { Button, Card } from '../ui/primitives';

const STATUS_BADGE: Record<
  GoLiveCheckStatus,
  { label: string; badgeClass: string; borderClass: string; Icon: typeof CheckCircle2 }
> = {
  pass: {
    label: 'Pass',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    borderClass: 'border-emerald-500/25',
    Icon: CheckCircle2,
  },
  warn: {
    label: 'Warn',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    borderClass: 'border-amber-500/30',
    Icon: AlertTriangle,
  },
  fail: {
    label: 'Fail',
    badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    borderClass: 'border-rose-500/35',
    Icon: XCircle,
  },
};

function renderCheckDetails(check: GoLiveCheckItem): React.ReactNode {
  const d = check.details || {};

  if (check.id === 'env_vars') {
    const present = Array.isArray(d.present) ? (d.present as string[]) : [];
    const missing = Array.isArray(d.missingOrMalformed)
      ? (d.missingOrMalformed as string[])
      : [];
    return (
      <div className="space-y-1.5 text-[11px] text-muted-foreground">
        {present.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="font-semibold text-foreground">Present:</span>
            {present.map((name) => (
              <code
                key={name}
                className="rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300"
              >
                {name}
              </code>
            ))}
          </div>
        )}
        {missing.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="font-semibold text-rose-600 dark:text-rose-400">Missing/Malformed:</span>
            {missing.map((name) => (
              <code
                key={name}
                className="rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] text-rose-700 dark:text-rose-300"
              >
                {name}
              </code>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (check.id === 'region_alignment') {
    const neonRegion = typeof d.neonRegion === 'string' ? d.neonRegion : 'local';
    const expected = typeof d.expectedVercelRegion === 'string' ? d.expectedVercelRegion : 'n/a';
    const appRegion = typeof d.appRegion === 'string' ? d.appRegion : 'local';
    const snippet = typeof d.suggestedVercelJson === 'string' ? d.suggestedVercelJson : null;
    return (
      <div className="space-y-1.5 text-[11px] text-muted-foreground">
        <div className="flex flex-wrap gap-3 font-mono">
          <span>App: {appRegion}</span>
          <span>Neon: {neonRegion}</span>
          <span>Target Vercel: {expected}</span>
        </div>
        {snippet && (
          <pre className="overflow-x-auto rounded border border-border bg-muted/40 p-2 font-mono text-[10px] text-foreground">
            {snippet}
          </pre>
        )}
      </div>
    );
  }

  if (check.id === 'vapid_keys') {
    const configured = Array.isArray(d.configured) ? (d.configured as string[]) : [];
    const missing = Array.isArray(d.missing) ? (d.missing as string[]) : [];
    return (
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
        {configured.map((k) => (
          <code
            key={k}
            className="rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px]"
          >
            {k}
          </code>
        ))}
        {missing.map((k) => (
          <code
            key={k}
            className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px]"
          >
            {k} (unset)
          </code>
        ))}
      </div>
    );
  }

  if (check.id === 'db_size') {
    const pct = typeof d.percentUsed === 'number' ? Math.min(100, Math.max(0, d.percentUsed)) : 0;
    return (
      <div className="space-y-1 text-[11px] text-muted-foreground">
        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              'h-full rounded-full transition-all',
              pct >= 95 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500',
            )}
            style={{ width: `${Math.max(2, pct)}%` }}
          />
        </div>
      </div>
    );
  }

  if (check.id === 'blob_privacy') {
    const probe = d.lastProbe as { checkedAt?: string; probePath?: string; httpStatus?: number | null } | null;
    if (!probe) return null;
    return (
      <div className="font-mono text-[10px] text-muted-foreground">
        Last probe: {probe.checkedAt || 'unknown'} · HTTP {probe.httpStatus ?? 'blocked'} · {probe.probePath || ''}
      </div>
    );
  }

  if (check.id === 'backup_freshness') {
    const lastVerifiedAt = typeof d.lastVerifiedAt === 'string' ? d.lastVerifiedAt : null;
    const backend = typeof d.storageBackend === 'string' ? d.storageBackend : null;
    if (!lastVerifiedAt) return null;
    return (
      <div className="font-mono text-[10px] text-muted-foreground">
        Last verified: {new Date(lastVerifiedAt).toLocaleString('en-IN')} · Backend: {backend || 'unknown'}
      </div>
    );
  }

  return null;
}

export const GoLivePanel: React.FC = () => {
  const [report, setReport] = useState<GoLiveDiagnosticsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningAction, setRunningAction] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/admin/golive');
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        report?: GoLiveDiagnosticsReport;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.report) {
        throw new Error(data.error || 'Could not load go-live diagnostics.');
      }
      setReport(data.report);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load go-live report.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const runAction = async (action: string, label: string) => {
    setRunningAction(action);
    try {
      const res = await apiFetch('/api/admin/golive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        report?: GoLiveDiagnosticsReport;
        error?: string;
      };
      if (!res.ok || !data.report) {
        throw new Error(data.error || `${label} failed.`);
      }
      setReport(data.report);
      if (data.ok) {
        toast.success(`${label} completed.`);
      } else {
        toast.warning(`${label} reported a warning or failure — inspect card details.`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Diagnostic action failed.');
    } finally {
      setRunningAction(null);
    }
  };

  const overallStyle = report ? STATUS_BADGE[report.overallStatus] : null;

  return (
    <div className="space-y-6" data-testid="admin-golive-panel">
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Rocket className="h-5 w-5 text-primary" />
            <div>
              <h2 className="text-sm font-bold text-foreground">
                Production Go-Live Readiness Diagnostics
              </h2>
              <p className="text-xs text-muted-foreground">
                Live server verification of secrets presence, Neon vs Vercel region parity, Blob privacy, verified backups, Web Push VAPID, email delivery, daily cron, DB quota, and table bloat. Secret values are never displayed.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {report && overallStyle && (
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold',
                  overallStyle.badgeClass,
                )}
              >
                <overallStyle.Icon className="h-3.5 w-3.5" />
                <span>
                  {overallStyle.label} · {report.passedCount}/{report.checks.length} passed
                  {report.warnCount > 0 ? ` · ${report.warnCount} warn` : ''}
                  {report.failedCount > 0 ? ` · ${report.failedCount} fail` : ''}
                </span>
              </span>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={loading || runningAction !== null}
              onClick={() => void runAction('refresh_all', 'Refresh all checks')}
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', (loading || runningAction === 'refresh_all') && 'animate-spin')}
              />
              <span>Refresh All</span>
            </Button>
          </div>
        </div>

        {loading && !report ? (
          <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Running production readiness diagnostics...</span>
          </div>
        ) : report ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {report.checks.map((check) => {
              const meta = STATUS_BADGE[check.status];
              const isBusy = runningAction === check.testAction;
              return (
                <div
                  key={check.id}
                  data-testid={`golive-check-${check.id}`}
                  className={cn(
                    'rounded-lg border bg-card/70 p-4 flex flex-col justify-between gap-3',
                    meta.borderClass,
                  )}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-0.5">
                        <h3 className="text-xs font-bold text-foreground">{check.title}</h3>
                        <p className="text-xs text-muted-foreground">{check.summary}</p>
                      </div>
                      <span
                        className={cn(
                          'inline-flex shrink-0 items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold',
                          meta.badgeClass,
                        )}
                      >
                        <meta.Icon className="h-3 w-3" />
                        <span>{meta.label}</span>
                      </span>
                    </div>
                    {renderCheckDetails(check)}
                  </div>

                  {check.testAction && (
                    <div className="flex items-center justify-end border-t border-border/60 pt-2.5">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={runningAction !== null}
                        onClick={() =>
                          void runAction(check.testAction!, check.testLabel || check.title)
                        }
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5" />
                        )}
                        <span>{isBusy ? 'Running...' : check.testLabel || 'Test now'}</span>
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : null}

        {report && (
          <div className="text-[11px] font-mono text-muted-foreground">
            Checked at {new Date(report.checkedAt).toLocaleString('en-IN')}
          </div>
        )}
      </Card>
    </div>
  );
};
