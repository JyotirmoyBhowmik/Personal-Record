import React, { useMemo, useState } from 'react';
import { Bell, Plus, Printer, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, Input, Label, Select, StatusText } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { daysUntil, formatDate, formatINR, generateId } from '../../lib/utils';

interface InvoiceLine {
  id: string;
  description: string;
  hsnSac: string;
  qty: number;
  rate: number;
  gstPct: number;
}

interface GstDoc {
  id: string;
  docType: 'Tax Invoice' | 'Quotation';
  docNumber: string;
  issueDate: string;
  dueDate: string;
  supplierName: string;
  supplierGstin: string;
  supplierStateCode: string;
  clientName: string;
  clientEmail: string;
  clientGstin: string;
  clientStateCode: string;
  status: 'Draft' | 'Sent' | 'Paid';
  lines: InvoiceLine[];
}

interface GstLedgerState {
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
  lines: [
    { id: 'l1', description: 'Network Security Architecture & Zero-Trust Review', hsnSac: '998313', qty: 1, rate: 85_000, gstPct: 18 },
    { id: 'l2', description: 'Firewall Rulebase Hardening & Audit Report', hsnSac: '998313', qty: 1, rate: 35_000, gstPct: 18 },
  ],
};

const DEFAULT_LEDGER: GstLedgerState = {
  activeId: 'inv-1',
  docs: [SAMPLE_DOC],
};

function computeDocTotals(doc: GstDoc) {
  const isInterState = doc.supplierStateCode.trim() !== doc.clientStateCode.trim();
  let taxable = 0;
  let totalGst = 0;
  for (const l of doc.lines) {
    const sub = l.qty * l.rate;
    taxable += sub;
    totalGst += (sub * l.gstPct) / 100;
  }
  return {
    isInterState,
    taxable,
    cgst: isInterState ? 0 : totalGst / 2,
    sgst: isInterState ? 0 : totalGst / 2,
    igst: isInterState ? totalGst : 0,
    grandTotal: taxable + totalGst,
  };
}

