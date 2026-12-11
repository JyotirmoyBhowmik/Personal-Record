import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronRight, Download, HelpCircle, History, Link2, Lock, Star, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { MODULE_BY_ID } from '../../lib/modules';
import {
  TARGET_GROUPS_BY_ID,
  findRegistryEntryByRouteOrId,
} from '../../core/registry';
import { recordModuleVisit } from '../../lib/db';
import { useApp } from '../../context/AppContext';
import { downloadTextFile, cn } from '../../lib/utils';
import { parseCsv, toCsv } from '../../lib/csv';
import { Button, Card, Input } from '../ui/primitives';
import { RecordLinksAndTagsPanel } from '../RecordLinksAndTagsPanel';
import { RecordHistoryPanel } from '../history/RecordHistoryPanel';

interface ModuleShellProps {
  moduleId: string;
  exportData?: unknown;
  onImportData?: (parsed: unknown) => Promise<void> | void;
  getCsvRows?: () => Array<Record<string, unknown>>;
  onImportCsv?: (rows: Array<Record<string, string>>) => Promise<void> | void;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

const EmbeddedModuleContext = createContext(false);

export const EmbeddedModuleProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <EmbeddedModuleContext.Provider value={true}>{children}</EmbeddedModuleContext.Provider>
);

