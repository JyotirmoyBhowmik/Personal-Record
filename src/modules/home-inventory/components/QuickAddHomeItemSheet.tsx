import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Camera, Home, X } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { toast } from 'sonner';
import { db } from '../../../lib/db';
import {
  createHomeItem,
  ensureDefaultHomeRooms,
  getHomeCategories,
} from '../storage';
import {
  DEFAULT_HOME_CATEGORIES,
  STUDY_DEVICE_TYPES,
  type HomeRoom,
  type StudyDeviceType,
} from '../types';

interface QuickAddHomeItemSheetProps {
  open: boolean;
  onClose: () => void;
  defaultRoomId?: string;
  defaultZoneId?: string;
  showOpenModuleLink?: boolean;
}

export const QuickAddHomeItemSheet: React.FC<QuickAddHomeItemSheetProps> = ({
  open,
  onClose,
  defaultRoomId,
  defaultZoneId,
  showOpenModuleLink = false,
}) => {
  const [categories, setCategories] = useState<string[]>([...DEFAULT_HOME_CATEGORIES]);
  const [roomId, setRoomId] = useState(defaultRoomId ?? '');
  const [zoneId, setZoneId] = useState(defaultZoneId ?? '');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Furniture');
  const [brand, setBrand] = useState('');
  const [price, setPrice] = useState('');
  const [warrantyExpiry, setWarrantyExpiry] = useState('');
  const [deviceType, setDeviceType] = useState<StudyDeviceType>('Laptop');
  const [applyStudyDefaults, setApplyStudyDefaults] = useState(true);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const rooms = useLiveQuery(async () => {
    if (!open) return [] as HomeRoom[];
    const list = await db.homeRooms.toArray();
    return list
      .filter((r) => !r.archived && r.type !== 'kitchen-link')
      .sort((a, b) => a.order - b.order);
  }, [open], [] as HomeRoom[]);

  useEffect(() => {
    if (!open) return;
    void ensureDefaultHomeRooms().catch(() => {});
    void getHomeCategories().then(setCategories).catch(() => {});
    setName('');
    setBrand('');
    setPrice('');
    setWarrantyExpiry('');
    setPhotoFile(null);
    setError('');
    if (defaultRoomId) setRoomId(defaultRoomId);
    if (defaultZoneId) setZoneId(defaultZoneId);
  }, [open, defaultRoomId, defaultZoneId]);

  useEffect(() => {
    if (!open) return;
    if (!roomId && rooms.length > 0) {
      setRoomId(defaultRoomId || rooms[0].id);
    }
  }, [open, roomId, rooms, defaultRoomId]);

  const selectedRoom = rooms.find((r) => r.id === roomId);
  const isStudyOrIt = selectedRoom?.type === 'study' || category === 'Network and IT';

  useEffect(() => {
    if (selectedRoom?.type === 'study') {
      setCategory('Network and IT');
    }
  }, [selectedRoom?.type]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('Item name is required.');
      return;
    }
    if (!roomId) {
      setError('Select a room.');
      return;
    }

    const parsedPrice = price.trim() ? Number(price) : undefined;
    if (parsedPrice !== undefined && (!Number.isFinite(parsedPrice) || parsedPrice < 0)) {
      setError('Enter a valid price in INR.');
      return;
    }

    setSaving(true);
    try {
      await createHomeItem(
        {
          roomId,
          zoneId: zoneId || undefined,
          name: name.trim(),
          category,
          brand: brand.trim() || undefined,
          quantity: 1,
          condition: 'Good',
          status: 'In use',
          purchasePrice: parsedPrice,
          warrantyExpiry: warrantyExpiry || undefined,
          tags: [],
          itDetails: isStudyOrIt ? { deviceType } : undefined,
        },
        {
          photoFiles: photoFile ? [{ blob: photoFile, name: photoFile.name }] : undefined,
          applyStudyDefaults: isStudyOrIt && applyStudyDefaults,
        },
      );
      toast.success(`Added "${name.trim()}" to ${selectedRoom?.name ?? 'Home Inventory'}`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save item.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-add-home-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Home className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
            <h2
              id="quick-add-home-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Quick Add Home Item
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick add"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div>
            <label
              htmlFor="qa-home-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
            >
              Item name *
            </label>
            <input
              id="qa-home-name"
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. LG 55-inch OLED TV, Ubiquiti UniFi Switch"
              className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="qa-home-room"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Room *
              </label>
              <select
                id="qa-home-room"
                value={roomId}
                onChange={(e) => {
                  setRoomId(e.target.value);
                  setZoneId('');
                }}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              >
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="qa-home-zone"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Zone (optional)
              </label>
              <select
                id="qa-home-zone"
                value={zoneId}
                onChange={(e) => setZoneId(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="">Whole room</option>
                {(selectedRoom?.zones ?? []).map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="qa-home-cat"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Category
              </label>
              <select
                id="qa-home-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="qa-home-price"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Price (INR)
              </label>
              <input
                id="qa-home-price"
                type="number"
                min="0"
                step="1"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="e.g. 24990"
                className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {isStudyOrIt && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-2.5">
              <div>
                <label
                  htmlFor="qa-home-device"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Study / IT Device Type
                </label>
                <select
                  id="qa-home-device"
                  value={deviceType}
                  onChange={(e) => setDeviceType(e.target.value as StudyDeviceType)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                >
                  {STUDY_DEVICE_TYPES.map((dt) => (
                    <option key={dt} value={dt}>
                      {dt}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyStudyDefaults}
                  onChange={(e) => setApplyStudyDefaults(e.target.checked)}
                  className="h-4 w-4 rounded accent-teal-600"
                />
                <span>Auto-add recommended IT maintenance reminders</span>
              </label>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="qa-home-brand"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Brand (optional)
              </label>
              <input
                id="qa-home-brand"
                type="text"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="e.g. Daikin, APC, LG"
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="qa-home-warranty"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Warranty until
              </label>
              <input
                id="qa-home-warranty"
                type="date"
                value={warrantyExpiry}
                onChange={(e) => setWarrantyExpiry(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="qa-home-photo"
              className="flex items-center gap-2 min-h-[44px] px-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60"
            >
              <Camera className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              <span className="truncate">
                {photoFile ? photoFile.name : 'Attach photo (optional, compressed locally)'}
              </span>
              <input
                id="qa-home-photo"
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>

          {error && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            {showOpenModuleLink ? (
              <Link
                to="/personal/home-inventory"
                onClick={onClose}
                className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
              >
                Open Home Inventory
              </Link>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] px-4 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Item'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
