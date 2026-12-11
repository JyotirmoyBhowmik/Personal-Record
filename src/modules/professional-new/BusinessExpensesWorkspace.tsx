import React, { useMemo, useState } from 'react';
import {
  Download,
  FileCheck2,
  KeyRound,
  Lock,
  Plus,
  Receipt,
  Trash2,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Badge, Button, Card, Input, Label, Select, Textarea } from '../../components/ui/primitives';
import { usePostgresCollection } from '../../hooks/usePostgresCollection';
import { apiFetch } from '../../lib/csrf-client';
import { decryptBinaryAttachment, encryptBinaryAttachment } from '../../lib/crypto';
import {
  exportBusinessExpensesAccountantCsv,
  summarizeBusinessExpenses,
  type BusinessExpenseLike,
} from '../../lib/engines/professionalModulesEngine';
import { formatINR } from '../../lib/utils';

interface BusinessExpenseRow extends BusinessExpenseLike {
  projectId?: string | null;
  attachmentId?: string | null;
  meta?: Record<string, unknown>;
}

interface ProjectOption {
  id: string;
  projectName: string;
}

export const BusinessExpensesWorkspace: React.FC = () => {
  const [tab, setTab] = useState<'ledger' | 'summaries'>('ledger');
  const col = usePostgresCollection<BusinessExpenseRow>('business-expenses', { pageSize: 200 });
  const projectsCol = usePostgresCollection<ProjectOption>('business-projects', { pageSize: 100 });

  const [passphrase, setPassphrase] = useState('');
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    vendor: '',
    category: 'Software & Cloud',
    expenseDate: new Date().toISOString().slice(0, 10),
    amountInr: '',
    gstAmountInr: '0',
    itcEligible: true,
    paymentMode: 'upi',
    reimbursable: false,
    projectId: '',
    status: 'recorded',
    notes: '',
  });

  const summary = useMemo(() => summarizeBusinessExpenses(col.items), [col.items]);

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.vendor.trim()) return toast.error('Vendor is required.');
    const total = Number(form.amountInr);
    if (!Number.isFinite(total) || total <= 0) return toast.error('Enter a valid expense amount.');

    let attachmentId: string | null = null;
    let attachmentEncrypted = false;
    let receiptFileName: string | null = null;
    let attachmentMeta: Record<string, unknown> = {};

    if (receiptFile) {
      if (passphrase.trim().length < 4) {
        return toast.error('Enter your encryption passphrase (4+ chars) to encrypt the receipt in-browser.');
      }
      setSaving(true);
      try {
        const bytes = new Uint8Array(await receiptFile.arrayBuffer());
        const encrypted = await encryptBinaryAttachment(bytes, passphrase.trim());
        const uploadRes = await apiFetch('/api/attachments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            moduleId: 'business-expenses',
            fileName: receiptFile.name,
            contentType: receiptFile.type || 'application/pdf',
            payloadBase64: encrypted.ciphertextBase64,
            isClientEncrypted: true,
            encryptionIv: encrypted.iv,
            encryptionSalt: encrypted.salt,
            kdfIterations: encrypted.iter,
            tags: ['receipt', form.category],
          }),
        });
        const uploadJson = (await uploadRes.json()) as { id?: string; error?: string };
        if (!uploadRes.ok || !uploadJson.id) {
          toast.error(uploadJson.error || 'Encrypted receipt upload failed.');
          setSaving(false);
          return;
        }
        attachmentId = uploadJson.id;
        attachmentEncrypted = true;
        receiptFileName = receiptFile.name;
        attachmentMeta = {
          attachmentContentType: receiptFile.type || 'application/pdf',
          encryptionIv: encrypted.iv,
          encryptionSalt: encrypted.salt,
          kdfIterations: encrypted.iter,
        };
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Receipt encryption failed.');
        setSaving(false);
        return;
      }
    }

    setSaving(true);
    try {
      await col.createItem({
        vendor: form.vendor.trim(),
        category: form.category.trim() || 'General',
        expenseDate: form.expenseDate,
        amountInr: total,
        gstAmountInr: Number(form.gstAmountInr || 0),
        itcEligible: form.itcEligible,
        paymentMode: form.paymentMode,
        reimbursable: form.reimbursable,
        projectId: form.projectId || null,
        attachmentId,
        attachmentEncrypted,
        receiptFileName,
        notes: form.notes.trim() || null,
        status: form.status,
        meta: attachmentMeta,
      });
      setForm({
        vendor: '',
        category: form.category,
        expenseDate: new Date().toISOString().slice(0, 10),
        amountInr: '',
        gstAmountInr: '0',
        itcEligible: true,
        paymentMode: 'upi',
        reimbursable: false,
        projectId: '',
        status: 'recorded',
        notes: '',
      });
      setReceiptFile(null);
      toast.success(attachmentId ? 'Expense & encrypted receipt saved.' : 'Business expense recorded.');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadReceipt = async (row: BusinessExpenseRow) => {
    if (!row.attachmentId) return;
    if (passphrase.trim().length < 4) {
      return toast.error('Enter your encryption passphrase above to decrypt the receipt.');
    }
    try {
      const res = await apiFetch(`/api/attachments/${encodeURIComponent(row.attachmentId)}`);
      if (!res.ok) return toast.error('Could not download receipt attachment.');
      const iv = res.headers.get('X-Encryption-Iv') || String(row.meta?.encryptionIv || '');
      const salt = res.headers.get('X-Encryption-Salt') || String(row.meta?.encryptionSalt || '');
      const iter = Number(res.headers.get('X-Kdf-Iterations') || row.meta?.kdfIterations || 310000);
      const cipherBytes = new Uint8Array(await res.arrayBuffer());
      const plainBytes = await decryptBinaryAttachment(
        { ciphertextBytes: cipherBytes, iv, salt, iter },
        passphrase.trim(),
      );
      const blob = new Blob([plainBytes as unknown as BlobPart], {
        type: String(row.meta?.attachmentContentType || 'application/pdf'),
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = row.receiptFileName || 'receipt.pdf';
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Receipt decryption failed. Check your passphrase.');
    }
  };

  const handleExportAccountantCsv = () => {
    const csv = exportBusinessExpensesAccountantCsv(col.items);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `business-expenses-accountant-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Accountant CSV exported.');
  };

  return (
    <ModuleShell moduleId="business-expenses">
        <div className="space-y-5">
          {/* Encryption Bar */}
          <Card className="p-3.5 border-primary/20 bg-primary/5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <KeyRound className="h-4 w-4 text-primary" />
              <div>
                <div className="font-semibold text-foreground">Browser Receipt Encryption (AES-256-GCM)</div>
                <div className="text-muted-foreground">
                  Uploaded invoice/receipt PDFs &amp; images are encrypted in your browser before storage.
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Local receipt passphrase..."
                className="w-56"
              />
              <Button type="button" size="sm" variant="outline" onClick={handleExportAccountantCsv}>
                <Download className="h-3.5 w-3.5" />
                <span>Accountant CSV</span>
              </Button>
            </div>
          </Card>

          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="p-3">
              <div className="text-[11px] text-muted-foreground">Total Expenses</div>
              <div className="text-lg font-semibold tabular-nums">{formatINR(summary.totalInr)}</div>
            </Card>
            <Card className="p-3">
              <div className="text-[11px] text-muted-foreground">Total GST Paid</div>
              <div className="text-lg font-semibold tabular-nums">{formatINR(summary.totalGstInr)}</div>
            </Card>
            <Card className="p-3">
              <div className="text-[11px] text-muted-foreground">Eligible GST ITC</div>
              <div className="text-lg font-semibold tabular-nums text-emerald-600">{formatINR(summary.eligibleItcInr)}</div>
            </Card>
            <Card className="p-3">
              <div className="text-[11px] text-muted-foreground">Client Reimbursable</div>
              <div className="text-lg font-semibold tabular-nums">{formatINR(summary.reimbursableInr)}</div>
            </Card>
          </div>

          <div className="flex gap-2 border-b border-border pb-2">
            <Button type="button" size="sm" variant={tab === 'ledger' ? 'default' : 'outline'} onClick={() => setTab('ledger')}>
              <Receipt className="h-3.5 w-3.5" />
              <span>Expenses &amp; Receipts ({col.items.length})</span>
            </Button>
            <Button type="button" size="sm" variant={tab === 'summaries' ? 'default' : 'outline'} onClick={() => setTab('summaries')}>
              Monthly &amp; Annual (FY) Summaries
            </Button>
          </div>

          {tab === 'ledger' && (
            <div className="space-y-4">
              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-semibold text-foreground">Record Business Expense</h3>
                <form onSubmit={(e) => void handleCreateExpense(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <Label>Vendor</Label>
                    <Input value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} placeholder="AWS / Vercel / Airtel" required />
                  </div>
                  <div>
                    <Label>Category</Label>
                    <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                      <option value="Software & Cloud">Software &amp; Cloud</option>
                      <option value="Hardware & Lab">Hardware &amp; Lab</option>
                      <option value="Telecom & Internet">Telecom &amp; Internet</option>
                      <option value="Travel & Client Meetings">Travel &amp; Client Meetings</option>
                      <option value="Professional Fees & CA">Professional Fees &amp; CA</option>
                      <option value="Office & Utilities">Office &amp; Utilities</option>
                      <option value="Training & Certifications">Training &amp; Certifications</option>
                    </Select>
                  </div>
                  <div>
                    <Label>Expense Date</Label>
                    <Input type="date" value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} required />
                  </div>
                  <div>
                    <Label>Payment Mode</Label>
                    <Select value={form.paymentMode} onChange={(e) => setForm({ ...form, paymentMode: e.target.value })}>
                      <option value="upi">UPI</option>
                      <option value="card">Credit / Debit Card</option>
                      <option value="bank_transfer">NEFT / IMPS / Bank</option>
                      <option value="cash">Cash</option>
                    </Select>
                  </div>
                  <div>
                    <Label>Total Amount (INR)</Label>
                    <Input type="number" step="0.01" value={form.amountInr} onChange={(e) => setForm({ ...form, amountInr: e.target.value })} required />
                  </div>
                  <div>
                    <Label>GST Amount (INR)</Label>
                    <Input type="number" step="0.01" value={form.gstAmountInr} onChange={(e) => setForm({ ...form, gstAmountInr: e.target.value })} />
                  </div>
                  <div>
                    <Label>Project (Optional)</Label>
                    <Select value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
                      <option value="">General Overhead</option>
                      {projectsCol.items.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.projectName}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label>Receipt File (Encrypted)</Label>
                    <Input
                      type="file"
                      accept=".pdf,image/*"
                      onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)}
                    />
                  </div>
                  <div className="sm:col-span-2 flex flex-wrap items-center gap-4 text-xs pt-1">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={form.itcEligible} onChange={(e) => setForm({ ...form, itcEligible: e.target.checked })} />
                      <span>GST Input Tax Credit (ITC) Eligible</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={form.reimbursable} onChange={(e) => setForm({ ...form, reimbursable: e.target.checked })} />
                      <span>Client Reimbursable</span>
                    </label>
                  </div>
                  <div className="sm:col-span-2 flex items-center gap-2">
                    <Textarea
                      rows={1}
                      value={form.notes}
                      onChange={(e) => setForm({ ...form, notes: e.target.value })}
                      placeholder="Invoice ref / GSTIN / notes..."
                      className="flex-1"
                    />
                    <Button type="submit" size="sm" disabled={saving}>
                      <Plus className="h-3.5 w-3.5" />
                      <span>{saving ? 'Saving...' : 'Save'}</span>
                    </Button>
                  </div>
                </form>
              </Card>

              <Card className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Vendor / Category</th>
                      <th className="px-3 py-2">Amount</th>
                      <th className="px-3 py-2">GST / ITC</th>
                      <th className="px-3 py-2">Receipt</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {col.items.map((row) => (
                      <tr key={row.id} className="hover:bg-muted/20">
                        <td className="px-3 py-2 font-mono">{String(row.expenseDate).slice(0, 10)}</td>
                        <td className="px-3 py-2">
                          <div className="font-semibold text-foreground">{row.vendor}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {row.category} · {row.paymentMode}
                          </div>
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold tabular-nums">
                          {formatINR(Number(row.amountInr || 0))}
                        </td>
                        <td className="px-3 py-2 tabular-nums">
                          <div>{formatINR(Number(row.gstAmountInr || 0))}</div>
                          <Badge tone={row.itcEligible ? 'ok' : 'neutral'}>{row.itcEligible ? 'ITC Eligible' : 'No ITC'}</Badge>
                        </td>
                        <td className="px-3 py-2">
                          {row.attachmentId ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-6 px-2 text-[11px]"
                              onClick={() => void handleDownloadReceipt(row)}
                            >
                              <Lock className="h-3 w-3" />
                              <span className="truncate max-w-[110px]">{row.receiptFileName || 'Decrypt'}</span>
                            </Button>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <Select
                            value={row.status}
                            onChange={(e) => void col.updateItem(row.id, { status: e.target.value })}
                            className="h-7 text-xs w-28"
                          >
                            <option value="recorded">Recorded</option>
                            <option value="claimed">ITC Claimed</option>
                            <option value="reimbursed">Reimbursed</option>
                          </Select>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Button type="button" size="sm" variant="ghost" onClick={() => void col.deleteItem(row.id)}>
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>
          )}

          {tab === 'summaries' && (
            <div className="space-y-4">
              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-semibold text-foreground">Monthly Spend vs Eligible GST ITC</h3>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={summary.monthly}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                      <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(val) => formatINR(Number(val ?? 0))} />
                      <Bar dataKey="totalInr" name="Total Spend" fill="#6366f1" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="itcInr" name="Eligible ITC" fill="#10b981" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card className="p-4 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <FileCheck2 className="h-4 w-4 text-primary" />
                    <h3 className="text-sm font-semibold text-foreground">Annual Summary (Indian Financial Year)</h3>
                  </div>
                  <div className="divide-y divide-border text-xs">
                    {summary.annual.map((fy) => (
                      <div key={fy.fy} className="py-2 flex items-center justify-between">
                        <div>
                          <span className="font-semibold text-foreground">{fy.fy}</span>
                          <span className="text-muted-foreground ml-2">({fy.count} entries)</span>
                        </div>
                        <div className="text-right tabular-nums">
                          <div className="font-semibold">{formatINR(fy.totalInr)}</div>
                          <div className="text-[11px] text-emerald-600">ITC: {formatINR(fy.itcInr)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>

                <Card className="p-4 space-y-2.5">
                  <h3 className="text-sm font-semibold text-foreground">Spend by Category</h3>
                  <div className="divide-y divide-border text-xs">
                    {summary.byCategory.map((c) => (
                      <div key={c.category} className="py-2 flex items-center justify-between">
                        <span className="text-foreground">{c.category}</span>
                        <span className="font-mono font-semibold tabular-nums">{formatINR(c.amountInr)}</span>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
            </div>
          )}
        </div>
    </ModuleShell>
  );
};

export default BusinessExpensesWorkspace;
