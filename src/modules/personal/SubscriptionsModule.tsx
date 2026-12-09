import React, { useMemo, useState } from 'react';
import { Plus, Trash2, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Input, Label, Select, StatusText, Textarea } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { parseSubscriptionMessage } from '../../lib/engines/subscriptionParser';
import { daysUntil, formatDate, formatINR, generateId } from '../../lib/utils';

interface SubscriptionItem {
  id: string;
  name: string;
  amount: number;
  cycle: 'Monthly' | 'Quarterly' | 'Yearly';
  paymentMethod: 'UPI AutoPay' | 'Credit Card' | 'Debit Card' | 'NetBanking';
  nextBillingDate: string;
  cancelCandidate: boolean;
}

const DEFAULT_SUBS: SubscriptionItem[] = [
  { id: 's1', name: 'Airtel Xstream Fiber', amount: 1_179, cycle: 'Monthly', paymentMethod: 'UPI AutoPay', nextBillingDate: '2026-12-18', cancelCandidate: false },
  { id: 's2', name: 'YouTube Premium Family', amount: 299, cycle: 'Monthly', paymentMethod: 'UPI AutoPay', nextBillingDate: '2026-12-22', cancelCandidate: false },
  { id: 's3', name: 'Amazon Prime Annual', amount: 1_499, cycle: 'Yearly', paymentMethod: 'Credit Card', nextBillingDate: '2027-03-10', cancelCandidate: false },
  { id: 's4', name: 'Unused Cloud Storage Tier', amount: 650, cycle: 'Monthly', paymentMethod: 'Credit Card', nextBillingDate: '2026-12-14', cancelCandidate: true },
];

function monthlyEquivalent(item: SubscriptionItem): number {
  if (item.cycle === 'Yearly') return item.amount / 12;
  if (item.cycle === 'Quarterly') return item.amount / 3;
  return item.amount;
}

