import React, { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Input, Label, Select, StatusText } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { formatINR, generateId } from '../../lib/utils';

type SpendCategory = 'Online' | 'Dining' | 'Travel' | 'Utilities' | 'UPI' | 'General';

interface CreditCardItem {
  id: string;
  name: string;
  issuer: string;
  dueDay: number;
  currentBill: number;
  pointsBalance: number;
  pointValueInr: number;
  rates: Record<SpendCategory, number>; // Effective return %
}

const CATEGORIES: SpendCategory[] = ['Online', 'Dining', 'Travel', 'Utilities', 'UPI', 'General'];

const DEFAULT_CARDS: CreditCardItem[] = [
  {
    id: 'cc1',
    name: 'Infinia / Diners Metal',
    issuer: 'HDFC Bank',
    dueDay: 18,
    currentBill: 34_200,
    pointsBalance: 42_500,
    pointValueInr: 1.0,
    rates: { Online: 3.3, Dining: 3.3, Travel: 16.5, Utilities: 3.3, UPI: 0, General: 3.3 },
  },
  {
    id: 'cc2',
    name: 'Amazon Pay ICICI',
    issuer: 'ICICI Bank',
    dueDay: 5,
    currentBill: 11_850,
    pointsBalance: 1_940,
    pointValueInr: 1.0,
    rates: { Online: 5.0, Dining: 2.0, Travel: 2.0, Utilities: 2.0, UPI: 0, General: 1.0 },
  },
  {
    id: 'cc3',
    name: 'Tata Neu Infinity RuPay',
    issuer: 'HDFC Bank',
    dueDay: 24,
    currentBill: 8_600,
    pointsBalance: 3_400,
    pointValueInr: 1.0,
    rates: { Online: 5.0, Dining: 1.5, Travel: 5.0, Utilities: 5.0, UPI: 1.5, General: 1.5 },
  },
];

