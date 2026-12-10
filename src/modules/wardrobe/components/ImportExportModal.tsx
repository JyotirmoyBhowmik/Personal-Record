import React, { useRef, useState } from 'react';
import { Archive, Download, FileJson, FileSpreadsheet, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { downloadTextFile } from '../../../lib/utils';
import {
  exportWardrobeCsv,
  exportWardrobeJson,
  exportWardrobeZip,
  importWardrobeCsv,
  importWardrobeJson,
  importWardrobeZip,
} from '../storage';
import { Button } from '../../../components/ui/primitives';

interface ImportExportModalProps {
  open: boolean;
  onClose: () => void;
}

export const ImportExportModal: React.FC<ImportExportModalProps> = ({ open, onClose }) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const today = new Date().toISOString().slice(0, 10);

  const handleExportJson = async () => {
    setBusy(true);
    try {
      const json = await exportWardrobeJson();
      downloadTextFile(`wardrobe-backup-${today}.json`, json);
      toast.success('Wardrobe JSON exported.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'JSON export failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = async () => {
    setBusy(true);
    try {
      const csv = await exportWardrobeCsv();
      downloadTextFile(`wardrobe-items-${today}.csv`, csv, 'text/csv;charset=utf-8');
      toast.success('Wardrobe CSV exported.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'CSV export failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportZip = async () => {
    setBusy(true);
    try {
      const zipBlob = await exportWardrobeZip();
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `wardrobe-with-photos-${today}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('Wardrobe ZIP exported with separate photo files.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ZIP export failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.zip') || file.type === 'application/zip') {
        const res = await importWardrobeZip(file);
        toast.success(
          `Imported ${res.items} items, ${res.outfits} outfits, ${res.wearLogs} wear logs${res.photos > 0 ? `, and ${res.photos} photos` : ''}.`,
        );
      } else if (lower.endsWith('.csv') || file.type === 'text/csv') {
        const res = await importWardrobeCsv(await file.text());
        toast.success(`Imported ${res.items} Wardrobe items from CSV.`);
      } else {
        const res = await importWardrobeJson(await file.text());
        toast.success(
          `Imported ${res.items} items, ${res.outfits} outfits, and ${res.wearLogs} wear logs.`,
        );
      }
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not import Wardrobe file.');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Import and export Wardrobe data"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        className="w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-foreground">Export &amp; Import Wardrobe</h2>
            <p className="text-xs text-muted-foreground">
              Export JSON, spreadsheet CSV, or a full ZIP archive with photos as separate files.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted cursor-pointer"
            aria-label="Close export modal"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-2.5">
          <div className="text-xs font-semibold text-foreground">Export</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void handleExportJson()}
              className="justify-start"
            >
              <FileJson className="h-4 w-4" aria-hidden="true" />
              JSON
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void handleExportCsv()}
              className="justify-start"
            >
              <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
              CSV
            </Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void handleExportZip()}
              className="justify-start"
            >
              <Archive className="h-4 w-4" aria-hidden="true" />
              ZIP + Photos
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            ZIP archive contains <code className="font-mono">wardrobe.json</code> and each compressed garment photo inside <code className="font-mono">photos/</code>.
          </p>
        </div>

        <div className="space-y-2.5 border-t border-border pt-4">
          <div className="text-xs font-semibold text-foreground">Import (JSON, CSV, or ZIP)</div>
          <input
            ref={fileRef}
            type="file"
            accept=".json,.csv,.zip,application/json,text/csv,application/zip"
            onChange={(e) => void handleImportFile(e)}
            className="hidden"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            className="w-full"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            {busy ? 'Processing...' : 'Choose .json, .csv, or .zip File to Import'}
          </Button>
          <p className="text-[11px] text-muted-foreground">
            Merges items, outfits, wear logs, wishlist, and extracted photos and syncs to Postgres.
          </p>
        </div>

        <div className="flex justify-end border-t border-border pt-3">
          <Button variant="ghost" size="sm" onClick={onClose}>
            <Download className="h-3.5 w-3.5 hidden" aria-hidden="true" />
            Close
          </Button>
        </div>
      </div>
    </div>
  );
};
