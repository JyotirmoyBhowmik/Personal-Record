import React, { useMemo, useState } from 'react';
import { CheckCircle2, Copy, ExternalLink, Plus, Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  Select,
} from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import {
  computeGroupSettlementsDecimal,
  type ExpenseCurrency,
  type SplitExpenseItem,
  type SplitMode,
} from '../../lib/engines/moneyCalculators';
import { formatCurrency, formatINR, generateId } from '../../lib/utils';

interface ExpenseGroupRecord {
  id: string;
  name: string;
  members: string[];
  upiByMember: Record<string, string>;
  expenses: SplitExpenseItem[];
}

interface SplitterMultiState {
  activeGroupId: string;
  groups: ExpenseGroupRecord[];
}

const FX_DEFAULTS: Record<ExpenseCurrency, number> = {
  INR: 1,
  USD: 84.5,
  EUR: 91.0,
  GBP: 107.0,
  SGD: 63.0,
  AED: 23.0,
};

const SAMPLE_MULTI_STATE: SplitterMultiState = {
  activeGroupId: 'grp-coorg',
  groups: [
    {
      id: 'grp-coorg',
      name: 'Coorg Weekend Trip',
      members: ['Jyotirmoy', 'Ananya', 'Rohan'],
      upiByMember: {
        Jyotirmoy: 'jyotirmoy@okhdfcbank',
        Ananya: 'ananya@okicici',
        Rohan: 'rohan@oksbi',
      },
      expenses: [
        {
          id: 'e1',
          description: 'Homestay Villa (2 nights)',
          paidBy: 'Jyotirmoy',
          amount: 18_000,
          currency: 'INR',
          fxToInr: 1,
          splitMode: 'equal',
          participants: ['Jyotirmoy', 'Ananya', 'Rohan'],
          date: '2026-12-05',
        },
        {
          id: 'e2',
          description: 'Fuel & FASTag Tolls',
          paidBy: 'Rohan',
          amount: 4_800,
          currency: 'INR',
          fxToInr: 1,
          splitMode: 'equal',
          participants: ['Jyotirmoy', 'Ananya', 'Rohan'],
          date: '2026-12-06',
        },
        {
          id: 'e3',
          description: 'Coffee Estate Lunch',
          paidBy: 'Ananya',
          amount: 3_600,
          currency: 'INR',
          fxToInr: 1,
          splitMode: 'shares',
          participants: ['Jyotirmoy', 'Ananya', 'Rohan'],
          allocations: { Jyotirmoy: 2, Ananya: 1, Rohan: 1 },
          date: '2026-12-06',
        },
      ],
    },
  ],
};

function normalizeState(raw: unknown): SplitterMultiState {
  if (!raw || typeof raw !== 'object') return SAMPLE_MULTI_STATE;
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.groups) && obj.groups.length > 0) {
    const groups = obj.groups as ExpenseGroupRecord[];
    return {
      activeGroupId:
        typeof obj.activeGroupId === 'string' && groups.some((g) => g.id === obj.activeGroupId)
          ? obj.activeGroupId
          : groups[0].id,
      groups: groups.map((g) => ({
        ...g,
        upiByMember: g.upiByMember || {},
        expenses: (g.expenses || []).map((e) => ({
          ...e,
          splitMode: e.splitMode || 'equal',
        })),
      })),
    };
  }
  // Migrate legacy single-group state
  if (Array.isArray(obj.members) && Array.isArray(obj.expenses)) {
    const grp: ExpenseGroupRecord = {
      id: 'grp-default',
      name: String(obj.groupName || 'Shared Group'),
      members: obj.members as string[],
      upiByMember: {},
      expenses: (obj.expenses as SplitExpenseItem[]).map((e) => ({
        ...e,
        splitMode: e.splitMode || 'equal',
      })),
    };
    return { activeGroupId: grp.id, groups: [grp] };
  }
  return SAMPLE_MULTI_STATE;
}

