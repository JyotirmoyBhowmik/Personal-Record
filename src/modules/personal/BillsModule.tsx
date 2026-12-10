import React, { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock,
  CreditCard,
  Droplets,
  Flame,
  Gauge,
  ReceiptText,
  Repeat,
  Wand2,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { SubscriptionsModule, type SubscriptionItem } from './SubscriptionsModule';
import { UtilityMetersModule } from './UtilityMetersModule';
import { Button, Input, Select, Textarea } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import {
  parseBillOrSmsText,
  type CreditCardRecord,
  type ParsedBillTextCandidate,
  type UtilitySeriesEntry,
} from '../../lib/engines/moneyCalculators';
import { formatINR, generateId } from '../../lib/utils';

export type BillsTabId = 'subscriptions' | 'utilities' | 'dues';

interface DueCalendarEntry {
  id: string;
  title: string;
  source: 'Subscription' | 'Utility Bill' | 'Credit Card';
  category: string;
  dueDate: string;
  daysFromToday: number;
  amount: number;
  badgeText: string;
  targetRoute: string;
}

function daysBetweenToday(dateStr: string): number {
  const target = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(target.getTime())) return 999;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

function addMonths(dateStr: string, months: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

function nextDateForDayOfMonth(dueDay: number): string {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), Math.max(1, Math.min(28, dueDay)));
  if (target.getTime() < new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) {
    target.setMonth(target.getMonth() + 1);
  }
  return target.toISOString().slice(0, 10);
}

