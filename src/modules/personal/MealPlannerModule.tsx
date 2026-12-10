'use client';

import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Plus,
  Repeat,
  RotateCcw,
  ShoppingCart,
  Sparkles,
  Star,
  Trash2,
  UtensilsCrossed,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  SegmentedTabs,
  Select,
  Textarea,
} from '../../components/ui/primitives';
import { addToShopping } from '../../core/shoppingIntegration';
import { useDbModuleCollection } from '../../hooks/useDbModuleCollection';
import { db } from '../../lib/db';
import {
  buildMealPlanCsvRows,
  buildRepeatWeekSlots,
  computePantrySubtractedGroceryList,
  getMondayOfWeek,
  mapGroceryCategoryToShopping,
  MEAL_DAYS,
  MEAL_SLOTS,
  parseIngredientLine,
  parseMealPlanCsvRow,
  shiftWeekStart,
  STARTER_INDIAN_MEAL_RECIPES,
  type MealDayOfWeek,
  type MealPlanSlotRecord,
  type MealRecipeIngredient,
  type MealRecipeRecord,
  type MealSlotType,
  type PantryStockSnapshot,
} from '../../lib/engines/mealPlannerEngine';
import type { ShoppingUnit } from '../shopping/types';

type MealTab = 'planner' | 'recipes' | 'groceries';

interface RawPgRow {
  id: string;
  [key: string]: unknown;
}

function normalizeIsoDate(val: unknown): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val.toISOString().slice(0, 10);
  const str = String(val ?? '').trim();
  const match = str.match(/^\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : getMondayOfWeek();
}

function toMealRecipe(row: RawPgRow): MealRecipeRecord {
  const rawIng = Array.isArray(row.ingredients) ? row.ingredients : [];
  const ingredients: MealRecipeIngredient[] = rawIng
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return null;
      const e = entry as Record<string, unknown>;
      const name = String(e.name ?? e.item ?? '').trim();
      if (!name) return null;
      return {
        name,
        quantity: Number(e.quantity ?? 1) || 1,
        unit: String(e.unit ?? 'pcs'),
        category: String(e.category ?? 'Grocery'),
      };
    })
    .filter((x): x is MealRecipeIngredient => Boolean(x));

  return {
    id: String(row.id),
    title: String(row.title ?? row.name ?? 'Untitled Recipe'),
    cuisine: String(row.cuisine ?? 'Indian'),
    prepMinutes: Number(row.prepMinutes ?? row.prep_minutes ?? 30) || 30,
    servings: Number(row.servings ?? 2) || 2,
    isFavourite: Boolean(row.isFavourite ?? row.is_favourite),
    instructions: typeof row.instructions === 'string' ? row.instructions : undefined,
    ingredients,
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    archived: Boolean(row.archived ?? row.archivedAt ?? row.archived_at),
  };
}

function toMealPlanSlot(row: RawPgRow): MealPlanSlotRecord {
  const rawDay = String(row.dayOfWeek ?? row.day_of_week ?? 'monday').toLowerCase() as MealDayOfWeek;
  const rawSlot = String(row.mealSlot ?? row.meal_slot ?? 'lunch').toLowerCase() as MealSlotType;
  const rawStatus = String(row.status ?? 'planned').toLowerCase();

  return {
    id: String(row.id),
    weekStartDate: normalizeIsoDate(row.weekStartDate ?? row.week_start_date),
    dayOfWeek: MEAL_DAYS.some((d) => d.value === rawDay) ? rawDay : 'monday',
    mealSlot: MEAL_SLOTS.some((s) => s.value === rawSlot) ? rawSlot : 'lunch',
    recipeId: row.recipeId ? String(row.recipeId) : row.recipe_id ? String(row.recipe_id) : null,
    dishName: String(row.dishName ?? row.dish_name ?? 'Planned Meal'),
    status: rawStatus === 'cooked' || rawStatus === 'skipped' ? rawStatus : 'planned',
    meta:
      row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
        ? (row.meta as Record<string, unknown>)
        : undefined,
    archived: Boolean(row.archived ?? row.archivedAt ?? row.archived_at),
  };
}

