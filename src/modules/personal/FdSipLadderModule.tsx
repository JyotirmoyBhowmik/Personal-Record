import React, { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Input, Label, Select, StatusText } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { daysUntil, formatDate, formatINR, generateId } from '../../lib/utils';

export interface LadderRung {
  id: string;
  kind: 'FD' | 'SIP';
  institution: string;
  amount: number; // Principal for FD, Monthly amount for SIP
  ratePct: number; // Annual rate %
  startDate: string;
  tenureMonths: number;
  notes: string;
}

function calcMaturity(rung: LadderRung) {
  const start = new Date(rung.startDate || new Date().toISOString().slice(0, 10));
  const mat = new Date(start);
  mat.setMonth(mat.getMonth() + rung.tenureMonths);
  const maturityDate = mat.toISOString().slice(0, 10);

  if (rung.kind === 'FD') {
    // Indian Bank FD standard: quarterly compounding
    const years = rung.tenureMonths / 12;
    const maturityValue = rung.amount * Math.pow(1 + rung.ratePct / 100 / 4, 4 * years);
    return {
      maturityDate,
      invested: rung.amount,
      maturityValue: Math.round(maturityValue),
      gain: Math.round(maturityValue - rung.amount),
    };
  }
  // Monthly SIP future value: P * [((1 + r)^n - 1) / r] * (1 + r)
  const r = rung.ratePct / 100 / 12;
  const n = Math.max(1, rung.tenureMonths);
  const invested = rung.amount * n;
  const maturityValue = r > 0 ? rung.amount * ((Math.pow(1 + r, n) - 1) / r) * (1 + r) : invested;
  return {
    maturityDate,
    invested: Math.round(invested),
    maturityValue: Math.round(maturityValue),
    gain: Math.round(maturityValue - invested),
  };
}

const DEFAULT_RUNGS: LadderRung[] = [
  {
    id: 'fd-1',
    kind: 'FD',
    institution: 'HDFC Bank FD — Rung 1',
    amount: 300_000,
    ratePct: 7.4,
    startDate: '2026-01-15',
    tenureMonths: 12,
    notes: 'Emergency liquidity rung — auto-renew interest only',
  },
  {
    id: 'fd-2',
    kind: 'FD',
    institution: 'SBI Special FD — Rung 2',
    amount: 500_000,
    ratePct: 7.25,
    startDate: '2026-04-01',
    tenureMonths: 18,
    notes: 'Medium-term buffer',
  },
  {
    id: 'sip-1',
    kind: 'SIP',
    institution: 'Nifty 50 Index Direct SIP',
    amount: 25_000,
    ratePct: 12.0,
    startDate: '2026-01-05',
    tenureMonths: 60,
    notes: 'Core equity compounding',
  },
];

