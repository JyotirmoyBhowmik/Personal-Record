import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  ChevronDown,
  ChevronUp,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  Select,
  StatusText,
} from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import {
  buildLadderGapView,
  projectLadderInstrument,
  type CompoundingFreq,
  type InstrumentKind,
  type LadderInstrument,
} from '../../lib/engines/moneyCalculators';
import { daysUntil, formatDate, formatINR, generateId } from '../../lib/utils';

const SAMPLE_INSTRUMENTS: LadderInstrument[] = [
  {
    id: 'fd-1',
    kind: 'FD',
    institution: 'HDFC Bank',
    name: 'Emergency Rung 1',
    amount: 300_000,
    ratePercent: 7.25,
    compounding: 'quarterly',
    startDate: '2026-01-15',
    tenureMonths: 12,
    tdsApplicable: true,
    notes: 'Auto-renew principal only',
  },
  {
    id: 'fd-2',
    kind: 'FD',
    institution: 'SBI',
    name: 'Amrit Kalash FD',
    amount: 500_000,
    ratePercent: 7.1,
    compounding: 'quarterly',
    startDate: '2026-04-01',
    tenureMonths: 14,
    tdsApplicable: true,
    notes: 'House maintenance reserve',
  },
  {
    id: 'rd-1',
    kind: 'RD',
    institution: 'ICICI Bank',
    name: 'Annual Insurance RD',
    amount: 10_000,
    ratePercent: 7.0,
    compounding: 'quarterly',
    startDate: '2026-06-01',
    tenureMonths: 12,
    tdsApplicable: false,
    notes: 'Funds yearly health & car insurance',
  },
  {
    id: 'sip-1',
    kind: 'SIP',
    institution: 'Parag Parikh Flexi Cap Direct',
    name: 'Core Equity SIP',
    amount: 25_000,
    ratePercent: 12.0,
    compounding: 'monthly',
    startDate: '2025-01-05',
    tenureMonths: 60,
    stepUpPercent: 10,
    notes: '10% annual step-up',
    navEntries: [
      { date: '2025-01-05', nav: 74.2, investedAmount: 25_000 },
      { date: '2025-07-05', nav: 80.5, investedAmount: 25_000 },
      { date: '2026-01-05', nav: 86.1, investedAmount: 27_500 },
      { date: '2026-07-05', nav: 92.8, investedAmount: 27_500 },
      { date: '2026-12-05', nav: 98.4, investedAmount: 0 },
    ],
  },
];

function normalizeInstrument(raw: Record<string, unknown>): LadderInstrument {
  const rawKind = String(raw.kind || 'FD').toUpperCase();
  const kind: InstrumentKind = rawKind === 'RD' ? 'RD' : rawKind === 'SIP' ? 'SIP' : 'FD';
  const compRaw = String(raw.compounding || 'quarterly');
  const compounding: CompoundingFreq =
    compRaw === 'monthly' || compRaw === 'half_yearly' || compRaw === 'yearly'
      ? compRaw
      : 'quarterly';
  return {
    id: String(raw.id || generateId()),
    kind,
    institution: String(raw.institution || 'Bank / Fund'),
    name: raw.name ? String(raw.name) : undefined,
    amount: Number(raw.amount) || 0,
    ratePercent: Number(raw.ratePercent) || 7,
    compounding,
    startDate: String(raw.startDate || new Date().toISOString().slice(0, 10)),
    tenureMonths: Number(raw.tenureMonths) || 12,
    endDate: raw.endDate ? String(raw.endDate) : undefined,
    stepUpPercent: raw.stepUpPercent !== undefined ? Number(raw.stepUpPercent) : 0,
    tdsApplicable: Boolean(raw.tdsApplicable),
    seniorCitizen: Boolean(raw.seniorCitizen),
    notes: raw.notes ? String(raw.notes) : '',
    navEntries: Array.isArray(raw.navEntries)
      ? (raw.navEntries as LadderInstrument['navEntries'])
      : undefined,
  };
}

