import React, { useMemo, useState } from 'react';
import Decimal from 'decimal.js';
import { Plus, Sparkles, Trash2, Wand2 } from 'lucide-react';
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
  Textarea,
} from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { parseBillOrSmsText } from '../../lib/engines/moneyCalculators';
import { daysUntil, formatDate, formatINR, generateId } from '../../lib/utils';

export interface SubscriptionItem {
  id: string;
  name: string;
  category?: string;
  amount: number;
  cycle: 'Monthly' | 'Quarterly' | 'Yearly';
  paymentMethod: 'UPI AutoPay' | 'Credit Card' | 'Debit Card' | 'NetBanking';
  nextBillingDate: string;
  usagePerMonth?: number;
  cancelCandidate: boolean;
}

const SAMPLE_SUBS: SubscriptionItem[] = [
  {
    id: 's1',
    name: 'Airtel Xstream Fiber',
    category: 'Internet',
    amount: 1_179,
    cycle: 'Monthly',
    paymentMethod: 'UPI AutoPay',
    nextBillingDate: '2026-12-18',
    usagePerMonth: 30,
    cancelCandidate: false,
  },
  {
    id: 's2',
    name: 'YouTube Premium Family',
    category: 'Streaming',
    amount: 299,
    cycle: 'Monthly',
    paymentMethod: 'UPI AutoPay',
    nextBillingDate: '2026-12-22',
    usagePerMonth: 25,
    cancelCandidate: false,
  },
  {
    id: 's3',
    name: 'Amazon Prime Annual',
    category: 'Shopping & Streaming',
    amount: 1_499,
    cycle: 'Yearly',
    paymentMethod: 'Credit Card',
    nextBillingDate: '2027-03-10',
    usagePerMonth: 12,
    cancelCandidate: false,
  },
  {
    id: 's4',
    name: 'Unused Cloud Storage Tier',
    category: 'Cloud',
    amount: 650,
    cycle: 'Monthly',
    paymentMethod: 'Credit Card',
    nextBillingDate: '2026-12-14',
    usagePerMonth: 0,
    cancelCandidate: true,
  },
];

function monthlyEquivalentDecimal(item: SubscriptionItem): Decimal {
  const amt = new Decimal(Math.max(0, item.amount || 0));
  if (item.cycle === 'Yearly') return amt.div(12);
  if (item.cycle === 'Quarterly') return amt.div(3);
  return amt;
}

