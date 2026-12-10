import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Bell,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  Printer,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Badge, Button, Card, Input, Label, Select, StatusText } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import {
  computeGstDocTotals,
  convertQuotationToTaxInvoice,
  deleteGstDocFromPg,
  exportGstDocsToCsv,
  exportGstDocToMarkdown,
  getIndianStateName,
  HSN_SAC_PRESETS,
  hydrateGstDocsFromPg,
  INDIAN_STATE_CODES,
  inrWords,
  parseGstDocsCsv,
  syncGstDocToPg,
  validateIndianGstin,
  type GstDoc,
  type InvoiceLine,
} from '../../lib/engines/gstInvoiceEngine';
import { daysUntil, downloadTextFile, formatDate, formatINR, generateId } from '../../lib/utils';

export interface GstLedgerState {
  activeId: string;
  docs: GstDoc[];
}

const SAMPLE_DOC: GstDoc = {
  id: 'inv-1',
  docType: 'Tax Invoice',
  docNumber: 'JB/2026-27/001',
  issueDate: '2026-12-09',
  dueDate: '2026-12-24',
  supplierName: 'Jyotirmoy Bhowmik Consulting',
  supplierGstin: '29ABCDE1234F1Z5',
  supplierStateCode: '29',
  clientName: 'Acme Enterprise India Pvt. Ltd.',
  clientEmail: 'accounts@acme.example.in',
  clientGstin: '27AAACR5055K1Z2',
  clientStateCode: '27',
  status: 'Sent',
  notes: 'Payment via NEFT/IMPS or UPI within 15 days of invoice date.',
  lines: [
    {
      id: 'l1',
      description: 'Network Security Architecture & Zero-Trust Review',
      hsnSac: '998313',
      qty: 1,
      rate: 85_000,
      gstPct: 18,
    },
    {
      id: 'l2',
      description: 'Firewall Rulebase Hardening & Audit Report',
      hsnSac: '998313',
      qty: 1,
      rate: 35_000,
      gstPct: 18,
    },
  ],
};

const DEFAULT_LEDGER: GstLedgerState = {
  activeId: 'inv-1',
  docs: [SAMPLE_DOC],
};

