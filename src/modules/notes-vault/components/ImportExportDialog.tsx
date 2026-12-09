import React, { useMemo, useState } from 'react';
import { Download, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  exportNotesAsCsv,
  exportNotesAsJson,
  exportNotesAsMarkdown,
  parseBulkImportText,
} from '../engine';
import { NOTE_TYPE_META, type NoteEntry, type NoteEntryDraft } from '../types';
import { downloadTextFile } from '../../../lib/utils';
import { Button, Label, SegmentedTabs, Textarea } from '../../../components/ui/primitives';

interface ImportExportDialogProps {
  open: boolean;
  rawEntries: NoteEntry[];
  onBulkCreate: (drafts: NoteEntryDraft[]) => Promise<void>;
  onImportJson: (rawJson: string) => Promise<number>;
  onClose: () => void;
}

export const ImportExportDialog: React.FC<ImportExportDialogProps> = ({
  open,
  rawEntries,
  onBulkCreate,
  onImportJson,
  onClose,
}) => {
  const [tab, setTab] = useState<'import' | 'export'>('import');
  const [rawText, setRawText] = useState('');
  const [mode, setMode] = useState<'auto' | 'text' | 'csv'>('auto');
  const [busy, setBusy] = useState(false);

  const previewDrafts = useMemo(() => {
    if (!rawText.trim()) return [];
    return parseBulkImportText(rawText, mode);
  }, [rawText, mode]);

  if (!open) return null;

  const dateStamp = new Date().toISOString().slice(0, 10);

  const handleBulkImport = async () => {
    if (previewDrafts.length === 0) return;
    setBusy(true);
    try {
      await onBulkCreate(previewDrafts);
      toast.success(`Imported ${previewDrafts.length} notes.`);
      setRawText('');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const count = await onImportJson(text);
      toast.success(`Imported ${count} JSON entries (encrypted payloads preserved).`);
      onClose();
    } catch {
      toast.error('Invalid Notes Vault JSON file.');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Import and export notes"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        className="w-full max-w-xl rounded-xl border border-border bg-card shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <h2 className="text-base font-semibold text-foreground">Bulk Import &amp; Export</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <SegmentedTabs
            value={tab}
            onChange={setTab}
            options={[
              { value: 'import', label: 'Import (Text / CSV / JSON)' },
              { value: 'export', label: 'Export (JSON / CSV / MD)' },
            ]}
          />

          {tab === 'import' ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="bulk-import-input" className="mb-0">
                  Paste lines or CSV (header: title,type,content,category,tags)
                </Label>
                <SegmentedTabs
                  value={mode}
                  onChange={setMode}
                  options={[
                    { value: 'auto', label: 'Auto' },
                    { value: 'text', label: 'Text' },
                    { value: 'csv', label: 'CSV' },
                  ]}
                />
              </div>

              <Textarea
                id="bulk-import-input"
                rows={6}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder={`Example CSV:\ntitle,type,content,category,tags\nPassport,number,Z991234,Identity,travel;id\nSerendipity,word,Finding good things unexpectedly,Learning,english\n\nOr paste plain lines (one note per line)`}
              />

              {previewDrafts.length > 0 && (
                <div className="rounded-md border border-border bg-muted/40 p-3 space-y-1.5 max-h-36 overflow-y-auto">
                  <div className="text-xs font-semibold text-foreground font-mono tabular-nums">
                    Preview: {previewDrafts.length} entries ready
                  </div>
                  {previewDrafts.slice(0, 6).map((d, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-foreground truncate">{d.title}</span>
                      <span className="text-muted-foreground shrink-0">{NOTE_TYPE_META[d.type].label}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-primary hover:underline cursor-pointer">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Or upload Notes Vault JSON file</span>
                  <input
                    type="file"
                    accept="application/json,.json"
                    onChange={(e) => void handleJsonFile(e)}
                    className="hidden"
                  />
                </label>

                <Button
                  size="sm"
                  disabled={previewDrafts.length === 0 || busy}
                  onClick={() => void handleBulkImport()}
                >
                  Import {previewDrafts.length || ''} Entries
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Sensitive entries remain AES-256-GCM encrypted in JSON exports and are redacted in CSV/Markdown exports.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Button
                  variant="outline"
                  onClick={() => {
                    downloadTextFile(`notes-vault-${dateStamp}.json`, exportNotesAsJson(rawEntries));
                    toast.success('Exported JSON (encrypted fields preserved).');
                  }}
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  JSON
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    downloadTextFile(`notes-vault-${dateStamp}.csv`, exportNotesAsCsv(rawEntries));
                    toast.success('Exported CSV.');
                  }}
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  CSV
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    downloadTextFile(`notes-vault-${dateStamp}.md`, exportNotesAsMarkdown(rawEntries));
                    toast.success('Exported Markdown.');
                  }}
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  Markdown
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
