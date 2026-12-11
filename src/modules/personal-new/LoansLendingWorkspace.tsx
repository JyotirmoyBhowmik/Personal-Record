import React, { useMemo, useState } from 'react';
import {
  Calculator,
  FileSpreadsheet,
  Plus,
  Trash2,
  Upload,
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
  Textarea,
} from '../../components/ui/primitives';
import { useDbModuleCollection, type DbCollectionItem } from '../../hooks/useDbModuleCollection';
import { apiFetch } from '../../lib/csrf-client';
import {
  calculatePrepaymentImpact,
  computeReducingBalanceEmi,
  generateReducingBalanceSchedule,
  parseLoanImportData,
  type MappedLoanImportRow,
} from '../../lib/engines/personalModulesEngine';
import { formatINR } from '../../lib/utils';

interface LoanAccountRow extends DbCollectionItem {
  direction: 'borrowed' | 'lent';
  counterparty: string;
  loanType: string;
  principalAmount: number | string;
  outstandingBalance: number | string;
  interestRate: number | string;
  tenureMonths: number;
  emiAmount: number | string;
  startDate?: string | null;
  nextDueDate?: string | null;
  endDate?: string | null;
  sourceApp: string;
  externalRef?: string | null;
  status: string;
}

interface LoanRepaymentRow extends DbCollectionItem {
  loanId?: string | null;
  paidOn: string;
  amount: number | string;
  principalComponent: number | string;
  interestComponent: number | string;
  isPrepayment: boolean;
  sourceApp: string;
  notes?: string | null;
}

type LoansTab = 'accounts' | 'schedule' | 'repayments' | 'import';

const MAPPING_FIELDS: Array<{ key: string; label: string }> = [
  { key: 'counterparty', label: 'Lender / Person' },
  { key: 'principalAmount', label: 'Principal (₹)' },
  { key: 'outstandingBalance', label: 'Outstanding Balance (₹)' },
  { key: 'interestRate', label: 'Interest Rate (% p.a.)' },
  { key: 'tenureMonths', label: 'Tenure (Months)' },
  { key: 'emiAmount', label: 'EMI (₹)' },
  { key: 'direction', label: 'Direction (Borrowed/Lent)' },
  { key: 'startDate', label: 'Start Date' },
  { key: 'nextDueDate', label: 'Next Due Date' },
  { key: 'status', label: 'Status' },
];

