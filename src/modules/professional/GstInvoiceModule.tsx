import React, { useMemo, useState } from 'react';
import { Plus, Printer, Trash2 } from 'lucide-react';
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
  clientGstin: string;
  clientStateCode: string;
  status: 'Draft' | 'Sent' | 'Paid';
  lines: InvoiceLine[];
}

const DEFAULT_DOC: GstDoc = {
  id: 'inv-1',
  docType: 'Tax Invoice',
  docNumber: 'JB/2026-27/001',
  issueDate: '2026-12-09',
  dueDate: '2026-12-24',
  supplierName: 'Jyotirmoy Bhowmik Consulting',
  supplierGstin: '29ABCDE1234F1Z5',
  supplierStateCode: '29',
  clientName: 'Acme Enterprise India Pvt. Ltd.',
  clientGstin: '27AAACR5055K1Z2',
  clientStateCode: '27',
  status: 'Sent',
  lines: [
    { id: 'l1', description: 'Network Security Architecture & Zero-Trust Review', hsnSac: '998313', qty: 1, rate: 85_000, gstPct: 18 },
    { id: 'l2', description: 'Firewall Rulebase Hardening & Audit Report', hsnSac: '998313', qty: 1, rate: 35_000, gstPct: 18 },
  ],
};

export const GstInvoiceModule: React.FC = () => {
  const { data: doc, setData, replace } = useModuleState<GstDoc>('gst-invoice', DEFAULT_DOC);
  const [newLine, setNewLine] = useState({ description: '', hsnSac: '998313', qty: 1, rate: 10_000, gstPct: 18 });

  const isInterState = doc.supplierStateCode.trim() !== doc.clientStateCode.trim();

  const totals = useMemo(() => {
    let taxable = 0;
    let totalGst = 0;
    for (const l of doc.lines) {
      const sub = l.qty * l.rate;
      taxable += sub;
      totalGst += (sub * l.gstPct) / 100;
    }
    return {
      taxable,
      cgst: isInterState ? 0 : totalGst / 2,
      sgst: isInterState ? 0 : totalGst / 2,
      igst: isInterState ? totalGst : 0,
      grandTotal: taxable + totalGst,
    };
  }, [doc.lines, isInterState]);

  const addLine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLine.description.trim()) return;
    setData((p) => ({ ...p, lines: [...p.lines, { ...newLine, id: generateId() }] }));
    setNewLine({ description: '', hsnSac: '998313', qty: 1, rate: 10_000, gstPct: 18 });
  };

  const dueDays = daysUntil(doc.dueDate);

  return (
    <ModuleShell
      moduleId="gst-invoice"
      exportData={doc}
      onImportData={(inc) => {
        if (inc && typeof inc === 'object' && 'lines' in inc) void replace(inc as GstDoc);
      }}
      actions={
        <Button size="sm" onClick={() => window.print()}>
          <Printer className="h-3.5 w-3.5" />
          Print / Save PDF
        </Button>
      }
    >
      {/* Controls (hidden when printing) */}
      <Card className="no-print p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <Label htmlFor="gst-type">Document Type</Label>
            <Select id="gst-type" value={doc.docType} onChange={(e) => setData((p) => ({ ...p, docType: e.target.value as GstDoc['docType'] }))}>
              <option value="Tax Invoice">Tax Invoice (GST)</option>
              <option value="Quotation">Quotation / Estimate</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="gst-num">Invoice / Quote No.</Label>
            <Input id="gst-num" value={doc.docNumber} onChange={(e) => setData((p) => ({ ...p, docNumber: e.target.value }))} />
          </div>
          <div>
            <Label htmlFor="gst-due">Due Date</Label>
            <Input id="gst-due" type="date" value={doc.dueDate} onChange={(e) => setData((p) => ({ ...p, dueDate: e.target.value }))} />
          </div>
          <div>
            <Label htmlFor="gst-st">Payment Status</Label>
            <Select id="gst-st" value={doc.status} onChange={(e) => setData((p) => ({ ...p, status: e.target.value as GstDoc['status'] }))}>
              <option value="Draft">Draft</option>
              <option value="Sent">Sent (Pending)</option>
              <option value="Paid">Paid</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="gst-sname">Your Business Name</Label>
            <Input id="gst-sname" value={doc.supplierName} onChange={(e) => setData((p) => ({ ...p, supplierName: e.target.value }))} />
          </div>
          <div>
            <Label htmlFor="gst-sgstin">Your GSTIN &amp; State Code (2 digits)</Label>
            <div className="flex gap-2">
              <Input id="gst-sgstin" className="font-mono text-xs" value={doc.supplierGstin} onChange={(e) => setData((p) => ({ ...p, supplierGstin: e.target.value.toUpperCase() }))} />
              <Input aria-label="Supplier State Code" className="w-16 font-mono text-xs" value={doc.supplierStateCode} onChange={(e) => setData((p) => ({ ...p, supplierStateCode: e.target.value }))} />
            </div>
          </div>
          <div>
            <Label htmlFor="gst-cname">Client Name</Label>
            <Input id="gst-cname" value={doc.clientName} onChange={(e) => setData((p) => ({ ...p, clientName: e.target.value }))} />
          </div>
          <div>
            <Label htmlFor="gst-cgstin">Client GSTIN &amp; State Code</Label>
            <div className="flex gap-2">
              <Input id="gst-cgstin" className="font-mono text-xs" value={doc.clientGstin} onChange={(e) => setData((p) => ({ ...p, clientGstin: e.target.value.toUpperCase() }))} />
              <Input aria-label="Client State Code" className="w-16 font-mono text-xs" value={doc.clientStateCode} onChange={(e) => setData((p) => ({ ...p, clientStateCode: e.target.value }))} />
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
                {doc.status} {doc.status !== 'Paid' && (dueDays < 0 ? `(Overdue ${Math.abs(dueDays)}d)` : `(Due in ${dueDays}d)`)}
              </StatusText>
            </div>
          </div>
        </div>

        <div className="text-xs space-y-0.5">
          <div className="text-muted-foreground">Bill To</div>
          <div className="text-sm font-semibold text-foreground">{doc.clientName}</div>
          <div className="font-mono text-muted-foreground">
            GSTIN: {doc.clientGstin} · Place of Supply State: {doc.clientStateCode} (
            {isInterState ? 'Inter-State IGST' : 'Intra-State CGST + SGST'})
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
                      onClick={() => setData((p) => ({ ...p, lines: p.lines.filter((x) => x.id !== l.id) }))}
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

        <div className="flex justify-end">
          <div className="w-full max-w-xs space-y-1.5 text-xs font-mono tabular-nums border-t border-border pt-3">
            <div className="flex justify-between">
              <span className="font-sans text-muted-foreground">Taxable Subtotal</span>
              <span>{formatINR(totals.taxable, 2)}</span>
            </div>
            {isInterState ? (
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
