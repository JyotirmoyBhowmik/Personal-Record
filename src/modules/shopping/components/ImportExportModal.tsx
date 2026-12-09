import React, { useRef, useState } from 'react';
import { Download, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  exportFullShoppingJson,
  exportShoppingListCsv,
  importShoppingCsv,
  importShoppingJson,
} from '../storage';
import { downloadTextFile } from '../../../lib/utils';
import { Button, Label, Textarea } from '../../../components/ui/primitives';

interface ImportExportModalProps {
  open: boolean;
  activeListId: string;
  activeListName: string;
  onClose: () => void;
  onImported: () => void;
}

export const ImportExportModal: React.FC<ImportExportModalProps> = ({
  open,
  activeListId,
  activeListName,
  onClose,
  onImported,
}) => {
  const [csvText, setCsvText] = useState('');
  const [busy, setBusy] = useState(false);
  const jsonFileRef = useRef<HTMLInputElement>(null);
  const csvFileRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const dateStamp = new Date().toISOString().slice(0, 10);

  const handleExportJson = async () => {
    const json = await exportFullShoppingJson();
    downloadTextFile(`shopping-backup-${dateStamp}.json`, json);
    toast.success('Exported Shopping JSON (lists, items, catalogue, history, wishlist).');
  };

  const handleExportCsv = async () => {
    const csv = await exportShoppingListCsv(activeListId);
    downloadTextFile(`shopping-${activeListName.toLowerCase().replace(/\s+/g, '-')}-${dateStamp}.csv`, csv, 'text/csv');
    toast.success(`Exported "${activeListName}" as CSV.`);
  };

  const handleImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const res = await importShoppingJson(text);
      toast.success(
        `Imported ${res.lists} lists, ${res.items} items, ${res.catalogue} catalogue, ${res.trips} trips, ${res.wishlist} wishlist.`,
      );
      onImported();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Invalid Shopping JSON file.');
    } finally {
      setBusy(false);
      if (jsonFileRef.current) jsonFileRef.current.value = '';
    }
  };

  const handleImportCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
    if (csvFileRef.current) csvFileRef.current.value = '';
  };

  const handleRunCsvImport = async () => {
    if (!csvText.trim()) return;
    setBusy(true);
    try {
      const count = await importShoppingCsv(csvText, activeListId);
      if (count === 0) {
        toast.error('No valid CSV rows found. Include a header row like: name,quantity,unit,category,estimatedPrice');
        return;
      }
      toast.success(`Imported ${count} items into "${activeListName}".`);
      setCsvText('');
      onImported();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not import CSV.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Import and export shopping data"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-border bg-card p-5 shadow-xl max-h-[88vh] overflow-y-auto space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-foreground">Export &amp; Import Shopping Data</h3>
            <p className="text-xs text-muted-foreground">
              Versioned JSON preserves lists, items, catalogue, trip history, and wishlist. CSV exports/imports items.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
            aria-label="Close import export dialog"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Export */}
        <div className="space-y-2.5">
          <div className="text-xs font-semibold text-foreground">Export</div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => void handleExportJson()}>
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export Full JSON</span>
            </Button>
            <Button variant="outline" size="sm" onClick={() => void handleExportCsv()}>
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export Current List CSV</span>
            </Button>
          </div>
        </div>

        {/* Import JSON */}
        <div className="space-y-2.5 border-t border-border pt-4">
          <div className="text-xs font-semibold text-foreground">Import Full JSON Backup</div>
          <input
            ref={jsonFileRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => void handleImportJsonFile(e)}
            className="hidden"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => jsonFileRef.current?.click()}
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Select JSON File</span>
          </Button>
        </div>

        {/* Import CSV */}
        <div className="space-y-2.5 border-t border-border pt-4">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="shopping-csv-paste" className="mb-0">
              Import CSV into &ldquo;{activeListName}&rdquo;
            </Label>
            <input
              ref={csvFileRef}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void handleImportCsvFile(e)}
              className="hidden"
            />
            <Button variant="ghost" size="sm" onClick={() => csvFileRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Load .csv</span>
            </Button>
          </div>
          <Textarea
            id="shopping-csv-paste"
            rows={4}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder={'name,quantity,unit,category,estimatedPrice,priority\nToned Milk,2,L,Dairy,66,urgent\nOnions,2,kg,Vegetables and fruit,45,normal'}
            className="font-mono text-xs"
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>
              Close
            </Button>
            <Button
              size="sm"
              disabled={!csvText.trim() || busy}
              onClick={() => void handleRunCsvImport()}
            >
              <span>Import CSV Rows</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
