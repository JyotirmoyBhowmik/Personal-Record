import React, { useMemo, useState } from 'react';
import { Plus, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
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
  rankCardsForSpendDecimal,
  sanitizeLast4Digits,
  type CardSpendCategory,
  type CreditCardRecord,
} from '../../lib/engines/moneyCalculators';
import { formatINR, generateId } from '../../lib/utils';

const CATEGORIES: CardSpendCategory[] = [
  'Online',
  'Dining',
  'Travel',
  'Utilities',
  'UPI',
  'Fuel',
  'Groceries',
  'General',
];

const SAMPLE_CARDS: CreditCardRecord[] = [
  {
    id: 'cc1',
    name: 'Infinia / Diners Metal',
    issuer: 'HDFC Bank',
    network: 'Visa',
    last4: '4821',
    billingDay: 1,
    dueDay: 18,
    annualFee: 12_500,
    feeWaiverTarget: 1_000_000,
    ytdSpend: 680_000,
    currentBill: 34_200,
    pointsBalance: 42_500,
    pointValueInr: 1.0,
    rates: { Online: 3.3, Dining: 3.3, Travel: 16.5, Utilities: 3.3, UPI: 0, Fuel: 0, Groceries: 3.3, General: 3.3 },
    rules: {
      Travel: { ratePct: 16.5, monthlyCapInr: 15_000 },
      Fuel: { ratePct: 0, excluded: true },
      UPI: { ratePct: 0, excluded: true },
    },
  },
  {
    id: 'cc2',
    name: 'Amazon Pay ICICI',
    issuer: 'ICICI Bank',
    network: 'Visa',
    last4: '9034',
    billingDay: 18,
    dueDay: 5,
    annualFee: 0,
    feeWaiverTarget: 0,
    ytdSpend: 145_000,
    currentBill: 11_850,
    pointsBalance: 1_940,
    pointValueInr: 1.0,
    rates: { Online: 5.0, Dining: 2.0, Travel: 2.0, Utilities: 2.0, UPI: 0, Fuel: 1.0, Groceries: 2.0, General: 1.0 },
    rules: {
      Online: { ratePct: 5.0, monthlyCapInr: null },
      UPI: { ratePct: 0, excluded: true },
    },
  },
  {
    id: 'cc3',
    name: 'Tata Neu Infinity RuPay',
    issuer: 'HDFC Bank',
    network: 'RuPay',
    last4: '1176',
    billingDay: 6,
    dueDay: 24,
    annualFee: 1_499,
    feeWaiverTarget: 300_000,
    ytdSpend: 215_000,
    currentBill: 8_600,
    pointsBalance: 3_400,
    pointValueInr: 1.0,
    rates: { Online: 5.0, Dining: 1.5, Travel: 5.0, Utilities: 5.0, UPI: 1.5, Fuel: 0, Groceries: 5.0, General: 1.5 },
    rules: {
      UPI: { ratePct: 1.5, monthlyCapInr: 500 },
      Utilities: { ratePct: 5.0, monthlyCapInr: 2_000 },
      Fuel: { ratePct: 0, excluded: true },
    },
  },
];

function normalizeCard(raw: Record<string, unknown>): CreditCardRecord {
  const { last4 } = sanitizeLast4Digits(String(raw.last4 || ''));
  const rates = (raw.rates && typeof raw.rates === 'object' ? raw.rates : {}) as Record<string, number>;
  return {
    id: String(raw.id || generateId()),
    name: String(raw.name || 'Credit Card'),
    issuer: String(raw.issuer || 'Bank'),
    network: (raw.network as CreditCardRecord['network']) || 'Visa',
    last4,
    billingDay: Number(raw.billingDay) || 1,
    dueDay: Math.max(1, Math.min(31, Number(raw.dueDay) || 15)),
    annualFee: Number(raw.annualFee) || 0,
    feeWaiverTarget: Number(raw.feeWaiverTarget) || 0,
    ytdSpend: Number(raw.ytdSpend) || 0,
    currentBill: Number(raw.currentBill) || 0,
    pointsBalance: Number(raw.pointsBalance) || 0,
    pointValueInr: Number(raw.pointValueInr) || 0.25,
    rates: {
      Online: Number(rates.Online) || 0,
      Dining: Number(rates.Dining) || 0,
      Travel: Number(rates.Travel) || 0,
      Utilities: Number(rates.Utilities) || 0,
      UPI: Number(rates.UPI) || 0,
      Fuel: Number(rates.Fuel) || 0,
      Groceries: Number(rates.Groceries) || 0,
      General: Number(rates.General) || 0,
    },
    rules: (raw.rules as CreditCardRecord['rules']) || undefined,
  };
}

