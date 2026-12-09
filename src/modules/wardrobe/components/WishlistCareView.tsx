import React, { useState } from 'react';
import {
  Archive,
  Bell,
  CheckCircle2,
  Plus,
  ShoppingCart,
  Sparkles,
} from 'lucide-react';
import { formatInr, type WardrobeCareReminder } from '../engine';
import {
  WARDROBE_COLOR_SWATCHES,
  type WardrobeItem,
  type WardrobeWishlistDraft,
  type WardrobeWishlistItem,
} from '../types';
import { Button, Card, Input, Label, Select, StatusText } from '../../../components/ui/primitives';

interface WishlistCareViewProps {
  wishlist: WardrobeWishlistItem[];
  categories: string[];
  careReminders: WardrobeCareReminder[];
  itemsById: Map<string, WardrobeItem>;
  onAddWish: (draft: WardrobeWishlistDraft) => Promise<WardrobeWishlistItem>;
  onArchiveWish: (id: string, name: string) => Promise<void>;
  onSendToShopping: (wishId: string, toWishlist?: boolean) => Promise<void>;
  onSelectItem: (item: WardrobeItem) => void;
  onMarkDryCleaned: (id: string, name: string) => Promise<void>;
  onBackFromLaundry: (itemIds?: string[]) => Promise<void>;
}

