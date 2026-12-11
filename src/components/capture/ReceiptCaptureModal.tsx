import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Camera,
  CheckCircle2,
  FileText,
  Loader2,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { apiFetch } from '../../lib/csrf-client';
import {
  addMonthsToIsoDate,
  buildTargetModulePrefill,
  extractReceiptWithOptionalAi,
  extractTextFromPdfBuffer,
  extractTextWithTesseract,
  parseReceiptOrInvoiceText,
  type ReceiptExtractionDraft,
  type ReceiptTargetModule,
} from '../../lib/receipt-capture';
import { Button } from '../ui/primitives';

interface ReceiptCaptureModalProps {
  open: boolean;
  onClose: () => void;
}

const TARGET_OPTIONS: Array<{ value: ReceiptTargetModule; label: string; hint: string }> = [
  { value: 'business-expenses', label: 'Business Expenses', hint: 'Tracks vendor, INR amount, GST & ITC' },
  { value: 'assets-items', label: 'Assets & Items', hint: 'Tracks purchase price & warranty expiry' },
  { value: 'bills', label: 'Bills & Subscriptions', hint: 'Logs bill amount & next due cycle' },
  { value: 'insurance', label: 'Insurance', hint: 'Creates policy entry with 1-year renewal' },
];

export const ReceiptCaptureModal: React.FC<ReceiptCaptureModalProps> = ({ open, onClose }) => {
  const navigate = useNavigate();
  const dialogRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useDialogFocus({
    open,
    containerRef: dialogRef,
    onClose,
  });

  const [step, setStep] = useState<'upload' | 'review'>('upload');
  const [extracting, setExtracting] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [pastedText, setPastedText] = useState('');
  const [selectedFileName, setSelectedFileName] = useState('');

  const [draft, setDraft] = useState<ReceiptExtractionDraft | null>(null);
  const [targetModule, setTargetModule] = useState<ReceiptTargetModule>('business-expenses');
  const [redactBeforeAi, setRedactBeforeAi] = useState(true);
  const [aiRefining, setAiRefining] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStep('upload');
    setExtracting(false);
    setProgressPct(0);
    setProgressLabel('');
    setSelectedFileName('');
    setPastedText('');
    setDraft(null);
  }, [open]);

  if (!open) return null;

  const moveToReview = (rawText: string) => {
    const parsed = parseReceiptOrInvoiceText(rawText);
    setDraft(parsed);
    setTargetModule(parsed.suggestedTarget);
    setStep('review');
  };

  const handleFileSelected = async (file: File | null) => {
    if (!file) return;
    setSelectedFileName(file.name);
    setExtracting(true);
    setProgressPct(5);
    setProgressLabel('Reading file in browser...');

    try {
      let extractedText = '';
      if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
        setProgressLabel('Extracting text from PDF locally...');
        const buf = await file.arrayBuffer();
        extractedText = extractTextFromPdfBuffer(buf);
        setProgressPct(100);
        if (!extractedText.trim()) {
          toast.info('Scanned PDF detected with no embedded text. Paste text or upload a photo for OCR.');
        }
      } else {
        extractedText = await extractTextWithTesseract(file, (pct, status) => {
          setProgressPct(pct);
          setProgressLabel(status);
        });
      }

      if (!extractedText.trim()) {
        toast.warning('No readable text detected. You can fill in the fields manually on the review step.');
      }
      moveToReview(extractedText);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not extract text from file.');
    } finally {
      setExtracting(false);
    }
  };

  const handleRunOptionalAi = async () => {
    if (!draft) return;
    setAiRefining(true);
    try {
      const refined = await extractReceiptWithOptionalAi(draft.rawText, draft, redactBeforeAi);
      setDraft(refined);
      setTargetModule(refined.suggestedTarget);
      toast.success(
        redactBeforeAi
          ? `AI extraction complete (${refined.redactionCount} sensitive tokens redacted before sending).`
          : 'AI extraction complete.',
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'AI extraction failed.');
    } finally {
      setAiRefining(false);
    }
  };

  const handleSaveToModule = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const prefill = buildTargetModulePrefill(targetModule, draft);
      const res = await apiFetch(prefill.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(prefill.payload),
      });
      if (res.status === 423 || res.status === 403) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(
          errBody.error || 'Level 2 unlock is required to save directly to this sensitive module.',
        );
        return;
      }
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Failed to save record (HTTP ${res.status})`);
      }
      toast.success(`Saved to ${TARGET_OPTIONS.find((o) => o.value === targetModule)?.label ?? targetModule}.`);
      onClose();
      navigate(prefill.moduleRoute);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save receipt.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Receipt and Invoice Capture"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-border bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Camera className="h-5 w-5 text-primary" />
            <div>
              <h2 className="text-base font-semibold text-foreground">Receipt &amp; Invoice Capture</h2>
              <p className="text-xs text-muted-foreground">
                Browser-only OCR (Tesseract.js loaded on demand) · Always reviewed before saving
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
            aria-label="Close receipt capture"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {step === 'upload' ? (
            <>
              <div className="rounded-xl border-2 border-dashed border-border bg-muted/20 p-6 text-center space-y-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,application/pdf"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => void handleFileSelected(e.target.files?.[0] ?? null)}
                />
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                  {extracting ? <Loader2 className="h-6 w-6 animate-spin" /> : <Upload className="h-6 w-6" />}
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">
                    {extracting
                      ? progressLabel || 'Extracting text locally...'
                      : 'Take a photo or upload a receipt image / PDF'}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Images run OCR privately inside your browser. No files leave your device unless you opt into AI refinement.
                  </p>
                </div>

                {extracting ? (
                  <div className="mx-auto max-w-sm space-y-1.5 pt-1">
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full bg-primary transition-all duration-200"
                        style={{ width: `${Math.max(8, progressPct)}%` }}
                      />
                    </div>
                    <p className="text-[11px] font-mono tabular-nums text-muted-foreground">
                      {progressPct}% · {selectedFileName}
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <Button size="sm" onClick={() => fileInputRef.current?.click()}>
                      <Camera className="h-3.5 w-3.5" />
                      Choose Photo or PDF
                    </Button>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="receipt-paste-text"
                  className="block text-xs font-medium text-muted-foreground"
                >
                  Or paste receipt / invoice text directly to parse &amp; review:
                </label>
                <textarea
                  id="receipt-paste-text"
                  rows={4}
                  value={pastedText}
                  onChange={(e) => setPastedText(e.target.value)}
                  placeholder="Paste email receipt, GST invoice text, or SMS confirmation..."
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!pastedText.trim() || extracting}
                    onClick={() => moveToReview(pastedText)}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Parse &amp; Review
                  </Button>
                </div>
              </div>
            </>
          ) : draft ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <span className="font-medium text-foreground">
                    Review Extracted Fields ({draft.confidence} confidence)
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-muted-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={redactBeforeAi}
                      onChange={(e) => setRedactBeforeAi(e.target.checked)}
                      className="rounded border-border"
                    />
                    <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                    <span>Redact PII</span>
                  </label>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={aiRefining}
                    onClick={() => void handleRunOptionalAi()}
                  >
                    {aiRefining ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    Optional AI Extract
                  </Button>
                </div>
              </div>

              {/* Target Module Selector */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-foreground">
                  Prefill &amp; Save To Module
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {TARGET_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setTargetModule(opt.value)}
                      className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                        targetModule === opt.value
                          ? 'border-primary bg-primary/10 text-foreground'
                          : 'border-border bg-background text-muted-foreground hover:bg-muted/40'
                      }`}
                    >
                      <div className="text-xs font-semibold text-foreground">{opt.label}</div>
                      <div className="text-[11px] text-muted-foreground">{opt.hint}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Editable Review Form */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">
                    Merchant / Vendor / Insurer
                  </label>
                  <input
                    type="text"
                    value={draft.merchant}
                    onChange={(e) => setDraft({ ...draft, merchant: e.target.value })}
                    className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">
                    Item / Bill / Policy Title
                  </label>
                  <input
                    type="text"
                    value={draft.itemTitle}
                    onChange={(e) => setDraft({ ...draft, itemTitle: e.target.value })}
                    className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    value={draft.date}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setDraft({
                        ...draft,
                        date: nextDate,
                        warrantyExpiryDate:
                          draft.warrantyMonths > 0
                            ? addMonthsToIsoDate(nextDate, draft.warrantyMonths)
                            : draft.warrantyExpiryDate,
                      });
                    }}
                    className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">
                    Total Amount (INR)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={draft.amount}
                    onChange={(e) => setDraft({ ...draft, amount: Number(e.target.value) || 0 })}
                    className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm font-mono tabular-nums text-foreground"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">
                    GST Amount (INR)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={draft.gstAmount}
                    onChange={(e) => setDraft({ ...draft, gstAmount: Number(e.target.value) || 0 })}
                    className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm font-mono tabular-nums text-foreground"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">
                    GSTIN (optional)
                  </label>
                  <input
                    type="text"
                    value={draft.gstin}
                    onChange={(e) => setDraft({ ...draft, gstin: e.target.value.toUpperCase() })}
                    placeholder="27AAAAA0000A1Z5"
                    className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm font-mono text-foreground"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">
                    Warranty Period (months)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={240}
                    value={draft.warrantyMonths}
                    onChange={(e) => {
                      const months = Math.max(0, Number(e.target.value) || 0);
                      setDraft({
                        ...draft,
                        warrantyMonths: months,
                        warrantyExpiryDate: months > 0 ? addMonthsToIsoDate(draft.date, months) : '',
                      });
                    }}
                    className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm font-mono tabular-nums text-foreground"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1">
                    Warranty Expiry Date
                  </label>
                  <input
                    type="date"
                    value={draft.warrantyExpiryDate}
                    onChange={(e) => setDraft({ ...draft, warrantyExpiryDate: e.target.value })}
                    className="w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-border pt-4">
                <Button size="sm" variant="outline" onClick={() => setStep('upload')}>
                  Back / Rescan
                </Button>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={onClose}>
                    Cancel
                  </Button>
                  <Button size="sm" disabled={saving} onClick={() => void handleSaveToModule()}>
                    {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Confirm &amp; Save
                  </Button>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