export const LoansLendingWorkspace: React.FC = () => {
  const [tab, setTab] = useState<LoansTab>('accounts');
  const loansCol = useDbModuleCollection<LoanAccountRow>({
    moduleId: 'loans-lending',
    apiSlug: 'loans-lending',
  });
  const repaymentsCol = useDbModuleCollection<LoanRepaymentRow>({
    moduleId: 'loan-repayments',
    apiSlug: 'loan-repayments',
  });

  // Add / edit loan form
  const [showLoanForm, setShowLoanForm] = useState(false);
  const [direction, setDirection] = useState<'borrowed' | 'lent'>('borrowed');
  const [counterparty, setCounterparty] = useState('');
  const [loanType, setLoanType] = useState('personal');
  const [principalAmount, setPrincipalAmount] = useState('');
  const [outstandingBalance, setOutstandingBalance] = useState('');
  const [interestRate, setInterestRate] = useState('10.5');
  const [tenureMonths, setTenureMonths] = useState('36');
  const [emiAmount, setEmiAmount] = useState('');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [nextDueDate, setNextDueDate] = useState('');
  const [status, setStatus] = useState('active');

  // Schedule & prepayment simulator state
  const [selectedLoanId, setSelectedLoanId] = useState<string>('');
  const [prepayAmount, setPrepayAmount] = useState('100000');
  const [prepayMode, setPrepayMode] = useState<'reduce_tenure' | 'reduce_emi'>('reduce_tenure');

  // Log repayment form
  const [showRepayForm, setShowRepayForm] = useState(false);
  const [repayLoanId, setRepayLoanId] = useState('');
  const [paidOn, setPaidOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [repayAmount, setRepayAmount] = useState('');
  const [isPrepayment, setIsPrepayment] = useState(false);
  const [repayNotes, setRepayNotes] = useState('');

  // LoanJB / Udhaar Importer state
  const [importSource, setImportSource] = useState<'loanjb' | 'udhaar'>('loanjb');
  const [importFormat, setImportFormat] = useState<'csv' | 'json'>('csv');
  const [rawImportText, setRawImportText] = useState('');
  const [fieldMapping, setFieldMapping] = useState<Record<string, string>>({});
  const [serverPreview, setServerPreview] = useState<{
    rows: Array<MappedLoanImportRow & { action: 'create' | 'update' }>;
    warnings: string[];
    skippedCount: number;
  } | null>(null);
  const [importing, setImporting] = useState(false);

  const activeLoan = useMemo(() => {
    if (selectedLoanId) {
      return loansCol.items.find((l) => l.id === selectedLoanId) || loansCol.items[0] || null;
    }
    return loansCol.items[0] || null;
  }, [loansCol.items, selectedLoanId]);

  const totals = useMemo(() => {
    let borrowed = 0;
    let lent = 0;
    let monthlyEmi = 0;
    for (const l of loansCol.items) {
      if (l.status !== 'active' && l.status !== 'overdue') continue;
      const bal = Number(l.outstandingBalance) || 0;
      if (l.direction === 'lent') lent += bal;
      else {
        borrowed += bal;
        monthlyEmi += Number(l.emiAmount) || 0;
      }
    }
    return { borrowed, lent, monthlyEmi };
  }, [loansCol.items]);

  const scheduleData = useMemo(() => {
    if (!activeLoan) return null;
    const principal = Number(activeLoan.principalAmount) || Number(activeLoan.outstandingBalance) || 0;
    const rate = Number(activeLoan.interestRate) || 0;
    const tenure = Math.max(1, Number(activeLoan.tenureMonths) || 12);
    const emi = Number(activeLoan.emiAmount) || computeReducingBalanceEmi(principal, rate, tenure);

    const loanPrepays = repaymentsCol.items
      .filter((r) => r.loanId === activeLoan.id && r.isPrepayment)
      .map((r, idx) => ({ monthIndex: idx + 1, amount: Number(r.amount) || 0 }));

    const schedule = generateReducingBalanceSchedule({
      principal,
      annualRatePct: rate,
      tenureMonths: tenure,
      startDate: activeLoan.startDate,
      emiOverride: emi > 0 ? emi : undefined,
      prepayments: loanPrepays,
    });

    const outstanding = Number(activeLoan.outstandingBalance) || principal;
    const impact = calculatePrepaymentImpact({
      outstandingBalance: outstanding,
      annualRatePct: rate,
      remainingMonths: tenure,
      emiAmount: emi > 0 ? emi : undefined,
      prepaymentAmount: Number(prepayAmount) || 0,
      mode: prepayMode,
    });

    return { schedule, impact, outstanding };
  }, [activeLoan, prepayAmount, prepayMode, repaymentsCol.items]);

  const localImportAnalysis = useMemo(() => {
    if (!rawImportText.trim()) return null;
    return parseLoanImportData({
      sourceApp: importSource,
      format: importFormat,
      rawContent: rawImportText,
      fieldMapping,
    });
  }, [fieldMapping, importFormat, importSource, rawImportText]);

  const handleAutoComputeEmi = () => {
    const computed = computeReducingBalanceEmi(
      Number(principalAmount) || 0,
      Number(interestRate) || 0,
      Number(tenureMonths) || 0,
    );
    setEmiAmount(String(computed));
    if (!outstandingBalance && principalAmount) {
      setOutstandingBalance(principalAmount);
    }
  };

  const handleCreateLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!counterparty.trim()) return;
    const princ = Number(principalAmount) || 0;
    const outBal = outstandingBalance ? Number(outstandingBalance) : princ;
    const rate = Number(interestRate) || 0;
    const tenure = Number(tenureMonths) || 0;
    const emi =
      Number(emiAmount) || (princ > 0 && tenure > 0 ? computeReducingBalanceEmi(princ, rate, tenure) : 0);

    await loansCol.createItem({
      direction,
      counterparty: counterparty.trim(),
      loanType,
      principalAmount: princ,
      outstandingBalance: outBal,
      interestRate: rate,
      tenureMonths: tenure,
      emiAmount: emi,
      startDate: startDate || null,
      nextDueDate: nextDueDate || null,
      sourceApp: 'manual',
      status,
    });
    toast.success('Loan / lending record saved.');
    setShowLoanForm(false);
    setCounterparty('');
    setPrincipalAmount('');
    setOutstandingBalance('');
    setEmiAmount('');
  };

  const handleLogRepayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetLoan = loansCol.items.find((l) => l.id === repayLoanId);
    const amt = Number(repayAmount) || 0;
    if (!targetLoan || amt <= 0) {
      toast.error('Select a loan and enter an amount greater than 0.');
      return;
    }

    const currentBal = Number(targetLoan.outstandingBalance) || 0;
    const monthlyRate = (Number(targetLoan.interestRate) || 0) / 1200;
    const interestComp = isPrepayment ? 0 : Math.min(amt, Math.round(currentBal * monthlyRate * 100) / 100);
    const principalComp = Math.max(0, Math.round((amt - interestComp) * 100) / 100);
    const nextBal = Math.max(0, Math.round((currentBal - principalComp) * 100) / 100);

    await repaymentsCol.createItem({
      loanId: targetLoan.id,
      paidOn,
      amount: amt,
      principalComponent: principalComp,
      interestComponent: interestComp,
      isPrepayment,
      sourceApp: 'manual',
      notes: repayNotes.trim() || null,
    });

    await loansCol.updateItem(targetLoan.id, {
      outstandingBalance: nextBal,
      status: nextBal <= 0 ? 'closed' : targetLoan.status,
    });

    toast.success(isPrepayment ? 'Prepayment recorded & balance updated.' : 'Repayment logged & balance updated.');
    setShowRepayForm(false);
    setRepayAmount('');
    setRepayNotes('');
    setIsPrepayment(false);
  };

  const handleUploadImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setImportFormat(file.name.toLowerCase().endsWith('.json') ? 'json' : 'csv');
    setRawImportText(text);
    setFieldMapping({});
    setServerPreview(null);
  };

  const runServerImport = async (mode: 'preview' | 'commit') => {
    if (!rawImportText.trim()) {
      toast.error('Paste or upload a LoanJB or Udhaar CSV/JSON export first.');
      return;
    }
    setImporting(true);
    try {
      const res = await apiFetch('/api/loans/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceApp: importSource,
          format: importFormat,
          rawContent: rawImportText,
          fieldMapping,
          mode,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        rows?: Array<MappedLoanImportRow & { action: 'create' | 'update' }>;
        warnings?: string[];
        summary?: { skipped?: number };
        created?: number;
        updated?: number;
      };
      if (!res.ok) {
        toast.error(json.error || 'Import failed.');
        return;
      }
      if (mode === 'preview') {
        setServerPreview({
          rows: json.rows || [],
          warnings: json.warnings || [],
          skippedCount: json.summary?.skipped || 0,
        });
        toast.success(`Preview ready: ${(json.rows || []).length} rows mapped.`);
      } else {
        toast.success(
          `Imported ${json.created || 0} new and updated ${json.updated || 0} existing records.`,
        );
        setServerPreview(null);
        setRawImportText('');
        await loansCol.reload();
        setTab('accounts');
      }
    } finally {
      setImporting(false);
    }
  };

  const loanById = useMemo(() => new Map(loansCol.items.map((l) => [l.id, l])), [loansCol.items]);

  return (
    <ModuleShell
      moduleId="loans-lending"
      actions={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setTab('import')}>
            <Upload className="h-4 w-4" />
            Import LoanJB / Udhaar
          </Button>
          <Button size="sm" onClick={() => { setTab('accounts'); setShowLoanForm((v) => !v); }}>
            <Plus className="h-4 w-4" />
            Add Loan / Lending
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Total Borrowed (Outstanding)</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono text-foreground">
              {formatINR(totals.borrowed)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Monthly EMIs: {formatINR(totals.monthlyEmi)}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Money Lent (Receivable)</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono text-foreground">
              {formatINR(totals.lent)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Informal & personal lending</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Net Debt Position</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono text-foreground">
              {formatINR(totals.lent - totals.borrowed)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{loansCol.items.length} total accounts</p>
          </Card>
        </div>

        <SegmentedTabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'accounts', label: `Loans & Lending (${loansCol.items.length})` },
            { value: 'schedule', label: 'Schedule & Prepayment' },
            { value: 'repayments', label: `Repayments (${repaymentsCol.items.length})` },
            { value: 'import', label: 'Import (LoanJB / Udhaar)' },
          ]}
        />

        {/* Tab 1: Accounts */}
        {tab === 'accounts' && (
          <div className="space-y-4">
            {showLoanForm && (
              <Card className="p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-semibold text-foreground">New Loan or Personal Lending Record</h3>
                  <Button size="icon" variant="ghost" onClick={() => setShowLoanForm(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <form onSubmit={handleCreateLoan} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <Label>Direction</Label>
                    <Select value={direction} onChange={(e) => setDirection(e.target.value as 'borrowed' | 'lent')}>
                      <option value="borrowed">Borrowed (Loan / Payable)</option>
                      <option value="lent">Lent (Receivable from Person)</option>
                    </Select>
                  </div>
                  <div>
                    <Label>Lender / Person *</Label>
                    <Input required value={counterparty} onChange={(e) => setCounterparty(e.target.value)} placeholder="SBI Home Loan or Friend Name" />
                  </div>
                  <div>
                    <Label>Type</Label>
                    <Select value={loanType} onChange={(e) => setLoanType(e.target.value)}>
                      <option value="home">Home Loan</option>
                      <option value="auto">Auto Loan</option>
                      <option value="personal">Personal Loan</option>
                      <option value="education">Education Loan</option>
                      <option value="credit_emi">Card EMI</option>
                      <option value="informal">Personal / Informal</option>
                    </Select>
                  </div>
                  <div>
                    <Label>Principal (₹)</Label>
                    <Input type="number" min="0" value={principalAmount} onChange={(e) => setPrincipalAmount(e.target.value)} />
                  </div>
                  <div>
                    <Label>Outstanding Balance (₹)</Label>
                    <Input type="number" min="0" value={outstandingBalance} onChange={(e) => setOutstandingBalance(e.target.value)} placeholder="Defaults to principal" />
                  </div>
                  <div>
                    <Label>Interest Rate (% p.a., reducing)</Label>
                    <Input type="number" step="0.01" min="0" value={interestRate} onChange={(e) => setInterestRate(e.target.value)} />
                  </div>
                  <div>
                    <Label>Tenure (Months)</Label>
                    <Input type="number" min="0" value={tenureMonths} onChange={(e) => setTenureMonths(e.target.value)} />
                  </div>
                  <div>
                    <Label>Monthly EMI (₹)</Label>
                    <div className="flex gap-2">
                      <Input type="number" min="0" value={emiAmount} onChange={(e) => setEmiAmount(e.target.value)} />
                      <Button type="button" variant="outline" size="sm" onClick={handleAutoComputeEmi}>
                        Calc
                      </Button>
                    </div>
                  </div>
                  <div>
                    <Label>Start Date</Label>
                    <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                  </div>
                  <div>
                    <Label>Next EMI / Return Due Date</Label>
                    <Input type="date" value={nextDueDate} onChange={(e) => setNextDueDate(e.target.value)} />
                  </div>
                  <div>
                    <Label>Status</Label>
                    <Select value={status} onChange={(e) => setStatus(e.target.value)}>
                      <option value="active">Active</option>
                      <option value="overdue">Overdue</option>
                      <option value="closed">Closed</option>
                      <option value="written_off">Written Off</option>
                    </Select>
                  </div>
                  <div className="md:col-span-3 flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setShowLoanForm(false)}>Cancel</Button>
                    <Button type="submit">Save Account</Button>
                  </div>
                </form>
              </Card>
            )}

            {loansCol.items.length === 0 ? (
              <EmptyState
                title="No loans or lending records yet"
                description="Track bank loans with reducing-balance EMI schedules, personal lending between people, or import directly from LoanJB and Udhaar."
                actionLabel="Add Loan / Lending"
                onAction={() => setShowLoanForm(true)}
              />
            ) : (
              <Card className="divide-y divide-border overflow-hidden">
                {loansCol.items.map((l) => (
                  <div key={l.id} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground">{l.counterparty}</span>
                        <span className="text-xs text-muted-foreground">
                          {l.direction === 'lent' ? 'Lent (Receivable)' : 'Borrowed'} · {l.loanType} · {l.status}
                          {l.sourceApp !== 'manual' ? ` · Imported (${l.sourceApp})` : ''}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums font-mono">
                        <span>Principal {formatINR(Number(l.principalAmount) || 0)}</span>
                        <span>Rate {Number(l.interestRate) || 0}%</span>
                        <span>Tenure {l.tenureMonths}m</span>
                        {Number(l.emiAmount) > 0 && <span>EMI {formatINR(Number(l.emiAmount))}</span>}
                        {l.nextDueDate && <span>Next due {l.nextDueDate.slice(0, 10)}</span>}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <p className="text-sm font-semibold tabular-nums font-mono text-foreground">
                          {formatINR(Number(l.outstandingBalance) || 0)}
                        </p>
                        <p className="text-xs text-muted-foreground">Outstanding</p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setSelectedLoanId(l.id);
                          setTab('schedule');
                        }}
                      >
                        Schedule
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Delete loan"
                        onClick={() => void loansCol.deleteItem(l.id)}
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

        {/* Tab 2: Reducing-Balance Schedule & Prepayment Interest-Saved Calculator */}
        {tab === 'schedule' && (
          <div className="space-y-4">
            {!activeLoan || !scheduleData ? (
              <EmptyState
                title="Add a loan to view its schedule"
                description="Once you add a loan, you can inspect its reducing-balance amortization table and calculate interest saved from prepayments."
              />
            ) : (
              <>
                <Card className="p-4">
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
                    <div>
                      <Label>Select Loan</Label>
                      <Select value={activeLoan.id} onChange={(e) => setSelectedLoanId(e.target.value)}>
                        {loansCol.items.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.counterparty} ({formatINR(Number(l.outstandingBalance) || 0)})
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div>
                      <Label>Prepayment Amount (₹)</Label>
                      <Input
                        type="number"
                        min="0"
                        value={prepayAmount}
                        onChange={(e) => setPrepayAmount(e.target.value)}
                      />
                    </div>
                    <div>
                      <Label>Prepayment Strategy</Label>
                      <Select
                        value={prepayMode}
                        onChange={(e) => setPrepayMode(e.target.value as 'reduce_tenure' | 'reduce_emi')}
                      >
                        <option value="reduce_tenure">Keep EMI, Reduce Tenure</option>
                        <option value="reduce_emi">Keep Tenure, Reduce EMI</option>
                      </Select>
                    </div>
                    <div className="text-xs text-muted-foreground space-y-0.5">
                      <p className="flex items-center gap-1.5 font-medium text-foreground">
                        <Calculator className="h-3.5 w-3.5 text-primary" />
                        Interest Saved: <span className="tabular-nums font-mono text-emerald-600 dark:text-emerald-400">{formatINR(scheduleData.impact.interestSaved)}</span>
                      </p>
                      <p className="tabular-nums font-mono">
                        Months saved: {scheduleData.impact.monthsSaved} · New EMI: {formatINR(scheduleData.impact.newEmi)}
                      </p>
                    </div>
                  </div>
                </Card>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <Card className="p-3.5">
                    <p className="text-xs text-muted-foreground">Baseline Remaining Interest</p>
                    <p className="mt-1 text-base font-semibold tabular-nums font-mono">
                      {formatINR(scheduleData.impact.baselineTotalInterest)}
                    </p>
                  </Card>
                  <Card className="p-3.5">
                    <p className="text-xs text-muted-foreground">Interest After Prepayment</p>
                    <p className="mt-1 text-base font-semibold tabular-nums font-mono">
                      {formatINR(scheduleData.impact.newTotalInterest)}
                    </p>
                  </Card>
                  <Card className="p-3.5">
                    <p className="text-xs text-muted-foreground">Interest Saved</p>
                    <p className="mt-1 text-base font-semibold tabular-nums font-mono text-emerald-600 dark:text-emerald-400">
                      {formatINR(scheduleData.impact.interestSaved)}
                    </p>
                  </Card>
                  <Card className="p-3.5">
                    <p className="text-xs text-muted-foreground">New Balance / Payoff</p>
                    <p className="mt-1 text-base font-semibold tabular-nums font-mono">
                      {formatINR(scheduleData.impact.newBalanceAfterPrepayment)} ({scheduleData.impact.newMonths}m)
                    </p>
                  </Card>
                </div>

                <Card className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border text-left text-muted-foreground">
                        <th className="py-2.5 px-3 font-medium">#</th>
                        <th className="py-2.5 px-3 font-medium">Month</th>
                        <th className="py-2.5 px-3 font-medium text-right">Opening</th>
                        <th className="py-2.5 px-3 font-medium text-right">EMI</th>
                        <th className="py-2.5 px-3 font-medium text-right">Principal</th>
                        <th className="py-2.5 px-3 font-medium text-right">Interest</th>
                        <th className="py-2.5 px-3 font-medium text-right">Closing</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border tabular-nums font-mono">
                      {scheduleData.schedule.rows.slice(0, 60).map((row) => (
                        <tr key={row.month}>
                          <td className="py-2 px-3 text-muted-foreground">{row.month}</td>
                          <td className="py-2 px-3">{row.dateLabel}</td>
                          <td className="py-2 px-3 text-right">{formatINR(row.openingBalance)}</td>
                          <td className="py-2 px-3 text-right">{formatINR(row.emi)}</td>
                          <td className="py-2 px-3 text-right">{formatINR(row.principalPaid)}</td>
                          <td className="py-2 px-3 text-right">{formatINR(row.interestPaid)}</td>
                          <td className="py-2 px-3 text-right font-medium">{formatINR(row.closingBalance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {scheduleData.schedule.rows.length > 60 && (
                    <p className="p-3 text-xs text-muted-foreground border-t border-border">
                      Showing first 60 of {scheduleData.schedule.rows.length} reducing-balance installments. Total scheduled interest: {formatINR(scheduleData.schedule.totalInterest)}.
                    </p>
                  )}
                </Card>
              </>
            )}
          </div>
        )}

        {/* Tab 3: Repayments & Prepayments */}
        {tab === 'repayments' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <Button size="sm" onClick={() => setShowRepayForm((v) => !v)}>
                <Plus className="h-4 w-4" />
                Log Repayment / Prepayment
              </Button>
            </div>
            {showRepayForm && (
              <Card className="p-5">
                <form onSubmit={handleLogRepayment} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <Label>Loan Account *</Label>
                    <Select required value={repayLoanId} onChange={(e) => setRepayLoanId(e.target.value)}>
                      <option value="">Select account...</option>
                      {loansCol.items.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.counterparty} (Bal: {formatINR(Number(l.outstandingBalance) || 0)})
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label>Paid On</Label>
                    <Input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
                  </div>
                  <div>
                    <Label>Amount (₹) *</Label>
                    <Input type="number" required min="1" value={repayAmount} onChange={(e) => setRepayAmount(e.target.value)} />
                  </div>
                  <div className="flex items-center gap-2 pt-4">
                    <input
                      id="is-prepay"
                      type="checkbox"
                      checked={isPrepayment}
                      onChange={(e) => setIsPrepayment(e.target.checked)}
                      className="h-4 w-4"
                    />
                    <label htmlFor="is-prepay" className="text-sm text-foreground">
                      Mark as lump-sum Prepayment (100% principal)
                    </label>
                  </div>
                  <div className="md:col-span-2">
                    <Label>Notes</Label>
                    <Input value={repayNotes} onChange={(e) => setRepayNotes(e.target.value)} placeholder="UTR / receipt reference" />
                  </div>
                  <div className="md:col-span-3 flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setShowRepayForm(false)}>Cancel</Button>
                    <Button type="submit">Save Payment</Button>
                  </div>
                </form>
              </Card>
            )}

            {repaymentsCol.items.length === 0 ? (
              <EmptyState
                title="No repayments recorded"
                description="Log regular EMIs or extra prepayments to automatically reduce the outstanding loan balance."
              />
            ) : (
              <Card className="divide-y divide-border overflow-hidden">
                {repaymentsCol.items.map((r) => {
                  const loan = r.loanId ? loanById.get(r.loanId) : undefined;
                  return (
                    <div key={r.id} className="p-4 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-foreground">
                          {loan?.counterparty || 'Loan payment'} {r.isPrepayment ? '· Prepayment' : '· EMI'}
                        </p>
                        <p className="text-xs text-muted-foreground tabular-nums font-mono">
                          {r.paidOn.slice(0, 10)} · Principal {formatINR(Number(r.principalComponent) || 0)} · Interest {formatINR(Number(r.interestComponent) || 0)}
                          {r.notes ? ` · ${r.notes}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-sm font-semibold tabular-nums font-mono">
                          {formatINR(Number(r.amount) || 0)}
                        </span>
                        <Button
                          size="icon"
                          variant="ghost"
                          onClick={() => void repaymentsCol.deleteItem(r.id)}
                        >
                          <Trash2 className="h-4 w-4 text-muted-foreground" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </Card>
            )}
          </div>
        )}

        {/* Tab 4: LoanJB & Udhaar JSON / CSV Importer */}
        {tab === 'import' && (
          <div className="space-y-4">
            <Card className="p-5 space-y-4">
              <div className="flex items-start gap-2.5">
                <FileSpreadsheet className="h-5 w-5 text-primary shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-sm font-semibold text-foreground">LoanJB & Udhaar Importer (JSON / CSV)</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Upload or paste an export from your LoanJB or Udhaar app. Columns are auto-detected and can be remapped below before previewing and saving. Re-importing updates matching records safely without duplicates.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <Label>Source App</Label>
                  <Select
                    value={importSource}
                    onChange={(e) => {
                      setImportSource(e.target.value as 'loanjb' | 'udhaar');
                      setFieldMapping({});
                      setServerPreview(null);
                    }}
                  >
                    <option value="loanjb">LoanJB (Bank / EMI Loans)</option>
                    <option value="udhaar">Udhaar (Personal Lent / Borrowed)</option>
                  </Select>
                </div>
                <div>
                  <Label>Format</Label>
                  <Select
                    value={importFormat}
                    onChange={(e) => {
                      setImportFormat(e.target.value as 'csv' | 'json');
                      setServerPreview(null);
                    }}
                  >
                    <option value="csv">CSV</option>
                    <option value="json">JSON</option>
                  </Select>
                </div>
                <div>
                  <Label>Upload Export File</Label>
                  <Input type="file" accept=".csv,.json,text/csv,application/json" onChange={handleUploadImportFile} />
                </div>
              </div>

              <div>
                <Label>Or Paste Export Content (CSV or JSON)</Label>
                <Textarea
                  rows={5}
                  value={rawImportText}
                  onChange={(e) => {
                    setRawImportText(e.target.value);
                    setServerPreview(null);
                  }}
                  placeholder={
                    importSource === 'loanjb'
                      ? 'lender,principal,balance,rate,tenure,emi,startDate\nHDFC Home,4500000,3820000,8.75,240,39760,2023-06-01'
                      : 'person,type,amount,balance,dueDate\nRohan Sharma,lent,25000,15000,2026-08-01'
                  }
                />
              </div>

              {/* Dynamic Column Mapper */}
              {localImportAnalysis && localImportAnalysis.detectedColumns.length > 0 && (
                <div className="space-y-3 pt-2 border-t border-border">
                  <p className="text-xs font-medium text-foreground">
                    Detected {localImportAnalysis.detectedColumns.length} columns — verify or adjust field mapping:
                  </p>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                    {MAPPING_FIELDS.map((f) => {
                      const effectiveVal =
                        fieldMapping[f.key] ?? localImportAnalysis.suggestedMapping[f.key] ?? '';
                      return (
                        <div key={f.key}>
                          <Label>{f.label}</Label>
                          <Select
                            value={effectiveVal}
                            onChange={(e) => {
                              setFieldMapping((prev) => ({ ...prev, [f.key]: e.target.value }));
                              setServerPreview(null);
                            }}
                          >
                            <option value="">— Auto / None —</option>
                            {localImportAnalysis.detectedColumns.map((col) => (
                              <option key={col} value={col}>{col}</option>
                            ))}
                          </Select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  variant="outline"
                  disabled={importing || !rawImportText.trim()}
                  onClick={() => void runServerImport('preview')}
                >
                  Generate Preview
                </Button>
                <Button
                  disabled={importing || !serverPreview || serverPreview.rows.length === 0}
                  onClick={() => void runServerImport('commit')}
                >
                  {importing ? 'Saving...' : `Commit ${serverPreview?.rows.length || 0} Records`}
                </Button>
              </div>
            </Card>

            {/* Preview Table */}
            {serverPreview && (
              <Card className="overflow-x-auto">
                <div className="p-4 border-b border-border flex items-center justify-between">
                  <p className="text-sm font-medium text-foreground">
                    Import Preview ({serverPreview.rows.length} ready · {serverPreview.skippedCount} skipped)
                  </p>
                  {serverPreview.warnings.length > 0 && (
                    <span className="text-xs text-amber-600 dark:text-amber-400">
                      {serverPreview.warnings[0]}
                    </span>
                  )}
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border text-left text-muted-foreground">
                      <th className="py-2 px-3 font-medium">Action</th>
                      <th className="py-2 px-3 font-medium">Counterparty</th>
                      <th className="py-2 px-3 font-medium">Direction</th>
                      <th className="py-2 px-3 font-medium text-right">Principal</th>
                      <th className="py-2 px-3 font-medium text-right">Outstanding</th>
                      <th className="py-2 px-3 font-medium text-right">Rate %</th>
                      <th className="py-2 px-3 font-medium text-right">EMI</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border tabular-nums font-mono">
                    {serverPreview.rows.map((row) => (
                      <tr key={row.externalRef}>
                        <td className="py-2 px-3 font-sans uppercase text-[11px] font-medium text-primary">
                          {row.action}
                        </td>
                        <td className="py-2 px-3 font-sans">{row.counterparty}</td>
                        <td className="py-2 px-3 font-sans">{row.direction}</td>
                        <td className="py-2 px-3 text-right">{formatINR(row.principalAmount)}</td>
                        <td className="py-2 px-3 text-right">{formatINR(row.outstandingBalance)}</td>
                        <td className="py-2 px-3 text-right">{row.interestRate}%</td>
                        <td className="py-2 px-3 text-right">{formatINR(row.emiAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            )}
          </div>
        )}
      </div>
    </ModuleShell>
  );
};