export const CardOptimizerModule: React.FC = () => {
  const { data: cards, setData, replace } = useModuleState<CreditCardItem[]>('card-optimizer', DEFAULT_CARDS);
  const [spendCat, setSpendCat] = useState<SpendCategory>('Travel');
  const [spendAmt, setSpendAmt] = useState<number>(10_000);

  const [form, setForm] = useState({
    name: '',
    issuer: '',
    dueDay: 15,
    currentBill: 0,
    pointsBalance: 0,
    pointValueInr: 0.5,
    onlineRate: 5,
    diningRate: 3,
    travelRate: 5,
    utilitiesRate: 2,
    upiRate: 1,
    generalRate: 1.5,
  });

  const ranked = useMemo(() => {
    return [...cards]
      .map((c) => {
        const rate = c.rates[spendCat] ?? 0;
        const estReward = (spendAmt * rate) / 100;
        return { card: c, rate, estReward };
      })
      .sort((a, b) => b.rate - a.rate);
  }, [cards, spendCat, spendAmt]);

  const totalDue = cards.reduce((s, c) => s + c.currentBill, 0);
  const totalRewardVal = cards.reduce((s, c) => s + c.pointsBalance * c.pointValueInr, 0);
  const todayDay = new Date().getDate();

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setData((prev) => [
      ...prev,
      {
        id: generateId(),
        name: form.name.trim(),
        issuer: form.issuer.trim() || 'Bank',
        dueDay: Math.max(1, Math.min(31, form.dueDay)),
        currentBill: form.currentBill,
        pointsBalance: form.pointsBalance,
        pointValueInr: form.pointValueInr,
        rates: {
          Online: form.onlineRate,
          Dining: form.diningRate,
          Travel: form.travelRate,
          Utilities: form.utilitiesRate,
          UPI: form.upiRate,
          General: form.generalRate,
        },
      },
    ]);
    setForm((f) => ({ ...f, name: '', issuer: '', currentBill: 0, pointsBalance: 0 }));
  };

  return (
    <ModuleShell
      moduleId="card-optimizer"
      exportData={cards}
      onImportData={(inc) => {
        if (Array.isArray(inc)) void replace(inc as CreditCardItem[]);
      }}
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Total Current Bills Due</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatINR(totalDue)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Reward Points Value (INR)</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatINR(totalRewardVal)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Best Card for {spendCat}</div>
          <div className="mt-1 text-base font-bold text-foreground truncate">
            {ranked[0] ? `${ranked[0].card.name} (${ranked[0].rate}%)` : 'Add a card'}
          </div>
        </Card>
      </div>

      {/* Which card to use where */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Which Card to Use Where</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Pick a spend category and rupee amount to rank your cards by effective reward return.
            </p>
          </div>
          <div className="flex items-end gap-3">
            <div>
              <Label htmlFor="opt-cat">Category</Label>
              <Select
                id="opt-cat"
                value={spendCat}
                onChange={(e) => setSpendCat(e.target.value as SpendCategory)}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="opt-amt">Purchase (₹)</Label>
              <Input
                id="opt-amt"
                type="number"
                value={spendAmt}
                onChange={(e) => setSpendAmt(Math.max(0, Number(e.target.value) || 0))}
                className="w-32"
              />
            </div>
          </div>
        </div>

        <div className="divide-y divide-border">
          {ranked.map((r, i) => (
            <div key={r.card.id} className="py-2.5 flex items-center justify-between gap-4 text-sm">
              <div className="min-w-0">
                <span className="font-mono text-xs text-muted-foreground mr-2">0{i + 1}.</span>
                <span className="font-medium text-foreground">{r.card.name}</span>
                <span className="text-xs text-muted-foreground ml-2">{r.card.issuer}</span>
              </div>
              <div className="flex items-center gap-4 font-mono text-xs tabular-nums shrink-0">
                <span>{r.rate.toFixed(1)}% return</span>
                <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                  +{formatINR(r.estReward, 0)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Card Register */}
      {cards.length === 0 ? (
        <EmptyState title="No credit cards added" description="Add your Indian credit cards below to track bill due dates, reward balances, and earn rates." />
      ) : (
        <Card className="overflow-hidden">
          <div className="border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold text-foreground">Cards, Due Dates &amp; Reward Balances</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Card</th>
                  <th className="px-4 py-2.5 text-left font-medium">Due Day</th>
                  <th className="px-4 py-2.5 text-right font-medium">Current Bill</th>
                  <th className="px-4 py-2.5 text-right font-medium">Points</th>
                  <th className="px-4 py-2.5 text-right font-medium">Est. Value</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {cards.map((c) => {
                  const daysDiff = c.dueDay >= todayDay ? c.dueDay - todayDay : 30 - todayDay + c.dueDay;
                  const tone = daysDiff <= 4 && c.currentBill > 0 ? 'danger' : daysDiff <= 8 ? 'warn' : 'ok';
                  return (
                    <tr key={c.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{c.name}</div>
                        <div className="text-xs text-muted-foreground">{c.issuer}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono text-xs tabular-nums">Day {c.dueDay}</div>
                        <StatusText tone={tone}>Due in ~{daysDiff}d</StatusText>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        {formatINR(c.currentBill)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        {c.pointsBalance.toLocaleString('en-IN')}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">
                        {formatINR(c.pointsBalance * c.pointValueInr)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setData((p) => p.filter((x) => x.id !== c.id))}
                          aria-label={`Delete ${c.name}`}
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

      {/* Add Card Form */}
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground mb-3">Add Credit Card</h2>
        <form onSubmit={handleAdd} className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 items-end">
          <div className="col-span-2">
            <Label htmlFor="cc-name">Card Name</Label>
            <Input id="cc-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div>
            <Label htmlFor="cc-issuer">Issuer</Label>
            <Input id="cc-issuer" value={form.issuer} onChange={(e) => setForm({ ...form, issuer: e.target.value })} placeholder="SBI / Axis" />
          </div>
          <div>
            <Label htmlFor="cc-due">Due Day (1–31)</Label>
            <Input id="cc-due" type="number" min={1} max={31} value={form.dueDay} onChange={(e) => setForm({ ...form, dueDay: Number(e.target.value) || 1 })} />
          </div>
          <div>
            <Label htmlFor="cc-bill">Bill (₹)</Label>
            <Input id="cc-bill" type="number" value={form.currentBill} onChange={(e) => setForm({ ...form, currentBill: Number(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="cc-pts">Points</Label>
            <Input id="cc-pts" type="number" value={form.pointsBalance} onChange={(e) => setForm({ ...form, pointsBalance: Number(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="cc-r-on">Online %</Label>
            <Input id="cc-r-on" type="number" step="0.1" value={form.onlineRate} onChange={(e) => setForm({ ...form, onlineRate: Number(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="cc-r-tr">Travel %</Label>
            <Input id="cc-r-tr" type="number" step="0.1" value={form.travelRate} onChange={(e) => setForm({ ...form, travelRate: Number(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="cc-r-di">Dining %</Label>
            <Input id="cc-r-di" type="number" step="0.1" value={form.diningRate} onChange={(e) => setForm({ ...form, diningRate: Number(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="cc-r-ut">Utility %</Label>
            <Input id="cc-r-ut" type="number" step="0.1" value={form.utilitiesRate} onChange={(e) => setForm({ ...form, utilitiesRate: Number(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="cc-r-up">UPI %</Label>
            <Input id="cc-r-up" type="number" step="0.1" value={form.upiRate} onChange={(e) => setForm({ ...form, upiRate: Number(e.target.value) || 0 })} />
          </div>
          <Button type="submit" className="w-full">
            <Plus className="h-4 w-4" />
            Add Card
          </Button>
        </form>
      </Card>
    </ModuleShell>
  );
};
