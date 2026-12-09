import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Edit3,
  MapPin,
  Plus,
  RotateCcw,
  Shirt,
  Sparkles,
  Star,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  calculateCostPerWear,
  daysSinceLastWorn,
  formatInr,
} from '../engine';
import { deleteWearLog } from '../storage';
import type { Outfit, WardrobeItem, WardrobeStatus, WearLog } from '../types';
import { Button, Card, Input, StatusText } from '../../../components/ui/primitives';
import { LazyWardrobePhoto } from './LazyWardrobePhoto';
import { cn } from '../../../lib/utils';

interface ItemDetailViewProps {
  item: WardrobeItem;
  wearLogs: WearLog[];
  linkedOutfits: Outfit[];
  onBack: () => void;
  onEdit: (item: WardrobeItem) => void;
  onWoreToday: (itemId: string, dateIso?: string, notes?: string) => Promise<void>;
  onChangeStatus: (itemId: string, status: WardrobeStatus) => Promise<void>;
  onMarkDryCleaned: (itemId: string, name: string) => Promise<void>;
  onArchive: (itemId: string, name: string) => Promise<void>;
  onRestore: (itemId: string, name: string) => Promise<void>;
  onOpenOutfitTab: () => void;
}

export const ItemDetailView: React.FC<ItemDetailViewProps> = ({
  item,
  wearLogs,
  linkedOutfits,
  onBack,
  onEdit,
  onWoreToday,
  onChangeStatus,
  onMarkDryCleaned,
  onArchive,
  onRestore,
  onOpenOutfitTab,
}) => {
  const [pastDate, setPastDate] = useState(new Date().toISOString().slice(0, 10));
  const [logNote, setLogNote] = useState('');
  const [showLogForm, setShowLogForm] = useState(false);

  const itemLogs = useMemo(
    () =>
      wearLogs
        .filter((l) => l.itemId === item.id)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [wearLogs, item.id],
  );

  const cpw = calculateCostPerWear(item);
  const unwornDays = daysSinceLastWorn(item);

  const statusTone =
    item.status === 'In use'
      ? 'ok'
      : item.status === 'Needs repair'
        ? 'danger'
        : item.status === 'In laundry'
          ? 'warn'
          : 'neutral';

  const handleAddPastLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pastDate) return;
    await onWoreToday(item.id, new Date(`${pastDate}T12:00:00`).toISOString(), logNote);
    setLogNote('');
    setShowLogForm(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="outline" size="sm" onClick={onBack}>
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Gallery
        </Button>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => void onWoreToday(item.id)}>
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Wore Today
          </Button>
          {item.status === 'In laundry' ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void onChangeStatus(item.id, 'In use')}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Back from Laundry
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void onChangeStatus(item.id, 'In laundry')}
            >
              <Shirt className="h-3.5 w-3.5" aria-hidden="true" />
              In Laundry
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => onEdit(item)}>
            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
            Edit
          </Button>
          {item.archived ? (
            <Button variant="outline" size="sm" onClick={() => void onRestore(item.id, item.name)}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Restore
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void onArchive(item.id, item.name).then(onBack);
              }}
            >
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              Archive
            </Button>
          )}
        </div>
      </div>

      {/* Main 2-column detail layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Photo Column */}
        <div className="lg:col-span-5">
          <div className="overflow-hidden rounded-2xl border border-border bg-card">
            <LazyWardrobePhoto
              photoId={item.photoId}
              alt={item.name}
              colorHex={item.colorHex}
              colorName={item.colorName}
              category={item.category}
              className="aspect-[4/5] w-full"
              eager
            />
          </div>
        </div>

        {/* Metadata & Wear History Column */}
        <div className="lg:col-span-7 space-y-5">
          <Card className="p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{item.category}</span>
                  {item.brand && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{item.brand}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{item.season}</span>
                </div>
                <h2 className="mt-1 text-xl font-bold tracking-tight text-foreground">
                  {item.name}
                </h2>
              </div>
              <StatusText tone={statusTone}>{item.status}</StatusText>
            </div>

            {item.statusNote && (
              <p className="text-xs text-muted-foreground border-t border-border/70 pt-2.5">
                Status note: {item.statusNote}
              </p>
            )}

            {/* Key Quantitative Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-y border-border py-3.5">
              <div>
                <div className="text-[11px] text-muted-foreground">Worn</div>
                <div className="text-base font-semibold font-mono tabular-nums text-foreground">
                  {item.wearCount}×
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">Cost / Wear</div>
                <div className="text-base font-semibold font-mono tabular-nums text-foreground">
                  {cpw !== null ? formatInr(cpw) : '—'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">Purchase Price</div>
                <div className="text-base font-semibold font-mono tabular-nums text-foreground">
                  {item.purchasePrice !== undefined ? formatInr(item.purchasePrice) : '—'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">Last Worn</div>
                <div className="text-sm font-medium font-mono tabular-nums text-foreground">
                  {item.lastWornAt
                    ? new Date(item.lastWornAt).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: '2-digit',
                      })
                    : 'Never'}
                </div>
              </div>
            </div>

            {/* Attributes Grid */}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
              <div>
                <dt className="text-muted-foreground">Colour</dt>
                <dd className="mt-0.5 flex items-center gap-2 font-medium text-foreground">
                  <span
                    className="inline-block h-3.5 w-3.5 rounded-full border border-border shrink-0"
                    style={{ backgroundColor: item.colorHex }}
                    aria-hidden="true"
                  />
                  <span>
                    {item.colorName} ({item.colorHex})
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Location</dt>
                <dd className="mt-0.5 flex items-center gap-1 font-medium text-foreground">
                  <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                  <span>{item.location || 'Not set'}</span>
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Pattern &amp; Material</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {[item.pattern, item.material].filter(Boolean).join(' · ') || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Size &amp; Fit</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {[item.size, item.fitNote].filter(Boolean).join(' · ') || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Occasions</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {item.occasions.join(' · ') || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Purchased</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {[item.purchasedFrom, item.purchaseDate].filter(Boolean).join(' · ') || '—'}
                </dd>
              </div>
              {item.rating && (
                <div>
                  <dt className="text-muted-foreground">Rating</dt>
                  <dd className="mt-0.5 flex items-center gap-0.5">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <Star
                        key={s}
                        className={cn(
                          'h-3.5 w-3.5',
                          s <= item.rating! ? 'fill-amber-500 text-amber-500' : 'text-border',
                        )}
                        aria-hidden="true"
                      />
                    ))}
                  </dd>
                </div>
              )}
              {unwornDays !== null && unwornDays >= 90 && (
                <div>
                  <dt className="text-muted-foreground">Rotation</dt>
                  <dd className="mt-0.5 font-medium text-amber-600 dark:text-amber-400 font-mono tabular-nums">
                    Unworn for {unwornDays} days
                  </dd>
                </div>
              )}
            </dl>

            {/* Care Instructions */}
            <div className="border-t border-border pt-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-foreground">Care Instructions</div>
                <div className="flex items-center gap-2">
                  {item.careInstructions.dryClean && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void onMarkDryCleaned(item.id, item.name)}
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      Mark Dry-Cleaned
                    </Button>
                  )}
                  {item.status !== 'Needs repair' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void onChangeStatus(item.id, 'Needs repair')}
                    >
                      <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                      Flag Repair
                    </Button>
                  )}
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {item.careInstructions.wash || 'Standard wash'}
                {' · '}
                {item.careInstructions.dryClean ? 'Dry-clean only' : 'Home wash OK'}
                {' · '}
                Iron: {item.careInstructions.ironTemp}
                {item.careInstructions.notes ? ` · ${item.careInstructions.notes}` : ''}
              </p>
              {item.careReminderDate && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  Reminder on {item.careReminderDate}
                  {item.careReminderNote ? `: ${item.careReminderNote}` : ''}
                </p>
              )}
            </div>

            {item.notes && (
              <div className="border-t border-border pt-3 text-xs text-muted-foreground whitespace-pre-wrap">
                {item.notes}
              </div>
            )}

            {item.tags.length > 0 && (
              <div className="border-t border-border pt-2.5 text-xs text-muted-foreground">
                Tags: {item.tags.join(' · ')}
              </div>
            )}
          </Card>

          {/* Linked Outfits */}
          {linkedOutfits.length > 0 && (
            <Card className="p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-foreground">
                  Used in {linkedOutfits.length} {linkedOutfits.length === 1 ? 'Outfit' : 'Outfits'}
                </h3>
                <button
                  type="button"
                  onClick={onOpenOutfitTab}
                  className="text-xs font-medium text-primary hover:underline cursor-pointer"
                >
                  View Outfits
                </button>
              </div>
              <div className="divide-y divide-border/70">
                {linkedOutfits.map((o) => (
                  <div key={o.id} className="flex items-center justify-between py-2 text-xs">
                    <span className="font-medium text-foreground">{o.name}</span>
                    <span className="text-muted-foreground">
                      {o.occasion} · {o.season} · worn {o.wearCount}×
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Wear History Timeline */}
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Calendar className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Wear History Timeline</span>
              </h3>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowLogForm((v) => !v)}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Log Date
              </Button>
            </div>

            {showLogForm && (
              <form
                onSubmit={(e) => void handleAddPastLog(e)}
                className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-lg border border-border bg-muted/40 p-3"
              >
                <Input
                  type="date"
                  value={pastDate}
                  onChange={(e) => setPastDate(e.target.value)}
                  required
                />
                <Input
                  value={logNote}
                  onChange={(e) => setLogNote(e.target.value)}
                  placeholder="Optional note (e.g. Office presentation)"
                />
                <Button type="submit" size="sm">
                  Save Wear Log
                </Button>
              </form>
            )}

            {itemLogs.length === 0 ? (
              <p className="text-xs text-muted-foreground py-3">
                No wear history recorded yet. Tap <strong>Wore Today</strong> whenever you wear this piece to track cost-per-wear.
              </p>
            ) : (
              <ol className="relative space-y-3 border-l border-border pl-4 ml-1.5">
                {itemLogs.map((log) => (
                  <li key={log.id} className="relative flex items-start justify-between gap-3">
                    <span
                      className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border border-primary bg-card"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium font-mono tabular-nums text-foreground">
                        {new Date(log.date).toLocaleDateString('en-IN', {
                          weekday: 'short',
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </div>
                      {log.notes && (
                        <div className="text-xs text-muted-foreground mt-0.5">{log.notes}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void deleteWearLog(log.id)}
                      aria-label="Remove wear log entry"
                      className="inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
};
