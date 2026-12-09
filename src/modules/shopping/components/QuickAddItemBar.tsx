import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Plus } from 'lucide-react';
import {
  SHOPPING_UNITS,
  type CatalogueItem,
  type ShoppingItem,
  type ShoppingItemDraft,
  type ShoppingPriority,
  type ShoppingUnit,
} from '../types';
import {
  displayUnit,
  findDuplicateItem,
  formatInrAmount,
  normalizeItemNameKey,
} from '../engine';
import { Button, Input, Select } from '../../../components/ui/primitives';

interface QuickAddItemBarProps {
  listId: string;
  existingItems: ShoppingItem[];
  catalogue: CatalogueItem[];
  categories: string[];
  onAddItem: (draft: ShoppingItemDraft) => Promise<ShoppingItem>;
  onIncrementDuplicate: (duplicate: ShoppingItem, addQty: number) => Promise<void>;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

export const QuickAddItemBar: React.FC<QuickAddItemBarProps> = ({
  listId,
  existingItems,
  catalogue,
  categories,
  onAddItem,
  onIncrementDuplicate,
  inputRef,
}) => {
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState<ShoppingUnit>('pcs');
  const [customUnit, setCustomUnit] = useState('');
  const [category, setCategory] = useState<string>(categories[0] ?? 'Grocery');
  const [priceText, setPriceText] = useState('');
  const [priority, setPriority] = useState<ShoppingPriority>('normal');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [pendingDuplicate, setPendingDuplicate] = useState<ShoppingItem | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const internalRef = useRef<HTMLInputElement>(null);
  const resolvedRef = inputRef ?? internalRef;

  const suggestions = useMemo(() => {
    const q = normalizeItemNameKey(name);
    if (!q) return catalogue.slice(0, 6);
    return catalogue
      .filter((c) => c.nameKey.includes(q) || c.category.toLowerCase().includes(q))
      .slice(0, 6);
  }, [catalogue, name]);

  const applyCatalogueSuggestion = (entry: CatalogueItem) => {
    setName(entry.name);
    setUnit(entry.usualUnit);
    setCustomUnit(entry.customUnit ?? '');
    setCategory(entry.category);
    if (entry.lastPrice !== undefined) {
      setPriceText(String(entry.lastPrice));
    }
    setShowSuggestions(false);
    setPendingDuplicate(null);
    resolvedRef.current?.focus();
  };

  const resetForm = () => {
    setName('');
    setQuantity('1');
    setPriceText('');
    setPriority('normal');
    setPendingDuplicate(null);
    setError('');
    setShowSuggestions(false);
  };

  const buildDraft = (): ShoppingItemDraft | null => {
    const clean = name.trim();
    if (!clean) {
      setError('Enter an item name.');
      return null;
    }
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      setError('Quantity must be greater than 0.');
      return null;
    }
    const price = priceText.trim() ? Number(priceText) : undefined;
    if (price !== undefined && (!Number.isFinite(price) || price < 0)) {
      setError('Estimated price cannot be negative.');
      return null;
    }
    return {
      listId,
      name: clean,
      quantity: qty,
      unit,
      customUnit: unit === 'custom' ? customUnit.trim() : '',
      category,
      estimatedPrice: price,
      priority,
      source: 'manual',
    };
  };

  const submitDraft = async (forceAddDuplicate = false) => {
    setError('');
    const draft = buildDraft();
    if (!draft) return;

    if (!forceAddDuplicate) {
      const dup = findDuplicateItem(existingItems, draft.name, listId);
      if (dup) {
        setPendingDuplicate(dup);
        return;
      }
    }

    setBusy(true);
    try {
      await onAddItem(draft);
      resetForm();
      resolvedRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add item.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitDraft(false);
  };

  const handleMergeDuplicate = async () => {
    if (!pendingDuplicate) return;
    const qty = Number(quantity);
    const addQty = Number.isFinite(qty) && qty > 0 ? qty : 1;
    setBusy(true);
    try {
      await onIncrementDuplicate(pendingDuplicate, addQty);
      resetForm();
      resolvedRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border border-border bg-card p-3.5 sm:p-4 space-y-3">
      <form onSubmit={handleSubmit} className="space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-2">
          {/* Item Name + Catalogue Auto-complete */}
          <div className="relative flex-1 min-w-0">
            <Input
              ref={resolvedRef}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setPendingDuplicate(null);
                setShowSuggestions(true);
              }}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => {
                window.setTimeout(() => setShowSuggestions(false), 160);
              }}
              placeholder="Add item (e.g. Toned Milk, Onions, Dishwash) — auto-completes from Catalogue"
              aria-label="Item name"
              className="h-11"
            />

