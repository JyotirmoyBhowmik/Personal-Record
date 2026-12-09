import React, { useEffect, useState } from 'react';
import { Backpack, ImagePlus, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  createPersonalThing,
  getPersonalThingCategories,
} from '../storage';
import {
  DEFAULT_PERSONAL_THING_CATEGORIES,
  type PersonalThing,
} from '../types';
import { db } from '../../../lib/db';

interface QuickAddThingSheetProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (thing: PersonalThing) => void;
}

export const QuickAddThingSheet: React.FC<QuickAddThingSheetProps> = ({
  open,
  onClose,
  onCreated,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>('Gadgets');
  const [currentLocation, setCurrentLocation] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [carryItem, setCarryItem] = useState(false);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [categories, setCategories] = useState<string[]>([...DEFAULT_PERSONAL_THING_CATEGORIES]);
  const [locations, setLocations] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void (async () => {
      const [cats, existing] = await Promise.all([
        getPersonalThingCategories(),
        db.personalThings.toArray(),
      ]);
      if (!active) return;
      setCategories(cats);
      const locs = Array.from(
        new Set(existing.map((t) => t.currentLocation?.trim()).filter(Boolean) as string[]),
      ).sort((a, b) => a.localeCompare(b));
      setLocations(locs);
    })();
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !currentLocation.trim()) return;
    setSaving(true);
    try {
      const priceNum = purchasePrice.trim() ? Number(purchasePrice) : undefined;
      const created = await createPersonalThing(
        {
          name: name.trim(),
          category,
          currentLocation: currentLocation.trim(),
          purchasePrice:
            priceNum !== undefined && Number.isFinite(priceNum) && priceNum >= 0
              ? priceNum
              : undefined,
          carryItem,
        },
        {
          photoFiles: photoFile ? [{ blob: photoFile, name: photoFile.name }] : undefined,
        },
      );
      toast.success(`Added "${created.name}" (${created.currentLocation})`);
      setName('');
      setCurrentLocation('');
      setPurchasePrice('');
      setCarryItem(false);
      setPhotoFile(null);
      onCreated?.(created);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add item.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-add-thing-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-3" />
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Backpack className="w-5 h-5" />
            </div>
            <div>
              <h2
                id="quick-add-thing-title"
                className="text-base font-semibold text-slate-900 dark:text-white"
              >
                Quick Add Personal Thing
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Save name, category, and where it lives
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Item name *
            </label>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Sony WH-1000XM5, Passport, YubiKey 5C"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Category *
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Purchase price (INR, optional)
              </label>
              <input
                type="number"
                min={0}
                step="1"
                value={purchasePrice}
                onChange={(e) => setPurchasePrice(e.target.value)}
                placeholder="e.g. 24990"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Current location *
            </label>
            <input
              type="text"
              required
              list="quick-add-thing-locations"
              value={currentLocation}
              onChange={(e) => setCurrentLocation(e.target.value)}
              placeholder="e.g. Black bag, Study drawer 2, Safe locker"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <datalist id="quick-add-thing-locations">
              {locations.map((loc) => (
                <option key={loc} value={loc} />
              ))}
            </datalist>
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <label className="min-h-[44px] flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={carryItem}
                onChange={(e) => setCarryItem(e.target.checked)}
                className="w-4 h-4 rounded accent-indigo-600"
              />
              <span>Everyday carry (EDC)</span>
            </label>

            <label className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer">
              <ImagePlus className="w-4 h-4" />
              <span className="truncate max-w-[120px]">
                {photoFile ? photoFile.name : 'Add photo'}
              </span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-medium"
            >
              {saving ? 'Saving...' : 'Save item'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