export const FdSipLadderModule: React.FC = () => {
  const { data: rawItems, setData, replace } = useModuleState<LadderInstrument[]>(
    'fd-sip-ladder',
    SAMPLE_INSTRUMENTS,
  );
  const items = useMemo(
    () => (Array.isArray(rawItems) ? rawItems.map((i) => normalizeInstrument(i as unknown as Record<string, unknown>)) : []),
    [rawItems],
  );

  const [form, setForm] = useState({
    kind: 'FD' as InstrumentKind,
    institution: '',
    name: '',
    amount: 200_000,
    ratePercent: 7.25,
    compounding: 'quarterly' as CompoundingFreq,
    startDate: new Date().toISOString().slice(0, 10),
    tenureMonths: 12,
    endDate: '',
    stepUpPercent: 10,
    tdsApplicable: true,
    notes: '',
  });

  const [expandedSipId, setExpandedSipId] = useState<string | null>(null);
  const [navDate, setNavDate] = useState(new Date().toISOString().slice(0, 10));
  const [navValue, setNavValue] = useState<number>(100);
  const [navAmt, setNavAmt] = useState<number>(0);

  const enriched = useMemo(() => {
    return items
      .map((item) => {
        const proj = projectLadderInstrument(item);
        const daysLeft = daysUntil(proj.maturityDate);
        return { ...item, proj, daysLeft };
      })
      .sort((a, b) => a.proj.maturityDate.localeCompare(b.proj.maturityDate));
  }, [items]);

  const totals = useMemo(() => {
    return enriched.reduce(
      (acc, cur) => {
        if (cur.kind === 'FD') acc.fdPrincipal += cur.proj.invested;
        if (cur.kind === 'RD') acc.rdMonthly += cur.amount;
        if (cur.kind === 'SIP') acc.sipMonthly += cur.amount;
        acc.totalMaturity += cur.proj.postTdsMaturity;
        acc.totalTds += cur.proj.estimatedTds;
        if (cur.kind !== 'SIP' && cur.daysLeft >= 0 && cur.daysLeft <= 30) acc.maturing30d += 1;
        return acc;
      },
      { fdPrincipal: 0, rdMonthly: 0, sipMonthly: 0, totalMaturity: 0, totalTds: 0, maturing30d: 0 },
    );
  }, [enriched]);

  const ladderGap = useMemo(() => buildLadderGapView(items, undefined, 12), [items]);
  const gapMonthsCount = ladderGap.filter((b) => b.isGap).length;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.institution.trim() || form.amount <= 0) return;
    const nextItem: LadderInstrument = {
      id: generateId(),
      kind: form.kind,
      institution: form.institution.trim(),
      name: form.name.trim() || undefined,
      amount: form.amount,
      ratePercent: form.ratePercent,
      compounding: form.compounding,
      startDate: form.startDate,
      tenureMonths: form.tenureMonths,
      endDate: form.endDate || undefined,
      stepUpPercent: form.kind === 'SIP' ? form.stepUpPercent : 0,
      tdsApplicable: form.kind !== 'SIP' ? form.tdsApplicable : false,
      notes: form.notes.trim(),
    };
    setData([...items, nextItem]);
    setForm((f) => ({ ...f, institution: '', name: '', notes: '', endDate: '' }));
    toast.success(`Added ${nextItem.kind} rung at ${nextItem.institution}`);
  };

  const handleAddNavPoint = (itemId: string) => {
    if (!navDate || navValue <= 0) return;
    setData(
      items.map((it) => {
        if (it.id !== itemId) return it;
        const existing = it.navEntries ?? [];
        return {
          ...it,
          navEntries: [
            ...existing,
            { date: navDate, nav: navValue, investedAmount: navAmt > 0 ? navAmt : undefined },
          ].sort((a, b) => a.date.localeCompare(b.date)),
        };
      }),
    );
    toast.success('Added manual NAV entry for XIRR');
  };

  return (
    <ModuleShell
      moduleId="fd-sip-ladder"
      exportData={items}
      onImportData={(incoming) => {
        if (Array.isArray(incoming)) {
          void replace(incoming.map((r) => normalizeInstrument(r as Record<string, unknown>)));
        }
      }}
      getCsvRows={() =>
        enriched.map((it) => ({
          Kind: it.kind,
          Institution: it.institution,
          Name: it.name || '',
          Amount_INR: it.amount,
          Rate_Pct: it.ratePercent,
          Compounding: it.compounding,
          StartDate: it.startDate,
          TenureMonths: it.tenureMonths,
          MaturityDate: it.proj.maturityDate,
          StepUp_Pct: it.stepUpPercent ?? 0,
          TDS_Applicable: it.tdsApplicable ? 'Yes' : 'No',
          Est_Maturity_INR: it.proj.postTdsMaturity,
          XIRR_Pct: it.proj.xirrPct ?? '',
          Notes: it.notes || '',
        }))
      }
      onImportCsv={(rows) => {
        const imported = rows
          .filter((r) => r.Institution || r.institution)
          .map((r) =>
            normalizeInstrument({
              kind: r.Kind || r.kind || 'FD',
              institution: r.Institution || r.institution,
              name: r.Name || r.name,
              amount: Number(r.Amount_INR || r.amount || 0),
              ratePercent: Number(r.Rate_Pct || r.rate || 7),
              compounding: r.Compounding || r.compounding || 'quarterly',
              startDate: r.StartDate || r.startDate || new Date().toISOString().slice(0, 10),
              tenureMonths: Number(r.TenureMonths || r.tenureMonths || 12),
              stepUpPercent: Number(r.StepUp_Pct || 0),
              tdsApplicable: (r.TDS_Applicable || '').toLowerCase() === 'yes',
              notes: r.Notes || '',
            }),
          );
        if (imported.length > 0) void replace([...items, ...imported]);
      }}
      actions={
        items.length === 0 ? (
          <Button variant="outline" size="sm" onClick={() => void replace(SAMPLE_INSTRUMENTS)}>
            <Sparkles className="h-3.5 w-3.5" />
            <span>Load Sample</span>
          </Button>
        ) : undefined
      }
    >
      {/* Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Active FD Principal</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatINR(totals.fdPrincipal)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Monthly RD + SIP Outflow</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">
            {formatINR(totals.rdMonthly + totals.sipMonthly)}/mo
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            RD {formatINR(totals.rdMonthly)} · SIP {formatINR(totals.sipMonthly)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Projected Post-TDS Corpus</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatINR(totals.totalMaturity)}
          </div>
          {totals.totalTds > 0 && (
            <div className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">
              Est. Bank TDS: {formatINR(totals.totalTds)}
            </div>
          )}
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Maturity Reminders (30d / 7d)</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums flex items-center gap-2">
            <Bell className="h-4 w-4 text-primary" />
            <span>{totals.maturing30d} upcoming</span>
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            Synced with daily email outbox
          </div>
        </Card>
      </div>

      {/* 12-Month FD/RD Ladder-Gap View */}
      <Card className="p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-foreground">12-Month Maturity Ladder &amp; Gap View</h2>
            <p className="text-xs text-muted-foreground">
              Highlights months with zero FD/RD maturity so you can stagger renewals for steady liquidity.
            </p>
          </div>
          <StatusText tone={gapMonthsCount > 8 ? 'warn' : 'ok'}>
            {gapMonthsCount} gap {gapMonthsCount === 1 ? 'month' : 'months'} in next 12m
          </StatusText>
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
          {ladderGap.map((bucket) => (
            <div
              key={bucket.ym}
              className={`rounded-lg border p-2.5 text-xs ${
                bucket.isGap
                  ? 'border-dashed border-amber-500/40 bg-amber-500/5'
                  : 'border-emerald-500/40 bg-emerald-500/10'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground">{bucket.label}</span>
                {bucket.isGap && <AlertTriangle className="h-3 w-3 text-amber-600 dark:text-amber-400" />}
              </div>
              <div className="mt-1 font-mono font-bold tabular-nums text-foreground">
                {bucket.isGap ? 'Gap' : formatINR(bucket.maturityTotal)}
              </div>
              <div className="text-[10px] text-muted-foreground">
                {bucket.isGap ? 'No maturity' : `${bucket.count} maturing`}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Add FD / RD / SIP Form */}
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground mb-3">Add FD, RD, or SIP Rung</h2>
        <form onSubmit={handleAdd} className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
          <div>
            <Label htmlFor="lad-kind">Type</Label>
            <Select
              id="lad-kind"
              value={form.kind}
              onChange={(e) => setForm({ ...form, kind: e.target.value as InstrumentKind })}
            >
              <option value="FD">Fixed Deposit (FD)</option>
              <option value="RD">Recurring Deposit (RD)</option>
              <option value="SIP">Mutual Fund SIP</option>
            </Select>
          </div>
          <div className="col-span-1 sm:col-span-2">
            <Label htmlFor="lad-inst">Bank / Mutual Fund</Label>
            <Input
              id="lad-inst"
              value={form.institution}
              onChange={(e) => setForm({ ...form, institution: e.target.value })}
              placeholder="HDFC / SBI / Nifty 50 Direct"
              required
            />
          </div>
          <div>
            <Label htmlFor="lad-amt">{form.kind === 'FD' ? 'Principal (₹)' : 'Monthly (₹)'}</Label>
            <Input
              id="lad-amt"
              type="number"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: Number(e.target.value) || 0 })}
              required
            />
          </div>
          <div>
            <Label htmlFor="lad-rate">Rate / Exp. Return %</Label>
            <Input
              id="lad-rate"
              type="number"
              step="0.05"
              value={form.ratePercent}
              onChange={(e) => setForm({ ...form, ratePercent: Number(e.target.value) || 0 })}
              required
            />
          </div>
          <div>
            <Label htmlFor="lad-comp">Compounding</Label>
            <Select
              id="lad-comp"
              value={form.compounding}
              onChange={(e) => setForm({ ...form, compounding: e.target.value as CompoundingFreq })}
            >
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="half_yearly">Half-Yearly</option>
              <option value="yearly">Yearly</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="lad-start">Start Date</Label>
            <Input
              id="lad-start"
              type="date"
              value={form.startDate}
              onChange={(e) => setForm({ ...form, startDate: e.target.value })}
              required
            />
          </div>
          <div>
            <Label htmlFor="lad-tenure">Tenure (Months)</Label>
            <Input
              id="lad-tenure"
              type="number"
              min={1}
              value={form.tenureMonths}
              onChange={(e) => setForm({ ...form, tenureMonths: Number(e.target.value) || 12 })}
            />
          </div>
          <div>
            <Label htmlFor="lad-end">Or End Date (Optional)</Label>
            <Input
              id="lad-end"
              type="date"
              value={form.endDate}
              onChange={(e) => setForm({ ...form, endDate: e.target.value })}
            />
          </div>
          {form.kind === 'SIP' ? (
            <div>
              <Label htmlFor="lad-step">Annual Step-Up %</Label>
              <Input
                id="lad-step"
                type="number"
                min={0}
                max={100}
                value={form.stepUpPercent}
                onChange={(e) => setForm({ ...form, stepUpPercent: Number(e.target.value) || 0 })}
              />
            </div>
          ) : (
            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.tdsApplicable}
                  onChange={(e) => setForm({ ...form, tdsApplicable: e.target.checked })}
                  className="h-4 w-4 accent-primary"
                />
                <span>TDS Applicable (10% &gt;₹40k/yr)</span>
              </label>
            </div>
          )}
          <div>
            <Label htmlFor="lad-notes">Notes / Goal</Label>
            <Input
              id="lad-notes"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Emergency / Goal"
            />
          </div>
          <Button type="submit" className="w-full">
            <Plus className="h-4 w-4" />
            Add Rung
          </Button>
        </form>
      </Card>

      {/* Instruments Table + SIP Manual NAV XIRR */}
      {enriched.length === 0 ? (
        <EmptyState
          title="No FD, RD, or SIP rungs yet"
          description="Add your Fixed Deposits, Recurring Deposits, or SIPs above—or load a realistic Indian ladder sample."
          action={
            <Button onClick={() => void replace(SAMPLE_INSTRUMENTS)}>
              <Sparkles className="h-4 w-4" />
              Load Sample Ladder
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Instrument</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount / Rate</th>
                  <th className="px-4 py-2.5 text-left font-medium">Maturity / End</th>
                  <th className="px-4 py-2.5 text-right font-medium">Invested</th>
                  <th className="px-4 py-2.5 text-right font-medium">Post-TDS Value</th>
                  <th className="px-4 py-2.5 text-right font-medium">XIRR / Reminder</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {enriched.map((item) => {
                  const statusTone =
                    item.daysLeft <= 7 ? 'danger' : item.daysLeft <= 30 ? 'warn' : 'ok';
                  const isSipOpen = expandedSipId === item.id;
                  return (
                    <React.Fragment key={item.id}>
                      <tr className="hover:bg-muted/30">
                        <td className="px-4 py-3">
                          <div className="font-medium text-foreground">
                            <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-muted mr-1.5">
                              {item.kind}
                            </span>
                            {item.institution}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {[item.name, item.compounding, item.stepUpPercent ? `+${item.stepUpPercent}% step-up` : '', item.notes]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                          <div>
                            {formatINR(item.amount)}
                            {item.kind !== 'FD' ? '/mo' : ''}
                          </div>
                          <div className="text-muted-foreground">{item.ratePercent}% p.a.</div>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <div className="font-mono tabular-nums">{formatDate(item.proj.maturityDate)}</div>
                          <StatusText tone={statusTone}>
                            {item.daysLeft < 0
                              ? `Matured ${Math.abs(item.daysLeft)}d ago`
                              : item.daysLeft <= 7
                                ? `7d Alert · ${item.daysLeft}d left`
                                : item.daysLeft <= 30
                                  ? `30d Alert · ${item.daysLeft}d left`
                                  : `In ${item.daysLeft}d`}
                          </StatusText>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                          {formatINR(item.proj.invested)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                          <div className="font-semibold text-foreground">
                            {formatINR(item.proj.postTdsMaturity)}
                          </div>
                          {item.proj.estimatedTds > 0 && (
                            <div className="text-[11px] text-amber-700 dark:text-amber-400">
                              TDS -{formatINR(item.proj.estimatedTds)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right text-xs">
                          {item.kind === 'SIP' ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setExpandedSipId(isSipOpen ? null : item.id)}
                            >
                              <span className="font-mono">
                                {item.proj.xirrPct !== null ? `XIRR ${item.proj.xirrPct}%` : 'Enter NAVs'}
                              </span>
                              {isSipOpen ? (
                                <ChevronUp className="h-3 w-3" />
                              ) : (
                                <ChevronDown className="h-3 w-3" />
                              )}
                            </Button>
                          ) : (
                            <span className="text-muted-foreground">30d &amp; 7d alert</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setData(items.filter((x) => x.id !== item.id))}
                            aria-label={`Delete ${item.institution}`}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        </td>
                      </tr>
                      {isSipOpen && (
                        <tr className="bg-muted/20">
                          <td colSpan={7} className="px-4 py-3 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-foreground">
                                Manual NAV Log for True SIP XIRR ({item.institution})
                              </span>
                              <span className="font-mono text-emerald-700 dark:text-emerald-400 font-semibold">
                                {item.proj.xirrPct !== null
                                  ? `Computed XIRR: ${item.proj.xirrPct}% p.a.`
                                  : 'Add at least 2 dated NAV entries to compute XIRR'}
                              </span>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                              <div>
                                <Label>NAV Date</Label>
                                <Input type="date" value={navDate} onChange={(e) => setNavDate(e.target.value)} />
                              </div>
                              <div>
                                <Label>NAV (₹)</Label>
                                <Input
                                  type="number"
                                  step="0.01"
                                  value={navValue}
                                  onChange={(e) => setNavValue(Number(e.target.value) || 0)}
                                />
                              </div>
                              <div>
                                <Label>Installment ₹ (0 for valuation date)</Label>
                                <Input
                                  type="number"
                                  value={navAmt}
                                  onChange={(e) => setNavAmt(Number(e.target.value) || 0)}
                                />
                              </div>
                              <Button size="sm" onClick={() => handleAddNavPoint(item.id)}>
                                <Plus className="h-3.5 w-3.5" />
                                Add NAV Point
                              </Button>
                            </div>
                            {item.navEntries && item.navEntries.length > 0 && (
                              <div className="flex flex-wrap gap-2">
                                {item.navEntries.map((pt, idx) => (
                                  <span
                                    key={`${pt.date}-${idx}`}
                                    className="inline-flex items-center gap-1.5 rounded border border-border bg-card px-2 py-1 text-[11px] font-mono"
                                  >
                                    {pt.date}: ₹{pt.nav}
                                    {pt.investedAmount ? ` (+${formatINR(pt.investedAmount)})` : ' (val)'}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </ModuleShell>
  );
};
