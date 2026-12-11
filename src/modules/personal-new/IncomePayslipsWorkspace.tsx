import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  CheckSquare,
  Download,
  KeyRound,
  Paperclip,
  Plus,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  SegmentedTabs,
  Select,
} from '../../components/ui/primitives';
import { useDbModuleCollection, type DbCollectionItem } from '../../hooks/useDbModuleCollection';
import { useModuleState } from '../../hooks/useModuleState';
import { apiFetch } from '../../lib/csrf-client';
import {
  decryptBinaryAttachment,
  encryptBinaryAttachment,
} from '../../lib/crypto';
import {
  computePayslipYtdSummary,
  DEFAULT_FORM16_26AS_CHECKLIST,
  deriveIndianFiscalYear,
} from '../../lib/engines/personalModulesEngine';
import { formatINR } from '../../lib/utils';

interface PayslipRow extends DbCollectionItem {
  employer: string;
  payPeriod: string;
  fiscalYear: string;
  payDate: string;
  grossPay: number | string;
  basicPay: number | string;
  hra: number | string;
  allowances: number | string;
  components?: Record<string, unknown>;
  epfDeduction: number | string;
  tdsDeduction: number | string;
  otherDeductions: number | string;
  deductions?: Record<string, unknown>;
  netPay: number | string;
  attachmentId?: string | null;
  attachmentEncrypted?: boolean;
  meta?: Record<string, unknown>;
}

interface IncomeRecordRow extends DbCollectionItem {
  sourceName: string;
  incomeType: string;
  receivedDate: string;
  grossAmount: number | string;
  tdsDeducted: number | string;
  netAmount: number | string;
  fiscalYear: string;
  notes?: string | null;
}

interface ChecklistState {
  byFy: Record<string, Record<string, boolean>>;
}

type IncomeTab = 'payslips' | 'other' | 'checklist';