export const ModuleShell: React.FC<ModuleShellProps> = ({
  moduleId,
  exportData,
  onImportData,
  getCsvRows,
  onImportCsv,
  actions,
  children,
}) => {
  const embedded = useContext(EmbeddedModuleContext);
  const mod = MODULE_BY_ID[moduleId];
  const location = useLocation();
  const registryEntry =
    findRegistryEntryByRouteOrId(moduleId) ?? findRegistryEntryByRouteOrId(location.pathname);
  const targetGroup = registryEntry ? TARGET_GROUPS_BY_ID[registryEntry.group] : undefined;

  const { level2Status, unlockSensitiveModules, pinnedIds, togglePinModule, featureFlags } = useApp();
  const [showHelp, setShowHelp] = useState(false);
  const [showLinksTags, setShowLinksTags] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [unlockCodeInput, setUnlockCodeInput] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const canonicalId = registryEntry?.id ?? moduleId;
  const flagState = featureFlags[canonicalId] ?? featureFlags[moduleId] ?? 'enabled';
  const isFavorite = pinnedIds.includes(canonicalId) || pinnedIds.includes(moduleId);

  useEffect(() => {
    void recordModuleVisit(moduleId);
  }, [moduleId]);

  if (!mod && !registryEntry) return <>{children}</>;

  const title = registryEntry?.title ?? mod?.title ?? moduleId;
  const description = registryEntry?.description ?? mod?.shortDesc ?? '';
  const sensitive = Boolean(registryEntry?.sensitive ?? mod?.sensitive);
  const locked = Boolean(sensitive && !level2Status.unlocked);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError('');
    setUnlocking(true);
    const res = await unlockSensitiveModules(unlockCodeInput);
    setUnlocking(false);
    if (!res.ok) {
      setUnlockError(res.error || 'Incorrect sensitive module unlock code.');
    } else {
      setUnlockCodeInput('');
      toast.success('Sensitive modules unlocked (5-minute idle window).');
    }
  };

  const handleExport = () => {
    if (exportData === undefined) return;
    if (sensitive) {
      toast.error('Plain JSON export is disabled for sensitive modules. Use encrypted export in Admin -> Backup.');
      return;
    }
    const filename = `${moduleId}-${new Date().toISOString().slice(0, 10)}.json`;
    downloadTextFile(
      filename,
      JSON.stringify(
        {
          schemaVersion: 3,
          moduleId,
          exportedAt: new Date().toISOString(),
          data: exportData,
        },
        null,
        2,
      ),
    );
    toast.success(`Exported ${title} JSON`);
  };

  const handleExportCsv = () => {
    if (!getCsvRows) return;
    const rows = getCsvRows();
    const filename = `${moduleId}-${new Date().toISOString().slice(0, 10)}.csv`;
    downloadTextFile(filename, toCsv(rows), 'text/csv;charset=utf-8');
    toast.success(`Exported ${title} CSV (${rows.length} rows)`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const isCsv = file.name.toLowerCase().endsWith('.csv') || file.type === 'text/csv';
      if (isCsv && onImportCsv) {
        const rows = parseCsv(text);
        if (rows.length === 0) {
          toast.error('CSV file has no data rows.');
          return;
        }
        await onImportCsv(rows);
        toast.success(`Imported ${rows.length} CSV rows into ${title}`);
        return;
      }
      if (!onImportData) {
        toast.error('JSON import is not configured for this module.');
        return;
      }
      const parsed = JSON.parse(text);
      const payload =
        parsed?.moduleId === moduleId && parsed?.data !== undefined ? parsed.data : parsed;
      await onImportData(payload);
      toast.success(`Imported JSON into ${title}`);
    } catch {
      toast.error('Invalid JSON or CSV file for this module.');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const Icon = registryEntry?.icon ?? mod?.icon;

  if (embedded) {
    return (
      <div className="space-y-4">
        {(actions || exportData !== undefined || getCsvRows || onImportData || onImportCsv) && (
          <div className="no-print flex flex-wrap items-center justify-end gap-2">
            {actions}
            {exportData !== undefined && (
              <Button variant="outline" size="sm" onClick={handleExport}>
                <Download className="h-3.5 w-3.5" />
                <span>JSON</span>
              </Button>
            )}
            {getCsvRows && (
              <Button variant="outline" size="sm" onClick={handleExportCsv}>
                <Download className="h-3.5 w-3.5" />
                <span>CSV</span>
              </Button>
            )}
            {(onImportData || onImportCsv) && (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept={onImportCsv ? 'application/json,.json,.csv,text/csv' : 'application/json,.json'}
                  onChange={(e) => void handleImportFile(e)}
                  className="hidden"
                />
                <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
                  <Upload className="h-3.5 w-3.5" />
                  <span>Import</span>
                </Button>
              </>
            )}
          </div>
        )}
        {children}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Consistent Module Header with Breadcrumbs and Sub-Item Tabs */}
      <div className="no-print flex flex-col gap-4 border-b border-border pb-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            {/* Breadcrumbs: Home / Section / Group / Module */}
            <nav
              aria-label="Breadcrumb"
              className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"
            >
              <Link to="/" className="hover:text-foreground transition-colors">
                Home
              </Link>
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
              <span className="capitalize">
                {registryEntry?.section ?? mod?.section ?? 'personal'}
              </span>
              {targetGroup && (
                <>
                  <ChevronRight className="h-3 w-3" aria-hidden="true" />
                  <Link
                    to={targetGroup.route}
                    className="hover:text-foreground transition-colors font-medium"
                  >
                    {targetGroup.title}
                  </Link>
                </>
              )}
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
              <span className="font-medium text-foreground truncate">{title}</span>
              {sensitive && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-violet-600 dark:text-violet-400">
                    <Lock className="h-3 w-3" />
                    <span>Level 2 Protected (5m idle)</span>
                  </span>
                </>
              )}
            </nav>

            <div className="mt-1.5 flex items-center gap-2.5 flex-wrap">
              {Icon && <Icon className="h-5 w-5 text-primary shrink-0" aria-hidden="true" />}
              <h1 className="text-2xl font-bold tracking-tight text-foreground">{title}</h1>
              {flagState === 'beta' && (
                <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                  Beta
                </span>
              )}
              {flagState === 'hidden' && (
                <span className="rounded border border-border bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                  Hidden by Feature Flag
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-muted-foreground max-w-2xl">{description}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {actions}
            <Button
              variant="outline"
              size="sm"
              onClick={() => void togglePinModule(canonicalId)}
              aria-label={isFavorite ? 'Unpin from Home' : 'Pin to Home'}
              aria-pressed={isFavorite}
            >
              <Star
                className={
                  isFavorite ? 'h-3.5 w-3.5 fill-amber-500 text-amber-500' : 'h-3.5 w-3.5'
                }
                aria-hidden="true"
              />
              <span>{isFavorite ? 'Pinned' : 'Pin'}</span>
            </Button>
            {exportData !== undefined && (
              <Button variant="outline" size="sm" onClick={handleExport}>
                <Download className="h-3.5 w-3.5" />
                <span>JSON</span>
              </Button>
            )}
            {getCsvRows && (
              <Button variant="outline" size="sm" onClick={handleExportCsv}>
                <Download className="h-3.5 w-3.5" />
                <span>CSV</span>
              </Button>
            )}
            {(onImportData || onImportCsv) && (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept={onImportCsv ? 'application/json,.json,.csv,text/csv' : 'application/json,.json'}
                  onChange={(e) => void handleImportFile(e)}
                  className="hidden"
                />
                <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
                  <Upload className="h-3.5 w-3.5" />
                  <span>Import</span>
                </Button>
              </>
            )}
            <Button
              variant={showLinksTags ? 'default' : 'outline'}
              size="sm"
              onClick={() => setShowLinksTags((v) => !v)}
              aria-expanded={showLinksTags}
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>Links &amp; Tags</span>
            </Button>
            {!locked && (
              <Button
                variant={showHistory ? 'default' : 'outline'}
                size="sm"
                onClick={() => setShowHistory((v) => !v)}
                aria-expanded={showHistory}
              >
                <History className="h-3.5 w-3.5" />
                <span>History</span>
              </Button>
            )}
            {mod?.help && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowHelp((v) => !v)}
                aria-expanded={showHelp}
              >
                <HelpCircle className="h-3.5 w-3.5" />
                <span>Help</span>
              </Button>
            )}
          </div>
        </div>

        {/* Sub-Item Tabs when registered on this module */}
        {registryEntry && registryEntry.subItems.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {registryEntry.subItems.map((sub, idx) => {
              const currentFull = `${location.pathname}${location.search}`;
              const isActive =
                currentFull === sub.route ||
                location.pathname === sub.route ||
                (idx === 0 && !location.search && location.pathname === registryEntry.route);
              return (
                <Link
                  key={sub.id}
                  to={sub.route}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors',
                    isActive
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  <span>{sub.title}</span>
                </Link>
              );
            })}
          </div>
        )}
      </div>

      {/* Collapsible short in-app help */}
      {showHelp && mod?.help && (
        <Card className="no-print p-4 bg-muted/40">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-2 text-sm">
              <p className="font-medium text-foreground">{mod.help.summary}</p>
              <ul className="list-disc pl-5 space-y-1 text-muted-foreground text-xs">
                {mod.help.tips.map((tip, i) => (
                  <li key={i}>{tip}</li>
                ))}
              </ul>
            </div>
            <button
              type="button"
              onClick={() => setShowHelp(false)}
              className="rounded p-1 text-muted-foreground hover:text-foreground"
              aria-label="Close help"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </Card>
      )}

      {/* Cross-Module Linked Records & Global Tags Panel */}
      {showLinksTags && (
        <RecordLinksAndTagsPanel
          moduleId={canonicalId}
          recordId={new URLSearchParams(location.search).get('record') || 'module-root'}
          recordTitle={title}
        />
      )}

      {/* Record History & Undo Panel */}
      {showHistory && !locked && (
        <RecordHistoryPanel
          moduleSlug={canonicalId}
          recordId={new URLSearchParams(location.search).get('record') || undefined}
        />
      )}

      {/* Server-enforced Level 2 unlock gate for sensitive modules */}
      {locked ? (
        <Card className="max-w-md mx-auto p-6 mt-8 space-y-4">
          <div className="flex items-center gap-2.5">
            <Lock className="h-5 w-5 text-primary" />
            <h2 className="text-base font-semibold text-foreground">
              Level 2 Unlock Required · {title}
            </h2>
          </div>
          {!level2Status.loaded ? (
            <p className="text-sm text-muted-foreground">Verifying Level 2 session status...</p>
          ) : !level2Status.configured ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                No sensitive module unlock code is configured in Postgres yet. Set it inside{' '}
                <strong>Admin → Security</strong> after Level 3 elevation and step-up authentication.
              </p>
              <Link to="/admin/security">
                <Button className="w-full" variant="outline">
                  Go to Admin → Security
                </Button>
              </Link>
            </div>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {level2Status.expired
                  ? 'Sensitive access re-locked automatically after 5 minutes idle. Enter your Level 2 unlock code to continue.'
                  : 'Enter your server-verified Level 2 unlock code (separate from site password) to access sensitive modules for 5 minutes idle.'}
              </p>
              <form onSubmit={(e) => void handleUnlock(e)} className="space-y-3">
                <Input
                  type="password"
                  autoFocus
                  value={unlockCodeInput}
                  onChange={(e) => setUnlockCodeInput(e.target.value)}
                  placeholder="Enter Level 2 sensitive unlock code"
                  aria-label="Sensitive module unlock code"
                />
                {unlockError && (
                  <p className="text-xs text-red-600 dark:text-red-400">{unlockError}</p>
                )}
                <Button type="submit" className="w-full" disabled={unlocking || !unlockCodeInput.trim()}>
                  {unlocking ? 'Verifying on server...' : 'Unlock Sensitive Modules (5m)'}
                </Button>
              </form>
            </>
          )}
        </Card>
      ) : (
        <div data-sensitive-module={sensitive ? 'true' : 'false'}>{children}</div>
      )}
    </div>
  );
};