export const GstInvoiceModule: React.FC = () => {
  const { data: rawState, setData, replace } = useModuleState<GstLedgerState>('gst-invoice', DEFAULT_LEDGER);
  const state: GstLedgerState = Array.isArray(rawState?.docs)
    ? rawState
    : { activeId: SAMPLE_DOC.id, docs: [SAMPLE_DOC] };

  const doc = state.docs.find((d) => d.id === state.activeId) || state.docs[0] || SAMPLE_DOC;
  const [newLine, setNewLine] = useState<Omit<InvoiceLine, 'id'>>({
    description: '',
    hsnSac: '998313',
    qty: 1,
    rate: 10_000,
    gstPct: 18,
  });
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const hydratedRef = useRef(false);

  useEffect(() => {
    if (hydratedRef.current) return;
    hydratedRef.current = true;
    void (async () => {
      const pgDocs = await hydrateGstDocsFromPg();
      if (pgDocs && pgDocs.length > 0) {
        setData((prev) => ({
          activeId: pgDocs[0].id,
          docs: pgDocs,
        }));
      } else if (pgDocs && pgDocs.length === 0 && state.docs.length > 0) {
        for (const existing of state.docs) {
          await syncGstDocToPg(existing);
        }
      }
    })();
  }, [setData, state.docs]);

  const updateDoc = (updater: (d: GstDoc) => GstDoc) => {
    let updatedDoc: GstDoc | null = null;
    setData((prev) => {
      const safe = Array.isArray(prev?.docs) ? prev : DEFAULT_LEDGER;
      const nextDocs = safe.docs.map((x) => {
        if (x.id === doc.id) {
          updatedDoc = updater(x);
          return updatedDoc;
        }
        return x;
      });
      return {
        ...safe,
        docs: nextDocs,
      };
    });
    if (updatedDoc) {
      void syncGstDocToPg(updatedDoc);
    }
  };

  const totals = useMemo(() => computeGstDocTotals(doc), [doc]);
  const supplierGstinCheck = useMemo(
    () => validateIndianGstin(doc.supplierGstin, doc.supplierStateCode),
    [doc.supplierGstin, doc.supplierStateCode],
  );
  const clientGstinCheck = useMemo(
    () => validateIndianGstin(doc.clientGstin, doc.clientStateCode),
    [doc.clientGstin, doc.clientStateCode],
  );

  const ledgerStats = useMemo(() => {
    let paid = 0;
    let pending = 0;
    let overdueCount = 0;
    for (const d of state.docs) {
      const t = computeGstDocTotals(d).grandTotal;
      if (d.status === 'Paid') paid += t;
      else if (d.docType === 'Tax Invoice' && d.status !== 'Cancelled') {
        pending += t;
        if (daysUntil(d.dueDate) < 0 || d.status === 'Overdue') overdueCount++;
      }
    }
    return { paid, pending, overdueCount };
  }, [state.docs]);

  const filteredDocs = useMemo(() => {
    if (filterStatus === 'ALL') return state.docs;
    return state.docs.filter((d) => d.status === filterStatus || d.docType === filterStatus);
  }, [state.docs, filterStatus]);

  const createNewDoc = (docType: GstDoc['docType'] = 'Tax Invoice') => {
    const prefix = docType === 'Quotation' ? 'QT' : 'JB';
    const num = `${prefix}/2026-27/${String(state.docs.length + 1).padStart(3, '0')}`;
    const created: GstDoc = {
      ...SAMPLE_DOC,
      id: generateId(),
      pgId: undefined,
      docType,
      docNumber: num,
      issueDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date(Date.now() + 15 * 86400_000).toISOString().slice(0, 10),
      clientName: 'New Client',
      clientEmail: '',
      status: 'Draft',
      lines: [
        {
          id: generateId(),
          description: 'Consulting Services',
          hsnSac: '998313',
          qty: 1,
          rate: 25_000,
          gstPct: 18,
        },
      ],
    };
    setData((prev) => ({
      activeId: created.id,
      docs: [created, ...(Array.isArray(prev?.docs) ? prev.docs : [])],
    }));
    void syncGstDocToPg(created);
    toast.success(`Created ${num}`);
  };

  const handleConvertQuote = () => {
    const nextNum = `JB/2026-27/${String(state.docs.length + 1).padStart(3, '0')}`;
    const converted = convertQuotationToTaxInvoice(doc, nextNum);
    setData((prev) => ({
      activeId: converted.id,
      docs: [converted, ...(Array.isArray(prev?.docs) ? prev.docs : [])],
    }));
    void syncGstDocToPg(converted);
    toast.success(`Converted ${doc.docNumber} to Tax Invoice ${nextNum}`);
  };

  const handleDeleteCurrentDoc = () => {
    if (state.docs.length <= 1) {
      toast.error('At least one document must remain in the ledger.');
      return;
    }
    const target = doc;
    setData((prev) => {
      const remaining = prev.docs.filter((d) => d.id !== target.id);
      return {
        activeId: remaining[0]?.id ?? SAMPLE_DOC.id,
        docs: remaining,
      };
    });
    void deleteGstDocFromPg(target);
    toast.success(`Deleted ${target.docNumber}`);
  };

  const sendPaymentReminder = (target: GstDoc) => {
    const t = computeGstDocTotals(target).grandTotal;
    const subject = `Payment Reminder: ${target.docNumber} (${formatINR(t, 2)})`;
    const body = `Hi ${target.clientName},\n\nThis is a friendly reminder regarding ${target.docType} ${target.docNumber} for ${formatINR(t, 2)}, due on ${formatDate(target.dueDate)}.\n\nPlease let me know once processed.\n\nBest regards,\n${target.supplierName}`;
    const a = document.createElement('a');
    a.href = `mailto:${encodeURIComponent(target.clientEmail || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    a.click();
  };

  const handleExportMarkdown = () => {
    const md = exportGstDocToMarkdown(doc);
    downloadTextFile(`${doc.docNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.md`, md, 'text/markdown');
    toast.success('Downloaded Markdown invoice');
  };

  const handleCopyMarkdown = async () => {
    const md = exportGstDocToMarkdown(doc);
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(md);
      toast.success('Copied Markdown invoice to clipboard');
    }
  };

  const handleExportCsv = () => {
    const csv = exportGstDocsToCsv(state.docs);
    downloadTextFile(`gst-invoices-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
    toast.success(`Exported ${state.docs.length} document(s) to CSV`);
  };

  const handleImportCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const imported = parseGstDocsCsv(text);
      if (imported.length === 0) {
        toast.error('No valid GST invoices found in CSV');
        return;
      }
      setData((prev) => ({
        activeId: imported[0].id,
        docs: [...imported, ...(Array.isArray(prev?.docs) ? prev.docs : [])],
      }));
      for (const item of imported) {
        void syncGstDocToPg(item);
      }
      toast.success(`Imported ${imported.length} GST document(s) from CSV`);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const addLine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLine.description.trim()) return;
    updateDoc((p) => ({ ...p, lines: [...p.lines, { ...newLine, id: generateId() }] }));
    setNewLine({ description: '', hsnSac: '998313', qty: 1, rate: 10_000, gstPct: 18 });
  };

  const dueDays = daysUntil(doc.dueDate);

  return (
    <ModuleShell
      moduleId="gst-invoice"
      exportData={state}
      onImportData={(inc) => {
        if (inc && typeof inc === 'object' && 'docs' in inc) {
          const next = inc as GstLedgerState;
          void replace(next);
          if (Array.isArray(next.docs)) {
            for (const item of next.docs) {
              void syncGstDocToPg(item);
            }
          }
        }
      }}
      actions={
        <>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={handleImportCsvFile}
          />
          <Button variant="outline" size="sm" onClick={() => createNewDoc('Tax Invoice')}>
            <Save className="h-3.5 w-3.5" />
            New Invoice
          </Button>
          {doc.docType === 'Quotation' && (
            <Button variant="outline" size="sm" onClick={handleConvertQuote}>
              <ArrowRightLeft className="h-3.5 w-3.5" />
              Convert to Tax Invoice
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={handleExportMarkdown}>
            <FileText className="h-3.5 w-3.5" />
            Markdown
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportCsv}>
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => csvInputRef.current?.click()}>
            <Upload className="h-3.5 w-3.5" />
            Import CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => sendPaymentReminder(doc)}>
            <Bell className="h-3.5 w-3.5" />
            Remind Client
          </Button>
          <Button size="sm" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5" />
            Print / Save PDF
          </Button>
        </>
      }
    >
      {/* Payment Tracking Summary */}
      <div className="no-print grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Collected (Paid)</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatINR(ledgerStats.paid)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Outstanding Receivables</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {formatINR(ledgerStats.pending)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Overdue Invoices</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{ledgerStats.overdueCount}</div>
        </Card>
      </div>

      {/* Saved Invoices Switcher & Filter */}
      <Card className="no-print p-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground mr-1">Documents ({filteredDocs.length}):</span>
          {filteredDocs.map((d) => (
            <Button
              key={d.id}
              variant={d.id === doc.id ? 'default' : 'outline'}
              size="sm"
              onClick={() => setData((p) => ({ ...p, activeId: d.id }))}
            >
              {d.docNumber} · {d.status}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Select
            aria-label="Filter documents"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="w-36 text-xs"
          >
            <option value="ALL">All Documents</option>
            <option value="Draft">Draft</option>
            <option value="Sent">Sent (Pending)</option>
            <option value="Paid">Paid</option>
            <option value="Quotation">Quotations</option>
          </Select>
          {state.docs.length > 1 && (
            <Button variant="outline" size="sm" onClick={handleDeleteCurrentDoc} title="Delete current document">
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </Card>

      {/* Controls (hidden when printing) */}
      <Card className="no-print p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <Label htmlFor="gst-type">Document Type</Label>
            <Select
              id="gst-type"
              value={doc.docType}
              onChange={(e) => updateDoc((p) => ({ ...p, docType: e.target.value as GstDoc['docType'] }))}
            >
              <option value="Tax Invoice">Tax Invoice (GST)</option>
              <option value="Quotation">Quotation / Estimate</option>
              <option value="Proforma">Proforma Invoice</option>
              <option value="Credit Note">Credit Note</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="gst-num">Invoice / Quote No.</Label>
            <Input
              id="gst-num"
              value={doc.docNumber}
              onChange={(e) => updateDoc((p) => ({ ...p, docNumber: e.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="gst-due">Due Date</Label>
            <Input
              id="gst-due"
              type="date"
              value={doc.dueDate}
              onChange={(e) => updateDoc((p) => ({ ...p, dueDate: e.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="gst-st">Payment Status</Label>
            <Select
              id="gst-st"
              value={doc.status}
              onChange={(e) => updateDoc((p) => ({ ...p, status: e.target.value as GstDoc['status'] }))}
            >
              <option value="Draft">Draft</option>
              <option value="Sent">Sent (Pending)</option>
              <option value="Paid">Paid</option>
              <option value="Overdue">Overdue</option>
              <option value="Cancelled">Cancelled</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="gst-sname">Your Business Name</Label>
            <Input
              id="gst-sname"
              value={doc.supplierName}
              onChange={(e) => updateDoc((p) => ({ ...p, supplierName: e.target.value }))}
            />
          </div>
          <div>
            <div className="flex items-center justify-between">
              <Label htmlFor="gst-sgstin">Your GSTIN &amp; State Code (2 digits)</Label>
              <Badge tone={supplierGstinCheck.valid ? 'ok' : 'danger'}>
                {supplierGstinCheck.valid ? 'GSTIN Valid' : 'Check GSTIN'}
              </Badge>
            </div>
            <div className="flex gap-2">
              <Input
                id="gst-sgstin"
                className="font-mono text-xs"
                value={doc.supplierGstin}
                onChange={(e) => updateDoc((p) => ({ ...p, supplierGstin: e.target.value.toUpperCase() }))}
              />
              <Input
                aria-label="Supplier State Code"
                list="indian-state-codes"
                className="w-20 font-mono text-xs"
                value={doc.supplierStateCode}
                onChange={(e) => updateDoc((p) => ({ ...p, supplierStateCode: e.target.value }))}
              />
            </div>
          </div>
          <div>
            <Label htmlFor="gst-cname">Client Name &amp; Email</Label>
            <div className="flex gap-2">
              <Input
                id="gst-cname"
                value={doc.clientName}
                onChange={(e) => updateDoc((p) => ({ ...p, clientName: e.target.value }))}
              />
              <Input
                aria-label="Client Email"
                value={doc.clientEmail}
                onChange={(e) => updateDoc((p) => ({ ...p, clientEmail: e.target.value }))}
                placeholder="billing@..."
              />
            </div>
          </div>
          <div>
            <div className="flex items-center justify-between">
              <Label htmlFor="gst-cgstin">Client GSTIN &amp; State Code</Label>
              <Badge tone={clientGstinCheck.valid ? 'ok' : 'warn'}>
                {clientGstinCheck.valid ? (doc.clientGstin ? 'B2B Valid' : 'B2C') : 'Invalid GSTIN'}
              </Badge>
            </div>
            <div className="flex gap-2">
              <Input
                id="gst-cgstin"
                className="font-mono text-xs"
                value={doc.clientGstin}
                onChange={(e) => updateDoc((p) => ({ ...p, clientGstin: e.target.value.toUpperCase() }))}
              />
              <Input
                aria-label="Client State Code"
                list="indian-state-codes"
                className="w-20 font-mono text-xs"
                value={doc.clientStateCode}
                onChange={(e) => updateDoc((p) => ({ ...p, clientStateCode: e.target.value }))}
              />
            </div>
          </div>
        </div>

        <datalist id="indian-state-codes">
          {INDIAN_STATE_CODES.map((s) => (
            <option key={s.code} value={s.code}>
              {s.code} — {s.name}
            </option>
          ))}
        </datalist>

        <datalist id="hsn-sac-presets">
          {HSN_SAC_PRESETS.map((p) => (
            <option key={p.code} value={p.code}>
              {p.label}
            </option>
          ))}
        </datalist>

        <form onSubmit={addLine} className="grid grid-cols-2 sm:grid-cols-7 gap-2 items-end pt-3 border-t border-border">
          <div className="col-span-2">
            <Label htmlFor="gl-desc">Service / Item Description</Label>
            <Input
              id="gl-desc"
              value={newLine.description}
              onChange={(e) => setNewLine({ ...newLine, description: e.target.value })}
              placeholder="e.g., Network Security Audit"
              required
            />
          </div>
          <div>
            <Label htmlFor="gl-hsn">HSN / SAC</Label>
            <Input
              id="gl-hsn"
              list="hsn-sac-presets"
              className="font-mono text-xs"
              value={newLine.hsnSac}
              onChange={(e) => setNewLine({ ...newLine, hsnSac: e.target.value })}
            />
          </div>
          <div>
            <Label htmlFor="gl-qty">Qty</Label>
            <Input
              id="gl-qty"
              type="number"
              min={1}
              value={newLine.qty}
              onChange={(e) => setNewLine({ ...newLine, qty: Number(e.target.value) || 1 })}
            />
          </div>
          <div>
            <Label htmlFor="gl-rate">Rate (₹)</Label>
            <Input
              id="gl-rate"
              type="number"
              value={newLine.rate}
              onChange={(e) => setNewLine({ ...newLine, rate: Number(e.target.value) || 0 })}
            />
          </div>
          <div>
            <Label htmlFor="gl-gst">GST %</Label>
            <Select
              id="gl-gst"
              value={String(newLine.gstPct)}
              onChange={(e) => setNewLine({ ...newLine, gstPct: Number(e.target.value) || 0 })}
            >
              <option value="0">0%</option>
              <option value="5">5%</option>
              <option value="12">12%</option>
              <option value="18">18%</option>
              <option value="28">28%</option>
            </Select>
          </div>
          <Button type="submit" size="default" className="w-full">
            <Plus className="h-4 w-4" />
            Add Line
          </Button>
        </form>
      </Card>

      {/* Printable Invoice Preview */}
      <Card className="p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-border pb-5">
          <div>
            <div className="text-xs text-muted-foreground">{doc.docType} · India GST</div>
            <h2 className="text-xl font-bold text-foreground mt-0.5">{doc.supplierName}</h2>
            <div className="text-xs font-mono text-muted-foreground mt-1">
              GSTIN: {doc.supplierGstin || 'Unregistered'} · State: {doc.supplierStateCode} (
              {getIndianStateName(doc.supplierStateCode)})
            </div>
          </div>
          <div className="sm:text-right text-xs space-y-1">
            <div className="font-mono font-semibold text-sm text-foreground">{doc.docNumber}</div>
            <div className="text-muted-foreground">Issued: {formatDate(doc.issueDate)}</div>
            <div className="text-muted-foreground">Due: {formatDate(doc.dueDate)}</div>
            <div className="no-print flex items-center sm:justify-end gap-2">
              <StatusText tone={doc.status === 'Paid' ? 'ok' : dueDays < 0 ? 'danger' : 'warn'}>
                {doc.status}{' '}
                {doc.status !== 'Paid' && (dueDays < 0 ? `(Overdue ${Math.abs(dueDays)}d)` : `(Due in ${dueDays}d)`)}
              </StatusText>
              <button
                type="button"
                onClick={handleCopyMarkdown}
                className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1 cursor-pointer"
                title="Copy Markdown summary"
              >
                <Copy className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>

        <div className="text-xs space-y-0.5">
          <div className="text-muted-foreground">Bill To</div>
          <div className="text-sm font-semibold text-foreground">{doc.clientName}</div>
          <div className="font-mono text-muted-foreground">
            GSTIN: {doc.clientGstin || 'Unregistered / B2C'} · Place of Supply State: {doc.clientStateCode} (
            {getIndianStateName(doc.clientStateCode)}) —{' '}
            {totals.isInterState ? 'Inter-State IGST' : 'Intra-State CGST + SGST'}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                <th className="px-3 py-2 text-left font-medium">Description</th>
                <th className="px-3 py-2 text-left font-medium">HSN/SAC</th>
                <th className="px-3 py-2 text-right font-medium">Qty</th>
                <th className="px-3 py-2 text-right font-medium">Rate</th>
                <th className="px-3 py-2 text-right font-medium">GST %</th>
                <th className="px-3 py-2 text-right font-medium">Taxable</th>
                <th className="no-print px-2 py-2 text-right font-medium"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border font-mono tabular-nums">
              {doc.lines.map((l) => (
                <tr key={l.id}>
                  <td className="px-3 py-2.5 font-sans font-medium text-foreground">{l.description}</td>
                  <td className="px-3 py-2.5">{l.hsnSac}</td>
                  <td className="px-3 py-2.5 text-right">{l.qty}</td>
                  <td className="px-3 py-2.5 text-right">{formatINR(l.rate)}</td>
                  <td className="px-3 py-2.5 text-right">{l.gstPct}%</td>
                  <td className="px-3 py-2.5 text-right font-semibold">{formatINR(l.qty * l.rate)}</td>
                  <td className="no-print px-2 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => updateDoc((p) => ({ ...p, lines: p.lines.filter((x) => x.id !== l.id) }))}
                      className="text-muted-foreground hover:text-foreground cursor-pointer"
                      aria-label={`Remove ${l.description}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-t border-border pt-4">
          <div className="text-xs text-muted-foreground space-y-1">
            <div className="font-medium text-foreground">Amount in Words</div>
            <div>{inrWords(totals.grandTotal)}</div>
            {doc.notes && <div className="pt-1 text-muted-foreground">Notes: {doc.notes}</div>}
          </div>
          <div className="w-full max-w-xs space-y-1.5 text-xs font-mono tabular-nums">
            <div className="flex justify-between">
              <span className="font-sans text-muted-foreground">Taxable Subtotal</span>
              <span>{formatINR(totals.taxable, 2)}</span>
            </div>
            {totals.isInterState ? (
              <div className="flex justify-between">
                <span className="font-sans text-muted-foreground">IGST</span>
                <span>{formatINR(totals.igst, 2)}</span>
              </div>
            ) : (
              <>
                <div className="flex justify-between">
                  <span className="font-sans text-muted-foreground">CGST</span>
                  <span>{formatINR(totals.cgst, 2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-muted-foreground">SGST</span>
                  <span>{formatINR(totals.sgst, 2)}</span>
                </div>
              </>
            )}
            <div className="flex justify-between text-sm font-bold text-foreground border-t border-border pt-2">
              <span className="font-sans">Total Payable (INR)</span>
              <span>{formatINR(totals.grandTotal, 2)}</span>
            </div>
          </div>
        </div>
      </Card>
    </ModuleShell>
  );
};
