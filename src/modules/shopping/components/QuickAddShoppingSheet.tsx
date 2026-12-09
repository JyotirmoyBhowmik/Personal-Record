import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowRight, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { db } from '../../../lib/db';
import { addToShopping } from '../../../core/shoppingIntegration';
import { displayUnit, formatInrAmount, normalizeItemNameKey } from '../engine';
import {
  DEFAULT_SHOPPING_CATEGORIES,
  SHOPPING_UNITS,
  type ShoppingPriority,
  type ShoppingUnit,
} from '../types';
import { Button, Input, Label, Select } from '../../../components/ui/primitives';

/**
 * Reusable Quick-Add sheet launched from the Home screen ("Add to Shopping List")
 * and mobile quick-add menu to drop an item straight into the Quick list.
 */
export const QuickAddShoppingSheet: React.FC<{
  open: boolean;
  onClose: () => void;
}> = ({ open, onClose }) => {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState<ShoppingUnit>('pcs');
  const [category, setCategory] = useState<string>('Grocery');
  const [priceText, setPriceText] = useState('');
  const [priority, setPriority] = useState<ShoppingPriority>('normal');
  const [saving, setSaving] = useState(false);

  const catalogue = useLiveQuery(
    () => (open ? db.shoppingCatalogue.orderBy('timesBought').reverse().toArray() : []),
    [open],
    [],
  );

  const suggestions = useMemo(() => {
    const q = normalizeItemNameKey(name);
    if (!q) return [];
    return catalogue.filter((c) => c.nameKey.includes(q)).slice(0, 5);
  }, [catalogue, name]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const qty = Number(quantity);
      const price = priceText.trim() ? Number(priceText) : undefined;
      const res = await addToShopping({
        name: name.trim(),
        quantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
        unit,
        category,
        estimatedPrice: price !== undefined && Number.isFinite(price) && price >= 0 ? price : undefined,
        priority,
        source: 'manual',
      });
      toast.success(
        res.duplicateMerged
          ? `Updated quantity for "${res.item?.name}" on ${res.listName}`
          : `Added "${res.item?.name}" to ${res.listName}`,
      );
      setName('');
      setQuantity('1');
      setPriceText('');
      setPriority('normal');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add shopping item.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Quick add item to Shopping list"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        className="w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-border bg-card p-5 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-foreground">Add to Shopping List</h2>
            <p className="text-xs text-muted-foreground">
              Adds directly to your Quick list with Catalogue recall.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
            aria-label="Close quick add shopping"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div className="relative">
            <Label htmlFor="home-quick-shop-name">Item Name</Label>
            <Input
              id="home-quick-shop-name"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Toned Milk, Basmati Rice, AA Batteries"
            />
            {suggestions.length > 0 && (
              <div className="mt-1 rounded-md border border-border bg-card divide-y divide-border/70">
                {suggestions.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setName(c.name);
                      setUnit(c.usualUnit);
                      setCategory(c.category);
                      if (c.lastPrice !== undefined) setPriceText(String(c.lastPrice));
                    }}
                    className="flex w-full min-h-[40px] items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-muted cursor-pointer"
                  >
                    <span className="font-medium text-foreground">{c.name}</span>
                    <span className="text-muted-foreground font-mono tabular-nums">
                      {c.category}
                      {c.lastPrice !== undefined ? ` · ${formatInrAmount(c.lastPrice)}/${displayUnit(c.usualUnit, c.customUnit)}` : ''}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <Label htmlFor="home-quick-shop-qty">Qty</Label>
              <Input
                id="home-quick-shop-qty"
                type="number"
                min={0.1}
                step="any"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="font-mono tabular-nums"
              />
            </div>
            <div>
              <Label htmlFor="home-quick-shop-unit">Unit</Label>
              <Select
                id="home-quick-shop-unit"
                value={unit}
                onChange={(e) => setUnit(e.target.value as ShoppingUnit)}
              >
                {SHOPPING_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="home-quick-shop-price">Est. ₹</Label>
              <Input
                id="home-quick-shop-price"
                type="number"
                min={0}
                step="any"
                value={priceText}
                onChange={(e) => setPriceText(e.target.value)}
                placeholder="Optional"
                className="font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <Label htmlFor="home-quick-shop-cat">Category</Label>
              <Select
                id="home-quick-shop-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {DEFAULT_SHOPPING_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="home-quick-shop-prio">Priority</Label>
              <Select
                id="home-quick-shop-prio"
                value={priority}
                onChange={(e) => setPriority(e.target.value as ShoppingPriority)}
              >
                <option value="normal">Normal</option>
                <option value="urgent">Urgent</option>
                <option value="low">Low</option>
              </Select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-border">
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate('/personal/shopping');
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline cursor-pointer"
            >
              <span>Open Shopping Lists</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={!name.trim() || saving}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{saving ? 'Adding...' : 'Add Item'}</span>
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
