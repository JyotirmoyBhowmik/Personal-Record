import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  Layers,
  Plus,
  Upload,
  X,
} from 'lucide-react';
import { validateOutfitAvailability } from '../engine';
import {
  WARDROBE_OCCASIONS,
  WARDROBE_SEASONS,
  type Outfit,
  type OutfitDraft,
  type WardrobeItem,
  type WardrobeOccasion,
  type WardrobeSeason,
} from '../types';
import { Button, Card, EmptyState, Input, Label, Select, StatusText, Textarea } from '../../../components/ui/primitives';
import { LazyWardrobePhoto } from './LazyWardrobePhoto';
import { cn } from '../../../lib/utils';

interface OutfitBuilderViewProps {
  outfits: Outfit[];
  items: WardrobeItem[];
  itemsById: Map<string, WardrobeItem>;
  onCreateOutfit: (draft: OutfitDraft, photoFile?: Blob) => Promise<Outfit>;
  onArchiveOutfit: (id: string, name: string) => Promise<void>;
  onWoreOutfitToday: (id: string) => Promise<void>;
  onSelectItem: (item: WardrobeItem) => void;
}

export const OutfitBuilderView: React.FC<OutfitBuilderViewProps> = ({
  outfits,
  items,
  itemsById,
  onCreateOutfit,
  onArchiveOutfit,
  onWoreOutfitToday,
  onSelectItem,
}) => {
  const photoRef = useRef<HTMLInputElement>(null);
  const [builderOpen, setBuilderOpen] = useState(false);

  const [name, setName] = useState('');
  const [occasion, setOccasion] = useState<WardrobeOccasion>('Office');
  const [season, setSeason] = useState<WardrobeSeason>('All');
  const [notes, setNotes] = useState('');
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [pickerCategory, setPickerCategory] = useState<string>('all');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const activeItems = useMemo(
    () =>
      items.filter(
        (i) => !i.archived && i.status !== 'Donated' && i.status !== 'Discarded',
      ),
    [items],
  );

  const activeCategories = useMemo(() => {
    const set = new Set(activeItems.map((i) => i.category));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeItems]);

  const pickerItems = useMemo(() => {
    if (pickerCategory === 'all') return activeItems;
    return activeItems.filter((i) => i.category === pickerCategory);
  }, [activeItems, pickerCategory]);

  const visibleOutfits = useMemo(
    () =>
      outfits
        .filter((o) => !o.archived)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [outfits],
  );

  const draftValidation = useMemo(
    () => validateOutfitAvailability({ items: selectedItemIds }, itemsById),
    [selectedItemIds, itemsById],
  );

  const toggleItem = (id: string) => {
    setSelectedItemIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleSaveOutfit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || selectedItemIds.length === 0) return;
    setSaving(true);
    try {
      await onCreateOutfit(
        {
          name: name.trim(),
          items: selectedItemIds,
          occasion,
          season,
          notes: notes.trim(),
        },
        photoFile ?? undefined,
      );
      setName('');
      setNotes('');
      setSelectedItemIds([]);
      setPhotoFile(null);
      setBuilderOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">Outfits</h2>
          <p className="text-xs text-muted-foreground">
            Combine pieces by category, check availability, and log wearing a whole outfit in one tap.
          </p>
        </div>
        <Button size="sm" onClick={() => setBuilderOpen((v) => !v)}>
          {builderOpen ? (
            <>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Close Builder
            </>
          ) : (
            <>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Build Outfit
            </>
          )}
        </Button>
      </div>

      {/* Interactive Outfit Builder */}
      {builderOpen && (
        <Card className="p-5 space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left: Pick Items by Category */}
            <div className="lg:col-span-7 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">
                  1. Pick Items by Category
                </span>
                <Select
                  aria-label="Filter items by category"
                  value={pickerCategory}
                  onChange={(e) => setPickerCategory(e.target.value)}
                  className="w-auto min-w-[140px] h-8 text-xs"
                >
                  <option value="all">All categories ({activeItems.length})</option>
                  {activeCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>

              {pickerItems.length === 0 ? (
                <p className="text-xs text-muted-foreground py-6 text-center border border-dashed border-border rounded-lg">
                  Add wardrobe items first to assemble an outfit.
                </p>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 max-h-80 overflow-y-auto pr-1">
                  {pickerItems.map((item) => {
                    const selected = selectedItemIds.includes(item.id);
                    const hasIssue = item.status === 'In laundry' || item.status === 'Needs repair';
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => toggleItem(item.id)}
                        className={cn(
                          'relative flex flex-col overflow-hidden rounded-xl border text-left transition-colors cursor-pointer',
                          selected
                            ? 'border-primary ring-2 ring-primary/30 bg-primary/5'
                            : 'border-border bg-card hover:border-primary/40',
                        )}
                      >
                        <LazyWardrobePhoto
                          photoId={item.photoId}
                          alt={item.name}
                          colorHex={item.colorHex}
                          colorName={item.colorName}
                          category={item.category}
                          className="aspect-square w-full"
                        />
                        {selected && (
                          <span className="absolute top-1.5 right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                            <Check className="h-3 w-3" aria-hidden="true" />
                          </span>
                        )}
                        <div className="p-1.5">
                          <div className="text-[11px] font-medium text-foreground truncate">
                            {item.name}
                          </div>
                          <div
                            className={cn(
                              'text-[10px] truncate',
                              hasIssue
                                ? 'text-amber-600 dark:text-amber-400 font-medium'
                                : 'text-muted-foreground',
                            )}
                          >
                            {hasIssue ? item.status : item.category}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right: Visual Composition & Save Form */}
            <form onSubmit={(e) => void handleSaveOutfit(e)} className="lg:col-span-5 space-y-3.5">
              <div className="text-xs font-semibold text-foreground">
                2. Preview Together ({selectedItemIds.length} selected)
              </div>

              {draftValidation.resolvedItems.length > 0 ? (
                <div className="grid grid-cols-3 gap-2 rounded-xl border border-border bg-muted/30 p-2.5">
                  {draftValidation.resolvedItems.map((it) => (
                    <div key={it.id} className="relative overflow-hidden rounded-lg border border-border bg-card">
                      <LazyWardrobePhoto
                        photoId={it.photoId}
                        alt={it.name}
                        colorHex={it.colorHex}
                        colorName={it.colorName}
                        category={it.category}
                        className="aspect-square w-full"
                        eager
                      />
                      <button
                        type="button"
                        onClick={() => toggleItem(it.id)}
                        aria-label={`Remove ${it.name}`}
                        className="absolute top-1 right-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white cursor-pointer"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <div className="px-1.5 py-1 text-[10px] font-medium truncate text-foreground">
                        {it.name}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                  Select 2 or more pieces on the left to preview them together.
                </div>
              )}

              {/* Live Laundry / Repair Availability Warning */}
              {draftValidation.warnings.length > 0 && (
                <div
                  role="alert"
                  className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-1"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Item availability warning</span>
                  </div>
                  <ul className="text-xs text-muted-foreground space-y-0.5">
                    {draftValidation.warnings.map((w) => (
                      <li key={w.itemId}>· {w.message}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div>
                <Label htmlFor="ob-name">Outfit Name *</Label>
                <Input
                  id="ob-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Client Pitch Formal, Diwali Kurta Set"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <Label htmlFor="ob-occ">Occasion</Label>
                  <Select
                    id="ob-occ"
                    value={occasion}
                    onChange={(e) => setOccasion(e.target.value as WardrobeOccasion)}
                  >
                    {WARDROBE_OCCASIONS.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="ob-season">Season</Label>
                  <Select
                    id="ob-season"
                    value={season}
                    onChange={(e) => setSeason(e.target.value as WardrobeSeason)}
                  >
                    {WARDROBE_SEASONS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div>
                <Label htmlFor="ob-notes">Notes</Label>
                <Textarea
                  id="ob-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Pairing tip, watch/shoe match..."
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <div>
                  <input
                    ref={photoRef}
                    type="file"
                    accept="image/*"
                    onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => photoRef.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    {photoFile ? 'Photo Attached' : 'Outfit Photo (Opt.)'}
                  </Button>
                </div>

                <Button
                  type="submit"
                  size="sm"
                  disabled={saving || !name.trim() || selectedItemIds.length === 0}
                >
                  {saving ? 'Saving...' : 'Save Outfit'}
                </Button>
              </div>
            </form>
          </div>
        </Card>
      )}

      {/* Saved Outfits Grid */}
      {visibleOutfits.length === 0 ? (
        <EmptyState
          title="No saved outfits yet"
          description="Group shirts, trousers, kurtas, footwear, and accessories into ready-to-wear outfits with automatic laundry and repair warnings."
          actionLabel="Create First Outfit"
          onAction={() => setBuilderOpen(true)}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleOutfits.map((outfit) => {
            const validation = validateOutfitAvailability(outfit, itemsById);
            return (
              <Card key={outfit.id} className="overflow-hidden flex flex-col justify-between">
                <div>
                  {/* Outfit Cover Photo or Collage */}
                  {outfit.photoId ? (
                    <LazyWardrobePhoto
                      photoId={outfit.photoId}
                      alt={outfit.name}
                      className="aspect-[16/10] w-full"
                    />
                  ) : (
                    <div className="grid grid-cols-3 gap-0.5 bg-border aspect-[16/10] overflow-hidden">
                      {validation.resolvedItems.slice(0, 3).map((it) => (
                        <LazyWardrobePhoto
                          key={it.id}
                          photoId={it.photoId}
                          alt={it.name}
                          colorHex={it.colorHex}
                          colorName={it.colorName}
                          category={it.category}
                          className="h-full w-full"
                        />
                      ))}
                    </div>
                  )}

                  <div className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-foreground truncate">
                          {outfit.name}
                        </h3>
                        <p className="text-xs text-muted-foreground">
                          {outfit.occasion} · {outfit.season} · {outfit.items.length} pieces
                        </p>
                      </div>
                      <StatusText tone={validation.ready ? 'ok' : 'warn'}>
                        {validation.ready ? 'Ready' : `${validation.warnings.length} alert`}
                      </StatusText>
                    </div>

                    {validation.warnings.length > 0 && (
                      <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-2 text-[11px] text-amber-700 dark:text-amber-300 space-y-0.5">
                        {validation.warnings.map((w) => (
                          <div key={w.itemId} className="flex items-center gap-1.5">
                            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span className="truncate">{w.message}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      {validation.resolvedItems.map((it) => (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() => onSelectItem(it)}
                          className="hover:text-primary hover:underline cursor-pointer"
                        >
                          {it.name}
                        </button>
                      ))}
                    </div>

                    {outfit.notes && (
                      <p className="text-xs text-muted-foreground line-clamp-2">{outfit.notes}</p>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-2.5">
                  <span className="text-xs font-mono tabular-nums text-muted-foreground">
                    Worn {outfit.wearCount}×
                    {outfit.lastWornAt
                      ? ` · ${new Date(outfit.lastWornAt).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                        })}`
                      : ''}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      onClick={() => void onWoreOutfitToday(outfit.id)}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Wore Today
                    </Button>
                    <button
                      type="button"
                      onClick={() => void onArchiveOutfit(outfit.id, outfit.name)}
                      aria-label={`Archive outfit ${outfit.name}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                    >
                      <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};