function toShoppingUnit(unit: string): { unit: ShoppingUnit; customUnit?: string } {
  const valid: ShoppingUnit[] = ['pcs', 'kg', 'g', 'L', 'ml', 'pack', 'dozen'];
  const found = valid.find((u) => u.toLowerCase() === unit.toLowerCase());
  if (found) return { unit: found };
  return { unit: 'custom', customUnit: unit };
}

export const MealPlannerModule: React.FC = () => {
  const mealCollection = useDbModuleCollection<RawPgRow>({
    moduleId: 'meal-planner',
    apiSlug: 'meal-planner',
  });
  const recipeCollection = useDbModuleCollection<RawPgRow>({
    moduleId: 'kitchen-recipes',
    apiSlug: 'kitchen-recipes',
  });
  const pantryPgCollection = useDbModuleCollection<RawPgRow>({
    moduleId: 'kitchen',
    apiSlug: 'kitchen',
  });
  const dexiePantryItems = useLiveQuery(() => db.kitchenItems.toArray(), [], []) ?? [];

  const [activeTab, setActiveTab] = useState<MealTab>('planner');
  const [selectedWeek, setSelectedWeek] = useState<string>(() => getMondayOfWeek());
  const [favouritesOnly, setFavouritesOnly] = useState(false);
  const [checkedKeys, setCheckedKeys] = useState<string[]>([]);
  const [sendingToShopping, setSendingToShopping] = useState(false);
  const [repeatingWeek, setRepeatingWeek] = useState(false);

  // Add Recipe Form State
  const [recipeTitle, setRecipeTitle] = useState('');
  const [recipeCuisine, setRecipeCuisine] = useState('Indian');
  const [recipePrepMin, setRecipePrepMin] = useState('30');
  const [recipeServings, setRecipeServings] = useState('2');
  const [recipeCategory, setRecipeCategory] = useState('Grocery');
  const [recipeIngredientsText, setRecipeIngredientsText] = useState('');
  const [recipeInstructions, setRecipeInstructions] = useState('');
  const [recipeFavourite, setRecipeFavourite] = useState(false);

  const recipes = useMemo(
    () =>
      recipeCollection.items
        .map(toMealRecipe)
        .filter((r) => !r.archived)
        .sort((a, b) => Number(b.isFavourite) - Number(a.isFavourite) || a.title.localeCompare(b.title)),
    [recipeCollection.items],
  );

  const visibleRecipesForSelect = useMemo(
    () => (favouritesOnly ? recipes.filter((r) => r.isFavourite) : recipes),
    [recipes, favouritesOnly],
  );

  const allSlots = useMemo(
    () => mealCollection.items.map(toMealPlanSlot).filter((s) => !s.archived),
    [mealCollection.items],
  );

  const weekSlots = useMemo(
    () => allSlots.filter((s) => s.weekStartDate === selectedWeek),
    [allSlots, selectedWeek],
  );

  const previousWeekDate = useMemo(() => shiftWeekStart(selectedWeek, -1), [selectedWeek]);
  const previousWeekSlots = useMemo(
    () => allSlots.filter((s) => s.weekStartDate === previousWeekDate),
    [allSlots, previousWeekDate],
  );

  // Combine Postgres kitchen items with Dexie kitchen items (preferring Postgres when present)
  const pantrySnapshots: PantryStockSnapshot[] = useMemo(() => {
    const byKey = new Map<string, PantryStockSnapshot>();
    for (const d of dexiePantryItems) {
      if (d.archived) continue;
      byKey.set(d.name.toLowerCase(), {
        id: d.id,
        name: d.name,
        quantity: d.currentQuantity,
        unit: d.unit,
        archived: d.archived,
      });
    }
    for (const pg of pantryPgCollection.items) {
      if (pg.archived || pg.archivedAt || pg.archived_at) continue;
      const name = String(pg.name ?? '').trim();
      if (!name) continue;
      byKey.set(name.toLowerCase(), {
        id: String(pg.id),
        name,
        quantity: Number(pg.quantity ?? 0) || 0,
        unit: String(pg.unit ?? 'pcs'),
        archived: false,
      });
    }
    return Array.from(byKey.values());
  }, [dexiePantryItems, pantryPgCollection.items]);

  const grocerySummary = useMemo(
    () => computePantrySubtractedGroceryList(weekSlots, recipes, pantrySnapshots),
    [weekSlots, recipes, pantrySnapshots],
  );

  const slotLookup = useMemo(() => {
    const map = new Map<string, MealPlanSlotRecord>();
    for (const slot of weekSlots) {
      map.set(`${slot.dayOfWeek}:${slot.mealSlot}`, slot);
    }
    return map;
  }, [weekSlots]);

  const handleAssignSlot = async (day: MealDayOfWeek, mealSlot: MealSlotType, recipeId: string) => {
    const existing = slotLookup.get(`${day}:${mealSlot}`);
    if (!recipeId) {
      if (existing) {
        await mealCollection.deleteItem(existing.id);
      }
      return;
    }
    const recipe = recipes.find((r) => r.id === recipeId);
    if (!recipe) return;

    if (existing) {
      await mealCollection.updateItem(existing.id, {
        recipeId: recipe.id,
        dishName: recipe.title,
        status: 'planned',
      });
    } else {
      await mealCollection.createItem({
        weekStartDate: selectedWeek,
        dayOfWeek: day,
        mealSlot,
        recipeId: recipe.id,
        dishName: recipe.title,
        status: 'planned',
      });
    }
  };

  const handleRepeatLastWeek = async () => {
    if (previousWeekSlots.length === 0) {
      toast.info(`No meals found in the previous week (${previousWeekDate}) to repeat.`);
      return;
    }
    setRepeatingWeek(true);
    try {
      const clones = buildRepeatWeekSlots(previousWeekSlots, selectedWeek);
      let applied = 0;
      for (const clone of clones) {
        const existing = slotLookup.get(`${clone.dayOfWeek}:${clone.mealSlot}`);
        if (existing) {
          await mealCollection.updateItem(existing.id, {
            recipeId: clone.recipeId,
            dishName: clone.dishName,
            status: 'planned',
          });
        } else {
          await mealCollection.createItem(clone as unknown as Record<string, unknown>);
        }
        applied += 1;
      }
      toast.success(`Repeated ${applied} meal slots from week of ${previousWeekDate}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to repeat last week.');
    } finally {
      setRepeatingWeek(false);
    }
  };

  const handleSeedStarters = async () => {
    const existingTitles = new Set(recipes.map((r) => r.title.toLowerCase()));
    let added = 0;
    for (const starter of STARTER_INDIAN_MEAL_RECIPES) {
      if (existingTitles.has(starter.title.toLowerCase())) continue;
      await recipeCollection.createItem({
        title: starter.title,
        cuisine: starter.cuisine,
        prepMinutes: starter.prepMinutes,
        servings: starter.servings,
        isFavourite: starter.isFavourite,
        instructions: starter.instructions ?? '',
        ingredients: starter.ingredients,
        tags: starter.tags ?? [],
      });
      added += 1;
    }
    if (added > 0) toast.success(`Loaded ${added} Indian starter recipes.`);
    else toast.info('All starter recipes are already in your library.');
  };

  const handleAddRecipe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recipeTitle.trim() || !recipeIngredientsText.trim()) return;
    const rawParts = recipeIngredientsText
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const ingredients = rawParts
      .map((line) => parseIngredientLine(line, recipeCategory))
      .filter((x): x is MealRecipeIngredient => Boolean(x));

    if (ingredients.length === 0) {
      toast.error('Add at least one ingredient (e.g. "Toor dal 200 g, Tomatoes 150 g").');
      return;
    }

    await recipeCollection.createItem({
      title: recipeTitle.trim(),
      cuisine: recipeCuisine.trim() || 'Indian',
      prepMinutes: Math.max(5, Number(recipePrepMin) || 30),
      servings: Math.max(1, Number(recipeServings) || 2),
      isFavourite: recipeFavourite,
      instructions: recipeInstructions.trim() || null,
      ingredients,
      tags: ['meal-planner'],
    });
    setRecipeTitle('');
    setRecipeIngredientsText('');
    setRecipeInstructions('');
    setRecipeFavourite(false);
    toast.success('Recipe saved to Postgres.');
  };

  const handleToggleFavourite = async (recipe: MealRecipeRecord) => {
    await recipeCollection.updateItem(recipe.id, { isFavourite: !recipe.isFavourite });
  };

  const handleDeleteRecipe = async (recipe: MealRecipeRecord) => {
    await recipeCollection.deleteItem(recipe.id);
    toast.info(`Removed recipe "${recipe.title}".`);
  };

  const toggleCheckedKey = (key: string) => {
    setCheckedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const handleCopyPlainText = () => {
    const unchecked = grocerySummary.needed.filter((item) => !checkedKeys.includes(item.key));
    if (unchecked.length === 0) {
      toast.info('Nothing left to buy — Pantry covers all checked items.');
      return;
    }
    const lines = [`Grocery List (Week of ${selectedWeek}, Pantry-Subtracted):`];
    for (const item of unchecked) {
      lines.push(
        `- ${item.name}: ${item.toBuyQty} ${item.unit}` +
          (item.inPantryQty > 0 ? ` (have ${item.inPantryQty} ${item.unit} in pantry)` : ''),
      );
    }
    void navigator.clipboard.writeText(lines.join('\n'));
    toast.success('Grocery list copied to clipboard.');
  };

  const handleSendDeficitToShopping = async () => {
    const toSend = grocerySummary.needed.filter((item) => !checkedKeys.includes(item.key));
    if (toSend.length === 0) {
      toast.info('All required ingredients are already in Pantry or checked off.');
      return;
    }
    setSendingToShopping(true);
    try {
      let added = 0;
      let merged = 0;
      for (const item of toSend) {
        const { unit, customUnit } = toShoppingUnit(item.unit);
        const res = await addToShopping({
          name: item.name,
          quantity: item.toBuyQty,
          unit,
          customUnit,
          category: mapGroceryCategoryToShopping(item.category),
          priority: 'normal',
          notes:
            item.inPantryQty > 0
              ? `Meal Plan (${selectedWeek}): need ${item.requiredQty} ${item.unit}, have ${item.inPantryQty} ${item.unit}`
              : `Meal Plan (${selectedWeek}) · ${item.mealCount} meal(s)`,
          source: 'kitchen-low-stock',
        });
        if (res.duplicateMerged) merged += 1;
        else added += 1;
      }
      toast.success(
        `Sent to Shopping Quick list: ${added} added${merged > 0 ? `, ${merged} merged` : ''}.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send to Shopping.');
    } finally {
      setSendingToShopping(false);
    }
  };

  const exportPayload = useMemo(
    () => ({
      version: 2,
      exportedAt: new Date().toISOString(),
      recipes,
      slots: allSlots,
    }),
    [recipes, allSlots],
  );

  const handleImportJson = async (incoming: unknown) => {
    if (!incoming || typeof incoming !== 'object') return;
    const obj = incoming as { recipes?: unknown[]; slots?: unknown[] };
    let importedRecipes = 0;
    let importedSlots = 0;
    if (Array.isArray(obj.recipes)) {
      for (const r of obj.recipes) {
        if (!r || typeof r !== 'object') continue;
        const rec = r as Record<string, unknown>;
        const title = String(rec.title ?? rec.name ?? '').trim();
        if (!title) continue;
        await recipeCollection.createItem({
          title,
          cuisine: String(rec.cuisine ?? 'Indian'),
          prepMinutes: Number(rec.prepMinutes ?? 30) || 30,
          servings: Number(rec.servings ?? 2) || 2,
          isFavourite: Boolean(rec.isFavourite),
          instructions: typeof rec.instructions === 'string' ? rec.instructions : null,
          ingredients: Array.isArray(rec.ingredients) ? rec.ingredients : [],
        });
        importedRecipes += 1;
      }
    }
    if (Array.isArray(obj.slots)) {
      for (const s of obj.slots) {
        if (!s || typeof s !== 'object') continue;
        const slot = s as Record<string, unknown>;
        const dishName = String(slot.dishName ?? '').trim();
        if (!dishName) continue;
        await mealCollection.createItem({
          weekStartDate: normalizeIsoDate(slot.weekStartDate),
          dayOfWeek: String(slot.dayOfWeek ?? 'monday').toLowerCase(),
          mealSlot: String(slot.mealSlot ?? 'lunch').toLowerCase(),
          recipeId: typeof slot.recipeId === 'string' ? slot.recipeId : null,
          dishName,
          status: String(slot.status ?? 'planned'),
        });
        importedSlots += 1;
      }
    }
    toast.success(`Imported ${importedRecipes} recipes and ${importedSlots} meal slots.`);
  };

  const handleImportCsv = async (rows: Record<string, string>[]) => {
    let added = 0;
    for (const row of rows) {
      const parsed = parseMealPlanCsvRow(row);
      if (!parsed) continue;
      await mealCollection.createItem(parsed as unknown as Record<string, unknown>);
      added += 1;
    }
    toast.success(`Imported ${added} meal slots from CSV.`);
  };

  return (
    <ModuleShell
      moduleId="meal-planner"
      exportData={exportPayload}
      onImportData={(inc) => void handleImportJson(inc)}
      getCsvRows={() => buildMealPlanCsvRows(allSlots)}
      onImportCsv={(rows) => void handleImportCsv(rows)}
    >
      <div className="space-y-6">
        {/* Top Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Card className="p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Meals This Week
            </p>
            <p className="mt-1 text-xl font-bold tabular-nums text-foreground">
              {weekSlots.length} <span className="text-xs font-normal text-muted-foreground">/ 21</span>
            </p>
          </Card>
          <Card className="p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Recipes / Favourites
            </p>
            <p className="mt-1 text-xl font-bold tabular-nums text-foreground">
              {recipes.length}{' '}
              <span className="text-xs font-normal text-amber-600 dark:text-amber-400">
                ({recipes.filter((r) => r.isFavourite).length} fav)
              </span>
            </p>
          </Card>
          <Card className="p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Covered by Pantry
            </p>
            <p className="mt-1 text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {grocerySummary.coveredByPantryCount}
            </p>
          </Card>
          <Card className="p-3.5">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              To Buy (Deficit)
            </p>
            <p className="mt-1 text-xl font-bold tabular-nums text-foreground">
              {grocerySummary.toBuyCount}
            </p>
          </Card>
        </div>

        {/* Navigation & Week Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedTabs
            value={activeTab}
            onChange={setActiveTab}
            options={[
              { value: 'planner', label: 'Weekly Planner' },
              { value: 'recipes', label: `Recipes (${recipes.length})` },
              { value: 'groceries', label: `Grocery List (${grocerySummary.toBuyCount})` },
            ]}
          />

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-md border border-border bg-card">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSelectedWeek((w) => shiftWeekStart(w, -1))}
                aria-label="Previous week"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="px-2.5 text-xs font-medium text-foreground inline-flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
                Week of {selectedWeek}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSelectedWeek((w) => shiftWeekStart(w, 1))}
                aria-label="Next week"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>

            <Button
              variant="outline"
              size="sm"
              disabled={repeatingWeek}
              onClick={() => void handleRepeatLastWeek()}
            >
              <Repeat className="h-3.5 w-3.5" />
              {repeatingWeek ? 'Repeating...' : 'Repeat Last Week'}
            </Button>

            {recipes.length === 0 && (
              <Button size="sm" onClick={() => void handleSeedStarters()}>
                <Sparkles className="h-3.5 w-3.5" />
                Load Indian Starters
              </Button>
            )}
          </div>
        </div>

        {/* TAB 1: WEEKLY PLANNER */}
        {activeTab === 'planner' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 space-y-4">
              {recipes.length === 0 ? (
                <EmptyState
                  title="No recipes in your meal library yet"
                  description="Load the Indian starter pack (Poha, Dal Tadka, Paneer Bhurji, Macher Jhol, Khichdi) or add your own recipes with ingredient quantities."
                  action={
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => void handleSeedStarters()}>
                        <Sparkles className="h-3.5 w-3.5" />
                        Load Indian Starter Recipes
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => setActiveTab('recipes')}>
                        <Plus className="h-3.5 w-3.5" />
                        Add Custom Recipe
                      </Button>
                    </div>
                  }
                />
              ) : (
                <Card className="overflow-hidden">
                  <div className="border-b border-border px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-foreground">
                      Monday – Sunday Meal Grid
                    </h2>
                    <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={favouritesOnly}
                        onChange={(e) => setFavouritesOnly(e.target.checked)}
                        className="accent-primary"
                      />
                      Show favourites only
                    </label>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                          <th className="px-3 py-2 text-left font-medium w-16">Day</th>
                          {MEAL_SLOTS.map((slot) => (
                            <th key={slot.value} className="px-3 py-2 text-left font-medium">
                              {slot.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {MEAL_DAYS.map((day) => (
                          <tr key={day.value}>
                            <td className="px-3 py-2 font-semibold text-foreground">{day.short}</td>
                            {MEAL_SLOTS.map((slot) => {
                              const current = slotLookup.get(`${day.value}:${slot.value}`);
                              return (
                                <td key={slot.value} className="px-2 py-2">
                                  <Select
                                    aria-label={`${day.label} ${slot.label}`}
                                    value={current?.recipeId ?? ''}
                                    onChange={(e) =>
                                      void handleAssignSlot(day.value, slot.value, e.target.value)
                                    }
                                    className="h-8 text-xs"
                                  >
                                    <option value="">— Skip / Dine Out —</option>
                                    {visibleRecipesForSelect.map((r) => (
                                      <option key={r.id} value={r.id}>
                                        {r.isFavourite ? '★ ' : ''}
                                        {r.title}
                                      </option>
                                    ))}
                                  </Select>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}
            </div>

            {/* Side Panel: Live Pantry-Subtracted Grocery Summary */}
            <div className="lg:col-span-4">
              <Card className="p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">Smart Grocery Deficit</h2>
                    <p className="text-[11px] text-muted-foreground">
                      Subtracts live Pantry stock ({pantrySnapshots.length} tracked items)
                    </p>
                  </div>
                  <Button
                    size="sm"
                    disabled={sendingToShopping || grocerySummary.toBuyCount === 0}
                    onClick={() => void handleSendDeficitToShopping()}
                  >
                    <ShoppingCart className="h-3.5 w-3.5" />
                    {sendingToShopping ? 'Sending...' : 'Send to Shopping'}
                  </Button>
                </div>

                {grocerySummary.totalRequiredIngredients === 0 ? (
                  <p className="text-xs text-muted-foreground py-4 text-center">
                    Assign recipes to this week&apos;s slots to generate a Pantry-subtracted grocery list.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {grocerySummary.needed.length > 0 ? (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Need to Buy ({grocerySummary.needed.length})
                        </p>
                        {grocerySummary.needed.map((item) => {
                          const checked = checkedKeys.includes(item.key);
                          return (
                            <label
                              key={item.key}
                              className="flex items-start justify-between gap-2 text-xs py-1 cursor-pointer border-b border-border/50 last:border-0"
                            >
                              <span className="inline-flex items-start gap-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleCheckedKey(item.key)}
                                  className="mt-0.5 accent-primary"
                                />
                                <span>
                                  <span
                                    className={
                                      checked ? 'line-through text-muted-foreground' : 'text-foreground font-medium'
                                    }
                                  >
                                    {item.name}
                                  </span>
                                  {item.inPantryQty > 0 && (
                                    <span className="block text-[10px] text-muted-foreground">
                                      Need {item.requiredQty} {item.unit} · Have {item.inPantryQty} {item.unit}
                                    </span>
                                  )}
                                </span>
                              </span>
                              <span className="font-mono text-[11px] font-semibold text-foreground shrink-0">
                                {item.toBuyQty} {item.unit}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        Your Pantry covers every ingredient planned for this week!
                      </div>
                    )}

                    {grocerySummary.covered.length > 0 && (
                      <div className="pt-2 border-t border-border space-y-1">
                        <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                          Already in Pantry ({grocerySummary.covered.length})
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {grocerySummary.covered.map((item) => (
                            <Badge key={item.key} tone="ok">
                              {item.name} ({item.inPantryQty} {item.unit})
                            </Badge>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-1.5 pt-2">
                      <Button variant="outline" size="sm" onClick={handleCopyPlainText}>
                        <Copy className="h-3.5 w-3.5" />
                        Copy Text
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setCheckedKeys([])}
                        title="Reset checkmarks"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                )}
              </Card>
            </div>
          </div>
        )}

        {/* TAB 2: RECIPES & FAVOURITES */}
        {activeTab === 'recipes' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5">
              <Card className="p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-foreground">Add Recipe</h2>
                  <Button variant="outline" size="sm" onClick={() => void handleSeedStarters()}>
                    <Sparkles className="h-3.5 w-3.5" />
                    Starter Pack
                  </Button>
                </div>
                <form onSubmit={(e) => void handleAddRecipe(e)} className="space-y-3">
                  <div>
                    <Label htmlFor="rec-title">Dish Name</Label>
                    <Input
                      id="rec-title"
                      value={recipeTitle}
                      onChange={(e) => setRecipeTitle(e.target.value)}
                      placeholder="e.g. Rajma Chawal"
                      required
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <Label htmlFor="rec-cuisine">Cuisine</Label>
                      <Input
                        id="rec-cuisine"
                        value={recipeCuisine}
                        onChange={(e) => setRecipeCuisine(e.target.value)}
                      />
                    </div>
                    <div>
                      <Label htmlFor="rec-prep">Prep (min)</Label>
                      <Input
                        id="rec-prep"
                        type="number"
                        min={5}
                        value={recipePrepMin}
                        onChange={(e) => setRecipePrepMin(e.target.value)}
                      />
                    </div>
                    <div>
                      <Label htmlFor="rec-serv">Servings</Label>
                      <Input
                        id="rec-serv"
                        type="number"
                        min={1}
                        value={recipeServings}
                        onChange={(e) => setRecipeServings(e.target.value)}
                      />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="rec-cat">Default Ingredient Category</Label>
                    <Select
                      id="rec-cat"
                      value={recipeCategory}
                      onChange={(e) => setRecipeCategory(e.target.value)}
                    >
                      <option value="Produce">Produce</option>
                      <option value="Grains">Grains &amp; Pulses</option>
                      <option value="Dairy">Dairy</option>
                      <option value="Protein">Protein</option>
                      <option value="Pantry">Pantry &amp; Spices</option>
                      <option value="Grocery">Grocery</option>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="rec-ing">Ingredients with Quantities (one per line or comma)</Label>
                    <Textarea
                      id="rec-ing"
                      rows={4}
                      value={recipeIngredientsText}
                      onChange={(e) => setRecipeIngredientsText(e.target.value)}
                      placeholder={'Rajma 250 g\nBasmati Rice 250 g\nOnions 150 g\nTomatoes 200 g'}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="rec-notes">Notes / Instructions (optional)</Label>
                    <Input
                      id="rec-notes"
                      value={recipeInstructions}
                      onChange={(e) => setRecipeInstructions(e.target.value)}
                      placeholder="Soak overnight, pressure cook 4 whistles"
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={recipeFavourite}
                      onChange={(e) => setRecipeFavourite(e.target.checked)}
                      className="accent-primary"
                    />
                    Mark as Favourite
                  </label>
                  <div className="flex justify-end">
                    <Button type="submit" size="sm">
                      <Plus className="h-4 w-4" />
                      Save Recipe
                    </Button>
                  </div>
                </form>
              </Card>
            </div>

            <div className="lg:col-span-7 space-y-3">
              {recipes.length === 0 ? (
                <EmptyState
                  title="No recipes saved yet"
                  description="Save your regular home meals with ingredient quantities so the weekly grocery generator can subtract what's already in your Pantry."
                  action={
                    <Button size="sm" onClick={() => void handleSeedStarters()}>
                      <Sparkles className="h-3.5 w-3.5" />
                      Load Indian Starter Recipes
                    </Button>
                  }
                />
              ) : (
                recipes.map((recipe) => (
                  <Card key={recipe.id} className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <UtensilsCrossed className="h-4 w-4 text-muted-foreground" />
                          <h3 className="text-sm font-semibold text-foreground">{recipe.title}</h3>
                          <Badge tone="neutral">{recipe.cuisine}</Badge>
                          <span className="text-[11px] text-muted-foreground">
                            {recipe.prepMinutes}m · {recipe.servings} serv
                          </span>
                        </div>
                        {recipe.instructions && (
                          <p className="mt-1 text-xs text-muted-foreground">{recipe.instructions}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleToggleFavourite(recipe)}
                          aria-label={recipe.isFavourite ? 'Remove favourite' : 'Mark favourite'}
                        >
                          <Star
                            className={`h-4 w-4 ${
                              recipe.isFavourite
                                ? 'fill-amber-500 text-amber-500'
                                : 'text-muted-foreground'
                            }`}
                          />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleDeleteRecipe(recipe)}
                          aria-label={`Delete ${recipe.title}`}
                        >
                          <Trash2 className="h-4 w-4 text-muted-foreground" />
                        </Button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {recipe.ingredients.map((ing, idx) => (
                        <Badge key={`${recipe.id}-ing-${idx}`} tone="neutral">
                          {ing.name}: {ing.quantity} {ing.unit}
                        </Badge>
                      ))}
                    </div>
                  </Card>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB 3: FULL PANTRY-SUBTRACTED GROCERY LIST */}
        {activeTab === 'groceries' && (
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  Pantry-Subtracted Grocery Breakdown — Week of {selectedWeek}
                </h2>
                <p className="text-xs text-muted-foreground">
                  Aggregates all planned recipe quantities and subtracts matching Pantry items before sending deficits to Shopping.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  disabled={sendingToShopping || grocerySummary.toBuyCount === 0}
                  onClick={() => void handleSendDeficitToShopping()}
                >
                  <ShoppingCart className="h-3.5 w-3.5" />
                  {sendingToShopping ? 'Sending...' : `Send ${grocerySummary.toBuyCount} Item(s) to Shopping`}
                </Button>
                <Button variant="outline" size="sm" onClick={handleCopyPlainText}>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Plain Text
                </Button>
              </div>
            </div>

            {grocerySummary.totalRequiredIngredients === 0 ? (
              <EmptyState
                title="No grocery items generated for this week"
                description="Assign recipes in the Weekly Planner tab first, or repeat last week's plan."
                action={
                  <Button size="sm" onClick={() => setActiveTab('planner')}>
                    Open Weekly Planner
                  </Button>
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                      <th className="px-3 py-2 text-left font-medium">Ingredient</th>
                      <th className="px-3 py-2 text-left font-medium">Category</th>
                      <th className="px-3 py-2 text-right font-medium">Required</th>
                      <th className="px-3 py-2 text-right font-medium">In Pantry</th>
                      <th className="px-3 py-2 text-right font-medium">To Buy</th>
                      <th className="px-3 py-2 text-left font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {[...grocerySummary.needed, ...grocerySummary.covered].map((item) => (
                      <tr key={item.key}>
                        <td className="px-3 py-2 font-medium text-foreground">
                          {item.name}
                          <span className="ml-1.5 text-[11px] text-muted-foreground">
                            ({item.mealCount}×)
                          </span>
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">{item.category}</td>
                        <td className="px-3 py-2 text-right font-mono">
                          {item.requiredQty} {item.unit}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-emerald-700 dark:text-emerald-400">
                          {item.inPantryQty} {item.unit}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">
                          {item.toBuyQty} {item.unit}
                        </td>
                        <td className="px-3 py-2">
                          {item.coveredByPantry ? (
                            <Badge tone="ok">In Pantry</Badge>
                          ) : (
                            <Badge tone="warn">Need to Buy</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}
      </div>
    </ModuleShell>
  );
};
