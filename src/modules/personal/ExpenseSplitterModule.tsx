import React, { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Input, Label, Select } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { formatCurrency, formatINR, generateId } from '../../lib/utils';

interface SplitExpense {
  id: string;
  description: string;
  paidBy: string;
  amount: number;
  currency: 'INR' | 'USD' | 'EUR' | 'GBP' | 'SGD';
  fxToInr: number;
  participants: string[];
  date: string;
}

interface SplitterState {
  groupName: string;
  members: string[];
  expenses: SplitExpense[];
}

const FX_DEFAULTS: Record<SplitExpense['currency'], number> = {
  INR: 1,
  USD: 84.5,
  EUR: 91.0,
  GBP: 107.0,
  SGD: 63.0,
};

const DEFAULT_STATE: SplitterState = {
  groupName: 'Coorg Weekend Trip',
  members: ['Jyotirmoy', 'Ananya', 'Rohan'],
  expenses: [
    { id: 'e1', description: 'Homestay Villa (2 nights)', paidBy: 'Jyotirmoy', amount: 18_000, currency: 'INR', fxToInr: 1, participants: ['Jyotirmoy', 'Ananya', 'Rohan'], date: '2026-12-05' },
    { id: 'e2', description: 'Fuel & FASTag Tolls', paidBy: 'Rohan', amount: 4_800, currency: 'INR', fxToInr: 1, participants: ['Jyotirmoy', 'Ananya', 'Rohan'], date: '2026-12-06' },
    { id: 'e3', description: 'Coffee Estate Lunch', paidBy: 'Ananya', amount: 3_600, currency: 'INR', fxToInr: 1, participants: ['Jyotirmoy', 'Ananya', 'Rohan'], date: '2026-12-06' },
  ],
};

function computeSettlements(members: string[], expenses: SplitExpense[]) {
  const balances: Record<string, number> = {};
  for (const m of members) balances[m] = 0;

  for (const e of expenses) {
    const inr = e.amount * e.fxToInr;
    if (!balances[e.paidBy]) balances[e.paidBy] = 0;
    balances[e.paidBy] += inr;
    const share = e.participants.length > 0 ? inr / e.participants.length : 0;
    for (const p of e.participants) {
      if (!balances[p]) balances[p] = 0;
      balances[p] -= share;
    }
  }

  const debtors = Object.entries(balances)
    .filter(([, v]) => v < -1)
    .map(([name, v]) => ({ name, amt: -v }))
    .sort((a, b) => b.amt - a.amt);
  const creditors = Object.entries(balances)
    .filter(([, v]) => v > 1)
    .map(([name, v]) => ({ name, amt: v }))
    .sort((a, b) => b.amt - a.amt);

  const transfers: { from: string; to: string; amountInr: number }[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Math.min(debtors[i].amt, creditors[j].amt);
    transfers.push({ from: debtors[i].name, to: creditors[j].name, amountInr: Math.round(pay) });
    debtors[i].amt -= pay;
    creditors[j].amt -= pay;
    if (debtors[i].amt < 1) i++;
    if (creditors[j].amt < 1) j++;
  }

  return { balances, transfers };
}

