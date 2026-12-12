import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, CloudUpload, Database, Play, RefreshCw, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input } from '../ui/primitives';
import { apiFetch } from '../../lib/csrf-client';
import { cn } from '../../lib/utils';

interface BackupScheduleConfig {
  scheduleEnabled: boolean;
  emailNotifyEnabled: boolean;
  monthlyRestoreTestEnabled: boolean;
  passphraseConfigured: boolean;
  passphraseMasked: string;
  storageMode: 'vercel-blob-private' | 'local-private' | 'unconfigured';
  blobConfigured: boolean;
  neonBranchApiConfigured: boolean;
  neonApiKeyConfigured?: boolean;
  neonProjectIdConfigured?: boolean;
  lastVerifiedBackupAt?: string | null;
  lastVerifiedBackupAgeDays?: number | null;
}

interface BackupRunRow {
  id: string;
  runType: 'scheduled' | 'manual';
  status: 'success' | 'failed';
  storageBackend: string;
  storageKey: string;
  encrypted: boolean;
  tablesCount: number;
  totalRecords: number;
  byteSize: number;
  checksumSha256: string | null;
  emailNotified: boolean;
  errorMessage: string | null;
  createdAt: string;
}

interface BackupRestoreTestRow {
  id: string;
  backupRunId: string | null;
  status: 'passed' | 'failed';
  targetMode: string;
  branchId: string | null;
  branchDeleted: boolean;
  expectedTotal: number;
  restoredTotal: number;
  mismatchesCount: number;
  durationMs: number;
  tableComparisons: Array<{ table: string; expected: number; restored: number; match: boolean }>;
  errorMessage: string | null;
  createdAt: string;
}

