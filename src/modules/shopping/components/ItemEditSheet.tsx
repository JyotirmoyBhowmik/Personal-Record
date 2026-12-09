import React, { useEffect, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import {
  SHOPPING_UNITS,
  SOURCE_LABELS,
  shoppingItemDraftSchema,
  type ShoppingItem,
  type ShoppingItemDraft,
  type ShoppingList,
  type ShoppingPriority,
  type ShoppingUnit,
} from '../types';
import { Button, Input, Label, Select, Textarea } from '../../../components/ui/primitives';

interface ItemEditSheetProps {
  item: ShoppingItem | null;
  lists: ShoppingList[];
  categories: string[];
  onClose: () => void;
  onSave: (id: string, patch: Partial<ShoppingItemDraft>) => Promise<ShoppingItem>;
  onAddCategory: (name: string) => Promise<string[]>;
  onArchive: (item: ShoppingItem) => Promise<void>;
}

export const ItemEditSheet: React.FC<ItemEditSheetProps> = ({
  item,
  lists,
  categories,
  onClose,
  onSave,
  onAddCategory,
  onArchive,
}) => {
  const [name, setName] = useState('');
  const [listId, setListId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState<ShoppingUnit>('pcs');
  const [customUnit, setCustomUnit] = useState('');
  const [category, setCategory] = useState('Grocery');
  const [newCategory, setNewCategory] = useState('');
  const [estimatedPrice, setEstimatedPrice] = useState('');
  const [actualPrice, setActualPrice] = useState('');
  const [priority, setPriority] = useState<ShoppingPriority>('normal');
  const [brandPreference, setBrandPreference] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!item) return;
    setName(item.name);
    setListId(item.listId);
    setQuantity(String(item.quantity));
    setUnit(item.unit);
    setCustomUnit(item.customUnit ?? '');
    setCategory(item.category);
    setNewCategory('');
    setEstimatedPrice(item.estimatedPrice !== undefined ? String(item.estimatedPrice) : '');
    setActualPrice(item.actualPrice !== undefined ? String(item.actualPrice) : '');
    setPriority(item.priority);
    setBrandPreference(item.brandPreference ?? '');
    setNotes(item.notes ?? '');
    setError('');
  }, [item]);

  if (!item) return null;

  const activeLists = lists.filter((l) => !l.archived);

  const handleCreateCategory = async () => {
    const clean = newCategory.trim();
    if (!clean) return;
    await onAddCategory(clean);
    setCategory(clean);
    setNewCategory('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const qtyNum = Number(quantity);
    const estNum = estimatedPrice.trim() ? Number(estimatedPrice) : undefined;
    const actNum = actualPrice.trim() ? Number(actualPrice) : undefined;

    const draft: ShoppingItemDraft = {
      listId,
      name,
      quantity: qtyNum,
      unit,
      customUnit: unit === 'custom' ? customUnit : '',
      category,
      estimatedPrice: estNum,
      actualPrice: actNum,
      priority,
      brandPreference,
      checked: item.checked,
      notes,
      source: item.source,
      tags: item.tags,
    };

    const parsed = shoppingItemDraftSchema.safeParse(draft);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check the item fields.');
      return;
    }

    setSaving(true);
    try {
      await onSave(item.id, draft);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update item.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${item.name}`}
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-border bg-card p-5 shadow-xl max-h-[90vh] overflow-y-auto space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto h-1.5 w-10 rounded-full bg-border sm:hidden" aria-hidden="true" />
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-foreground">Edit Shopping Item</h3>
            <p className="text-xs text-muted-foreground">
              Source: {SOURCE_LABELS[item.source]}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
            aria-label="Close item edit sheet"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div>
            <Label htmlFor="edit-item-name">Item Name</Label>
            <Input
              id="edit-item-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={Boolean(error)}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <Label htmlFor="edit-item-qty">Quantity</Label>
              <Input
                id="edit-item-qty"
                type="number"
                min={0.1}
                step="any"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="font-mono tabular-nums"
              />
            </div>

            <div>
              <Label htmlFor="edit-item-unit">Unit</Label>
              <Select
                id="edit-item-unit"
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

            <div className="col-span-2 sm:col-span-1">
              <Label htmlFor="edit-item-prio">Priority</Label>
              <Select
                id="edit-item-prio"
                value={priority}
                onChange={(e) => setPriority(e.target.value as ShoppingPriority)}
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="urgent">Urgent</option>
              </Select>
            </div>
          </div>

          {unit === 'custom' && (
            <div>
              <Label htmlFor="edit-item-custom-unit">Custom Unit</Label>
              <Input
                id="edit-item-custom-unit"
                value={customUnit}
                onChange={(e) => setCustomUnit(e.target.value)}
                placeholder="e.g. bottle, bunch, jar"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="edit-item-cat">Category</Label>
              <Select
                id="edit-item-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <Label htmlFor="edit-item-list">Move to List</Label>
              <Select
                id="edit-item-list"
                value={listId}
                onChange={(e) => setListId(e.target.value)}
              >
                {activeLists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {/* Add new custom category inline */}
          <div className="flex items-center gap-2">
            <Input
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value)}
              placeholder="Add custom category (optional)"
              aria-label="New custom category"
              className="h-9 text-xs"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!newCategory.trim()}
              onClick={() => void handleCreateCategory()}
            >
              Add Category
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="edit-item-est">Est. Price (INR / unit)</Label>
              <Input
                id="edit-item-est"
                type="number"
                min={0}
                step="any"
                value={estimatedPrice}
                onChange={(e) => setEstimatedPrice(e.target.value)}
                placeholder="0"
                className="font-mono tabular-nums"
              />
            </div>
            <div>
              <Label htmlFor="edit-item-act">Actual Price (INR / unit)</Label>
              <Input
                id="edit-item-act"
                type="number"
                min={0}
                step="any"
                value={actualPrice}
                onChange={(e) => setActualPrice(e.target.value)}
                placeholder="Optional"
                className="font-mono tabular-nums"
              />
            </div>
          </div>

          <div>
            <Label htmlFor="edit-item-brand">Brand Preference (optional)</Label>
            <Input
              id="edit-item-brand"
              value={brandPreference}
              onChange={(e) => setBrandPreference(e.target.value)}
              placeholder="e.g. Amul, Tata Sampann, Fortune"
            />
          </div>

          <div>
            <Label htmlFor="edit-item-notes">Notes (optional)</Label>
            <Textarea
              id="edit-item-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Pack size, expiry check, alternative..."
            />
          </div>

          {error && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 pt-3 border-t border-border">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-red-600 dark:text-red-400 hover:text-red-700"
              onClick={() => {
                void onArchive(item).then(() => onClose());
              }}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Remove</span>
            </Button>

            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? 'Saving...' : 'Save Item'}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