            {showSuggestions && suggestions.length > 0 && name.trim().length > 0 && (
              <div
                role="listbox"
                aria-label="Catalogue suggestions"
                className="absolute left-0 right-0 top-full z-30 mt-1 rounded-lg border border-border bg-card shadow-lg divide-y divide-border/70 max-h-60 overflow-y-auto"
              >
                {suggestions.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    role="option"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applyCatalogueSuggestion(entry);
                    }}
                    className="flex w-full min-h-[44px] items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-muted transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-foreground truncate">{entry.name}</div>
                      <div className="text-muted-foreground truncate">
                        {entry.category} · {displayUnit(entry.usualUnit, entry.customUnit)} · Bought {entry.timesBought}x
                      </div>
                    </div>
                    {entry.lastPrice !== undefined && (
                      <span className="font-mono tabular-nums text-foreground shrink-0">
                        {formatInrAmount(entry.lastPrice)}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          <Button type="submit" className="h-11 px-5 shrink-0" disabled={busy}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add Item</span>
          </Button>
        </div>

        {/* Compact inline modifiers */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <Input
            type="number"
            min={0.1}
            step="any"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            aria-label="Quantity"
            placeholder="Qty"
            className="h-10 font-mono tabular-nums"
          />

          <Select
            value={unit}
            onChange={(e) => setUnit(e.target.value as ShoppingUnit)}
            aria-label="Unit"
            className="h-10"
          >
            {SHOPPING_UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </Select>

          <Select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Category"
            className="h-10"
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>

          <Input
            type="number"
            min={0}
            step="any"
            value={priceText}
            onChange={(e) => setPriceText(e.target.value)}
            aria-label="Estimated price per unit in INR"
            placeholder="Est. ₹/unit"
            className="h-10 font-mono tabular-nums"
          />

          <Select
            value={priority}
            onChange={(e) => setPriority(e.target.value as ShoppingPriority)}
            aria-label="Priority"
            className="h-10 col-span-2 sm:col-span-1"
          >
            <option value="normal">Normal priority</option>
            <option value="urgent">Urgent priority</option>
            <option value="low">Low priority</option>
          </Select>
        </div>

        {unit === 'custom' && (
          <Input
            value={customUnit}
            onChange={(e) => setCustomUnit(e.target.value)}
            placeholder="Custom unit label (e.g. bottle, bunch, tray)"
            aria-label="Custom unit"
            className="h-9 max-w-xs"
          />
        )}

        {error && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
      </form>

      {/* Duplicate Detection Banner */}
      {pendingDuplicate && (
        <div
          role="status"
          className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
        >
          <div className="flex items-start gap-2 text-xs">
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <span className="font-semibold text-foreground">
                &ldquo;{pendingDuplicate.name}&rdquo; is already on this list
              </span>
              <span className="text-muted-foreground">
                {' '}
                ({pendingDuplicate.quantity} {displayUnit(pendingDuplicate.unit, pendingDuplicate.customUnit)}
                {pendingDuplicate.checked ? ', currently in cart' : ''}).
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button size="sm" onClick={() => void handleMergeDuplicate()} disabled={busy}>
              Increase Qty (+{quantity || '1'})
            </Button>
            <Button variant="outline" size="sm" onClick={() => void submitDraft(true)} disabled={busy}>
              Add Separately
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setPendingDuplicate(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};