export const SubscriptionsModule: React.FC = () => {
  const { data: subs, setData, replace } = useModuleState<SubscriptionItem[]>('subscriptions', DEFAULT_SUBS);
  const [smsText, setSmsText] = useState('');
  const [form, setForm] = useState<Omit<SubscriptionItem, 'id' | 'cancelCandidate'>>({
    name: '',
    amount: 499,
    cycle: 'Monthly',
    paymentMethod: 'UPI AutoPay',
    nextBillingDate: new Date().toISOString().slice(0, 10),
  });

  const summary = useMemo(() => {
    const monthlyTotal = subs.reduce((s, i) => s + monthlyEquivalent(i), 0);
    const annualTotal = monthlyTotal * 12;
    const cancelSavingsAnnual = subs
      .filter((i) => i.cancelCandidate)
      .reduce((s, i) => s + monthlyEquivalent(i) * 12, 0);
    const upcoming7d = subs.filter((i) => {
      const d = daysUntil(i.nextBillingDate);
      return d >= 0 && d <= 7;
    }).length;
    return { monthlyTotal, annualTotal, cancelSavingsAnnual, upcoming7d };
  }, [subs]);

  const handleParse = () => {
    const parsed = parseSubscriptionMessage(smsText);
    if (!parsed) {
      toast.error('Could not detect amount or merchant in the pasted text.');
      return;
    }
    setForm(parsed);
    toast.success(`Parsed ${parsed.name} (${formatINR(parsed.amount)}) — review and click Add.`);
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || form.amount <= 0) return;
    setData((prev) => [...prev, { ...form, id: generateId(), cancelCandidate: false }]);
    setForm((f) => ({ ...f, name: '' }));
    setSmsText('');
  };

  return (
    <ModuleShell
      moduleId="subscriptions"
      exportData={subs}
      onImportData={(inc) => {
        if (Array.isArray(inc)) void replace(inc as SubscriptionItem[]);
      }}
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Monthly Equivalent</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatINR(summary.monthlyTotal)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Annualized Burn</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatINR(summary.annualTotal)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Cancel Candidate Savings</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {formatINR(summary.cancelSavingsAnnual)}/yr
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Debits Due in 7 Days</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{summary.upcoming7d}</div>
        </Card>
      </div>

      {/* SMS / Email Parser */}
      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-foreground">Paste Bank SMS or Billing Email</h2>
          <Button variant="secondary" size="sm" onClick={handleParse}>
            <Wand2 className="h-3.5 w-3.5" />
            Parse Into Form
          </Button>
        </div>
        <Textarea
          value={smsText}
          onChange={(e) => setSmsText(e.target.value)}
          placeholder='Example: "Rs. 649.00 debited via UPI AutoPay mandate towards Netflix India on 2026-12-09. Monthly plan."'
          rows={2}
        />

        <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end pt-2">
          <div className="lg:col-span-2">
            <Label htmlFor="sub-name">Service / Mandate Name</Label>
            <Input id="sub-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div>
            <Label htmlFor="sub-amt">Amount (₹)</Label>
            <Input id="sub-amt" type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) || 0 })} required />
          </div>
          <div>
            <Label htmlFor="sub-cyc">Cycle</Label>
            <Select id="sub-cyc" value={form.cycle} onChange={(e) => setForm({ ...form, cycle: e.target.value as SubscriptionItem['cycle'] })}>
              <option value="Monthly">Monthly</option>
              <option value="Quarterly">Quarterly</option>
              <option value="Yearly">Yearly</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="sub-meth">Payment Rail</Label>
            <Select id="sub-meth" value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value as SubscriptionItem['paymentMethod'] })}>
              <option value="UPI AutoPay">UPI AutoPay</option>
              <option value="Credit Card">Credit Card</option>
              <option value="Debit Card">Debit Card</option>
              <option value="NetBanking">NetBanking</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="sub-next">Next Charge</Label>
            <Input id="sub-next" type="date" value={form.nextBillingDate} onChange={(e) => setForm({ ...form, nextBillingDate: e.target.value })} required />
          </div>
          <div className="sm:col-span-2 lg:col-span-6 flex justify-end">
            <Button type="submit" size="sm">
              <Plus className="h-4 w-4" />
              Add Subscription
            </Button>
          </div>
        </form>
      </Card>

      {subs.length === 0 ? (
        <EmptyState title="No recurring bills tracked" description="Paste an Indian UPI AutoPay SMS or enter your subscriptions manually above." />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Service</th>
                  <th className="px-4 py-2.5 text-left font-medium">Payment Rail</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                  <th className="px-4 py-2.5 text-left font-medium">Next Renewal</th>
                  <th className="px-4 py-2.5 text-left font-medium">Review Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {subs.map((s) => {
                  const d = daysUntil(s.nextBillingDate);
                  return (
                    <tr key={s.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{s.name}</div>
                        <div className="text-xs text-muted-foreground">{s.cycle}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">{s.paymentMethod}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">
                        {formatINR(s.amount)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">
                        <div>{formatDate(s.nextBillingDate)}</div>
                        <StatusText tone={d <= 5 ? 'warn' : 'neutral'}>
                          {d < 0 ? `${Math.abs(d)}d overdue` : `in ${d}d`}
                        </StatusText>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() =>
                            setData((prev) =>
                              prev.map((x) => (x.id === s.id ? { ...x, cancelCandidate: !x.cancelCandidate } : x)),
                            )
                          }
                          className="text-xs font-medium underline-offset-4 hover:underline cursor-pointer"
                        >
                          <StatusText tone={s.cancelCandidate ? 'danger' : 'ok'}>
                            {s.cancelCandidate ? 'Cancel Candidate' : 'Keep Active'}
                          </StatusText>
                        </button>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setData((prev) => prev.filter((x) => x.id !== s.id))}
                          aria-label={`Remove ${s.name}`}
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
