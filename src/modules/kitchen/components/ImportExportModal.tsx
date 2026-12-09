import React, { useRef, useState } from 'react';
import { Download, FileSpreadsheet, FileUp, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '../../../components/ui/primitives';
import {
  exportKitchenCsv,
  exportKitchenJson,
  importKitchenCsv,
  importKitchenJson,
} from '../storage';

interface ImportExportModalProps {
  open: boolean;
  onClose: () => void;
}

function downloadBlob(content: string, mime: string, filename: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const ImportExportModal: React.FC<ImportExportModalProps> = ({ open, onClose }) => {
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const dateTag = new Date().toISOString().slice(0, 10);

  const handleExportJson = async () => {
    setBusy(true);
    try {
      const json = await exportKitchenJson();
      downloadBlob(json, 'application/json;charset=utf-8', `kitchen-backup-${dateTag}.json`);
      toast.success('Exported Kitchen JSON backup.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = async () => {
    setBusy(true);
    try {
      const csv = await exportKitchenCsv();
      downloadBlob(csv, 'text/csv;charset=utf-8', `kitchen-inventory-${dateTag}.csv`);
      toast.success('Exported Kitchen CSV.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const res = await importKitchenJson(text);
      toast.success(
        `Imported ${res.items} items, ${res.logs} logs, ${res.lpgEntries} LPG entries, ${res.recipes} recipes.`,
      );
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to import JSON.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const res = await importKitchenCsv(text);
      toast.success(`CSV imported: ${res.added} added, ${res.updated} updated.`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to import CSV.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kitchen-io-title"
    >
      <div className="w-full max-w-md rounded-xl border border-border bg-card shadow-xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <h2 id="kitchen-io-title" className="text-base font-semibold text-foreground">
            Kitchen Export &amp; Import
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Export
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Button variant="outline" className="min-h-[44px]" onClick={handleExportJson} disabled={busy}>
                <Download className="h-4 w-4" aria-hidden="true" />
                JSON Backup
              </Button>
              <Button variant="outline" className="min-h-[44px]" onClick={handleExportCsv} disabled={busy}>
                <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                CSV Inventory
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              JSON includes items, quantity logs, LPG cylinder history, recipes, and custom categories.
            </p>
          </div>

          <div className="space-y-2 border-t border-border pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Import (Merge — Never Overwrites Unrelated Records)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Button
                variant="outline"
                className="min-h-[44px]"
                onClick={() => jsonInputRef.current?.click()}
                disabled={busy}
              >
                <FileUp className="h-4 w-4" aria-hidden="true" />
                Import JSON
              </Button>
              <Button
                variant="outline"
                className="min-h-[44px]"
                onClick={() => csvInputRef.current?.click()}
                disabled={busy}
              >
                <FileUp className="h-4 w-4" aria-hidden="true" />
                Import CSV
              </Button>
            </div>
            <input
              ref={jsonInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleImportJson}
            />
            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={handleImportCsv}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
