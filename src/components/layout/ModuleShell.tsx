import React, { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, HelpCircle, Lock, Star, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { MODULE_BY_ID } from '../../lib/modules';
import { db, recordModuleVisit, toggleFavoriteModule } from '../../lib/db';
import { useApp } from '../../context/AppContext';
import { downloadTextFile } from '../../lib/utils';
import { Button, Card, Input } from '../ui/primitives';

interface ModuleShellProps {
  moduleId: string;
  exportData?: unknown;
  onImportData?: (parsed: unknown) => Promise<void> | void;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export const ModuleShell: React.FC<ModuleShellProps> = ({
  moduleId,
  exportData,
  onImportData,
  actions,
  children,
}) => {
  const mod = MODULE_BY_ID[moduleId];
  const { pinConfig, pinUnlocked, unlockWithPin } = useApp();
  const [showHelp, setShowHelp] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const isFavorite = useLiveQuery(
    async () => Boolean(await db.favorites.get(moduleId)),
    [moduleId],
    false,
  );

  useEffect(() => {
    void recordModuleVisit(moduleId);
  }, [moduleId]);

  if (!mod) return <>{children}</>;

  const locked = Boolean(mod.sensitive && pinConfig?.enabled && !pinUnlocked);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');
    const ok = await unlockWithPin(pinInput);
    if (!ok) {
      setPinError('Incorrect PIN. Please try again.');
    } else {
      setPinInput('');
    }
  };

  const handleExport = () => {
    if (exportData === undefined) return;
    const filename = `${moduleId}-${new Date().toISOString().slice(0, 10)}.json`;
    downloadTextFile(filename, JSON.stringify({ moduleId, exportedAt: new Date().toISOString(), data: exportData }, null, 2));
    toast.success(`Exported ${mod.title} data`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onImportData) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const payload = parsed?.moduleId === moduleId && parsed?.data !== undefined ? parsed.data : parsed;
      await onImportData(payload);
      toast.success(`Imported data into ${mod.title}`);
    } catch {
      toast.error('Invalid JSON file for this module.');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const Icon = mod.icon;

  return (
    <div className="space-y-6">
      {/* Module header */}
      <div className="no-print flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between border-b border-border pb-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="capitalize">{mod.section}</span>
            <span aria-hidden="true">·</span>
            <span>{mod.category}</span>
            <span aria-hidden="true">·</span>
            <span>{mod.offlineCapable ? 'Offline Ready' : 'Requires Network'}</span>
            {mod.sensitive && (
              <>
                <span aria-hidden="true">·</span>
                <span>PIN-Protectable</span>
              </>
            )}
          </div>
          <div className="mt-1.5 flex items-center gap-2.5">
            <Icon className="h-5 w-5 text-primary shrink-0" />
            <h1 className="text-2xl font-bold tracking-tight text-foreground">{mod.title}</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground max-w-2xl">{mod.shortDesc}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {actions}
          <Button
            variant="outline"
            size="sm"
            onClick={() => void toggleFavoriteModule(moduleId)}
            aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
          >
            <Star className={isFavorite ? 'h-3.5 w-3.5 fill-amber-500 text-amber-500' : 'h-3.5 w-3.5'} />
            <span>{isFavorite ? 'Saved' : 'Favorite'}</span>
          </Button>
          {exportData !== undefined && (
            <Button variant="outline" size="sm" onClick={handleExport}>
              <Download className="h-3.5 w-3.5" />
              <span>Export</span>
            </Button>
          )}
          {onImportData && (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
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
            variant="ghost"
            size="sm"
            onClick={() => setShowHelp((v) => !v)}
            aria-expanded={showHelp}
          >
            <HelpCircle className="h-3.5 w-3.5" />
            <span>Help</span>
          </Button>
        </div>
      </div>

      {/* Collapsible short in-app help */}
      {showHelp && (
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

      {/* PIN lock gate for sensitive modules */}
      {locked ? (
        <Card className="max-w-md mx-auto p-6 mt-8">
          <div className="flex items-center gap-2.5">
            <Lock className="h-5 w-5 text-primary" />
            <h2 className="text-base font-semibold text-foreground">Module Locked</h2>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            Enter your security PIN to access <strong>{mod.title}</strong>. You can lock the session again anytime from the top bar.
          </p>
          <form onSubmit={(e) => void handleUnlock(e)} className="mt-4 space-y-3">
            <Input
              type="password"
              inputMode="numeric"
              autoFocus
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="Enter 4–8 digit PIN"
              aria-label="Security PIN"
            />
            {pinError && <p className="text-xs text-red-600 dark:text-red-400">{pinError}</p>}
            <Button type="submit" className="w-full">
              Unlock Module
            </Button>
          </form>
        </Card>
      ) : (
        children
      )}
    </div>
  );
};
