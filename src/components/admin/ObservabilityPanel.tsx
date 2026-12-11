import React from 'react';
import { Activity, AlertOctagon, Gauge } from 'lucide-react';
import type { DbObservabilitySnapshot } from '../../lib/observability';
import { Card } from '../ui/primitives';

export interface ClientErrorAuditEntry {
  id: number;
  actor: string;
  action: string;
  target: string | null;
  meta: Record<string, unknown> | null;
  ip: string | null;
  created_at: string;
}

interface ObservabilityPanelProps {
  observability: DbObservabilitySnapshot | null;
  clientErrors: ClientErrorAuditEntry[];
}

export const ObservabilityPanel: React.FC<ObservabilityPanelProps> = ({
  observability,
  clientErrors,
}) => {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-bold text-foreground">
              Database Latency Percentiles &amp; Slow Queries
            </h2>
          </div>
          <span className="font-mono text-[11px] text-muted-foreground">
            {observability?.sampleCount ?? 0} samples · {observability?.errorCount ?? 0} errs
          </span>
        </div>

        <div className="grid grid-cols-4 gap-2 text-xs">
          <div className="rounded border border-border bg-muted/20 p-2.5">
            <div className="text-[11px] text-muted-foreground">p50</div>
            <div className="font-mono font-bold text-foreground">
              {observability?.p50Ms ?? 0} ms
            </div>
          </div>
          <div className="rounded border border-border bg-muted/20 p-2.5">
            <div className="text-[11px] text-muted-foreground">p95</div>
            <div className="font-mono font-bold text-foreground">
              {observability?.p95Ms ?? 0} ms
            </div>
          </div>
          <div className="rounded border border-border bg-muted/20 p-2.5">
            <div className="text-[11px] text-muted-foreground">p99</div>
            <div className="font-mono font-bold text-foreground">
              {observability?.p99Ms ?? 0} ms
            </div>
          </div>
          <div className="rounded border border-border bg-muted/20 p-2.5">
            <div className="text-[11px] text-muted-foreground">Slow (&gt;{observability?.slowThresholdMs ?? 250}ms)</div>
            <div className="font-mono font-bold text-foreground">
              {observability?.slowQueryCount ?? 0}
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Recent Slow SQL Fingerprints (Values Stripped)</span>
          </div>
          {!observability || observability.recentSlowQueries.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No SQL queries exceeded {observability?.slowThresholdMs ?? 250} ms in this worker window.
            </p>
          ) : (
            <div className="max-h-40 overflow-y-auto rounded border border-border divide-y divide-border text-xs">
              {observability.recentSlowQueries.slice(0, 10).map((q, idx) => (
                <div key={`${q.timestamp}-${idx}`} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                  <span className="font-mono text-foreground truncate">{q.operation}</span>
                  <span className="font-mono text-amber-600 dark:text-amber-400 shrink-0">
                    {q.durationMs} ms
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertOctagon className="h-4 w-4 text-rose-500" />
            <h2 className="text-sm font-bold text-foreground">
              Sanitised Client Error Reports (Sampled 25%)
            </h2>
          </div>
          <span className="font-mono text-[11px] text-muted-foreground">
            {clientErrors.length} logged
          </span>
        </div>

        <p className="text-xs text-muted-foreground">
          Client exceptions strip emails, tokens, passwords, IPs, URL query params, and form field values before hitting <code>audit_log</code>.
        </p>

        {clientErrors.length === 0 ? (
          <p className="text-xs text-muted-foreground">No sampled client errors logged.</p>
        ) : (
          <div className="max-h-52 overflow-y-auto rounded border border-border divide-y divide-border text-xs">
            {clientErrors.slice(0, 15).map((entry) => {
              const name = typeof entry.meta?.name === 'string' ? entry.meta.name : 'Error';
              const msg =
                typeof entry.meta?.message === 'string'
                  ? entry.meta.message
                  : 'Sanitised exception';
              const src = typeof entry.meta?.source === 'string' ? entry.meta.source : 'client';
              return (
                <div key={entry.id} className="px-2.5 py-2 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-foreground truncate">
                      {name} ({entry.target || '/'})
                    </span>
                    <span className="font-mono text-[10px] text-muted-foreground shrink-0">
                      {src}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-muted-foreground break-words">
                    {msg}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
};