export const WishlistCareView: React.FC<WishlistCareViewProps> = ({
  wishlist,
  categories,
  careReminders,
  itemsById,
  onAddWish,
  onArchiveWish,
  onSendToShopping,
  onSelectItem,
  onMarkDryCleaned,
  onBackFromLaundry,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Shirt');
  const [colorName, setColorName] = useState('');
  const [colorHex, setColorHex] = useState('#1E3A5F');
  const [brand, setBrand] = useState('');
  const [priceText, setPriceText] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const activeWishlist = wishlist
    .filter((w) => !w.archived)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const price = priceText.trim() ? Number(priceText) : undefined;
      await onAddWish({
        name: name.trim(),
        category,
        colorName: colorName.trim(),
        colorHex: colorName.trim() ? colorHex : undefined,
        brand: brand.trim(),
        targetPrice: price !== undefined && Number.isFinite(price) && price >= 0 ? price : undefined,
        notes: notes.trim(),
      });
      setName('');
      setColorName('');
      setBrand('');
      setPriceText('');
      setNotes('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Wardrobe Wishlist + Add to Shopping */}
      <div className="lg:col-span-7 space-y-4">
        <Card className="p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Wardrobe Wishlist</h2>
            <p className="text-xs text-muted-foreground">
              Track clothing gaps you plan to buy and send them straight to your Shopping list.
            </p>
          </div>

          <form onSubmit={(e) => void handleAdd(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <Label htmlFor="ww-name">Item to Buy *</Label>
              <Input
                id="ww-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. White Linen Shirt, Brown Leather Belt"
                required
              />
            </div>

            <div>
              <Label htmlFor="ww-cat">Category</Label>
              <Select id="ww-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <Label htmlFor="ww-price">Target Price (INR)</Label>
              <Input
                id="ww-price"
                type="number"
                min={0}
                step="any"
                value={priceText}
                onChange={(e) => setPriceText(e.target.value)}
                placeholder="e.g. 2200"
                className="font-mono tabular-nums"
              />
            </div>

            <div>
              <Label htmlFor="ww-color">Preferred Colour</Label>
              <Input
                id="ww-color"
                list="ww-color-list"
                value={colorName}
                onChange={(e) => {
                  const val = e.target.value;
                  setColorName(val);
                  const sw = WARDROBE_COLOR_SWATCHES.find(
                    (s) => s.name.toLowerCase() === val.toLowerCase(),
                  );
                  if (sw) setColorHex(sw.hex);
                }}
                placeholder="e.g. Olive, White"
              />
              <datalist id="ww-color-list">
                {WARDROBE_COLOR_SWATCHES.map((s) => (
                  <option key={s.name} value={s.name} />
                ))}
              </datalist>
            </div>

            <div>
              <Label htmlFor="ww-brand">Brand Preference</Label>
              <Input
                id="ww-brand"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="e.g. Uniqlo, Marks & Spencer"
              />
            </div>

            <div className="sm:col-span-2 flex items-center gap-2">
              <Input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Notes (size, fabric, occasion...)"
              />
              <Button type="submit" size="sm" disabled={saving || !name.trim()}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add
              </Button>
            </div>
          </form>
        </Card>

        {activeWishlist.length === 0 ? (
          <Card className="p-6 text-center text-xs text-muted-foreground">
            Your wardrobe wishlist is empty. Add items above and push them to Shopping whenever you are ready to buy.
          </Card>
        ) : (
          <Card className="divide-y divide-border/70">
            {activeWishlist.map((w) => (
              <div
                key={w.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {w.colorHex && (
                      <span
                        className="h-3 w-3 rounded-full border border-border shrink-0"
                        style={{ backgroundColor: w.colorHex }}
                        aria-hidden="true"
                      />
                    )}
                    <span className="text-sm font-semibold text-foreground truncate">{w.name}</span>
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {[
                      w.category,
                      w.colorName,
                      w.brand,
                      w.targetPrice !== undefined ? formatInr(w.targetPrice) : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                  {w.notes && <p className="mt-1 text-xs text-muted-foreground">{w.notes}</p>}
                  {w.addedToShoppingAt && (
                    <div className="mt-1 flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      <span>
                        Sent to Shopping on {w.addedToShoppingAt.slice(0, 10)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void onSendToShopping(w.id, false)}
                  >
                    <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                    Add to Shopping
                  </Button>
                  <button
                    type="button"
                    onClick={() => void onArchiveWish(w.id, w.name)}
                    aria-label={`Archive ${w.name}`}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted cursor-pointer"
                  >
                    <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </Card>
        )}
      </div>

      {/* Right: Care Reminders (Seasonal Storage, Dry-Clean, Repair, Laundry) */}
      <Card className="lg:col-span-5 p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Bell className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>Care &amp; Seasonal Reminders</span>
          </h2>
          <span className="text-xs font-mono tabular-nums text-muted-foreground">
            {careReminders.length}
          </span>
        </div>

        <p className="text-xs text-muted-foreground">
          Active care reminders also surface automatically in the Home screen <strong>Needs Attention</strong> card.
        </p>

        {careReminders.length === 0 ? (
          <div className="py-6 text-center text-xs text-muted-foreground">
            All caught up — no dry-clean, repair, laundry, or seasonal storage reminders right now.
          </div>
        ) : (
          <ul className="divide-y divide-border/70">
            {careReminders.map((rem) => {
              const targetItem = rem.itemId ? itemsById.get(rem.itemId) : undefined;
              const tone =
                rem.severity === 'high' ? 'danger' : rem.severity === 'medium' ? 'warn' : 'neutral';
              return (
                <li key={rem.id} className="py-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-foreground">{rem.title}</div>
                      <div className="text-xs text-muted-foreground">{rem.detail}</div>
                    </div>
                    <StatusText tone={tone}>{rem.kind}</StatusText>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {targetItem && (
                      <button
                        type="button"
                        onClick={() => onSelectItem(targetItem)}
                        className="text-xs font-medium text-primary hover:underline cursor-pointer"
                      >
                        Open item
                      </button>
                    )}
                    {rem.kind === 'dry-clean' && targetItem && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void onMarkDryCleaned(targetItem.id, targetItem.name)}
                      >
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        Mark Dry-Cleaned
                      </Button>
                    )}
                    {rem.kind === 'laundry' && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void onBackFromLaundry()}
                      >
                        All Back from Laundry
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
};
