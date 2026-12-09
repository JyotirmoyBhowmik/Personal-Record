import React, { useState } from 'react';
import {
  ArrowRight,
  ExternalLink,
  Plus,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  QUICK_LIST_ID,
  SOURCE_LABELS,
  wishlistItemDraftSchema,
  type ShoppingList,
  type WishlistItem,
  type WishlistItemDraft,
} from '../types';
import { formatInrAmount, sanitizeExternalUrl } from '../engine';
import { Button, Card, EmptyState, Input, Label, Select, StatusText } from '../../../components/ui/primitives';

interface WishlistViewProps {
  wishlist: WishlistItem[];
  lists: ShoppingList[];
  categories: string[];
  onAddWishlist: (draft: WishlistItemDraft) => Promise<WishlistItem>;
  onUpdateWishlist: (id: string, patch: Partial<WishlistItemDraft>) => Promise<WishlistItem>;
  onArchiveWishlist: (id: string, name: string) => Promise<void>;
  onMoveToList: (wishlistId: string, targetListId: string) => Promise<unknown>;
}

export const WishlistView: React.FC<WishlistViewProps> = ({
  wishlist,
  lists,
  categories,
  onAddWishlist,
  onUpdateWishlist,
  onArchiveWishlist,
  onMoveToList,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Electronics');
  const [targetPrice, setTargetPrice] = useState('');
  const [currentPrice, setCurrentPrice] = useState('');
  const [link, setLink] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [priceEdits, setPriceEdits] = useState<Record<string, string>>({});
  const [moveTargets, setMoveTargets] = useState<Record<string, string>>({});

  const activeItems = wishlist.filter((w) => !w.archived);
  const activeLists = lists.filter((l) => !l.archived && l.status === 'active');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const draft: WishlistItemDraft = {
      name,
      category,
      targetPrice: targetPrice.trim() ? Number(targetPrice) : undefined,
      currentPrice: currentPrice.trim() ? Number(currentPrice) : undefined,
      link,
      notes,
      source: 'manual',
    };

    const parsed = wishlistItemDraftSchema.safeParse(draft);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check the wishlist fields.');
      return;
    }

    await onAddWishlist(draft);
    setName('');
    setTargetPrice('');
    setCurrentPrice('');
    setLink('');
    setNotes('');
  };

  const handleUpdateCurrentPrice = async (item: WishlistItem) => {
    const raw = priceEdits[item.id];
    if (!raw || !raw.trim()) return;
    const val = Number(raw);
    if (!Number.isFinite(val) || val < 0) {
      toast.error('Enter a valid non-negative price in INR.');
      return;
    }
    await onUpdateWishlist(item.id, { currentPrice: val });
    setPriceEdits((prev) => ({ ...prev, [item.id]: '' }));
    toast.success(`Updated tracked price for "${item.name}" to ${formatInrAmount(val)}`);
  };

  return (
    <div className="space-y-6">
      <Card className="p-4 sm:p-5">
        <h2 className="text-sm font-semibold text-foreground">Add Wishlist Item</h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          Track non-urgent purchases with a target INR price and link, then move to any active shopping list when ready.
        </p>

        <form onSubmit={(e) => void handleAdd(e)} className="mt-4 grid grid-cols-1 sm:grid-cols-6 gap-3">
          <div className="sm:col-span-2">
            <Label htmlFor="wish-name">Item Name</Label>
            <Input
              id="wish-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Cast Iron Skillet 10-inch"
            />
          </div>

          <div>
            <Label htmlFor="wish-cat">Category</Label>
            <Select id="wish-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label htmlFor="wish-target">Target Price (₹)</Label>
            <Input
              id="wish-target"
              type="number"
              min={0}
              step="any"
              value={targetPrice}
              onChange={(e) => setTargetPrice(e.target.value)}
              placeholder="1500"
              className="font-mono tabular-nums"
            />
          </div>

          <div>
            <Label htmlFor="wish-current">Current Price (₹)</Label>
            <Input
              id="wish-current"
              type="number"
              min={0}
              step="any"
              value={currentPrice}
              onChange={(e) => setCurrentPrice(e.target.value)}
              placeholder="1899"
              className="font-mono tabular-nums"
            />
          </div>

          <div className="flex items-end">
            <Button type="submit" className="w-full">
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Save</span>
            </Button>
          </div>

          <div className="sm:col-span-3">
            <Label htmlFor="wish-link">Product Link (optional, https://)</Label>
            <Input
              id="wish-link"
              type="url"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="https://..."
            />
          </div>

          <div className="sm:col-span-3">
            <Label htmlFor="wish-notes">Notes (optional)</Label>
            <Input
              id="wish-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Wait for Big Billion Days / check warranty"
            />
          </div>

          {error && (
            <p role="alert" className="sm:col-span-6 text-xs text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
        </form>
      </Card>

      {activeItems.length === 0 ? (
        <EmptyState
          title="Your wishlist is empty"
          description="Save items you plan to buy later, track manual price drops against your target INR price, and move them to a shopping list in one tap."
        />
      ) : (
        <div className="divide-y divide-border rounded-lg border border-border bg-card">
          {activeItems.map((item) => {
            const safeUrl = sanitizeExternalUrl(item.link);
            const hitTarget =
              item.targetPrice !== undefined &&
              item.currentPrice !== undefined &&
              item.currentPrice <= item.targetPrice;
            const targetListId = moveTargets[item.id] ?? QUICK_LIST_ID;

            return (
              <div key={item.id} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-foreground">{item.name}</h3>
                    {hitTarget && <StatusText tone="ok">At or below target</StatusText>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
                    <span>{item.category}</span>
                    {item.targetPrice !== undefined && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          Target {formatInrAmount(item.targetPrice)}
                        </span>
                      </>
                    )}
                    {item.currentPrice !== undefined && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-foreground">
                          Current {formatInrAmount(item.currentPrice)}
                        </span>
                      </>
                    )}
                    {item.source !== 'manual' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-primary">{SOURCE_LABELS[item.source]}</span>
                      </>
                    )}
                    {safeUrl && (
                      <>
                        <span aria-hidden="true">·</span>
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-primary hover:underline"
                        >
                          <span>Product link</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      </>
                    )}
                  </div>
                  {item.notes && <p className="text-xs text-muted-foreground">{item.notes}</p>}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <div className="flex items-center gap-1">
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      value={priceEdits[item.id] ?? ''}
                      onChange={(e) =>
                        setPriceEdits((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      placeholder="New ₹"
                      aria-label={`Update price for ${item.name}`}
                      className="h-9 w-24 font-mono tabular-nums text-xs"
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!(priceEdits[item.id] ?? '').trim()}
                      onClick={() => void handleUpdateCurrentPrice(item)}
                    >
                      Update ₹
                    </Button>
                  </div>

                  <div className="flex items-center gap-1">
                    <Select
                      value={targetListId}
                      onChange={(e) =>
                        setMoveTargets((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      aria-label={`Target list for ${item.name}`}
                      className="h-9 w-36 text-xs"
                    >
                      {activeLists.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </Select>
                    <Button
                      size="sm"
                      onClick={() => void onMoveToList(item.id, targetListId)}
                    >
                      <span>Move to List</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>

                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => void onArchiveWishlist(item.id, item.name)}
                    aria-label={`Remove ${item.name} from wishlist`}
                    className="h-9 w-9 text-muted-foreground hover:text-red-600"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