export const IncomePayslipsWorkspace: React.FC = () => {
  const [tab, setTab] = useState<IncomeTab>('payslips');
  const [selectedFy, setSelectedFy] = useState(() =>
    deriveIndianFiscalYear(new Date().toISOString().slice(0, 7)),
  );
  const [passphrase, setPassphrase] = useState('');
  const [syncingTax, setSyncingTax] = useState(false);

  const payslipsCol = useDbModuleCollection<PayslipRow>({
    moduleId: 'payslips',
    apiSlug: 'payslips',
  });
  const incomeCol = useDbModuleCollection<IncomeRecordRow>({
    moduleId: 'income-payslips',
    apiSlug: 'income-payslips',
  });
  const checklistState = useModuleState<ChecklistState>('income-payslips-checklist', { byFy: {} });

  // Payslip form
  const [showPayslipForm, setShowPayslipForm] = useState(false);
  const [employer, setEmployer] = useState('');
  const [payPeriod, setPayPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [basicPay, setBasicPay] = useState('');
  const [hra, setHra] = useState('');
  const [allowances, setAllowances] = useState('');
  const [bonus, setBonus] = useState('');
  const [lta, setLta] = useState('');
  const [epfDeduction, setEpfDeduction] = useState('');
  const [tdsDeduction, setTdsDeduction] = useState('');
  const [otherDeductions, setOtherDeductions] = useState('');
  const [attachFile, setAttachFile] = useState<File | null>(null);
  const [savingPayslip, setSavingPayslip] = useState(false);

  // Other income form
  const [showOtherForm, setShowOtherForm] = useState(false);
  const [sourceName, setSourceName] = useState('');
  const [incomeType, setIncomeType] = useState('interest');
  const [receivedDate, setReceivedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [grossAmount, setGrossAmount] = useState('');
  const [tdsDeducted, setTdsDeducted] = useState('');
  const [otherNotes, setOtherNotes] = useState('');

  const availableFys = useMemo(() => {
    const set = new Set<string>([selectedFy, '2026-27', '2025-26', '2024-25']);
    for (const p of payslipsCol.items) {
      set.add(p.fiscalYear || deriveIndianFiscalYear(p.payPeriod));
    }
    return Array.from(set).sort().reverse();
  }, [payslipsCol.items, selectedFy]);

  const ytd = useMemo(
    () => computePayslipYtdSummary(payslipsCol.items, selectedFy),
    [payslipsCol.items, selectedFy],
  );

  const fyPayslips = useMemo(
    () =>
      payslipsCol.items
        .filter((p) => (p.fiscalYear || deriveIndianFiscalYear(p.payPeriod)) === selectedFy)
        .sort((a, b) => b.payPeriod.localeCompare(a.payPeriod)),
    [payslipsCol.items, selectedFy],
  );

  const handleSavePayslip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!employer.trim() || !payPeriod) return;

    const b = Number(basicPay) || 0;
    const h = Number(hra) || 0;
    const al = Number(allowances) || 0;
    const bon = Number(bonus) || 0;
    const ltaAmt = Number(lta) || 0;
    const gross = b + h + al + bon + ltaAmt;
    const epf = Number(epfDeduction) || 0;
    const tds = Number(tdsDeduction) || 0;
    const otherDed = Number(otherDeductions) || 0;
    const net = Math.max(0, gross - epf - tds - otherDed);
    const fy = deriveIndianFiscalYear(payPeriod);

    let attachmentId: string | null = null;
    let attachmentEncrypted = false;
    let attachmentMeta: Record<string, unknown> = {};

    if (attachFile) {
      if (passphrase.trim().length < 4) {
        toast.error('Enter your encryption passphrase (4+ chars) to encrypt the attached payslip file in-browser.');
        return;
      }
      setSavingPayslip(true);
      try {
        const bytes = new Uint8Array(await attachFile.arrayBuffer());
        const encrypted = await encryptBinaryAttachment(bytes, passphrase.trim());
        const uploadRes = await apiFetch('/api/attachments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            moduleId: 'payslips',
            fileName: attachFile.name,
            contentType: attachFile.type || 'application/pdf',
            payloadBase64: encrypted.ciphertextBase64,
            isClientEncrypted: true,
            encryptionIv: encrypted.iv,
            encryptionSalt: encrypted.salt,
            kdfIterations: encrypted.iter,
            tags: ['payslip', fy],
          }),
        });
        const uploadJson = (await uploadRes.json()) as { id?: string; error?: string };
        if (!uploadRes.ok || !uploadJson.id) {
          toast.error(uploadJson.error || 'Encrypted attachment upload failed.');
          setSavingPayslip(false);
          return;
        }
        attachmentId = uploadJson.id;
        attachmentEncrypted = true;
        attachmentMeta = {
          attachmentFileName: attachFile.name,
          attachmentContentType: attachFile.type || 'application/pdf',
          encryptionIv: encrypted.iv,
          encryptionSalt: encrypted.salt,
          kdfIterations: encrypted.iter,
        };
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Encryption failed.');
        setSavingPayslip(false);
        return;
      }
    }

    setSavingPayslip(true);
    try {
      await payslipsCol.createItem({
        employer: employer.trim(),
        payPeriod,
        fiscalYear: fy,
        payDate,
        grossPay: gross,
        basicPay: b,
        hra: h,
        allowances: al,
        components: { bonus: bon, lta: ltaAmt },
        epfDeduction: epf,
        tdsDeduction: tds,
        otherDeductions: otherDed,
        deductions: { epf, tds, other: otherDed },
        netPay: net,
        attachmentId,
        attachmentEncrypted,
        meta: attachmentMeta,
      });
      toast.success(attachmentId ? 'Payslip and encrypted attachment saved.' : 'Payslip saved.');
      setSelectedFy(fy);
      setShowPayslipForm(false);
      setBasicPay('');
      setHra('');
      setAllowances('');
      setBonus('');
      setLta('');
      setEpfDeduction('');
      setTdsDeduction('');
      setOtherDeductions('');
      setAttachFile(null);
    } finally {
      setSavingPayslip(false);
    }
  };

  const handleDownloadEncryptedPayslip = async (p: PayslipRow) => {
    if (!p.attachmentId) return;
    if (passphrase.trim().length < 4) {
      toast.error('Enter your encryption passphrase in the bar above to decrypt this payslip.');
      return;
    }
    try {
      const res = await apiFetch(`/api/attachments/${encodeURIComponent(p.attachmentId)}`);
      if (!res.ok) {
        toast.error('Could not download attachment.');
        return;
      }
      const iv = res.headers.get('X-Encryption-Iv') || String(p.meta?.encryptionIv || '');
      const salt = res.headers.get('X-Encryption-Salt') || String(p.meta?.encryptionSalt || '');
      const iter = Number(res.headers.get('X-Kdf-Iterations') || p.meta?.kdfIterations || 310000);
      const cipherBytes = new Uint8Array(await res.arrayBuffer());
      const plainBytes = await decryptBinaryAttachment(
        { ciphertextBytes: cipherBytes, iv, salt, iter },
        passphrase.trim(),
      );
      const blob = new Blob([plainBytes as unknown as BlobPart], {
        type: String(p.meta?.attachmentContentType || 'application/pdf'),
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = String(p.meta?.attachmentFileName || `payslip-${p.payPeriod}.pdf`);
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Decrypted & downloaded payslip.');
    } catch {
      toast.error('Decryption failed. Check your passphrase.');
    }
  };

  const handleFillTaxAndTds = async () => {
    if (ytd.monthsCount === 0) {
      toast.error(`Add at least one payslip for FY ${selectedFy} first.`);
      return;
    }
    setSyncingTax(true);
    try {
      const existingRes = await apiFetch('/api/module-state/tax-tds');
      const existingJson = existingRes.ok
        ? ((await existingRes.json()) as { data?: Record<string, unknown> })
        : {};
      const current = (existingJson.data && typeof existingJson.data === 'object'
        ? existingJson.data
        : {}) as Record<string, unknown>;
      const prevSalary = (current.salary && typeof current.salary === 'object'
        ? current.salary
        : {}) as Record<string, unknown>;
      const prevDeductions = (current.deductions && typeof current.deductions === 'object'
        ? current.deductions
        : {}) as Record<string, unknown>;

      const updatedProfile = {
        ...current,
        fy: ytd.taxAutofill.fy,
        salary: {
          ...prevSalary,
          basic: ytd.taxAutofill.monthlyBasic,
          hra: ytd.taxAutofill.monthlyHra,
          specialAllowance: ytd.taxAutofill.monthlySpecialAllowance,
          ltaAnnual: ytd.taxAutofill.annualLta,
          bonusAnnual: ytd.taxAutofill.annualBonus,
          employerPfMonthly: ytd.taxAutofill.monthlyEmployerPf,
          otherAllowancesMonthly: ytd.taxAutofill.monthlyOtherAllowances,
        },
        monthlyTds: ytd.taxAutofill.monthlyTdsAprToMar,
        deductions: {
          ...prevDeductions,
          section80C: Math.max(Number(prevDeductions.section80C) || 0, ytd.taxAutofill.section80CFromEpf),
        },
      };

      const putRes = await apiFetch('/api/module-state/tax-tds', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: updatedProfile }),
      });
      if (!putRes.ok) {
        toast.error('Could not update Tax & TDS module inputs.');
        return;
      }
      toast.success(`Filled Tax & TDS salary and monthly TDS inputs from FY ${selectedFy} payslips.`);
    } finally {
      setSyncingTax(false);
    }
  };

  const handleSaveOtherIncome = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceName.trim()) return;
    const g = Number(grossAmount) || 0;
    const t = Number(tdsDeducted) || 0;
    await incomeCol.createItem({
      sourceName: sourceName.trim(),
      incomeType,
      receivedDate,
      grossAmount: g,
      tdsDeducted: t,
      netAmount: Math.max(0, g - t),
      fiscalYear: deriveIndianFiscalYear(receivedDate),
      notes: otherNotes.trim() || null,
    });
    toast.success('Income entry saved.');
    setShowOtherForm(false);
    setSourceName('');
    setGrossAmount('');
    setTdsDeducted('');
    setOtherNotes('');
  };

  const toggleChecklistItem = (itemId: string) => {
    const currentFyMap = checklistState.data.byFy?.[selectedFy] || {};
    checklistState.setData({
      byFy: {
        ...(checklistState.data.byFy || {}),
        [selectedFy]: {
          ...currentFyMap,
          [itemId]: !currentFyMap[itemId],
        },
      },
    });
  };

  const fyChecks = checklistState.data.byFy?.[selectedFy] || {};
  const checkedCount = DEFAULT_FORM16_26AS_CHECKLIST.filter((c) => fyChecks[c.id]).length;

  return (
    <ModuleShell
      moduleId="income-payslips"
      actions={
        <div className="flex items-center gap-2">
          <Select
            value={selectedFy}
            onChange={(e) => setSelectedFy(e.target.value)}
            className="h-9 w-32"
          >
            {availableFys.map((fy) => (
              <option key={fy} value={fy}>FY {fy}</option>
            ))}
          </Select>
          <Button
            size="sm"
            onClick={() => {
              if (tab === 'other') setShowOtherForm((v) => !v);
              else {
                setTab('payslips');
                setShowPayslipForm((v) => !v);
              }
            }}
          >
            <Plus className="h-4 w-4" />
            {tab === 'other' ? 'Add Income' : 'Add Payslip'}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Encryption Passphrase Bar */}
        <Card className="p-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
            <div className="flex items-center gap-2.5 text-sm">
              <KeyRound className="h-4 w-4 text-primary shrink-0" />
              <div>
                <p className="font-medium text-foreground">Browser-encrypted payslip attachments (AES-256-GCM)</p>
                <p className="text-xs text-muted-foreground">
                  PDF/image payslips are encrypted locally in your browser before uploading. Passphrase stays in memory only.
                </p>
              </div>
            </div>
            <Input
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Attachment passphrase..."
              className="w-52 h-9"
            />
          </div>
        </Card>

        {/* FY YTD Summary + 1-Click Tax & TDS Fill */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">FY {selectedFy} Gross YTD</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono">{formatINR(ytd.ytdGross)}</p>
            <p className="mt-1 text-xs text-muted-foreground">{ytd.monthsCount} payslips recorded</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">FY {selectedFy} Net Take-Home</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono">{formatINR(ytd.ytdNet)}</p>
            <p className="mt-1 text-xs text-muted-foreground">EPF: {formatINR(ytd.ytdEpf)}</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">TDS Deducted YTD</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono">{formatINR(ytd.ytdTds)}</p>
            <p className="mt-1 text-xs text-muted-foreground">Matches Form 26AS Part A</p>
          </Card>
          <Card className="p-4 flex flex-col justify-between gap-2">
            <div>
              <p className="text-xs text-muted-foreground">Tax & TDS Sync</p>
              <p className="text-xs text-foreground mt-0.5">
                Auto-fill salary & monthly TDS into Tax & TDS
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                onClick={() => void handleFillTaxAndTds()}
                disabled={syncingTax || ytd.monthsCount === 0}
              >
                {syncingTax ? 'Filling...' : 'Fill Tax & TDS'}
              </Button>
              <Link
                to="/personal/money/tax-tds"
                className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
              >
                Open <ArrowUpRight className="h-3 w-3" />
              </Link>
            </div>
          </Card>
        </div>

        <SegmentedTabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'payslips', label: `Payslips (${fyPayslips.length})` },
            { value: 'other', label: `Other Income (${incomeCol.items.length})` },
            { value: 'checklist', label: `Form 16 & 26AS (${checkedCount}/${DEFAULT_FORM16_26AS_CHECKLIST.length})` },
          ]}
        />

        {/* Payslips Tab */}
        {tab === 'payslips' && (
          <div className="space-y-4">
            {showPayslipForm && (
              <Card className="p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-semibold text-foreground">Add Monthly Payslip</h3>
                  <Button size="icon" variant="ghost" onClick={() => setShowPayslipForm(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <form onSubmit={handleSavePayslip} className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div className="md:col-span-2">
                    <Label>Employer *</Label>
                    <Input required value={employer} onChange={(e) => setEmployer(e.target.value)} placeholder="Company name" />
                  </div>
                  <div>
                    <Label>Pay Month (YYYY-MM) *</Label>
                    <Input type="month" required value={payPeriod} onChange={(e) => setPayPeriod(e.target.value)} />
                  </div>
                  <div>
                    <Label>Pay Date</Label>
                    <Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
                  </div>
                  <div>
                    <Label>Basic Pay (₹)</Label>
                    <Input type="number" min="0" value={basicPay} onChange={(e) => setBasicPay(e.target.value)} />
                  </div>
                  <div>
                    <Label>HRA (₹)</Label>
                    <Input type="number" min="0" value={hra} onChange={(e) => setHra(e.target.value)} />
                  </div>
                  <div>
                    <Label>Special / Other Allowances (₹)</Label>
                    <Input type="number" min="0" value={allowances} onChange={(e) => setAllowances(e.target.value)} />
                  </div>
                  <div>
                    <Label>Bonus / Variable (₹)</Label>
                    <Input type="number" min="0" value={bonus} onChange={(e) => setBonus(e.target.value)} />
                  </div>
                  <div>
                    <Label>LTA (₹)</Label>
                    <Input type="number" min="0" value={lta} onChange={(e) => setLta(e.target.value)} />
                  </div>
                  <div>
                    <Label>EPF Deduction (₹)</Label>
                    <Input type="number" min="0" value={epfDeduction} onChange={(e) => setEpfDeduction(e.target.value)} />
                  </div>
                  <div>
                    <Label>TDS Deducted (₹)</Label>
                    <Input type="number" min="0" value={tdsDeduction} onChange={(e) => setTdsDeduction(e.target.value)} />
                  </div>
                  <div>
                    <Label>Other Deductions (PT, etc.) (₹)</Label>
                    <Input type="number" min="0" value={otherDeductions} onChange={(e) => setOtherDeductions(e.target.value)} />
                  </div>
                  <div className="md:col-span-4">
                    <Label>Attach Payslip PDF / Image (Encrypted in browser before upload)</Label>
                    <Input
                      type="file"
                      accept=".pdf,image/*"
                      onChange={(e) => setAttachFile(e.target.files?.[0] || null)}
                    />
                  </div>
                  <div className="md:col-span-4 flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setShowPayslipForm(false)}>Cancel</Button>
                    <Button type="submit" disabled={savingPayslip}>
                      {savingPayslip ? 'Encrypting & Saving...' : 'Save Payslip'}
                    </Button>
                  </div>
                </form>
              </Card>
            )}

            {fyPayslips.length === 0 ? (
              <EmptyState
                title={`No payslips for FY ${selectedFy}`}
                description="Log monthly payslips to track FY year-to-date gross, EPF, TDS, net pay, store encrypted PDF copies, and fill Tax & TDS in one click."
                actionLabel="Add Payslip"
                onAction={() => setShowPayslipForm(true)}
              />
            ) : (
              <Card className="divide-y divide-border overflow-hidden">
                {fyPayslips.map((p) => (
                  <div key={p.id} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground">{p.payPeriod} · {p.employer}</span>
                        {p.attachmentId && (
                          <button
                            type="button"
                            onClick={() => void handleDownloadEncryptedPayslip(p)}
                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline cursor-pointer"
                          >
                            <Paperclip className="h-3.5 w-3.5" />
                            Decrypt & Download <Download className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground tabular-nums font-mono">
                        Gross {formatINR(Number(p.grossPay) || 0)} · Basic {formatINR(Number(p.basicPay) || 0)} · HRA {formatINR(Number(p.hra) || 0)} · EPF {formatINR(Number(p.epfDeduction) || 0)} · TDS {formatINR(Number(p.tdsDeduction) || 0)}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <p className="text-sm font-semibold tabular-nums font-mono">{formatINR(Number(p.netPay) || 0)}</p>
                        <p className="text-xs text-muted-foreground">Net Pay</p>
                      </div>
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => void payslipsCol.deleteItem(p.id)}
                      >
                        <Trash2 className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    </div>
                  </div>
                ))}
              </Card>
            )}
          </div>
        )}

        {/* Other Income Tab */}
        {tab === 'other' && (
          <div className="space-y-4">
            {showOtherForm && (
              <Card className="p-5">
                <form onSubmit={handleSaveOtherIncome} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <Label>Source *</Label>
                    <Input required value={sourceName} onChange={(e) => setSourceName(e.target.value)} placeholder="FD Interest, Freelance Client, Dividends" />
                  </div>
                  <div>
                    <Label>Type</Label>
                    <Select value={incomeType} onChange={(e) => setIncomeType(e.target.value)}>
                      <option value="interest">Interest</option>
                      <option value="dividend">Dividend</option>
                      <option value="freelance">Freelance / Consulting</option>
                      <option value="rental">Rental</option>
                      <option value="bonus">Bonus</option>
                      <option value="other">Other</option>
                    </Select>
                  </div>
                  <div>
                    <Label>Received Date</Label>
                    <Input type="date" value={receivedDate} onChange={(e) => setReceivedDate(e.target.value)} />
                  </div>
                  <div>
                    <Label>Gross Amount (₹)</Label>
                    <Input type="number" min="0" value={grossAmount} onChange={(e) => setGrossAmount(e.target.value)} />
                  </div>
                  <div>
                    <Label>TDS Deducted (₹)</Label>
                    <Input type="number" min="0" value={tdsDeducted} onChange={(e) => setTdsDeducted(e.target.value)} />
                  </div>
                  <div>
                    <Label>Notes</Label>
                    <Input value={otherNotes} onChange={(e) => setOtherNotes(e.target.value)} />
                  </div>
                  <div className="md:col-span-3 flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setShowOtherForm(false)}>Cancel</Button>
                    <Button type="submit">Save Income</Button>
                  </div>
                </form>
              </Card>
            )}

            {incomeCol.items.length === 0 ? (
              <EmptyState
                title="No other income logged"
                description="Track bank interest, dividends, rental, or consulting income alongside salary payslips."
                actionLabel="Add Income"
                onAction={() => setShowOtherForm(true)}
              />
            ) : (
              <Card className="divide-y divide-border overflow-hidden">
                {incomeCol.items.map((item) => (
                  <div key={item.id} className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-foreground">{item.sourceName}</p>
                      <p className="text-xs text-muted-foreground tabular-nums font-mono">
                        FY {item.fiscalYear} · {item.incomeType} · {item.receivedDate.slice(0, 10)} · TDS {formatINR(Number(item.tdsDeducted) || 0)}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-semibold tabular-nums font-mono">
                        {formatINR(Number(item.netAmount) || 0)}
                      </span>
                      <Button size="icon" variant="ghost" onClick={() => void incomeCol.deleteItem(item.id)}>
                        <Trash2 className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    </div>
                  </div>
                ))}
              </Card>
            )}
          </div>
        )}

        {/* Form 16 & 26AS Checklist Tab */}
        {tab === 'checklist' && (
          <Card className="divide-y divide-border overflow-hidden">
            <div className="p-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">Form 16, Form 26AS & AIS Checklist (FY {selectedFy})</h3>
              <span className="text-xs text-muted-foreground tabular-nums font-mono">
                {checkedCount} / {DEFAULT_FORM16_26AS_CHECKLIST.length} verified
              </span>
            </div>
            {DEFAULT_FORM16_26AS_CHECKLIST.map((item) => {
              const done = Boolean(fyChecks[item.id]);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleChecklistItem(item.id)}
                  className="w-full p-4 flex items-center gap-3 text-left hover:bg-muted/40 transition-colors cursor-pointer"
                >
                  {done ? (
                    <CheckSquare className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <Square className="h-4 w-4 text-muted-foreground shrink-0" />
                  )}
                  <div className="flex-1 min-w-0">
                    <p className={`text-sm ${done ? 'line-through text-muted-foreground' : 'text-foreground'}`}>
                      {item.label}
                    </p>
                    <p className="text-xs text-muted-foreground">{item.category}</p>
                  </div>
                </button>
              );
            })}
          </Card>
        )}
      </div>
    </ModuleShell>
  );
};
