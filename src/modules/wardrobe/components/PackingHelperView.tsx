import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Luggage,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  generatePackingChecklist,
  type PackingChecklistEntry,
  type TripWeather,
} from '../engine';
import { savePackingChecklistToNotesVault } from '../storage';
import {
  WARDROBE_OCCASIONS,
  type WardrobeItem,
  type WardrobeOccasion,
} from '../types';
import { Button, Card, Input, Label, SegmentedTabs } from '../../../components/ui/primitives';
import { cn } from '../../../lib/utils';

interface PackingHelperViewProps {
  items: WardrobeItem[];
}

export const PackingHelperView: React.FC<PackingHelperViewProps> = ({ items }) => {
  const [days, setDays] = useState(4);
  const [weather, setWeather] = useState<TripWeather>('mild');
  const [occasions, setOccasions] = useState<WardrobeOccasion[]>(['Casual', 'Travel']);
  const [listTitle, setListTitle] = useState('4-Day Trip Packing List');
  const [checklist, setChecklist] = useState<PackingChecklistEntry[]>(() =>
    generatePackingChecklist(items, { days: 4, weather: 'mild', occasions: ['Casual', 'Travel'] }),
  );
  const [customItemText, setCustomItemText] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [savedNoteId, setSavedNoteId] = useState<string | null>(null);

  const toggleOccasion = (occ: WardrobeOccasion) => {
    setOccasions((prev) =>
      prev.includes(occ) ? prev.filter((x) => x !== occ) : [...prev, occ],
    );
  };

  const handleGenerate = () => {
    const safeDays = Math.max(1, Math.min(30, Number(days) || 3));
    const next = generatePackingChecklist(items, {
      days: safeDays,
      weather,
      occasions: occasions.length ? occasions : ['Casual'],
    });
    setChecklist(next);
    setListTitle(`${safeDays}-Day ${weather.charAt(0).toUpperCase() + weather.slice(1)} Trip Packing List`);
    setSavedNoteId(null);
    toast.success(`Suggested ${next.length} checklist items from your wardrobe`);
  };

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customItemText.trim()) return;
    setChecklist((prev) => [
      ...prev,
      {
        id: `custom-${Date.now()}`,
        label: customItemText.trim(),
        category: 'Other',
        quantity: 1,
        checked: false,
      },
    ]);
    setCustomItemText('');
  };

  const handleSaveToNotesVault = async () => {
    if (checklist.length === 0) return;
    setSavingNote(true);
    try {
      const note = await savePackingChecklistToNotesVault(
        listTitle,
        checklist,
        `${days} days · Weather: ${weather} · Occasions: ${occasions.join(', ')}`,
      );
      setSavedNoteId(note.id);
      toast.success(`Saved "${note.title}" to Notes Vault`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save to Notes Vault.');
    } finally {
      setSavingNote(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Rule-Based Trip Parameters */}
      <Card className="lg:col-span-5 p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Luggage className="h-4 w-4 text-primary" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-foreground">Trip Packing Rules</h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Deterministic checklist built from your wardrobe stock — prefers clean items matching weather and occasions.
        </p>

        <div>
          <Label htmlFor="pack-days">Trip Length (Days)</Label>
          <Input
            id="pack-days"
            type="number"
            min={1}
            max={30}
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="font-mono tabular-nums"
          />
        </div>

        <div>
          <Label>Expected Weather</Label>
          <SegmentedTabs<TripWeather>
            value={weather}
            onChange={setWeather}
            options={[
              { value: 'hot', label: 'Hot' },
              { value: 'mild', label: 'Mild' },
              { value: 'cold', label: 'Cold' },
              { value: 'rainy', label: 'Rainy' },
            ]}
          />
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
                    'rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer',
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

        <Button size="sm" onClick={handleGenerate} className="w-full">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Generate Checklist from Wardrobe
        </Button>
      </Card>

      {/* Right: Editable Checklist + Save to Notes Vault */}
      <Card className="lg:col-span-7 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-border pb-4">
          <div className="flex-1 min-w-0">
            <Label htmlFor="pack-title">Packing List Title</Label>
            <Input
              id="pack-title"
              value={listTitle}
              onChange={(e) => setListTitle(e.target.value)}
            />
          </div>
          <Button
            size="sm"
            disabled={savingNote || checklist.length === 0}
            onClick={() => void handleSaveToNotesVault()}
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            {savingNote ? 'Saving...' : 'Save to Notes Vault'}
          </Button>
        </div>

        {savedNoteId && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3.5 py-2.5 text-xs">
            <span className="font-medium text-emerald-700 dark:text-emerald-300">
              Saved as a Packing List in Notes Vault.
            </span>
            <Link
              to={`/personal/notes-vault?record=${encodeURIComponent(savedNoteId)}`}
              className="inline-flex items-center gap-1 font-medium text-primary hover:underline shrink-0"
            >
              <span>Open in Notes Vault</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        )}

        <ul className="divide-y divide-border/70">
          {checklist.map((entry) => (
            <li key={entry.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <input
                  type="checkbox"
                  checked={entry.checked}
                  onChange={() =>
                    setChecklist((prev) =>
                      prev.map((x) => (x.id === entry.id ? { ...x, checked: !x.checked } : x)),
                    )
                  }
                  className="mt-1 h-4 w-4 accent-primary cursor-pointer shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <input
                    type="text"
                    value={entry.label}
                    onChange={(e) =>
                      setChecklist((prev) =>
                        prev.map((x) => (x.id === entry.id ? { ...x, label: e.target.value } : x)),
                      )
                    }
                    aria-label="Edit checklist item"
                    className={cn(
                      'w-full bg-transparent text-sm text-foreground focus:outline-none focus:underline',
                      entry.checked && 'line-through text-muted-foreground',
                    )}
                  />
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                    <span>{entry.category}</span>
                    {entry.location && <span>· {entry.location}</span>}
                    {entry.statusWarning && (
                      <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
                        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                        {entry.statusWarning}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setChecklist((prev) => prev.filter((x) => x.id !== entry.id))}
                aria-label={`Remove ${entry.label}`}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>

        <form onSubmit={handleAddCustom} className="flex items-center gap-2 pt-2 border-t border-border">
          <Input
            value={customItemText}
            onChange={(e) => setCustomItemText(e.target.value)}
            placeholder="Add extra item (e.g. Sunglasses, Umbrella, Charger)"
          />
          <Button type="submit" variant="outline" size="sm" disabled={!customItemText.trim()}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add
          </Button>
        </form>
      </Card>
    </div>
  );
};