export const SubscriptionsModule: React.FC = () => {
  const { data: subs, setData, replace } = useModuleState<SubscriptionItem[]>(
    'subscriptions',
    SAMPLE_SUBS,
  );
  const [smsText, setSmsText] = useState('');
  const [reviewReady, setReviewReady] = useState(false);
  const [form, setForm] = useState<Omit<SubscriptionItem, 'id' | 'cancelCandidate'>>({
    name: '',
    category: 'Software',
    amount: 499,
    cycle: 'Monthly',
    paymentMethod: 'UPI AutoPay',
    nextBillingDate: new Date().toISOString().slice(0, 10),
    usagePerMonth: 5,
  });

  const summary = useMemo(() => {
    const monthlyTotal = subs.reduce(
      (acc, i) => acc.plus(monthlyEquivalentDecimal(i)),
      new Decimal(0),
    );
    const annualTotal = monthlyTotal.times(12);

    // Detect low-use (<=1/mo) or duplicate category items as cancel suggestions
    const catCount = new Map<string, number>();
    for (const s of subs) {
      const cat = (s.category || '').trim().toLowerCase();
      if (cat) catCount.set(cat, (catCount.get(cat) || 0) + 1);
    }

    const suggestedIds = new Set<string>();
    for (const s of subs) {
      const cat = (s.category || '').trim().toLowerCase();
      const isLowUse = s.usagePerMonth !== undefined && s.usagePerMonth <= 1;
      const isDuplicateCat = Boolean(cat && (catCount.get(cat) || 0) > 1);
      if (s.cancelCandidate || isLowUse || isDuplicateCat) {
        suggestedIds.add(s.id);
      }
    }

    const cancelSavingsAnnual = subs
      .filter((i) => i.cancelCandidate || (i.usagePerMonth !== undefined && i.usagePerMonth <= 1))
      .reduce((acc, i) => acc.plus(monthlyEquivalentDecimal(i).times(12)), new Decimal(0));

    const upcoming7d = subs.filter((i) => {
      const d = daysUntil(i.nextBillingDate);
      return d >= 0 && d <= 7;
    }).length;

    return {
      monthlyTotal: monthlyTotal.toDecimalPlaces(0).toNumber(),
      annualTotal: annualTotal.toDecimalPlaces(0).toNumber(),
      cancelSavingsAnnual: cancelSavingsAnnual.toDecimalPlaces(0).toNumber(),
      upcoming7d,
      suggestedIds,
    };
  }, [subs]);

  const handleParse = () => {
    const parsed = parseBillOrSmsText(smsText);
    if (!parsed) {
      toast.error('Could not detect an INR amount or merchant in the pasted text.');
      return;
    }
    setForm({
      name: parsed.merchant,
      category: parsed.kind === 'utility' ? 'Utility' : 'Subscription',
      amount: parsed.amount,
      cycle: parsed.cycle,
      paymentMethod: parsed.paymentMethod,
      nextBillingDate: parsed.date,
      usagePerMonth: 5,
    });
    setReviewReady(true);
    toast.success(`Parsed ${parsed.merchant} (${formatINR(parsed.amount)}) — review fields below before saving.`);
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || form.amount <= 0) return;
    setData((prev) => [
      ...prev,
      {
        ...form,
        id: generateId(),
        cancelCandidate: (form.usagePerMonth ?? 5) <= 1,
      },
    ]);
    setForm((f) => ({ ...f, name: '' }));
    setSmsText('');
    setReviewReady(false);
    toast.success('Saved subscription');
  };

  return (
    <ModuleShell
      moduleId="subscriptions"
      exportData={subs}
      onImportData={(inc) => {
        if (Array.isArray(inc)) void replace(inc as SubscriptionItem[]);
      }}
      getCsvRows={() =>
        subs.map((s) => ({
          Name: s.name,
          Category: s.category || '',
          Amount_INR: s.amount,
          Cycle: s.cycle,
          PaymentMethod: s.paymentMethod,
          NextBillingDate: s.nextBillingDate,
          UsagePerMonth: s.usagePerMonth ?? '',
          CancelCandidate: s.cancelCandidate ? 'Yes' : 'No',
        }))
      }
      onImportCsv={(rows) => {
        const imported: SubscriptionItem[] = rows
          .filter((r) => r.Name || r.name)
          .map((r) => ({
            id: generateId(),
            name: r.Name || r.name,
            category: r.Category || 'Software',
            amount: Number(r.Amount_INR || r.amount || 0),
            cycle: (r.Cycle === 'Yearly' || r.Cycle === 'Quarterly' ? r.Cycle : 'Monthly') as SubscriptionItem['cycle'],
            paymentMethod: (r.PaymentMethod || 'UPI AutoPay') as SubscriptionItem['paymentMethod'],
            nextBillingDate: r.NextBillingDate || new Date().toISOString().slice(0, 10),
            usagePerMonth: r.UsagePerMonth ? Number(r.UsagePerMonth) : 5,
            cancelCandidate: (r.CancelCandidate || '').toLowerCase() === 'yes',
          }));
        if (imported.length > 0) void replace([...subs, ...imported]);
      }}
      actions={
        subs.length === 0 ? (
          <Button variant="outline" size="sm" onClick={() => void replace(SAMPLE_SUBS)}>
            <Sparkles className="h-3.5 w-3.5" />
            <span>Load Sample</span>
          </Button>
        ) : undefined
      }
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Monthly Equivalent</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatINR(summary.monthlyTotal)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Annualized Cost</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatINR(summary.annualTotal)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Potential Cancel Savings</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {formatINR(summary.cancelSavingsAnnual)}/yr
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Debits Due in 7 Days</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{summary.upcoming7d}</div>
        </Card>
      </div>

      {/* SMS / Email Paste-Text Parser with explicit review step */}
      <Card className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Paste Bank SMS or Billing Email (Review Before Saving)
            </h2>
            <p className="text-xs text-muted-foreground">
              Extracts merchant, amount, cycle, payment rail, and due date locally—never auto-saves without your review.
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={handleParse}>
            <Wand2 className="h-3.5 w-3.5" />
            Parse Into Review Form
          </Button>
        </div>
        <Textarea
          value={smsText}
          onChange={(e) => setSmsText(e.target.value)}
          placeholder='Example: "Rs. 649.00 debited via UPI AutoPay mandate towards Netflix India on 2026-12-09. Monthly plan."'
          rows={2}
        />

        {reviewReady && (
          <div className="rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-xs text-foreground">
            Review the parsed fields below, adjust if needed, then click <strong>Add Subscription</strong>.
          </div>
        )}

        <form onSubmit={handleAdd} className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3 items-end pt-1">
          <div className="col-span-2">
            <Label htmlFor="sub-name">Service / Mandate</Label>
            <Input id="sub-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div>
            <Label htmlFor="sub-cat">Category</Label>
            <Input id="sub-cat" value={form.category || ''} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Streaming / Cloud" />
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
          <div>
            <Label htmlFor="sub-use">Uses / Month</Label>
            <Input
              id="sub-use"
              type="number"
              min={0}
              value={form.usagePerMonth ?? 5}
              onChange={(e) => setForm({ ...form, usagePerMonth: Number(e.target.value) || 0 })}
            />
          </div>
          <div className="col-span-2 sm:col-span-2 lg:col-span-6 flex justify-end">
            <Button type="submit" size="sm">
              <Plus className="h-4 w-4" />
              Add Subscription
            </Button>
          </div>
        </form>
      </Card>

      {subs.length === 0 ? (
        <EmptyState
          title="No recurring bills tracked"
          description="Paste an Indian UPI AutoPay SMS above or load sample subscriptions."
          action={
            <Button onClick={() => void replace(SAMPLE_SUBS)}>
              <Sparkles className="h-4 w-4" />
              Load Sample Subscriptions
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Service</th>
                  <th className="px-4 py-2.5 text-left font-medium">Rail</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount / Annual</th>
                  <th className="px-4 py-2.5 text-left font-medium">Next Renewal</th>
                  <th className="px-4 py-2.5 text-left font-medium">Cancel Review</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {subs.map((s) => {
                  const d = daysUntil(s.nextBillingDate);
                  const annualInr = monthlyEquivalentDecimal(s).times(12).toDecimalPlaces(0).toNumber();
                  const isSuggested = summary.suggestedIds.has(s.id);
                  return (
                    <tr key={s.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{s.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {s.cycle}
                          {s.category ? ` · ${s.category}` : ''}
                          {s.usagePerMonth !== undefined ? ` · ${s.usagePerMonth}×/mo` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">{s.paymentMethod}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        <div className="font-semibold text-foreground">{formatINR(s.amount)}</div>
                        <div className="text-[11px] text-muted-foreground">{formatINR(annualInr)}/yr</div>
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
                          <StatusText tone={s.cancelCandidate ? 'danger' : isSuggested ? 'warn' : 'ok'}>
                            {s.cancelCandidate
                              ? 'Cancel Candidate'
                              : isSuggested
                                ? 'Review (Low use / Dup)'
                                : 'Keep Active'}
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
