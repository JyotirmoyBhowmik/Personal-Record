import React, { useRef, useState } from 'react';
import { Download, FileArchive, FileJson, FileSpreadsheet, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  exportPersonalThingsCsv,
  exportPersonalThingsJson,
  exportPersonalThingsZip,
  importPersonalThingsCsv,
  importPersonalThingsJson,
  importPersonalThingsZip,
} from '../storage';

interface ImportExportModalProps {
  open: boolean;
  onClose: () => void;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const ImportExportModal: React.FC<ImportExportModalProps> = ({ open, onClose }) => {
  const [busy, setBusy] = useState(false);
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const dateStamp = new Date().toISOString().slice(0, 10);

  const handleExportJson = async () => {
    setBusy(true);
    try {
      const json = await exportPersonalThingsJson();
      triggerDownload(
        new Blob([json], { type: 'application/json' }),
        `personal-things-${dateStamp}.json`,
      );
      toast.success('Exported Personal Things JSON');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'JSON export failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = async () => {
    setBusy(true);
    try {
      const csv = await exportPersonalThingsCsv();
      triggerDownload(
        new Blob([csv], { type: 'text/csv;charset=utf-8' }),
        `personal-things-${dateStamp}.csv`,
      );
      toast.success('Exported Personal Things CSV (sensitive serials redacted)');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'CSV export failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportZip = async () => {
    setBusy(true);
    try {
      const blob = await exportPersonalThingsZip();
      triggerDownload(blob, `personal-things-with-attachments-${dateStamp}.zip`);
      toast.success('Exported ZIP archive with photos & PDF invoices');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ZIP export failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportJson = async (file: File) => {
    setBusy(true);
    try {
      const text = await file.text();
      const res = await importPersonalThingsJson(text);
      toast.success(
        `Imported ${res.things} items, ${res.lends} lends, ${res.checklists} checklists`,
      );
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'JSON import failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportCsv = async (file: File) => {
    setBusy(true);
    try {
      const text = await file.text();
      const res = await importPersonalThingsCsv(text);
      toast.success(`Imported ${res.things} Personal Things items from CSV`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'CSV import failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportZip = async (file: File) => {
    setBusy(true);
    try {
      const res = await importPersonalThingsZip(file);
      toast.success(
        `Imported ${res.things} items, ${res.lends} lends, ${res.checklists} checklists, and ${res.attachments} attachments`,
      );
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ZIP import failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pt-io-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 id="pt-io-title" className="text-base font-semibold text-slate-900 dark:text-white">
              Export &amp; Import Personal Things
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Back up records as JSON, CSV, or full ZIP archive including photos &amp; PDF invoices
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          <div className="space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Export
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleExportJson()}
                className="min-h-[48px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-2"
              >
                <FileJson className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span>JSON</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleExportCsv()}
                className="min-h-[48px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-2"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleExportZip()}
                className="min-h-[48px] px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium inline-flex items-center justify-center gap-2"
              >
                <FileArchive className="w-4 h-4" />
                <span>ZIP + Files</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Sensitive serial numbers stay AES-256-GCM encrypted in JSON/ZIP and are redacted in CSV exports.
            </p>
          </div>

          <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Import (merges by ID — never wipes existing records)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                ref={jsonInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleImportJson(file);
                }}
              />
              <input
                ref={csvInputRef}
                type="file"
                accept="text/csv,.csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleImportCsv(file);
                }}
              />
              <input
                ref={zipInputRef}
                type="file"
                accept="application/zip,.zip"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleImportZip(file);
                }}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => jsonInputRef.current?.click()}
                className="min-h-[48px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-2"
              >
                <Upload className="w-4 h-4" />
                <span>JSON</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => csvInputRef.current?.click()}
                className="min-h-[48px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-2"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => zipInputRef.current?.click()}
                className="min-h-[48px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium text-slate-800 dark:text-slate-200 inline-flex items-center justify-center gap-2"
              >
                <Download className="w-4 h-4 rotate-180" />
                <span>ZIP</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
