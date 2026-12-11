import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, History, Loader2, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../../lib/csrf-client';
import { Button, Card } from '../ui/primitives';

interface RecordVersionItem {
  id: string;
  moduleSlug: string;
  tableName: string;
  recordId: string;
  action: 'update' | 'delete' | 'restore';
  previousJson: Record<string, unknown>;
  changedBy: string;
  changedAt: string;
}

function summarizeSnapshot(json: Record<string, unknown>): string {
  const keys = ['title', 'name', 'vendor', 'insurer', 'clientName', 'invoiceNumber', 'subject'];
  for (const k of keys) {
    if (typeof json[k] === 'string' && String(json[k]).trim()) {
      return String(json[k]).trim();
    }
  }
  return `Record ${String(json.id ?? '').slice(0, 8)}`;
}

export const RecordHistoryPanel: React.FC<{
  moduleSlug: string;
  recordId?: string;
}> = ({ moduleSlug, recordId }) => {
  const [versions, setVersions] = useState<RecordVersionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const loadVersions = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ module: moduleSlug, limit: '25' });
      if (recordId && recordId !== 'module-root') qs.set('recordId', recordId);
      const res = await apiFetch(`/api/record-versions?${qs.toString()}`);
      if (!res.ok) {
        setVersions([]);
        return;
      }
      const data = (await res.json()) as { ok?: boolean; versions?: RecordVersionItem[] };
      setVersions(Array.isArray(data.versions) ? data.versions : []);
    } catch {
      setVersions([]);
    } finally {
      setLoading(false);
    }
  }, [moduleSlug, recordId]);

  useEffect(() => {
    void loadVersions();
  }, [loadVersions]);

  const handleRestore = async (version: RecordVersionItem) => {
    setRestoringId(version.id);
    try {
      const res = await apiFetch('/api/record-versions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionId: version.id }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not restore version.');
      }
      toast.success('Previous version restored (current state was snapshotted for undo).');
      window.dispatchEvent(
        new CustomEvent('pr:record-restored', {
          detail: { moduleSlug: version.moduleSlug, recordId: version.recordId },
        }),
      );
      await loadVersions();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <Card className="no-print p-4 space-y-3 bg-muted/20">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold text-foreground">
            Record History &amp; Undo (90-day retention)
          </h3>
        </div>
        <Button size="sm" variant="outline" onClick={() => void loadVersions()} disabled={loading}>
          Refresh
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Loading version snapshots...</span>
        </div>
      ) : versions.length === 0 ? (
        <p className="text-xs text-muted-foreground py-2">
          No previous snapshots recorded for this module yet. Edits and deletions automatically save a
          restorable snapshot for 90 days.
        </p>
      ) : (
        <div className="divide-y divide-border rounded-lg border border-border bg-card overflow-hidden">
          {versions.map((v) => {
            const expanded = expandedId === v.id;
            return (
              <div key={v.id} className="p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setExpandedId(expanded ? null : v.id)}
                    className="flex items-center gap-2 text-left min-w-0 flex-1"
                  >
                    {expanded ? (
                      <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-foreground truncate">
                        {summarizeSnapshot(v.previousJson)}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Before <span className="font-mono uppercase">{v.action}</span> · by{' '}
                        {v.changedBy} ·{' '}
                        {new Date(v.changedAt).toLocaleString('en-IN', {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </div>
                    </div>
                  </button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={restoringId === v.id}
                    onClick={() => void handleRestore(v)}
                  >
                    {restoringId === v.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="h-3.5 w-3.5" />
                    )}
                    <span>Restore</span>
                  </Button>
                </div>

                {expanded && (
                  <pre className="max-h-56 overflow-auto rounded-md border border-border bg-muted/40 p-2.5 text-[11px] font-mono text-foreground">
                    {JSON.stringify(v.previousJson, null, 2)}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
};
