import React, { useState } from 'react';
import {
  Archive,
  CalendarClock,
  CheckCircle2,
  Flame,
  Plus,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import { Button, Card, Input, Label, Textarea } from '../../../components/ui/primitives';
import { cn } from '../../../lib/utils';
import {
  formatInr,
  formatQty,
  type ExpiringEntry,
  type LpgEstimate,
} from '../engine';
import {
  lpgEntryDraftSchema,
  STORAGE_LOCATION_LABELS,
  type KitchenItem,
  type LpgCylinderEntry,
  type LpgEntryDraft,
} from '../types';
import { KitchenStatusChip } from './KitchenStatusChip';

interface ExpiryLpgViewProps {
  expiringEntries: ExpiringEntry[];
  lpgEntries: LpgCylinderEntry[];
  lpgEstimate: LpgEstimate;
  onUsedUp: (item: KitchenItem, reason?: 'used' | 'wasted' | 'expired') => void;
  onAddToShopping: (item: KitchenItem) => void;
  onEditItem: (item: KitchenItem) => void;
  onCreateLpg: (draft: LpgEntryDraft) => Promise<unknown>;
  onArchiveLpg: (id: string) => Promise<void>;
}

const LPG_PROVIDERS = ['Indane', 'HP Gas', 'Bharat Gas', 'PNG / Other'];

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const ExpiryLpgView: React.FC<ExpiryLpgViewProps> = ({
  expiringEntries,
  lpgEntries,
  lpgEstimate,
  onUsedUp,
  onAddToShopping,
  onEditItem,
  onCreateLpg,
  onArchiveLpg,
}) => {
  const [changedDate, setChangedDate] = useState(todayIso);
  const [price, setPrice] = useState('903');
  const [provider, setProvider] = useState('Indane');
  const [weightKg, setWeightKg] = useState('14.2');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleLpgSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = lpgEntryDraftSchema.safeParse({
      changedDate,
      price: price.trim() === '' ? undefined : Number(price),
      provider,
      cylinderWeightKg: weightKg.trim() === '' ? 14.2 : Number(weightKg),
      notes,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check the LPG details.');
      return;
    }
    setSaving(true);
    try {
      await onCreateLpg(parsed.data);
      setChangedDate(todayIso());
      setNotes('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left: Expiry Tracking & Use-First Suggestions */}
      <section className="lg:col-span-7 space-y-3" aria-label="Expiry tracking">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              Expiring Soonest (next 30 days)
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Items sorted by earliest expiry with use-first suggestions.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-muted-foreground">
            {expiringEntries.length} {expiringEntries.length === 1 ? 'item' : 'items'}
          </span>
        </div>

        {expiringEntries.length === 0 ? (
          <Card className="p-6 text-center space-y-2">
            <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <p className="text-sm font-medium text-foreground">No items expiring in the next 30 days</p>
            <p className="text-xs text-muted-foreground">
              Add expiry dates to dairy, spices, snacks, or opened packs to get timely use-first reminders.
            </p>
          </Card>
        ) : (
          <div className="space-y-2.5">
            {expiringEntries.map(({ item, daysUntilExpiry, status, useFirstTip }) => (
              <Card
                key={item.id}
                className={cn(
                  'p-3.5 space-y-2.5',
                  daysUntilExpiry < 0 && 'border-rose-500/35 bg-rose-500/5',
                  daysUntilExpiry >= 0 && daysUntilExpiry <= 7 && 'border-amber-500/35 bg-amber-500/5',
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onEditItem(item)}
                    className="text-left min-w-0 flex-1 cursor-pointer group"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground group-hover:text-primary transition-colors">
                        {item.name}
                      </span>
                      <KitchenStatusChip status={status} />
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      {formatQty(item.currentQuantity)} {item.unit} ·{' '}
                      {STORAGE_LOCATION_LABELS[item.storageLocation]} ·{' '}
                      <span className="font-mono tabular-nums">
                        {daysUntilExpiry < 0
                          ? `Expired ${Math.abs(daysUntilExpiry)}d ago (${item.expiryDate})`
                          : daysUntilExpiry === 0
                            ? `Expires today (${item.expiryDate})`
                            : `Expires in ${daysUntilExpiry}d (${item.expiryDate})`}
                      </span>
                    </p>
                  </button>
                </div>

                <p className="text-xs text-foreground/90 bg-muted/50 rounded-md px-2.5 py-1.5">
                  Tip: {useFirstTip}
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-[44px]"
                    onClick={() => onUsedUp(item, 'used')}
                  >
                    Used up
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-[44px] text-rose-700 dark:text-rose-400"
                    onClick={() => onUsedUp(item, 'expired')}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Discard (Expired)
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-[44px]"
                    onClick={() => onAddToShopping(item)}
                  >
                    <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                    Replace on Shopping
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Right: LPG Cylinder Tracker */}
      <section className="lg:col-span-5 space-y-4" aria-label="LPG cylinder tracker">
        <div>
          <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
            <Flame className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            LPG Cylinder Tracker
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Learns your real cylinder duration from past changes and alerts before you run out.
          </p>
        </div>

        {/* LPG Status Summary Card */}
        <Card
          className={cn(
            'p-4 space-y-3',
            lpgEstimate.status === 'overdue' && 'border-rose-500/40 bg-rose-500/5',
            lpgEstimate.status === 'due-soon' && 'border-amber-500/40 bg-amber-500/5',
          )}
        >
          {lpgEstimate.status === 'none' ? (
            <p className="text-xs text-muted-foreground">
              Log your current LPG cylinder installation date below to track duration, next rebook date, and monthly gas spend.
            </p>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs text-muted-foreground">Next rebook target</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-foreground">
                    {lpgEstimate.nextDueDate}
                  </p>
                </div>
                <span
                  className={cn(
                    'inline-flex items-center rounded-md border px-2.5 py-1 text-xs font-semibold',
                    lpgEstimate.status === 'overdue'
                      ? 'border-rose-600/30 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      : lpgEstimate.status === 'due-soon'
                        ? 'border-amber-600/30 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : 'border-emerald-600/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
                  )}
                >
                  {lpgEstimate.status === 'overdue'
                    ? `Overdue ${Math.abs(lpgEstimate.daysUntilDue ?? 0)}d`
                    : lpgEstimate.status === 'due-soon'
                      ? `Rebook in ${lpgEstimate.daysUntilDue}d`
                      : `${lpgEstimate.daysUntilDue}d remaining`}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1 border-t border-border/70">
                <div>
                  <p className="text-[11px] text-muted-foreground">Expected cycle</p>
                  <p className="text-sm font-semibold font-mono tabular-nums text-foreground">
                    {lpgEstimate.expectedDurationDays}d
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    {lpgEstimate.learnedFromHistory ? 'Learned avg' : 'Default est.'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Avg price</p>
                  <p className="text-sm font-semibold font-mono tabular-nums text-foreground">
                    {lpgEstimate.averagePrice !== null ? formatInr(lpgEstimate.averagePrice) : '—'}
                  </p>
                  <p className="text-[10px] text-muted-foreground">per cylinder</p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Est. monthly</p>
                  <p className="text-sm font-semibold font-mono tabular-nums text-foreground">
                    {lpgEstimate.estimatedMonthlyCost !== null
                      ? formatInr(lpgEstimate.estimatedMonthlyCost)
                      : '—'}
                  </p>
                  <p className="text-[10px] text-muted-foreground">INR / month</p>
                </div>
              </div>
            </>
          )}
        </Card>

        {/* Log Cylinder Change Form */}
        <Card className="p-4">
          <form onSubmit={handleLpgSubmit} className="space-y-3">
            <h3 className="text-sm font-semibold text-foreground">Log Cylinder Change</h3>
            {error && (
              <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="lpg-date">Date changed</Label>
                <Input
                  id="lpg-date"
                  type="date"
                  value={changedDate}
                  onChange={(e) => setChangedDate(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="lpg-price">Price (INR)</Label>
                <Input
                  id="lpg-price"
                  type="number"
                  min="0"
                  step="1"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="903"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="lpg-provider">Provider</Label>
                <Input
                  id="lpg-provider"
                  list="lpg-providers"
                  value={provider}
                  onChange={(e) => setProvider(e.target.value)}
                  placeholder="Indane / HP / Bharat"
                />
                <datalist id="lpg-providers">
                  {LPG_PROVIDERS.map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
              </div>
              <div className="space-y-1">
                <Label htmlFor="lpg-weight">Weight (kg)</Label>
                <Input
                  id="lpg-weight"
                  type="number"
                  step="0.1"
                  min="1"
                  value={weightKg}
                  onChange={(e) => setWeightKg(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="lpg-notes">Notes (optional)</Label>
              <Textarea
                id="lpg-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Booking ref, delivery tip, subsidy received..."
              />
            </div>

            <Button type="submit" size="sm" className="w-full min-h-[44px]" disabled={saving}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {saving ? 'Saving...' : 'Log Cylinder Change'}
            </Button>
          </form>
        </Card>

        {/* LPG History List */}
        {lpgEntries.length > 0 && (
          <Card className="p-4 space-y-2.5">
            <h3 className="text-sm font-semibold text-foreground">
              Change History ({lpgEntries.length})
            </h3>
            <ul className="divide-y divide-border/70">
              {lpgEntries.map((entry) => (
                <li key={entry.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground font-mono tabular-nums">
                      {entry.changedDate}
                      {entry.price !== undefined ? ` · ${formatInr(entry.price)}` : ''}
                    </p>
                    <p className="text-muted-foreground truncate">
                      {[entry.provider, entry.cylinderWeightKg ? `${entry.cylinderWeightKg} kg` : null, entry.notes]
                        .filter(Boolean)
                        .join(' · ') || 'Standard refill'}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void onArchiveLpg(entry.id)}
                    aria-label={`Archive LPG entry ${entry.changedDate}`}
                    className="min-h-[40px] min-w-[40px] text-muted-foreground hover:text-foreground"
                  >
                    <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>
    </div>
  );
};