export const CardOptimizerModule: React.FC = () => {
  const { data: rawCards, setData, replace } = useModuleState<CreditCardRecord[]>(
    'card-optimizer',
    SAMPLE_CARDS,
  );
  const cards = useMemo(
    () => (Array.isArray(rawCards) ? rawCards.map((c) => normalizeCard(c as unknown as Record<string, unknown>)) : []),
    [rawCards],
  );

  const [spendCat, setSpendCat] = useState<CardSpendCategory>('Travel');
  const [spendAmt, setSpendAmt] = useState<number>(15_000);

  const [form, setForm] = useState({
    name: '',
    issuer: '',
    network: 'Visa' as NonNullable<CreditCardRecord['network']>,
    last4: '',
    billingDay: 1,
    dueDay: 15,
    annualFee: 0,
    feeWaiverTarget: 0,
    ytdSpend: 0,
    currentBill: 0,
    pointsBalance: 0,
    pointValueInr: 0.5,
    onlineRate: 5,
    diningRate: 3,
    travelRate: 5,
    utilitiesRate: 2,
    upiRate: 1,
    fuelRate: 0,
    groceriesRate: 2,
    generalRate: 1.5,
    monthlyCapInr: 0,
  });

  const ranked = useMemo(
    () => rankCardsForSpendDecimal(cards, spendCat, spendAmt),
    [cards, spendCat, spendAmt],
  );

  const totalDue = cards.reduce((s, c) => s + c.currentBill, 0);
  const totalRewardVal = cards.reduce((s, c) => s + c.pointsBalance * c.pointValueInr, 0);
  const todayDay = new Date().getDate();

  const handleLast4Change = (val: string) => {
    const { last4, rejectedFullPan } = sanitizeLast4Digits(val);
    if (rejectedFullPan) {
      toast.warning('Security policy: Only the last 4 digits are kept — never enter full card numbers or CVV.');
    }
    setForm((f) => ({ ...f, last4 }));
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    const { last4 } = sanitizeLast4Digits(form.last4);
    const cap = form.monthlyCapInr > 0 ? form.monthlyCapInr : null;
    const newCard: CreditCardRecord = {
      id: generateId(),
      name: form.name.trim(),
      issuer: form.issuer.trim() || 'Bank',
      network: form.network,
      last4,
      billingDay: Math.max(1, Math.min(31, form.billingDay)),
      dueDay: Math.max(1, Math.min(31, form.dueDay)),
      annualFee: form.annualFee,
      feeWaiverTarget: form.feeWaiverTarget,
      ytdSpend: form.ytdSpend,
      currentBill: form.currentBill,
      pointsBalance: form.pointsBalance,
      pointValueInr: form.pointValueInr,
      rates: {
        Online: form.onlineRate,
        Dining: form.diningRate,
        Travel: form.travelRate,
        Utilities: form.utilitiesRate,
        UPI: form.upiRate,
        Fuel: form.fuelRate,
        Groceries: form.groceriesRate,
        General: form.generalRate,
      },
      rules: {
        Online: { ratePct: form.onlineRate, monthlyCapInr: cap },
        Travel: { ratePct: form.travelRate, monthlyCapInr: cap },
        Fuel: { ratePct: form.fuelRate, excluded: form.fuelRate <= 0 },
        UPI: { ratePct: form.upiRate, excluded: form.upiRate <= 0 },
      },
    };
    setData([...cards, newCard]);
    setForm((f) => ({ ...f, name: '', issuer: '', last4: '', currentBill: 0, pointsBalance: 0 }));
    toast.success(`Added ${newCard.name}`);
  };

  return (
    <ModuleShell
      moduleId="card-optimizer"
      exportData={cards}
      onImportData={(inc) => {
        if (Array.isArray(inc)) {
          void replace(inc.map((r) => normalizeCard(r as Record<string, unknown>)));
        }
      }}
      getCsvRows={() =>
        cards.map((c) => ({
          Name: c.name,
          Issuer: c.issuer,
          Network: c.network || '',
          Last4: c.last4,
          BillingDay: c.billingDay ?? '',
          DueDay: c.dueDay,
          AnnualFee_INR: c.annualFee ?? 0,
          FeeWaiverTarget_INR: c.feeWaiverTarget ?? 0,
          YTD_Spend_INR: c.ytdSpend ?? 0,
          CurrentBill_INR: c.currentBill,
          PointsBalance: c.pointsBalance,
          PointValue_INR: c.pointValueInr,
        }))
      }
      onImportCsv={(rows) => {
        const imported = rows
          .filter((r) => r.Name || r.name)
          .map((r) =>
            normalizeCard({
              name: r.Name || r.name,
              issuer: r.Issuer || r.issuer,
              network: r.Network || 'Visa',
              last4: r.Last4 || r.last4 || '',
              billingDay: Number(r.BillingDay || 1),
              dueDay: Number(r.DueDay || 15),
              annualFee: Number(r.AnnualFee_INR || 0),
              feeWaiverTarget: Number(r.FeeWaiverTarget_INR || 0),
              ytdSpend: Number(r.YTD_Spend_INR || 0),
              currentBill: Number(r.CurrentBill_INR || 0),
              pointsBalance: Number(r.PointsBalance || 0),
              pointValueInr: Number(r.PointValue_INR || 0.25),
            }),
          );
        if (imported.length > 0) void replace([...cards, ...imported]);
      }}
      actions={
        cards.length === 0 ? (
          <Button variant="outline" size="sm" onClick={() => void replace(SAMPLE_CARDS)}>
            <Sparkles className="h-3.5 w-3.5" />
            <span>Load Sample</span>
          </Button>
        ) : undefined
      }
    >
      {/* Privacy & Security Guarantee */}
      <Card className="p-3 bg-emerald-500/5 border-emerald-500/30 flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-300">
        <ShieldCheck className="h-4 w-4 shrink-0" />
        <span>
          <strong>Last 4 digits only:</strong> Never store full credit card numbers or CVV codes. Any input longer than 4 digits is automatically truncated.
        </span>
      </Card>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
            {ranked[0] && !ranked[0].excluded
              ? `${ranked[0].card.name} (${ranked[0].effectiveRatePct}%)`
              : 'Add a card'}
          </div>
        </Card>
      </div>

      {/* Which card for this spend */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Which Card for This Spend?</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Evaluates category reward rates, monthly caps, exclusions, and fee-waiver remaining target.
            </p>
          </div>
          <div className="flex items-end gap-3">
            <div>
              <Label htmlFor="opt-cat">Category</Label>
              <Select
                id="opt-cat"
                value={spendCat}
                onChange={(e) => setSpendCat(e.target.value as CardSpendCategory)}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="opt-amt">Spend (₹)</Label>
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
            <div key={r.card.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm">
              <div className="min-w-0">
                <span className="font-mono text-xs text-muted-foreground mr-2">0{i + 1}.</span>
                <span className="font-medium text-foreground">{r.card.name}</span>
                {r.card.last4 && (
                  <span className="font-mono text-xs text-muted-foreground ml-1.5">
                    •••• {r.card.last4}
                  </span>
                )}
                <span className="text-xs text-muted-foreground ml-2">{r.card.issuer}</span>
                {r.excluded && (
                  <span className="ml-2 text-[11px] px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-700 dark:text-rose-400">
                    Excluded category
                  </span>
                )}
                {r.capHit && (
                  <span className="ml-2 text-[11px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-400">
                    Monthly cap hit
                  </span>
                )}
              </div>
              <div className="flex items-center gap-4 font-mono text-xs tabular-nums shrink-0">
                <span>{r.effectiveRatePct.toFixed(2)}% eff.</span>
                <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                  +{formatINR(r.estimatedRewardInr, 0)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Card Register */}
      {cards.length === 0 ? (
        <EmptyState
          title="No credit cards saved"
          description="Add your Indian credit cards (last 4 digits only) to track due dates, fee waivers, and reward optimization."
          action={
            <Button onClick={() => void replace(SAMPLE_CARDS)}>
              <Sparkles className="h-4 w-4" />
              Load Sample Cards
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold text-foreground">
              Cards, Due Dates, Fee Waiver Progress &amp; Rewards
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Card (Last 4)</th>
                  <th className="px-4 py-2.5 text-left font-medium">Cycle / Due</th>
                  <th className="px-4 py-2.5 text-left font-medium">Fee Waiver</th>
                  <th className="px-4 py-2.5 text-right font-medium">Current Bill</th>
                  <th className="px-4 py-2.5 text-right font-medium">Points Value</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {cards.map((c) => {
                  const daysDiff = c.dueDay >= todayDay ? c.dueDay - todayDay : 30 - todayDay + c.dueDay;
                  const tone = daysDiff <= 4 && c.currentBill > 0 ? 'danger' : daysDiff <= 8 ? 'warn' : 'ok';
                  const waiverPct =
                    c.feeWaiverTarget && c.feeWaiverTarget > 0
                      ? Math.min(100, Math.round(((c.ytdSpend || 0) / c.feeWaiverTarget) * 100))
                      : null;
                  return (
                    <tr key={c.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">
                          {c.name}{' '}
                          {c.last4 && (
                            <span className="font-mono text-xs text-muted-foreground">•••• {c.last4}</span>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {c.issuer} · {c.network || 'Card'}
                          {c.annualFee ? ` · Fee ${formatINR(c.annualFee)}/yr` : ' · LTF'}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono text-xs tabular-nums">
                          Bill {c.billingDay || 1} · Due {c.dueDay}
                        </div>
                        <StatusText tone={tone}>Due in ~{daysDiff}d</StatusText>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {waiverPct !== null ? (
                          <div className="space-y-1 min-w-[110px]">
                            <div className="flex justify-between font-mono text-[11px]">
                              <span>{waiverPct}%</span>
                              <span className="text-muted-foreground">{formatINR(c.feeWaiverTarget || 0)}</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                              <div
                                className="h-full bg-primary rounded-full"
                                style={{ width: `${waiverPct}%` }}
                              />
                            </div>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">Lifetime Free</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        {formatINR(c.currentBill)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        <div className="font-semibold text-foreground">
                          {formatINR(c.pointsBalance * c.pointValueInr)}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {c.pointsBalance.toLocaleString('en-IN')} pts
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setData(cards.filter((x) => x.id !== c.id))}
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
        <h2 className="text-sm font-semibold text-foreground mb-3">
          Add Credit Card (Last 4 Digits Only)
        </h2>
        <form onSubmit={handleAdd} className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 items-end">
          <div className="col-span-2">
            <Label htmlFor="cc-name">Card Name</Label>
            <Input id="cc-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div>
            <Label htmlFor="cc-issuer">Bank / Issuer</Label>
            <Input id="cc-issuer" value={form.issuer} onChange={(e) => setForm({ ...form, issuer: e.target.value })} placeholder="HDFC / SBI" />
          </div>
          <div>
            <Label htmlFor="cc-net">Network</Label>
            <Select
              id="cc-net"
              value={form.network}
              onChange={(e) =>
                setForm({ ...form, network: e.target.value as NonNullable<CreditCardRecord['network']> })
              }
            >
              <option value="Visa">Visa</option>
              <option value="Mastercard">Mastercard</option>
              <option value="RuPay">RuPay</option>
              <option value="Amex">Amex</option>
              <option value="Diners">Diners</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="cc-last4">Last 4 Digits</Label>
            <Input
              id="cc-last4"
              inputMode="numeric"
              maxLength={4}
              value={form.last4}
              onChange={(e) => handleLast4Change(e.target.value)}
              placeholder="1234"
            />
          </div>
          <div>
            <Label htmlFor="cc-due">Due Day (1–31)</Label>
            <Input id="cc-due" type="number" min={1} max={31} value={form.dueDay} onChange={(e) => setForm({ ...form, dueDay: Number(e.target.value) || 1 })} />
          </div>
          <div>
            <Label htmlFor="cc-fee">Annual Fee (₹)</Label>
            <Input id="cc-fee" type="number" value={form.annualFee} onChange={(e) => setForm({ ...form, annualFee: Number(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="cc-waiver">Fee Waiver Target (₹)</Label>
            <Input id="cc-waiver" type="number" value={form.feeWaiverTarget} onChange={(e) => setForm({ ...form, feeWaiverTarget: Number(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="cc-ytd">YTD Spend (₹)</Label>
            <Input id="cc-ytd" type="number" value={form.ytdSpend} onChange={(e) => setForm({ ...form, ytdSpend: Number(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="cc-bill">Current Bill (₹)</Label>
            <Input id="cc-bill" type="number" value={form.currentBill} onChange={(e) => setForm({ ...form, currentBill: Number(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="cc-pts">Points Balance</Label>
            <Input id="cc-pts" type="number" value={form.pointsBalance} onChange={(e) => setForm({ ...form, pointsBalance: Number(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="cc-cap">Monthly Reward Cap (₹)</Label>
            <Input id="cc-cap" type="number" value={form.monthlyCapInr} onChange={(e) => setForm({ ...form, monthlyCapInr: Number(e.target.value) || 0 })} />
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
