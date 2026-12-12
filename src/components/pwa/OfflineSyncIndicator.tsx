import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  GitMerge,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type { OfflineConflictEntry, OfflineWriteQueueEntry } from '../../lib/db';
import {
  flushOfflineWriteQueue,
  listOfflineConflicts,
  listOfflineQueue,
  resolveOfflineConflict,
} from '../../lib/offline-sync';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { useOnlineStatus } from '../../hooks/usePWAInstall';
import { Button } from '../ui/primitives';

export const OfflineSyncIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [queue, setQueue] = useState<OfflineWriteQueueEntry[]>([]);
  const [conflicts, setConflicts] = useState<OfflineConflictEntry[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [fieldChoices, setFieldChoices] = useState<Record<string, Record<string, 'server' | 'mine'>>>({});
  const dialogRef = useRef<HTMLDivElement>(null);

  useDialogFocus({
    open,
    containerRef: dialogRef,
    onClose: () => setOpen(false),
  });

  const refreshCounts = useCallback(async () => {
    const [q, c] = await Promise.all([listOfflineQueue(), listOfflineConflicts()]);
    setQueue(q);
    setConflicts(c);
  }, []);

  const handleSyncNow = useCallback(
    async (silent = false) => {
      if (!navigator.onLine) {
        if (!silent) toast.info('Still offline — queued writes will sync automatically when online.');
        return;
      }
      setSyncing(true);
      try {
        const res = await flushOfflineWriteQueue();
        await refreshCounts();
        if (!silent) {
          if (res.conflicts > 0) {
            toast.warning(`${res.synced} synced, ${res.conflicts} conflict(s) need review.`);
            setOpen(true);
          } else if (res.synced > 0) {
            toast.success(`Synced ${res.synced} queued offline change(s).`);
          } else {
            toast.info('Everything is already up to date.');
          }
        } else if (res.conflicts > 0) {
          toast.warning(`${res.conflicts} offline sync conflict(s) require resolution.`);
        }
      } finally {
        setSyncing(false);
      }
    },
    [refreshCounts],
  );

  useEffect(() => {
    void refreshCounts();
    const onChanged = () => void refreshCounts();
    const onOnline = () => void handleSyncNow(true);
    window.addEventListener('pr:offline-sync-changed', onChanged);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('pr:offline-sync-changed', onChanged);
      window.removeEventListener('online', onOnline);
    };
  }, [handleSyncNow, refreshCounts]);

  const handleResolve = async (
    conflict: OfflineConflictEntry,
    strategy: 'keep_server' | 'keep_mine' | 'merge',
  ) => {
    setResolvingId(conflict.id);
    try {
      let merged: Record<string, unknown> | undefined;
      if (strategy === 'merge') {
        const choices = fieldChoices[conflict.id] ?? {};
        merged = { ...conflict.serverRecord };
        for (const field of conflict.conflictedFields) {
          if ((choices[field] ?? 'mine') === 'mine') {
            merged[field] = conflict.clientPayload[field];
          }
        }
      }
      const res = await resolveOfflineConflict(conflict.id, strategy, merged);
      if (!res.ok) {
        toast.error(res.error || 'Could not resolve conflict.');
        return;
      }
      toast.success(
        strategy === 'keep_server'
          ? 'Kept server version.'
          : strategy === 'merge'
            ? 'Merged selected fields to server.'
            : 'Applied your offline changes to server.',
      );
      await refreshCounts();
    } finally {
      setResolvingId(null);
    }
  };

  const hasConflicts = conflicts.length > 0;
  const hasQueued = queue.length > 0;

  const statusTooltip = hasConflicts
    ? `${conflicts.length} sync conflict${conflicts.length === 1 ? '' : 's'} — click to resolve`
    : !isOnline
      ? hasQueued
        ? `Offline (${queue.length} queued) — click to view queue`
        : 'Offline — click to view sync status'
      : hasQueued
        ? `${queue.length} pending write${queue.length === 1 ? '' : 's'} — click to sync`
        : 'Synced — click to view offline queue & sync status';

  const badgeCount = hasConflicts ? conflicts.length : hasQueued ? queue.length : 0;

  return (
    <>
      <div className="relative group">
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            void refreshCounts();
          }}
          className={`relative inline-flex h-10 w-10 sm:h-9 sm:w-9 items-center justify-center rounded-md border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            hasConflicts
              ? 'border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/15'
              : !isOnline || hasQueued
                ? 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15'
                : 'border-border bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground'
          }`}
          aria-label={`Sync status: ${!isOnline ? 'Offline' : hasConflicts ? `${conflicts.length} conflicts` : hasQueued ? `${queue.length} queued` : 'Synced'}`}
        >
          {syncing ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : hasConflicts ? (
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          ) : !isOnline ? (
            <CloudOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Cloud className="h-4 w-4" aria-hidden="true" />
          )}
          {badgeCount > 0 ? (
            <span
              className={`absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold font-mono text-white ${
                hasConflicts ? 'bg-rose-600' : 'bg-amber-600'
              }`}
            >
              {badgeCount > 99 ? '99+' : badgeCount}
            </span>
          ) : (
            <span
              className={`absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full ${
                !isOnline ? 'bg-amber-500' : 'bg-emerald-500'
              }`}
              aria-hidden="true"
            />
          )}
        </button>
        <div
          role="tooltip"
          className="pointer-events-none opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-all duration-150 absolute right-0 top-full mt-2 z-50 whitespace-nowrap rounded-md border border-border bg-popover px-2.5 py-1.5 text-[11px] font-medium text-popover-foreground shadow-lg"
        >
          {statusTooltip}
        </div>
      </div>

      {open && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Offline Sync & Conflict Resolution"
          onClick={() => setOpen(false)}
        >
          <div
            ref={dialogRef}
            className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-xl border border-border bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <div className="flex items-center gap-2">
                <GitMerge className="h-5 w-5 text-primary" />
                <div>
                  <h2 className="text-base font-semibold text-foreground">
                    Offline Queue &amp; Sync Status
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Non-sensitive modules queue edits offline and replay automatically on reconnect.
                    Sensitive (Level 2) modules never queue locally. Queue clears on logout.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                aria-label="Close sync panel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-4 py-3 text-xs">
                <div className="flex items-center gap-2">
                  {isOnline ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <CloudOff className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  )}
                  <span className="font-medium text-foreground">
                    {isOnline ? 'Online' : 'Offline'} · {queue.length} queued · {conflicts.length}{' '}
                    conflict(s)
                  </span>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={syncing || !isOnline || queue.length === 0}
                  onClick={() => void handleSyncNow(false)}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  <span>Sync Now</span>
                </Button>
              </div>

              {/* Conflict Resolution Section */}
              {conflicts.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-rose-600 dark:text-rose-400">
                    Conflicts Requiring Resolution ({conflicts.length})
                  </h3>
                  {conflicts.map((conflict) => {
                    const choices = fieldChoices[conflict.id] ?? {};
                    return (
                      <div
                        key={conflict.id}
                        className="rounded-lg border border-rose-500/40 bg-rose-500/5 p-4 space-y-3"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-foreground">
                            Module: <code>{conflict.moduleSlug}</code> · Record{' '}
                            <code>{conflict.recordId.slice(0, 8)}</code>
                          </span>
                          <span className="text-muted-foreground">
                            {conflict.conflictedFields.length} field(s) changed on both sides
                          </span>
                        </div>

                        <div className="overflow-x-auto rounded border border-border bg-card">
                          <table className="w-full text-xs">
                            <thead className="bg-muted/40 text-left text-muted-foreground">
                              <tr>
                                <th className="px-2.5 py-1.5">Field</th>
                                <th className="px-2.5 py-1.5">Server Version</th>
                                <th className="px-2.5 py-1.5">My Offline Edit</th>
                                <th className="px-2.5 py-1.5">Merge Pick</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                              {conflict.conflictedFields.map((field) => {
                                const pick = choices[field] ?? 'mine';
                                return (
                                  <tr key={field}>
                                    <td className="px-2.5 py-1.5 font-mono font-medium">{field}</td>
                                    <td className="px-2.5 py-1.5 text-muted-foreground max-w-[160px] truncate">
                                      {String(conflict.serverRecord[field] ?? '—')}
                                    </td>
                                    <td className="px-2.5 py-1.5 text-foreground max-w-[160px] truncate">
                                      {String(conflict.clientPayload[field] ?? '—')}
                                    </td>
                                    <td className="px-2.5 py-1.5">
                                      <select
                                        value={pick}
                                        onChange={(e) =>
                                          setFieldChoices((prev) => ({
                                            ...prev,
                                            [conflict.id]: {
                                              ...prev[conflict.id],
                                              [field]: e.target.value as 'server' | 'mine',
                                            },
                                          }))
                                        }
                                        className="rounded border border-border bg-background px-1.5 py-0.5 text-[11px]"
                                      >
                                        <option value="mine">Mine</option>
                                        <option value="server">Server</option>
                                      </select>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={resolvingId === conflict.id}
                            onClick={() => void handleResolve(conflict, 'keep_server')}
                          >
                            Keep Server
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={resolvingId === conflict.id}
                            onClick={() => void handleResolve(conflict, 'merge')}
                          >
                            Apply Merge
                          </Button>
                          <Button
                            size="sm"
                            disabled={resolvingId === conflict.id}
                            onClick={() => void handleResolve(conflict, 'keep_mine')}
                          >
                            Keep Mine
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Pending Queue Section */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                  Pending Offline Writes ({queue.length})
                </h3>
                {queue.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No pending offline mutations.</p>
                ) : (
                  <div className="divide-y divide-border rounded-lg border border-border bg-background text-xs">
                    {queue.map((item) => (
                      <div key={item.id} className="flex items-center justify-between px-3 py-2">
                        <div>
                          <span className="font-mono font-semibold text-primary mr-2">
                            {item.method}
                          </span>
                          <span className="font-medium text-foreground">{item.moduleSlug}</span>
                          <span className="ml-2 text-muted-foreground">
                            ({item.recordId.slice(0, 8)})
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {item.status}
                          {item.lastError ? ` · ${item.lastError}` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