export const FdSipLadderModule: React.FC = () => {
  const { data: rungs, setData, replace } = useModuleState<LadderRung[]>('fd-sip-ladder', DEFAULT_RUNGS);
  const [form, setForm] = useState<Omit<LadderRung, 'id'>>({
    kind: 'FD',
    institution: '',
    amount: 100_000,
    ratePct: 7.25,
    startDate: new Date().toISOString().slice(0, 10),
    tenureMonths: 12,
    notes: '',
  });

  const enriched = useMemo(
    () =>
      rungs
        .map((r) => ({ ...r, ...calcMaturity(r) }))
        .sort((a, b) => a.maturityDate.localeCompare(b.maturityDate)),
    [rungs],
  );

  const totals = useMemo(() => {
    const invested = enriched.reduce((s, r) => s + r.invested, 0);
    const maturity = enriched.reduce((s, r) => s + r.maturityValue, 0);
    const upcoming30 = enriched.filter((r) => {
      const d = daysUntil(r.maturityDate);
      return d >= 0 && d <= 45;
    }).length;
    return { invested, maturity, gain: maturity - invested, upcoming30 };
  }, [enriched]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.institution.trim() || form.amount <= 0) return;
    setData((prev) => [...prev, { ...form, id: generateId() }]);
    setForm((f) => ({ ...f, institution: '', notes: '' }));
  };

  return (
    <ModuleShell
      moduleId="fd-sip-ladder"
      exportData={rungs}
      onImportData={(inc) => {
        if (Array.isArray(inc)) void replace(inc as LadderRung[]);
      }}
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Total Planned Principal</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatINR(totals.invested)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Projected Maturity Corpus</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatINR(totals.maturity)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Estimated Interest / Gain</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            +{formatINR(totals.gain)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Maturing Within 45 Days</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{totals.upcoming30}</div>
        </Card>
      </div>

      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground mb-4">Add FD or SIP Ladder Rung</h2>
        <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div>
            <Label htmlFor="ladder-kind">Instrument</Label>
            <Select
              id="ladder-kind"
              value={form.kind}
              onChange={(e) => setForm({ ...form, kind: e.target.value as 'FD' | 'SIP' })}
            >
              <option value="FD">Fixed Deposit (Quarterly)</option>
              <option value="SIP">Monthly SIP</option>
            </Select>
          </div>
          <div className="lg:col-span-2">
            <Label htmlFor="ladder-inst">Bank / Mutual Fund Name</Label>
            <Input
              id="ladder-inst"
              value={form.institution}
              onChange={(e) => setForm({ ...form, institution: e.target.value })}
              placeholder="e.g. ICICI Bank FD or Parag Parikh Flexi Cap"
              required
            />
          </div>
          <div>
            <Label htmlFor="ladder-amt">{form.kind === 'FD' ? 'Principal (₹)' : 'Monthly SIP (₹)'}</Label>
            <Input
              id="ladder-amt"
              type="number"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: Number(e.target.value) || 0 })}
              required
            />
          </div>
          <div>
            <Label htmlFor="ladder-rate">Expected Rate (% p.a.)</Label>
            <Input
              id="ladder-rate"
              type="number"
              step="0.05"
              value={form.ratePct}
              onChange={(e) => setForm({ ...form, ratePct: Number(e.target.value) || 0 })}
              required
            />
          </div>
          <div>
            <Label htmlFor="ladder-tenure">Tenure (Months)</Label>
            <Input
              id="ladder-tenure"
              type="number"
              min={1}
              value={form.tenureMonths}
              onChange={(e) => setForm({ ...form, tenureMonths: Math.max(1, Number(e.target.value) || 1) })}
              required
            />
          </div>
          <div>
            <Label htmlFor="ladder-start">Start Date</Label>
            <Input
              id="ladder-start"
              type="date"
              value={form.startDate}
              onChange={(e) => setForm({ ...form, startDate: e.target.value })}
              required
            />
          </div>
          <div className="lg:col-span-4">
            <Label htmlFor="ladder-notes">Renewal / Goal Notes</Label>
            <Input
              id="ladder-notes"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Auto-renew / Tax saver / House downpayment"
            />
          </div>
          <div>
            <Button type="submit" className="w-full">
              <Plus className="h-4 w-4" />
              Add Rung
            </Button>
          </div>
        </form>
      </Card>

      {enriched.length === 0 ? (
        <EmptyState
          title="No ladder rungs scheduled"
          description="Add your Fixed Deposits and SIP plans above to build a chronological maturity timeline."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold text-foreground">Maturity Timeline</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Instrument</th>
                  <th className="px-4 py-2.5 text-left font-medium">Maturity Date</th>
                  <th className="px-4 py-2.5 text-right font-medium">Rate</th>
                  <th className="px-4 py-2.5 text-right font-medium">Invested</th>
                  <th className="px-4 py-2.5 text-right font-medium">Projected Value</th>
                  <th className="px-4 py-2.5 text-left font-medium">Reminder</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {enriched.map((r) => {
                  const d = daysUntil(r.maturityDate);
                  const tone = d < 0 ? 'danger' : d <= 45 ? 'warn' : 'ok';
                  const label = d < 0 ? `Matured ${Math.abs(d)}d ago` : d === 0 ? 'Matures Today' : `In ${d} days`;
                  return (
                    <tr key={r.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{r.institution}</div>
                        <div className="text-xs text-muted-foreground">
                          {r.kind} · {r.tenureMonths} mo {r.notes ? `· ${r.notes}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums whitespace-nowrap">
                        {formatDate(r.maturityDate)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        {r.ratePct.toFixed(2)}%
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        {formatINR(r.invested)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">
                        {formatINR(r.maturityValue)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusText tone={tone}>{label}</StatusText>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setData((prev) => prev.filter((x) => x.id !== r.id))}
                          aria-label={`Remove ${r.institution}`}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </td>
                    </tr>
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