export default function BillsModule() {
  const params = useParams<{ tab?: string }>();
  const location = useLocation();
  const navigate = useNavigate();

  const activeTab: BillsTabId = useMemo(() => {
    const raw = params.tab?.toLowerCase();
    if (raw === 'utilities' || raw === 'dues' || raw === 'subscriptions') return raw;
    const q = new URLSearchParams(location.search).get('tab')?.toLowerCase();
    if (q === 'utilities' || q === 'dues' || q === 'subscriptions') return q;
    return 'subscriptions';
  }, [params.tab, location.search]);

  const { data: subs, setData: setSubs } = useModuleState<SubscriptionItem[]>('subscriptions', []);
  const { data: readings, setData: setReadings } = useModuleState<UtilitySeriesEntry[]>(
    'utility-meters',
    [],
  );
  const { data: cards } = useModuleState<CreditCardRecord[]>('card-optimizer', []);

  // Universal Paste-Text Parser with review step
  const [pasteInput, setPasteInput] = useState('');
  const [candidate, setCandidate] = useState<ParsedBillTextCandidate | null>(null);

  const handleUniversalParse = () => {
    const parsed = parseBillOrSmsText(pasteInput);
    if (!parsed) {
      toast.error('Could not detect bill details from pasted SMS/email.');
      return;
    }
    setCandidate(parsed);
  };

  const handleSaveCandidate = () => {
    if (!candidate) return;
    if (candidate.kind === 'utility') {
      const utility = candidate.utilityType || 'Electricity';
      const prevMax = (readings || [])
        .filter((r) => r.utility === utility)
        .reduce((m, r) => Math.max(m, r.reading), 0);
      setReadings((prev) => [
        ...(prev || []),
        {
          id: generateId(),
          utility,
          date: candidate.date,
          reading: candidate.unitsDetected ? prevMax + candidate.unitsDetected : prevMax + 1,
          billAmount: candidate.amount,
        },
      ]);
      toast.success(`Saved ${utility} bill (${formatINR(candidate.amount)}) to Utilities.`);
    } else {
      setSubs((prev) => [
        ...(prev || []),
        {
          id: generateId(),
          name: candidate.merchant,
          category: candidate.kind === 'card_bill' ? 'Credit Card' : 'Subscription',
          amount: candidate.amount,
          cycle: candidate.cycle,
          paymentMethod: candidate.paymentMethod,
          nextBillingDate: candidate.date,
          usagePerMonth: 5,
          cancelCandidate: false,
        },
      ]);
      toast.success(`Saved ${candidate.merchant} (${formatINR(candidate.amount)}) to Subscriptions.`);
    }
    setCandidate(null);
    setPasteInput('');
  };

  const dueEntries = useMemo<DueCalendarEntry[]>(() => {
    const list: DueCalendarEntry[] = [];

    for (const sub of subs || []) {
      const days = daysBetweenToday(sub.nextBillingDate);
      list.push({
        id: `sub-${sub.id}`,
        title: sub.name,
        source: 'Subscription',
        category: `${sub.cycle} · ${sub.paymentMethod}`,
        dueDate: sub.nextBillingDate,
        daysFromToday: days,
        amount: sub.amount,
        badgeText: sub.cancelCandidate ? 'Cancel Candidate' : sub.paymentMethod,
        targetRoute: '/personal/money/bills/subscriptions',
      });
    }

    const latestByUtility = new Map<UtilitySeriesEntry['utility'], UtilitySeriesEntry>();
    for (const r of readings || []) {
      const existing = latestByUtility.get(r.utility);
      if (!existing || r.date > existing.date) {
        latestByUtility.set(r.utility, r);
      }
    }

    for (const [utility, latest] of latestByUtility.entries()) {
      const nextCycleDate = addMonths(latest.date, 1);
      const days = daysBetweenToday(nextCycleDate);
      list.push({
        id: `util-cycle-${latest.id}`,
        title: `${utility} Next Cycle Estimate`,
        source: 'Utility Bill',
        category: `Last reading ${latest.date} · ${latest.reading}`,
        dueDate: nextCycleDate,
        daysFromToday: days,
        amount: latest.billAmount,
        badgeText: 'Estimated Cycle',
        targetRoute: '/personal/money/bills/utilities',
      });
    }

    for (const card of cards || []) {
      if (!card.dueDay) continue;
      const dueDate = nextDateForDayOfMonth(card.dueDay);
      const days = daysBetweenToday(dueDate);
      list.push({
        id: `card-${card.id}`,
        title: `${card.name}${card.last4 ? ` •••• ${card.last4}` : ''}`,
        source: 'Credit Card',
        category: `${card.issuer} · Due day ${card.dueDay}`,
        dueDate,
        daysFromToday: days,
        amount: card.currentBill || 0,
        badgeText: card.currentBill > 0 ? 'Statement Due' : 'Zero Balance',
        targetRoute: '/personal/money/cards',
      });
    }

    return list.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [subs, readings, cards]);

  const upcoming30DaysTotal = useMemo(
    () =>
      dueEntries
        .filter((e) => e.daysFromToday >= -7 && e.daysFromToday <= 30)
        .reduce((sum, e) => sum + e.amount, 0),
    [dueEntries],
  );

  const urgentCount = useMemo(
    () => dueEntries.filter((e) => e.daysFromToday <= 7 && e.amount > 0).length,
    [dueEntries],
  );

  const tabs: Array<{
    id: BillsTabId;
    label: string;
    route: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string;
  }> = [
    {
      id: 'subscriptions',
      label: 'Subscriptions',
      route: '/personal/money/bills/subscriptions',
      icon: Repeat,
      badge: String((subs || []).length),
    },
    {
      id: 'utilities',
      label: 'Utilities & Meters',
      route: '/personal/money/bills/utilities',
      icon: Gauge,
      badge: String((readings || []).length),
    },
    {
      id: 'dues',
      label: 'Dues Calendar',
      route: '/personal/money/bills/dues',
      icon: CalendarClock,
      badge: urgentCount > 0 ? `${urgentCount} due` : undefined,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-border/70">
          <div>
            <nav
              aria-label="Breadcrumb"
              className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1"
            >
              <Link to="/" className="hover:text-foreground">
                Home
              </Link>
              <ChevronRight className="w-3 h-3" />
              <Link to="/personal/money" className="hover:text-foreground">
                Money
              </Link>
              <ChevronRight className="w-3 h-3" />
              <span className="font-medium text-foreground">Bills</span>
            </nav>
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-400 flex items-center justify-center">
                <ReceiptText className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-foreground leading-tight">
                  Bills, Subscriptions &amp; Utilities
                </h1>
                <p className="text-xs text-muted-foreground">
                  Subscriptions, electricity/water/gas meters, SMS bill parser, and unified 30-day dues calendar.
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <div className="px-3 py-1.5 rounded-lg bg-muted/60 border border-border">
              <span className="text-muted-foreground">30-Day Outflow: </span>
              <span className="font-bold text-foreground font-mono">{formatINR(upcoming30DaysTotal)}</span>
            </div>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Bills sections"
          className="flex flex-wrap items-center gap-1.5 pt-3"
        >
          {tabs.map((t) => {
            const Icon = t.icon;
            const isActive = activeTab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                aria-selected={isActive}
                onClick={() => navigate(t.route)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px] cursor-pointer ${
                  isActive
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
                {t.badge && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                      isActive
                        ? 'bg-primary-foreground/20 text-primary-foreground'
                        : 'bg-muted text-foreground'
                    }`}
                  >
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === 'subscriptions' && <SubscriptionsModule />}
      {activeTab === 'utilities' && <UtilityMetersModule />}
      {activeTab === 'dues' && (
        <div className="space-y-4">
          {/* Universal SMS/Email Bill Parser with Review Step */}
          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-foreground">Quick SMS / Email Bill Parser</h2>
                <p className="text-xs text-muted-foreground">
                  Paste any BESCOM/IGL/UPI AutoPay/Credit Card alert to extract fields and review before saving.
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={handleUniversalParse}>
                <Wand2 className="w-3.5 h-3.5" />
                <span>Extract Fields</span>
              </Button>
            </div>
            <Textarea
              rows={2}
              value={pasteInput}
              onChange={(e) => setPasteInput(e.target.value)}
              placeholder='e.g. "BESCOM Electricity Bill of Rs. 3,420 for 385 kWh due on 2026-12-20."'
            />
            {candidate && (
              <div className="rounded-lg border border-primary/40 bg-primary/5 p-3 space-y-3">
                <div className="text-xs font-semibold text-foreground">
                  Review Parsed Candidate ({candidate.confidence} confidence)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div>
                    <span className="text-muted-foreground block mb-1">Target</span>
                    <Select
                      value={candidate.kind}
                      onChange={(e) =>
                        setCandidate({
                          ...candidate,
                          kind: e.target.value as ParsedBillTextCandidate['kind'],
                        })
                      }
                    >
                      <option value="subscription">Subscription</option>
                      <option value="utility">Utility Bill</option>
                      <option value="card_bill">Card Bill</option>
                    </Select>
                  </div>
                  <div>
                    <span className="text-muted-foreground block mb-1">Merchant / Provider</span>
                    <Input
                      value={candidate.merchant}
                      onChange={(e) => setCandidate({ ...candidate, merchant: e.target.value })}
                    />
                  </div>
                  <div>
                    <span className="text-muted-foreground block mb-1">Amount (₹)</span>
                    <Input
                      type="number"
                      value={candidate.amount}
                      onChange={(e) =>
                        setCandidate({ ...candidate, amount: Number(e.target.value) || 0 })
                      }
                    />
                  </div>
                  <div>
                    <span className="text-muted-foreground block mb-1">Due Date</span>
                    <Input
                      type="date"
                      value={candidate.date}
                      onChange={(e) => setCandidate({ ...candidate, date: e.target.value })}
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setCandidate(null)}>
                    Discard
                  </Button>
                  <Button size="sm" onClick={handleSaveCandidate}>
                    Confirm &amp; Save
                  </Button>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="text-xs text-muted-foreground">30-Day Scheduled Outflow</div>
              <div className="text-xl font-bold font-mono text-foreground mt-1">
                {formatINR(upcoming30DaysTotal)}
              </div>
              <div className="text-[11px] text-muted-foreground mt-1">
                Subscriptions + Utilities + Credit Cards
              </div>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="text-xs text-muted-foreground">Due Within 7 Days</div>
              <div className="text-xl font-bold text-amber-600 dark:text-amber-400 mt-1">
                {urgentCount} {urgentCount === 1 ? 'bill' : 'bills'}
              </div>
              <div className="text-[11px] text-muted-foreground mt-1">
                Includes overdue and upcoming dues
              </div>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="text-xs text-muted-foreground">Total Scheduled Items</div>
              <div className="text-xl font-bold text-foreground mt-1">{dueEntries.length}</div>
              <div className="text-[11px] text-muted-foreground mt-1">
                Sorted chronologically by due date
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card overflow-hidden">
            <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-foreground">Unified Dues Timeline</h2>
              <div className="flex items-center gap-2 text-xs">
                <Link to="/personal/money/bills/subscriptions" className="text-primary hover:underline">
                  Subscriptions
                </Link>
                <span className="text-muted-foreground">·</span>
                <Link to="/personal/money/bills/utilities" className="text-primary hover:underline">
                  Utilities
                </Link>
                <span className="text-muted-foreground">·</span>
                <Link to="/personal/money/cards" className="text-primary hover:underline">
                  Cards
                </Link>
              </div>
            </div>

            {dueEntries.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                No upcoming subscription renewals, utility bills, or credit card dues logged yet.
              </div>
            ) : (
              <div className="divide-y divide-border">
                {dueEntries.map((entry) => {
                  const isOverdue = entry.daysFromToday < 0;
                  const isUrgent = entry.daysFromToday >= 0 && entry.daysFromToday <= 7;
                  return (
                    <div
                      key={entry.id}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-muted/30"
                    >
                      <div className="flex items-start gap-3">
                        <div
                          className={`mt-0.5 w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                            entry.source === 'Credit Card'
                              ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                              : entry.source === 'Subscription'
                                ? 'bg-violet-500/10 text-violet-600 dark:text-violet-400'
                                : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {entry.source === 'Credit Card' ? (
                            <CreditCard className="w-4 h-4" />
                          ) : entry.source === 'Subscription' ? (
                            <Repeat className="w-4 h-4" />
                          ) : entry.title.includes('Electricity') ? (
                            <Zap className="w-4 h-4" />
                          ) : entry.title.includes('Water') ? (
                            <Droplets className="w-4 h-4" />
                          ) : (
                            <Flame className="w-4 h-4" />
                          )}
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <Link
                              to={entry.targetRoute}
                              className="text-sm font-semibold text-foreground hover:text-primary"
                            >
                              {entry.title}
                            </Link>
                            <span className="text-[11px] px-2 py-0.5 rounded-md bg-muted text-foreground">
                              {entry.source}
                            </span>
                            <span className="text-[11px] text-muted-foreground">{entry.badgeText}</span>
                          </div>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            {entry.category} · Due {entry.dueDate}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-md ${
                            isOverdue
                              ? 'bg-rose-500/10 text-rose-700 dark:text-rose-400'
                              : isUrgent
                                ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
                                : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {isOverdue ? (
                            <>
                              <AlertTriangle className="w-3.5 h-3.5" />
                              {Math.abs(entry.daysFromToday)}d overdue
                            </>
                          ) : entry.daysFromToday === 0 ? (
                            <>
                              <Clock className="w-3.5 h-3.5" />
                              Due today
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              In {entry.daysFromToday}d
                            </>
                          )}
                        </span>
                        <span className="text-sm font-bold font-mono text-foreground min-w-[80px] text-right">
                          {formatINR(entry.amount)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
