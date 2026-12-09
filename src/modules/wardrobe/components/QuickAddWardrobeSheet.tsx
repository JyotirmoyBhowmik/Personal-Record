import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Camera, ChevronDown, ChevronUp, Plus, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { createWardrobeItem, getWardrobeCategories } from '../storage';
import {
  DEFAULT_WARDROBE_CATEGORIES,
  WARDROBE_COLOR_SWATCHES,
  WARDROBE_OCCASIONS,
  WARDROBE_SEASONS,
  wardrobeItemDraftSchema,
  type WardrobeOccasion,
  type WardrobeSeason,
} from '../types';
import { Button, Input, Label, Select } from '../../../components/ui/primitives';
import { cn } from '../../../lib/utils';

interface QuickAddWardrobeSheetProps {
  open: boolean;
  onClose: () => void;
  knownLocations?: string[];
  onSaved?: (itemId: string) => void;
  showOpenModuleLink?: boolean;
}

/**
 * Photo-first Quick Add sheet for Wardrobe:
 * Take or pick a photo, fill minimum fields (name, category, colour);
 * everything else is cleanly tucked under an optional details toggle.
 */
export const QuickAddWardrobeSheet: React.FC<QuickAddWardrobeSheetProps> = ({
  open,
  onClose,
  knownLocations = [],
  onSaved,
  showOpenModuleLink = false,
}) => {
  const navigate = useNavigate();
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [categories, setCategories] = useState<string[]>([...DEFAULT_WARDROBE_CATEGORIES]);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>('Shirt');
  const [colorName, setColorName] = useState<string>('Navy');
  const [colorHex, setColorHex] = useState<string>('#1E3A5F');

  const [showMore, setShowMore] = useState(false);
  const [brand, setBrand] = useState('');
  const [size, setSize] = useState('');
  const [priceText, setPriceText] = useState('');
  const [location, setLocation] = useState('');
  const [season, setSeason] = useState<WardrobeSeason>('All');
  const [occasions, setOccasions] = useState<WardrobeOccasion[]>(['Casual']);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    void getWardrobeCategories().then(setCategories);
  }, [open]);

  useEffect(() => {
    if (!photoFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(photoFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photoFile]);

  if (!open) return null;

  const resetForm = () => {
    setPhotoFile(null);
    setName('');
    setCategory('Shirt');
    setColorName('Navy');
    setColorHex('#1E3A5F');
    setBrand('');
    setSize('');
    setPriceText('');
    setLocation('');
    setSeason('All');
    setOccasions(['Casual']);
    setShowMore(false);
    setErrors({});
  };

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) setPhotoFile(f);
    e.target.value = '';
  };

  const toggleOccasion = (occ: WardrobeOccasion) => {
    setOccasions((prev) =>
      prev.includes(occ) ? prev.filter((x) => x !== occ) : [...prev, occ],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    const parsedPrice = priceText.trim() ? Number(priceText) : undefined;
    const candidate = {
      name: name.trim(),
      category: category.trim(),
      colorName: colorName.trim(),
      colorHex: colorHex.trim(),
      brand: brand.trim(),
      size: size.trim(),
      purchasePrice:
        parsedPrice !== undefined && Number.isFinite(parsedPrice) ? parsedPrice : undefined,
      location: location.trim(),
      season,
      occasions: occasions.length > 0 ? occasions : (['Casual'] as WardrobeOccasion[]),
    };

    const validated = wardrobeItemDraftSchema.safeParse(candidate);
    if (!validated.success) {
      const nextErrs: Record<string, string> = {};
      for (const issue of validated.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!nextErrs[key]) nextErrs[key] = issue.message;
      }
      setErrors(nextErrs);
      return;
    }

    setSaving(true);
    try {
      const created = await createWardrobeItem(candidate, {
        photoFile: photoFile ?? undefined,
      });
      toast.success(`Added "${created.name}" to Wardrobe`);
      resetForm();
      onSaved?.(created.id);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save wardrobe item.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Quick add wardrobe item"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-xl border border-border bg-card p-5 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-foreground">Add Wardrobe Item</h2>
            <p className="text-xs text-muted-foreground">
              Snap or pick a photo, fill name, category, and colour — everything else is optional.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted cursor-pointer"
            aria-label="Close quick add wardrobe"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {/* Photo Picker Zone */}
          <div className="flex items-center gap-3">
            <div className="relative h-24 w-20 shrink-0 overflow-hidden rounded-lg border border-border bg-muted/50 flex items-center justify-center">
              {previewUrl ? (
                <>
                  <img
                    src={previewUrl}
                    alt="Selected garment preview"
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setPhotoFile(null)}
                    aria-label="Remove selected photo"
                    className="absolute top-1 right-1 inline-flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </>
              ) : (
                <span
                  className="h-8 w-8 rounded-full border border-border"
                  style={{ backgroundColor: colorHex }}
                  aria-hidden="true"
                />
              )}
            </div>

            <div className="flex-1 space-y-2">
              <div className="flex flex-wrap gap-2">
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handlePhotoChange}
                  className="hidden"
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoChange}
                  className="hidden"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => cameraInputRef.current?.click()}
                >
                  <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                  Take Photo
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Pick Photo
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Compressed locally to max 1024 px and stored privately in IndexedDB.
              </p>
            </div>
          </div>

          {/* Minimum Required Fields: Name, Category, Colour */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <Label htmlFor="qa-w-name">Item Name *</Label>
              <Input
                id="qa-w-name"
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Oxford Navy Button-Down, Linen Kurta"
                aria-invalid={Boolean(errors.name)}
                aria-describedby={errors.name ? 'qa-w-name-err' : undefined}
              />
              {errors.name && (
                <p id="qa-w-name-err" className="mt-1 text-xs text-red-600 dark:text-red-400">
                  {errors.name}
                </p>
              )}
            </div>

            <div>
              <Label htmlFor="qa-w-cat">Category *</Label>
              <Select
                id="qa-w-cat"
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
              <Label htmlFor="qa-w-color-name">Colour *</Label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label="Colour hex swatch"
                  value={/^#[0-9a-fA-F]{6}$/.test(colorHex) ? colorHex : '#1E3A5F'}
                  onChange={(e) => setColorHex(e.target.value.toUpperCase())}
                  className="h-9 w-10 shrink-0 cursor-pointer rounded-md border border-input bg-background p-0.5"
                />
                <Input
                  id="qa-w-color-name"
                  value={colorName}
                  onChange={(e) => setColorName(e.target.value)}
                  placeholder="e.g. Navy"
                  aria-invalid={Boolean(errors.colorName)}
                />
              </div>
              {errors.colorName && (
                <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.colorName}</p>
              )}
            </div>
          </div>

          {/* Swatch Quick Picks */}
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Common clothing colours">
            {WARDROBE_COLOR_SWATCHES.slice(0, 14).map((sw) => {
              const selected =
                colorName.toLowerCase() === sw.name.toLowerCase() &&
                colorHex.toLowerCase() === sw.hex.toLowerCase();
              return (
                <button
                  key={sw.name}
                  type="button"
                  title={sw.name}
                  aria-label={`Select colour ${sw.name}`}
                  onClick={() => {
                    setColorName(sw.name);
                    setColorHex(sw.hex);
                  }}
                  className={cn(
                    'h-7 w-7 rounded-full border transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    selected ? 'border-primary ring-2 ring-primary/40 scale-105' : 'border-border',
                  )}
                  style={{ backgroundColor: sw.hex }}
                />
              );
            })}
          </div>

          {/* Expandable Optional Details */}
          <div className="border-t border-border pt-3">
            <button
              type="button"
              onClick={() => setShowMore((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {showMore ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{showMore ? 'Hide optional details' : 'Add optional details (brand, price, location, season)'}</span>
            </button>

            {showMore && (
              <div className="mt-3 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="qa-w-brand">Brand</Label>
                    <Input
                      id="qa-w-brand"
                      value={brand}
                      onChange={(e) => setBrand(e.target.value)}
                      placeholder="e.g. Fabindia, Uniqlo"
                    />
                  </div>
                  <div>
                    <Label htmlFor="qa-w-size">Size</Label>
                    <Input
                      id="qa-w-size"
                      value={size}
                      onChange={(e) => setSize(e.target.value)}
                      placeholder="e.g. L, 40, UK 9"
                    />
                  </div>
                  <div>
                    <Label htmlFor="qa-w-price">Price (INR)</Label>
                    <Input
                      id="qa-w-price"
                      type="number"
                      min={0}
                      step="any"
                      value={priceText}
                      onChange={(e) => setPriceText(e.target.value)}
                      placeholder="e.g. 2499"
                      className="font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <Label htmlFor="qa-w-season">Season</Label>
                    <Select
                      id="qa-w-season"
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
                  <Label htmlFor="qa-w-loc">Storage Location</Label>
                  <Input
                    id="qa-w-loc"
                    list="qa-wardrobe-locations"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. Master Almirah · Shelf 2"
                  />
                  {knownLocations.length > 0 && (
                    <datalist id="qa-wardrobe-locations">
                      {knownLocations.map((loc) => (
                        <option key={loc} value={loc} />
                      ))}
                    </datalist>
                  )}
                </div>

                <div>
                  <Label>Occasions</Label>
                  <div className="flex flex-wrap gap-1.5 mt-1">
                    {WARDROBE_OCCASIONS.map((occ) => {
                      const active = occasions.includes(occ);
                      return (
                        <button
                          key={occ}
                          type="button"
                          onClick={() => toggleOccasion(occ)}
                          className={cn(
                            'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                            active
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-border bg-background text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {occ}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
            {showOpenModuleLink ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigate('/personal/wardrobe');
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline cursor-pointer"
              >
                <span>Open Wardrobe</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving || !name.trim()}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {saving ? 'Saving...' : 'Save Item'}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