function inrWords(num: number): string {
  const rounded = Math.round(Math.max(0, num));
  if (rounded === 0) return 'Zero Rupees Only';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const twoDigits = (n: number) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ' ' + ones[n % 10] : ''}`);
  const parts: string[] = [];
  const crore = Math.floor(rounded / 10_000_000);
  const lakh = Math.floor((rounded % 10_000_000) / 100_000);
  const thousand = Math.floor((rounded % 100_000) / 1000);
  const hundred = Math.floor((rounded % 1000) / 100);
  const rem = rounded % 100;
  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (hundred) parts.push(`${ones[hundred]} Hundred`);
  if (rem) parts.push(twoDigits(rem));
  return `Rupees ${parts.join(' ')} Only`;
}

export const GstInvoiceModule: React.FC = () => {
  const { data: rawState, setData, replace } = useModuleState<GstLedgerState>('gst-invoice', DEFAULT_LEDGER);
  // Normalize gracefully if an older single-doc record was persisted
  const state: GstLedgerState = Array.isArray(rawState?.docs)
    ? rawState
    : { activeId: SAMPLE_DOC.id, docs: [SAMPLE_DOC] };

  const doc = state.docs.find((d) => d.id === state.activeId) || state.docs[0] || SAMPLE_DOC;
  const [newLine, setNewLine] = useState({ description: '', hsnSac: '998313', qty: 1, rate: 10_000, gstPct: 18 });

  const updateDoc = (updater: (d: GstDoc) => GstDoc) => {
    setData((prev) => {
      const safe = Array.isArray(prev?.docs) ? prev : DEFAULT_LEDGER;
      return {
        ...safe,
        docs: safe.docs.map((x) => (x.id === doc.id ? updater(x) : x)),
      };
    });
  };

  const totals = useMemo(() => computeDocTotals(doc), [doc]);

  const ledgerStats = useMemo(() => {
    let paid = 0;
    let pending = 0;
    let overdueCount = 0;
    for (const d of state.docs) {
      const t = computeDocTotals(d).grandTotal;
      if (d.status === 'Paid') paid += t;
      else if (d.docType === 'Tax Invoice') {
        pending += t;
        if (daysUntil(d.dueDate) < 0) overdueCount++;
      }
    }
    return { paid, pending, overdueCount };
  }, [state.docs]);

  const createNewDoc = () => {
    const num = `JB/2026-27/${String(state.docs.length + 1).padStart(3, '0')}`;
    const created: GstDoc = {
      ...SAMPLE_DOC,
      id: generateId(),
      docNumber: num,
      issueDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date(Date.now() + 15 * 86400_000).toISOString().slice(0, 10),
      clientName: 'New Client',
      clientEmail: '',
      status: 'Draft',
      lines: [{ id: generateId(), description: 'Consulting Services', hsnSac: '998313', qty: 1, rate: 25_000, gstPct: 18 }],
    };
    setData((prev) => ({
      activeId: created.id,
      docs: [created, ...(Array.isArray(prev?.docs) ? prev.docs : [])],
    }));
    toast.success(`Created ${num}`);
  };

  const sendPaymentReminder = (target: GstDoc) => {
    const t = computeDocTotals(target).grandTotal;
    const subject = `Payment Reminder: ${target.docNumber} (${formatINR(t, 2)})`;
    const body = `Hi ${target.clientName},\n\nThis is a friendly reminder regarding ${target.docType} ${target.docNumber} for ${formatINR(t, 2)}, due on ${formatDate(target.dueDate)}.\n\nPlease let me know once processed.\n\nBest regards,\n${target.supplierName}`;
    const a = document.createElement('a');
    a.href = `mailto:${encodeURIComponent(target.clientEmail || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    a.click();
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
        if (inc && typeof inc === 'object' && 'docs' in inc) void replace(inc as GstLedgerState);
      }}
      actions={
        <>
          <Button variant="outline" size="sm" onClick={createNewDoc}>
            <Save className="h-3.5 w-3.5" />
            New Invoice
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

      {/* Saved Invoices Switcher */}
      {state.docs.length > 1 && (
        <Card className="no-print p-4 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground mr-2">Saved Documents:</span>
          {state.docs.map((d) => (
            <Button
              key={d.id}
              variant={d.id === doc.id ? 'default' : 'outline'}
              size="sm"
              onClick={() => setData((p) => ({ ...p, activeId: d.id }))}
            >
              {d.docNumber} · {d.status}
            </Button>
          ))}
        </Card>
      )}

      {/* Controls (hidden when printing) */}
      <Card className="no-print p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <Label htmlFor="gst-type">Document Type</Label>
            <Select id="gst-type" value={doc.docType} onChange={(e) => updateDoc((p) => ({ ...p, docType: e.target.value as GstDoc['docType'] }))}>
              <option value="Tax Invoice">Tax Invoice (GST)</option>
              <option value="Quotation">Quotation / Estimate</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="gst-num">Invoice / Quote No.</Label>
            <Input id="gst-num" value={doc.docNumber} onChange={(e) => updateDoc((p) => ({ ...p, docNumber: e.target.value }))} />
          </div>
          <div>
            <Label htmlFor="gst-due">Due Date</Label>
            <Input id="gst-due" type="date" value={doc.dueDate} onChange={(e) => updateDoc((p) => ({ ...p, dueDate: e.target.value }))} />
          </div>
          <div>
            <Label htmlFor="gst-st">Payment Status</Label>
            <Select id="gst-st" value={doc.status} onChange={(e) => updateDoc((p) => ({ ...p, status: e.target.value as GstDoc['status'] }))}>
              <option value="Draft">Draft</option>
              <option value="Sent">Sent (Pending)</option>
              <option value="Paid">Paid</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="gst-sname">Your Business Name</Label>
            <Input id="gst-sname" value={doc.supplierName} onChange={(e) => updateDoc((p) => ({ ...p, supplierName: e.target.value }))} />
          </div>
          <div>
            <Label htmlFor="gst-sgstin">Your GSTIN &amp; State Code (2 digits)</Label>
            <div className="flex gap-2">
              <Input id="gst-sgstin" className="font-mono text-xs" value={doc.supplierGstin} onChange={(e) => updateDoc((p) => ({ ...p, supplierGstin: e.target.value.toUpperCase() }))} />
              <Input aria-label="Supplier State Code" className="w-16 font-mono text-xs" value={doc.supplierStateCode} onChange={(e) => updateDoc((p) => ({ ...p, supplierStateCode: e.target.value }))} />
            </div>
          </div>
          <div>
            <Label htmlFor="gst-cname">Client Name &amp; Email</Label>
            <div className="flex gap-2">
              <Input id="gst-cname" value={doc.clientName} onChange={(e) => updateDoc((p) => ({ ...p, clientName: e.target.value }))} />
              <Input aria-label="Client Email" value={doc.clientEmail} onChange={(e) => updateDoc((p) => ({ ...p, clientEmail: e.target.value }))} placeholder="billing@..." />
            </div>
          </div>
          <div>
            <Label htmlFor="gst-cgstin">Client GSTIN &amp; State Code</Label>
            <div className="flex gap-2">
              <Input id="gst-cgstin" className="font-mono text-xs" value={doc.clientGstin} onChange={(e) => updateDoc((p) => ({ ...p, clientGstin: e.target.value.toUpperCase() }))} />
              <Input aria-label="Client State Code" className="w-16 font-mono text-xs" value={doc.clientStateCode} onChange={(e) => updateDoc((p) => ({ ...p, clientStateCode: e.target.value }))} />
            </div>
          </div>
        </div>

        <form onSubmit={addLine} className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end pt-3 border-t border-border">
          <div className="col-span-2">
            <Label htmlFor="gl-desc">Service / Item Description</Label>
            <Input id="gl-desc" value={newLine.description} onChange={(e) => setNewLine({ ...newLine, description: e.target.value })} required />
          </div>
          <div>
            <Label htmlFor="gl-hsn">HSN / SAC</Label>
            <Input id="gl-hsn" className="font-mono text-xs" value={newLine.hsnSac} onChange={(e) => setNewLine({ ...newLine, hsnSac: e.target.value })} />
          </div>
          <div>
            <Label htmlFor="gl-qty">Qty</Label>
            <Input id="gl-qty" type="number" min={1} value={newLine.qty} onChange={(e) => setNewLine({ ...newLine, qty: Number(e.target.value) || 1 })} />
          </div>
          <div>
            <Label htmlFor="gl-rate">Rate (₹)</Label>
            <Input id="gl-rate" type="number" value={newLine.rate} onChange={(e) => setNewLine({ ...newLine, rate: Number(e.target.value) || 0 })} />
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
              GSTIN: {doc.supplierGstin} · State Code: {doc.supplierStateCode}
            </div>
          </div>
          <div className="sm:text-right text-xs space-y-1">
            <div className="font-mono font-semibold text-sm text-foreground">{doc.docNumber}</div>
            <div className="text-muted-foreground">Issued: {formatDate(doc.issueDate)}</div>
            <div className="text-muted-foreground">Due: {formatDate(doc.dueDate)}</div>
            <div className="no-print">
              <StatusText tone={doc.status === 'Paid' ? 'ok' : dueDays < 0 ? 'danger' : 'warn'}>
                {doc.status}{' '}
                {doc.status !== 'Paid' && (dueDays < 0 ? `(Overdue ${Math.abs(dueDays)}d)` : `(Due in ${dueDays}d)`)}
              </StatusText>
            </div>
          </div>
        </div>

        <div className="text-xs space-y-0.5">
          <div className="text-muted-foreground">Bill To</div>
          <div className="text-sm font-semibold text-foreground">{doc.clientName}</div>
          <div className="font-mono text-muted-foreground">
            GSTIN: {doc.clientGstin} · Place of Supply State: {doc.clientStateCode} (
            {totals.isInterState ? 'Inter-State IGST' : 'Intra-State CGST + SGST'})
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
          <div className="text-xs text-muted-foreground">
            <div className="font-medium text-foreground">Amount in Words</div>
            <div>{inrWords(totals.grandTotal)}</div>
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