export const ScheduledBackupPanel: React.FC = () => {
  const [config, setConfig] = useState<BackupScheduleConfig | null>(null);
  const [runs, setRuns] = useState<BackupRunRow[]>([]);
  const [restoreTests, setRestoreTests] = useState<BackupRestoreTestRow[]>([]);
  const [passphraseInput, setPassphraseInput] = useState('');
  const [neonProjectIdInput, setNeonProjectIdInput] = useState('');
  const [scheduleEnabled, setScheduleEnabled] = useState(true);
  const [emailNotifyEnabled, setEmailNotifyEnabled] = useState(true);
  const [monthlyRestoreEnabled, setMonthlyRestoreEnabled] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const res = await apiFetch('/api/admin/backup');
      if (!res.ok) return;
      const data = (await res.json()) as {
        config?: BackupScheduleConfig;
        runs?: BackupRunRow[];
        restoreTests?: BackupRestoreTestRow[];
      };
      if (data.config) {
        setConfig(data.config);
        setScheduleEnabled(data.config.scheduleEnabled);
        setEmailNotifyEnabled(data.config.emailNotifyEnabled);
        setMonthlyRestoreEnabled(data.config.monthlyRestoreTestEnabled);
      }
      if (Array.isArray(data.runs)) setRuns(data.runs);
      if (Array.isArray(data.restoreTests)) setRestoreTests(data.restoreTests);
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('save');
    try {
      const res = await apiFetch('/api/admin/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update-schedule',
          scheduleEnabled,
          emailNotifyEnabled,
          monthlyRestoreTestEnabled: monthlyRestoreEnabled,
          ...(passphraseInput.trim() ? { schedulePassphrase: passphraseInput.trim() } : {}),
          ...(neonProjectIdInput.trim() ? { neonProjectId: neonProjectIdInput.trim() } : {}),
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        config?: BackupScheduleConfig;
        runs?: BackupRunRow[];
        restoreTests?: BackupRestoreTestRow[];
      };
      if (!res.ok) {
        toast.error(data.error || 'Failed to update backup schedule.');
        return;
      }
      if (data.config) setConfig(data.config);
      setPassphraseInput('');
      setNeonProjectIdInput('');
      toast.success('Scheduled backup configuration saved.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunBackupNow = async () => {
    setBusyAction('backup-now');
    try {
      const res = await apiFetch('/api/admin/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run-scheduled-now' }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        run?: BackupRunRow;
        runs?: BackupRunRow[];
        config?: BackupScheduleConfig;
      };
      if (Array.isArray(data.runs)) setRuns(data.runs);
      if (data.config) setConfig(data.config);
      if (res.ok && data.ok) {
        toast.success(`Encrypted backup stored privately (${data.run?.totalRecords ?? 0} records).`);
      } else {
        toast.error(data.run?.errorMessage || 'Scheduled backup run failed.');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunRestoreTest = async () => {
    setBusyAction('restore-test');
    try {
      const res = await apiFetch('/api/admin/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run-restore-test' }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        restoreTest?: BackupRestoreTestRow;
        restoreTests?: BackupRestoreTestRow[];
        runs?: BackupRunRow[];
      };
      if (Array.isArray(data.restoreTests)) setRestoreTests(data.restoreTests);
      if (Array.isArray(data.runs)) setRuns(data.runs);
      if (res.ok && data.ok) {
        toast.success(
          `Restore verification passed (${data.restoreTest?.restoredTotal ?? 0}/${data.restoreTest?.expectedTotal ?? 0} records matched).`,
        );
      } else {
        toast.error(data.restoreTest?.errorMessage || 'Restore verification found mismatches or failed.');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const isStaleBackup =
    config !== null &&
    (config.lastVerifiedBackupAgeDays === null ||
      config.lastVerifiedBackupAgeDays === undefined ||
      config.lastVerifiedBackupAgeDays > 8);

  return (
    <div className="space-y-6">
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-foreground">
              Scheduled Encrypted Backups &amp; Private Object Storage
            </h2>
            <p className="text-xs text-muted-foreground">
              Cron <code>/api/cron/backup-scheduled</code> encrypts all records with AES-256-GCM (PBKDF2) into private Vercel Blob storage, verifies SHA-256 on read-back, and sends link-less alerts if no verified backup exists in the last 8 days.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busyAction !== null}
              onClick={() => void handleRunBackupNow()}
            >
              <CloudUpload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{busyAction === 'backup-now' ? 'Backing Up...' : 'Run Encrypted Backup Now'}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busyAction !== null}
              onClick={() => void handleRunRestoreTest()}
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{busyAction === 'restore-test' ? 'Testing Restore...' : 'Run Restore Test'}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busyAction !== null}
              onClick={() => void loadStatus()}
              aria-label="Refresh backup history"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {(isStaleBackup || (config && !config.blobConfigured)) && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              {!config?.blobConfigured
                ? 'BLOB_READ_WRITE_TOKEN is not configured — scheduled backups refuse local disk writes and will fail until configured.'
                : config?.lastVerifiedBackupAgeDays === null || config?.lastVerifiedBackupAgeDays === undefined
                  ? 'No checksum-verified encrypted backup exists yet (8-day freshness SLA).'
                  : `Last verified encrypted backup is ${config.lastVerifiedBackupAgeDays} days old (> 8-day freshness SLA).`}
            </span>
          </div>
        )}

        <form onSubmit={(e) => void handleSaveSchedule(e)} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end border-t border-border pt-4 text-xs">
          <div>
            <label className="block font-medium text-foreground mb-1">
              Backup Passphrase ({config?.passphraseMasked ?? 'not set'})
            </label>
            <Input
              type="password"
              minLength={8}
              value={passphraseInput}
              onChange={(e) => setPassphraseInput(e.target.value)}
              placeholder={config?.passphraseConfigured ? 'Rotate passphrase (optional)' : 'Min 8 chars'}
            />
          </div>
          <div>
            <label className="block font-medium text-foreground mb-1">
              Neon Project ID ({config?.neonProjectIdConfigured ? 'configured' : 'unset · uses env or setting'})
            </label>
            <Input
              type="text"
              value={neonProjectIdInput}
              onChange={(e) => setNeonProjectIdInput(e.target.value)}
              placeholder={config?.neonProjectIdConfigured ? 'Enter new ID to override' : 'e.g. cold-smoke-123456'}
            />
          </div>
          <div className="space-y-1.5">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={scheduleEnabled}
                onChange={(e) => setScheduleEnabled(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <span className="text-foreground font-medium">Scheduled backups active</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={emailNotifyEnabled}
                onChange={(e) => setEmailNotifyEnabled(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <span className="text-foreground font-medium">Link-less status emails</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={monthlyRestoreEnabled}
                onChange={(e) => setMonthlyRestoreEnabled(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <span className="text-foreground font-medium">Monthly restore test</span>
            </label>
          </div>
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={busyAction !== null}>
              {busyAction === 'save' ? 'Saving...' : 'Save Schedule Settings'}
            </Button>
          </div>
        </form>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
              <CloudUpload className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Private Backup Runs ({runs.length})</span>
            </h3>
            <span className="font-mono text-[11px] text-muted-foreground">
              {config?.blobConfigured ? 'Vercel Blob (Private)' : 'BLOB_READ_WRITE_TOKEN missing'}
            </span>
          </div>
          {runs.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4">No scheduled backup runs recorded yet.</p>
          ) : (
            <div className="divide-y divide-border text-xs max-h-72 overflow-y-auto">
              {runs.map((run) => (
                <div key={run.id} className="py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-foreground flex items-center gap-1.5">
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[10px] uppercase',
                          run.status === 'success'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
                        )}
                      >
                        {run.status}
                      </span>
                      <span>{run.runType}</span>
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[10px]',
                          run.encrypted
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'bg-muted text-muted-foreground',
                        )}
                      >
                        {run.encrypted ? 'AES-256-GCM encrypted' : 'not encrypted'}
                      </span>
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {new Date(run.createdAt).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="text-[11px] text-muted-foreground font-mono truncate">
                    {run.storageBackend}: {run.storageKey} · {run.totalRecords} rows ·{' '}
                    {Math.round(run.byteSize / 1024)} KB
                    {run.checksumSha256 ? ` · SHA ${run.checksumSha256.slice(0, 8)}` : ''}
                    {run.emailNotified ? ' · emailed' : ''}
                  </div>
                  {run.errorMessage && (
                    <div className="text-[11px] text-rose-600 dark:text-rose-400">{run.errorMessage}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
              <Database className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Monthly Restore Verification Results ({restoreTests.length})</span>
            </h3>
            <span className="font-mono text-[11px] text-muted-foreground">
              {config?.neonBranchApiConfigured
                ? 'Target: Neon Temp Branch'
                : 'Target: Fallback (Isolated PGlite)'}
            </span>
          </div>
          {restoreTests.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4">No restore tests run yet.</p>
          ) : (
            <div className="divide-y divide-border text-xs max-h-72 overflow-y-auto">
              {restoreTests.map((t) => {
                const isNeonBranch = t.targetMode === 'neon-branch';
                return (
                  <div key={t.id} className="py-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-semibold text-foreground">
                        {t.status === 'passed' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        ) : (
                          <ShieldAlert className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                        )}
                        <span className="uppercase font-mono text-[11px]">{t.status}</span>
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] font-mono',
                            isNeonBranch
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
                          )}
                        >
                          {isNeonBranch ? 'Neon Branch' : 'Fallback: Isolated PGlite'}
                        </span>
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {new Date(t.createdAt).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-muted-foreground">
                      Counts: {t.restoredTotal}/{t.expectedTotal} records · {t.mismatchesCount} mismatches ·{' '}
                      {t.durationMs}ms · Temp branch cleaned: {t.branchDeleted ? 'yes' : 'no'}
                    </div>
                    {t.errorMessage && (
                      <div className="text-[11px] text-rose-600 dark:text-rose-400">{t.errorMessage}</div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
};