export const ExpenseSplitterModule: React.FC = () => {
  const { data: rawData, setData, replace } = useModuleState<SplitterMultiState>(
    'expense-splitter',
    SAMPLE_MULTI_STATE,
  );
  const state = useMemo(() => normalizeState(rawData), [rawData]);
  const activeGroup = useMemo(
    () => state.groups.find((g) => g.id === state.activeGroupId) ?? state.groups[0],
    [state],
  );

  const [newGroupName, setNewGroupName] = useState('');
  const [newMember, setNewMember] = useState('');
  const [newMemberUpi, setNewMemberUpi] = useState('');

  const [desc, setDesc] = useState('');
  const [paidBy, setPaidBy] = useState(activeGroup?.members[0] || '');
  const [amount, setAmount] = useState<number>(1_200);
  const [currency, setCurrency] = useState<ExpenseCurrency>('INR');
  const [fx, setFx] = useState<number>(1);
  const [splitMode, setSplitMode] = useState<Exclude<SplitMode, 'settlement'>>('equal');
  const [selectedMembers, setSelectedMembers] = useState<string[]>(activeGroup?.members || []);
  const [allocations, setAllocations] = useState<Record<string, number>>({});

  const updateActiveGroup = (updater: (g: ExpenseGroupRecord) => ExpenseGroupRecord) => {
    setData({
      ...state,
      groups: state.groups.map((g) => (g.id === activeGroup.id ? updater(g) : g)),
    });
  };

  const { balances, transfers, totalSpendInr, shareableSummary } = useMemo(
    () =>
      computeGroupSettlementsDecimal(
        activeGroup.members,
        activeGroup.expenses,
        activeGroup.upiByMember,
        activeGroup.name,
      ),
    [activeGroup],
  );

  const handleCreateGroup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    const grp: ExpenseGroupRecord = {
      id: generateId(),
      name: newGroupName.trim(),
      members: ['You'],
      upiByMember: {},
      expenses: [],
    };
    setData({ activeGroupId: grp.id, groups: [...state.groups, grp] });
    setPaidBy('You');
    setSelectedMembers(['You']);
    setNewGroupName('');
    toast.success(`Created group "${grp.name}"`);
  };

  const handleAddMember = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newMember.trim();
    if (!trimmed || activeGroup.members.includes(trimmed)) return;
    updateActiveGroup((g) => ({
      ...g,
      members: [...g.members, trimmed],
      upiByMember: newMemberUpi.trim()
        ? { ...g.upiByMember, [trimmed]: newMemberUpi.trim() }
        : g.upiByMember,
    }));
    setSelectedMembers((prev) => [...prev, trimmed]);
    if (!paidBy) setPaidBy(trimmed);
    setNewMember('');
    setNewMemberUpi('');
  };

  const handleAddExpense = (e: React.FormEvent) => {
    e.preventDefault();
    const activeParticipants = selectedMembers.filter((m) => activeGroup.members.includes(m));
    const payer = activeGroup.members.includes(paidBy) ? paidBy : activeGroup.members[0];
    if (!desc.trim() || amount <= 0 || !payer || activeParticipants.length === 0) return;

    if (splitMode === 'percent') {
      const sumPct = activeParticipants.reduce((s, p) => s + (Number(allocations[p]) || 0), 0);
      if (Math.abs(sumPct - 100) > 0.1) {
        toast.error(`Percentage split must sum to 100% (currently ${sumPct.toFixed(1)}%).`);
        return;
      }
    }
    if (splitMode === 'exact') {
      const sumExact = activeParticipants.reduce((s, p) => s + (Number(allocations[p]) || 0), 0);
      if (Math.abs(sumExact - amount) > 0.5) {
        toast.error(`Exact split must sum to ${amount} (currently ${sumExact.toFixed(2)}).`);
        return;
      }
    }

    const cleanAlloc: Record<string, number> = {};
    if (splitMode !== 'equal') {
      for (const p of activeParticipants) {
        cleanAlloc[p] = Number(allocations[p]) || (splitMode === 'shares' ? 1 : 0);
      }
    }

    updateActiveGroup((g) => ({
      ...g,
      expenses: [
        {
          id: generateId(),
          description: desc.trim(),
          paidBy: payer,
          amount,
          currency,
          fxToInr: currency === 'INR' ? 1 : fx || FX_DEFAULTS[currency],
          splitMode,
          participants: activeParticipants,
          allocations: splitMode === 'equal' ? undefined : cleanAlloc,
          date: new Date().toISOString().slice(0, 10),
        },
        ...g.expenses,
      ],
    }));
    setDesc('');
    toast.success('Expense logged');
  };

  const handleRecordSettlement = (from: string, to: string, amountInr: number) => {
    updateActiveGroup((g) => ({
      ...g,
      expenses: [
        {
          id: generateId(),
          description: `Settlement: ${from} → ${to}`,
          paidBy: from,
          amount: amountInr,
          currency: 'INR',
          fxToInr: 1,
          splitMode: 'settlement',
          participants: [to],
          date: new Date().toISOString().slice(0, 10),
        },
        ...g.expenses,
      ],
    }));
    toast.success(`Recorded settlement of ${formatINR(amountInr)} from ${from} to ${to}`);
  };

  const copyText = (text: string, label: string) => {
    void navigator.clipboard.writeText(text).then(() => toast.success(`Copied ${label}`));
  };

  return (
    <ModuleShell
      moduleId="expense-splitter"
      exportData={state}
      onImportData={(inc) => {
        if (inc && typeof inc === 'object') void replace(normalizeState(inc));
      }}
      getCsvRows={() =>
        activeGroup.expenses.map((e) => ({
          Group: activeGroup.name,
          Date: e.date,
          Description: e.description,
          PaidBy: e.paidBy,
          SplitMode: e.splitMode,
          Participants: e.participants.join('; '),
          Amount: e.amount,
          Currency: e.currency,
          FX_To_INR: e.fxToInr,
          INR_Amount: Math.round(e.amount * e.fxToInr),
        }))
      }
      onImportCsv={(rows) => {
        const imported: SplitExpenseItem[] = rows
          .filter((r) => r.Description || r.description)
          .map((r) => ({
            id: generateId(),
            description: r.Description || r.description,
            paidBy: r.PaidBy || activeGroup.members[0] || 'You',
            amount: Number(r.Amount || 0),
            currency: ((r.Currency || 'INR') in FX_DEFAULTS ? r.Currency : 'INR') as ExpenseCurrency,
            fxToInr: Number(r.FX_To_INR || 1) || 1,
            splitMode: (r.SplitMode || 'equal') as SplitMode,
            participants: (r.Participants || activeGroup.members.join(';'))
              .split(/[;,]/)
              .map((s) => s.trim())
              .filter(Boolean),
            date: r.Date || new Date().toISOString().slice(0, 10),
          }));
        if (imported.length > 0) {
          updateActiveGroup((g) => ({ ...g, expenses: [...imported, ...g.expenses] }));
        }
      }}
      actions={
        <Button
          variant="outline"
          size="sm"
          onClick={() => copyText(shareableSummary, 'shareable summary')}
        >
          <Copy className="h-3.5 w-3.5" />
          <span>Share Summary</span>
        </Button>
      }
    >
      {/* Group Selector Bar */}
      <Card className="p-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {state.groups.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => {
                setData({ ...state, activeGroupId: g.id });
                setPaidBy(g.members[0] || '');
                setSelectedMembers(g.members);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                g.id === activeGroup.id
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:text-foreground'
              }`}
            >
              {g.name} ({g.members.length})
            </button>
          ))}
        </div>
        <form onSubmit={handleCreateGroup} className="flex items-center gap-2">
          <Input
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder="New group name..."
            className="w-40 h-8 text-xs"
          />
          <Button type="submit" variant="outline" size="sm">
            <Plus className="h-3.5 w-3.5" />
            Group
          </Button>
        </form>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Members & Log Expense */}
        <div className="lg:col-span-7 space-y-5">
          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-semibold text-foreground">
              Members &amp; UPI IDs — {activeGroup.name}
            </h2>
            <form onSubmit={handleAddMember} className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
              <div>
                <Label htmlFor="sp-m-name">Member Name</Label>
                <Input
                  id="sp-m-name"
                  value={newMember}
                  onChange={(e) => setNewMember(e.target.value)}
                  placeholder="e.g. Priya"
                />
              </div>
              <div>
                <Label htmlFor="sp-m-upi">UPI ID (Optional)</Label>
                <Input
                  id="sp-m-upi"
                  value={newMemberUpi}
                  onChange={(e) => setNewMemberUpi(e.target.value)}
                  placeholder="name@okhdfcbank"
                />
              </div>
              <Button type="submit" variant="outline">
                <Plus className="h-4 w-4" />
                Add Member
              </Button>
            </form>
            <div className="flex flex-wrap gap-2 pt-1">
              {activeGroup.members.map((m) => (
                <span
                  key={m}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-1 text-xs"
                >
                  <span className="font-medium text-foreground">{m}</span>
                  {activeGroup.upiByMember[m] && (
                    <span className="font-mono text-[11px] text-muted-foreground">
                      ({activeGroup.upiByMember[m]})
                    </span>
                  )}
                </span>
              ))}
            </div>
          </Card>

          <Card className="p-5 space-y-4">
            <h2 className="text-sm font-semibold text-foreground">Log Shared Expense</h2>
            <form onSubmit={handleAddExpense} className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
              <div className="col-span-2">
                <Label htmlFor="exp-desc">Description</Label>
                <Input
                  id="exp-desc"
                  value={desc}
                  onChange={(e) => setDesc(e.target.value)}
                  placeholder="Dinner, cab, groceries"
                  required
                />
              </div>
              <div>
                <Label htmlFor="exp-paid">Paid By</Label>
                <Select
                  id="exp-paid"
                  value={activeGroup.members.includes(paidBy) ? paidBy : activeGroup.members[0] || ''}
                  onChange={(e) => setPaidBy(e.target.value)}
                >
                  {activeGroup.members.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="exp-amt">Amount</Label>
                <Input
                  id="exp-amt"
                  type="number"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value) || 0)}
                  required
                />
              </div>
              <div>
                <Label htmlFor="exp-cur">Currency</Label>
                <Select
                  id="exp-cur"
                  value={currency}
                  onChange={(e) => {
                    const c = e.target.value as ExpenseCurrency;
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
                  <Input
                    id="exp-fx"
                    type="number"
                    step="0.1"
                    value={fx}
                    onChange={(e) => setFx(Number(e.target.value) || 1)}
                  />
                </div>
              )}
              <div className={currency === 'INR' ? 'col-span-3' : 'col-span-2'}>
                <Label htmlFor="exp-mode">Split Method</Label>
                <Select
                  id="exp-mode"
                  value={splitMode}
                  onChange={(e) =>
                    setSplitMode(e.target.value as Exclude<SplitMode, 'settlement'>)
                  }
                >
                  <option value="equal">Equal Split</option>
                  <option value="exact">Exact Amounts</option>
                  <option value="percent">Percentages (must total 100%)</option>
                  <option value="shares">Weighted Shares (e.g. 2:1:1)</option>
                </Select>
              </div>

              <div className="col-span-2 sm:col-span-4 space-y-2">
                <Label>Participants {splitMode !== 'equal' ? `(${splitMode})` : ''}</Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {activeGroup.members.map((m) => {
                    const checked = selectedMembers.includes(m);
                    return (
                      <div
                        key={m}
                        className="flex items-center justify-between gap-2 rounded border border-border px-2.5 py-1.5 text-xs"
                      >
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setSelectedMembers((prev) =>
                                e.target.checked ? [...prev, m] : prev.filter((x) => x !== m),
                              )
                            }
                            className="accent-primary"
                          />
                          <span>{m}</span>
                        </label>
                        {checked && splitMode !== 'equal' && (
                          <input
                            type="number"
                            step="0.01"
                            value={allocations[m] ?? (splitMode === 'shares' ? 1 : '')}
                            onChange={(e) =>
                              setAllocations((prev) => ({
                                ...prev,
                                [m]: Number(e.target.value) || 0,
                              }))
                            }
                            placeholder={
                              splitMode === 'percent' ? '%' : splitMode === 'shares' ? 'shares' : currency
                            }
                            className="w-20 rounded border border-input bg-card px-1.5 py-0.5 text-right font-mono text-xs"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="col-span-2 sm:col-span-4 flex justify-end">
                <Button type="submit" size="sm">
                  <Plus className="h-4 w-4" />
                  Add Expense
                </Button>
              </div>
            </form>
          </Card>
        </div>

        {/* Right: Minimal Settlements, UPI Links, Balances */}
        <div className="lg:col-span-5 space-y-4">
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">Minimal Settlements (INR)</h2>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                Spend {formatINR(totalSpendInr)}
              </span>
            </div>
            {transfers.length === 0 ? (
              <p className="text-xs text-emerald-700 dark:text-emerald-400">
                Everyone in {activeGroup.name} is settled up!
              </p>
            ) : (
              <div className="divide-y divide-border">
                {transfers.map((t, idx) => (
                  <div key={idx} className="py-3 space-y-2">
                    <div className="flex items-center justify-between text-sm">
                      <span>
                        <strong className="text-foreground">{t.from}</strong> pays{' '}
                        <strong className="text-foreground">{t.to}</strong>
                      </span>
                      <span className="font-mono font-bold tabular-nums text-primary">
                        {formatINR(t.amountInr)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {t.upiLink && (
                        <a
                          href={t.upiLink}
                          className="inline-flex items-center gap-1 rounded border border-primary/40 bg-primary/10 px-2 py-1 text-[11px] font-medium text-primary hover:bg-primary/20"
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span>Pay via UPI</span>
                        </a>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => copyText(t.plainText, 'UPI settlement text')}
                      >
                        <Copy className="h-3 w-3" />
                        <span>Copy</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleRecordSettlement(t.from, t.to, t.amountInr)}
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        <span>Settle Up</span>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-2">
            <h3 className="text-xs font-semibold text-muted-foreground">Running Net Balances</h3>
            {Object.entries(balances).map(([name, val]) => (
              <div key={name} className="flex items-center justify-between text-xs py-1">
                <span className="text-foreground font-medium">{name}</span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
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

      {/* Expense & Settlement Ledger */}
      {activeGroup.expenses.length === 0 ? (
        <EmptyState
          title={`No expenses in ${activeGroup.name}`}
          description="Log your first shared expense above or load the sample Coorg trip group."
          action={
            <Button onClick={() => void replace(SAMPLE_MULTI_STATE)}>
              <Sparkles className="h-4 w-4" />
              Load Sample Group
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Description</th>
                  <th className="px-4 py-2.5 text-left font-medium">Paid By</th>
                  <th className="px-4 py-2.5 text-left font-medium">Mode / Split</th>
                  <th className="px-4 py-2.5 text-right font-medium">Original</th>
                  <th className="px-4 py-2.5 text-right font-medium">INR Equiv.</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {activeGroup.expenses.map((e) => (
                  <tr key={e.id} className="hover:bg-muted/30">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-foreground">{e.description}</div>
                      <div className="text-[11px] text-muted-foreground">{e.date}</div>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">{e.paidBy}</td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">
                      <span className="capitalize font-medium text-foreground">{e.splitMode}</span> ·{' '}
                      {e.participants.join(', ')}
                    </td>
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
                          updateActiveGroup((g) => ({
                            ...g,
                            expenses: g.expenses.filter((x) => x.id !== e.id),
                          }))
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