export const ExpenseSplitterModule: React.FC = () => {
  const { data, setData, replace } = useModuleState<SplitterState>('expense-splitter', DEFAULT_STATE);
  const [newMember, setNewMember] = useState('');
  const [desc, setDesc] = useState('');
  const [paidBy, setPaidBy] = useState(data.members[0] || '');
  const [amount, setAmount] = useState<number>(1_200);
  const [currency, setCurrency] = useState<SplitExpense['currency']>('INR');
  const [fx, setFx] = useState<number>(1);
  const [selectedMembers, setSelectedMembers] = useState<string[]>(data.members);

  const { balances, transfers } = useMemo(
    () => computeSettlements(data.members, data.expenses),
    [data.members, data.expenses],
  );

  const totalSpendInr = useMemo(
    () => data.expenses.reduce((s, e) => s + e.amount * e.fxToInr, 0),
    [data.expenses],
  );

  const handleAddMember = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newMember.trim();
    if (!trimmed || data.members.includes(trimmed)) return;
    setData((prev) => ({ ...prev, members: [...prev.members, trimmed] }));
    setSelectedMembers((prev) => [...prev, trimmed]);
    if (!paidBy) setPaidBy(trimmed);
    setNewMember('');
  };

  const handleAddExpense = (e: React.FormEvent) => {
    e.preventDefault();
    const activeParticipants = selectedMembers.filter((m) => data.members.includes(m));
    if (!desc.trim() || amount <= 0 || !paidBy || activeParticipants.length === 0) return;
    setData((prev) => ({
      ...prev,
      expenses: [
        {
          id: generateId(),
          description: desc.trim(),
          paidBy,
          amount,
          currency,
          fxToInr: currency === 'INR' ? 1 : fx || FX_DEFAULTS[currency],
          participants: activeParticipants,
          date: new Date().toISOString().slice(0, 10),
        },
        ...prev.expenses,
      ],
    }));
    setDesc('');
  };

  return (
    <ModuleShell
      moduleId="expense-splitter"
      exportData={data}
      onImportData={(inc) => {
        if (inc && typeof inc === 'object' && 'expenses' in inc) void replace(inc as SplitterState);
      }}
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Group & Add Expense */}
        <div className="lg:col-span-7 space-y-6">
          <Card className="p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div className="flex-1">
                <Label htmlFor="split-group">Trip / Household Group Name</Label>
                <Input
                  id="split-group"
                  value={data.groupName}
                  onChange={(e) => setData((p) => ({ ...p, groupName: e.target.value }))}
                />
              </div>
              <form onSubmit={handleAddMember} className="flex items-end gap-2">
                <div>
                  <Label htmlFor="split-member">Add Member</Label>
                  <Input
                    id="split-member"
                    value={newMember}
                    onChange={(e) => setNewMember(e.target.value)}
                    placeholder="Name"
                    className="w-36"
                  />
                </div>
                <Button type="submit" variant="outline" size="default">
                  Add
                </Button>
              </form>
            </div>
            <div className="text-xs text-muted-foreground">
              Members: <span className="text-foreground font-medium">{data.members.join(' · ')}</span>
            </div>
          </Card>

          <Card className="p-5 space-y-4">
            <h2 className="text-sm font-semibold text-foreground">Log Expense</h2>
            <form onSubmit={handleAddExpense} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <div className="sm:col-span-2">
                <Label htmlFor="exp-desc">Description</Label>
                <Input id="exp-desc" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Dinner, cab, groceries" required />
              </div>
              <div>
                <Label htmlFor="exp-paid">Paid By</Label>
                <Select id="exp-paid" value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
                  {data.members.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="exp-amt">Amount</Label>
                <Input id="exp-amt" type="number" step="0.01" value={amount} onChange={(e) => setAmount(Number(e.target.value) || 0)} required />
              </div>
              <div>
                <Label htmlFor="exp-cur">Currency</Label>
                <Select
                  id="exp-cur"
                  value={currency}
                  onChange={(e) => {
                    const c = e.target.value as SplitExpense['currency'];
                    setCurrency(c);
                    setFx(FX_DEFAULTS[c]);
                  }}
                >
                  {Object.keys(FX_DEFAULTS).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
              {currency !== 'INR' && (
                <div>
                  <Label htmlFor="exp-fx">1 {currency} = ₹</Label>
                  <Input id="exp-fx" type="number" step="0.1" value={fx} onChange={(e) => setFx(Number(e.target.value) || 1)} />
                </div>
              )}
              <div className="sm:col-span-2 lg:col-span-4 space-y-1.5">
                <Label>Split Equally Between</Label>
                <div className="flex flex-wrap gap-3">
                  {data.members.map((m) => (
                    <label key={m} className="inline-flex items-center gap-1.5 text-xs text-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedMembers.includes(m)}
                        onChange={(e) =>
                          setSelectedMembers((prev) =>
                            e.target.checked ? [...prev, m] : prev.filter((x) => x !== m),
                          )
                        }
                        className="accent-primary"
                      />
                      {m}
                    </label>
                  ))}
                </div>
              </div>
              <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
                <Button type="submit" size="sm">
                  <Plus className="h-4 w-4" />
                  Add Expense
                </Button>
              </div>
            </form>
          </Card>
        </div>

        {/* Right: Settlement Plan */}
        <div className="lg:col-span-5 space-y-4">
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">Minimal Settlement Plan (INR)</h2>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                Total {formatINR(totalSpendInr)}
              </span>
            </div>
            {transfers.length === 0 ? (
              <p className="text-xs text-emerald-700 dark:text-emerald-400">Everyone is settled up.</p>
            ) : (
              <div className="divide-y divide-border">
                {transfers.map((t, idx) => (
                  <div key={idx} className="py-2.5 flex items-center justify-between text-sm">
                    <span>
                      <strong className="text-foreground">{t.from}</strong> pays{' '}
                      <strong className="text-foreground">{t.to}</strong>
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-primary">
                      {formatINR(t.amountInr)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-2">
            <h3 className="text-xs font-semibold text-muted-foreground">Net Balances</h3>
            {Object.entries(balances).map(([name, val]) => (
              <div key={name} className="flex items-center justify-between text-xs py-1">
                <span className="text-foreground">{name}</span>
                <span
                  className={`font-mono tabular-nums font-medium ${
                    val >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {val >= 0 ? '+' : ''}
                  {formatINR(val)}
                </span>
              </div>
            ))}
          </Card>
        </div>
      </div>

      {data.expenses.length === 0 ? (
        <EmptyState title="No expenses logged yet" description="Log your first group expense above to compute minimal INR settlements." />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Description</th>
                  <th className="px-4 py-2.5 text-left font-medium">Paid By</th>
                  <th className="px-4 py-2.5 text-left font-medium">Split With</th>
                  <th className="px-4 py-2.5 text-right font-medium">Original</th>
                  <th className="px-4 py-2.5 text-right font-medium">INR Equiv.</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.expenses.map((e) => (
                  <tr key={e.id} className="hover:bg-muted/30">
                    <td className="px-4 py-2.5 font-medium text-foreground">{e.description}</td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">{e.paidBy}</td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">{e.participants.join(', ')}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums">
                      {formatCurrency(e.amount, e.currency, 0)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold tabular-nums">
                      {formatINR(e.amount * e.fxToInr)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setData((p) => ({ ...p, expenses: p.expenses.filter((x) => x.id !== e.id) }))
                        }
                        aria-label={`Remove ${e.description}`}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </ModuleShell>
  );
};
