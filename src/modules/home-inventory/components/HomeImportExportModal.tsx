import React, { useState } from 'react';
import { Archive, Download, FileJson, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  exportHomeInventoryJson,
  exportHomeInventoryZip,
  importHomeInventoryJson,
  importHomeInventoryZip,
} from '../storage';

interface HomeImportExportModalProps {
  open: boolean;
  onClose: () => void;
}

export const HomeImportExportModal: React.FC<HomeImportExportModalProps> = ({ open, onClose }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = async () => {
    setBusy(true);
    setError('');
    try {
      const raw = await exportHomeInventoryJson();
      triggerDownload(
        new Blob([raw], { type: 'application/json' }),
        `home-inventory-${new Date().toISOString().slice(0, 10)}.json`,
      );
      toast.success('Home Inventory JSON exported');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportZip = async () => {
    setBusy(true);
    setError('');
    try {
      const zipBlob = await exportHomeInventoryZip();
      triggerDownload(
        zipBlob,
        `home-inventory-full-${new Date().toISOString().slice(0, 10)}.zip`,
      );
      toast.success('Home Inventory ZIP (with photos & invoices) exported');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ZIP export failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (file: File) => {
    setBusy(true);
    setError('');
    try {
      const isZip = file.name.toLowerCase().endsWith('.zip') || file.type === 'application/zip';
      const summary = isZip
        ? await importHomeInventoryZip(file)
        : await importHomeInventoryJson(await file.text());

      toast.success(
        `Imported ${summary.rooms} rooms, ${summary.items} items, ${summary.maintenanceTasks} tasks${
          summary.attachments > 0 ? `, and ${summary.attachments} attachments` : ''
        }`,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not import selected file.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="home-io-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <h2 id="home-io-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Export &amp; Import Home Inventory
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2.5">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Export Backup
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleExportJson()}
              className="min-h-[48px] px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-teal-500 text-left flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
            >
              <FileJson className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" />
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  JSON Data Only
                </div>
                <div className="text-[11px] text-slate-500">
                  Rooms, items, tasks &amp; logs
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleExportZip()}
              className="min-h-[48px] px-3.5 py-2.5 rounded-lg border border-teal-500/60 bg-teal-50/50 dark:bg-teal-950/30 hover:bg-teal-50 dark:hover:bg-teal-950/50 text-left flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
            >
              <Archive className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" />
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Full ZIP Archive
                </div>
                <div className="text-[11px] text-slate-500">
                  Includes photos &amp; PDF bills
                </div>
              </div>
            </button>
          </div>
        </div>

        <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Import Backup (.json or .zip)
          </div>
          <label className="min-h-[56px] rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-teal-500 p-4 flex items-center justify-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
            <Upload className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            <span>{busy ? 'Processing...' : 'Choose Home Inventory .json or .zip file'}</span>
            <input
              type="file"
              accept=".json,.zip,application/json,application/zip"
              disabled={busy}
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportFile(f);
                e.target.value = '';
              }}
            />
          </label>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Encrypted network secure notes remain encrypted in transit and merge safely by record ID.
          </p>
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 hidden" />
            <span>Done</span>
          </button>
        </div>
      </div>
    </div>
  );
};
