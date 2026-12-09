import React, { useMemo, useState } from 'react';
import { Copy, Plus, RotateCcw, ShoppingCart } from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, Input, Label, Select } from '../../components/ui/primitives';
import { addToShopping } from '../../core/shoppingIntegration';
import { useModuleState } from '../../hooks/useModuleState';
import { generateId } from '../../lib/utils';

type DayName = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';
type MealSlot = 'Breakfast' | 'Lunch' | 'Dinner';

interface Recipe {
  id: string;
  name: string;
  ingredients: { item: string; category: string }[];
}

interface MealState {
  recipes: Recipe[];
  plan: Record<DayName, Record<MealSlot, string>>;
  checkedItems: string[];
}

const DAYS: DayName[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const SLOTS: MealSlot[] = ['Breakfast', 'Lunch', 'Dinner'];

const DEFAULT_MEALS: MealState = {
  recipes: [
    { id: 'r1', name: 'Poha with Peanuts', ingredients: [{ item: 'Flattened rice (Poha)', category: 'Grains' }, { item: 'Peanuts', category: 'Pantry' }, { item: 'Onions', category: 'Produce' }, { item: 'Curry leaves', category: 'Produce' }] },
    { id: 'r2', name: 'Dal Tadka & Jeera Rice', ingredients: [{ item: 'Toor dal', category: 'Grains' }, { item: 'Basmati rice', category: 'Grains' }, { item: 'Tomatoes', category: 'Produce' }, { item: 'Ghee', category: 'Dairy' }] },
    { id: 'r3', name: 'Paneer Bhurji & Roti', ingredients: [{ item: 'Paneer (250g)', category: 'Dairy' }, { item: 'Whole wheat atta', category: 'Grains' }, { item: 'Capsicum', category: 'Produce' }, { item: 'Onions', category: 'Produce' }] },
    { id: 'r4', name: 'Moong Dal Chilla', ingredients: [{ item: 'Yellow moong dal', category: 'Grains' }, { item: 'Ginger', category: 'Produce' }, { item: 'Green chillies', category: 'Produce' }, { item: 'Curd', category: 'Dairy' }] },
    { id: 'r5', name: 'Macher Jhol & Steamed Rice', ingredients: [{ item: 'Rohu fish (500g)', category: 'Protein' }, { item: 'Potatoes', category: 'Produce' }, { item: 'Mustard oil', category: 'Pantry' }, { item: 'Basmati rice', category: 'Grains' }] },
    { id: 'r6', name: 'Khichdi & Roasted Papad', ingredients: [{ item: 'Basmati rice', category: 'Grains' }, { item: 'Yellow moong dal', category: 'Grains' }, { item: 'Mixed vegetables', category: 'Produce' }, { item: 'Ghee', category: 'Dairy' }] },
  ],
  plan: {
    Mon: { Breakfast: 'r1', Lunch: 'r2', Dinner: 'r3' },
    Tue: { Breakfast: 'r4', Lunch: 'r5', Dinner: 'r6' },
    Wed: { Breakfast: 'r1', Lunch: 'r2', Dinner: 'r3' },
    Thu: { Breakfast: 'r4', Lunch: 'r2', Dinner: 'r6' },
    Fri: { Breakfast: 'r1', Lunch: 'r5', Dinner: 'r3' },
    Sat: { Breakfast: 'r4', Lunch: 'r2', Dinner: 'r5' },
    Sun: { Breakfast: 'r1', Lunch: 'r5', Dinner: 'r6' },
  },
  checkedItems: [],
};

export const MealPlannerModule: React.FC = () => {
  const { data, setData, replace } = useModuleState<MealState>('meal-planner', DEFAULT_MEALS);
  const [recipeName, setRecipeName] = useState('');
  const [ingredientsCsv, setIngredientsCsv] = useState('');
  const [ingCategory, setIngCategory] = useState('Produce');

  const groceryByCategory = useMemo(() => {
    const counts = new Map<string, { item: string; category: string; count: number }>();
    const recipeMap = new Map(data.recipes.map((r) => [r.id, r]));

    for (const day of DAYS) {
      for (const slot of SLOTS) {
        const rid = data.plan[day]?.[slot];
        const recipe = rid ? recipeMap.get(rid) : null;
        if (!recipe) continue;
        for (const ing of recipe.ingredients) {
          const key = ing.item.toLowerCase();
          const cur = counts.get(key);
          if (cur) cur.count += 1;
          else counts.set(key, { item: ing.item, category: ing.category, count: 1 });
        }
      }
    }

    const grouped: Record<string, { item: string; count: number }[]> = {};
    for (const entry of counts.values()) {
      if (!grouped[entry.category]) grouped[entry.category] = [];
      grouped[entry.category].push({ item: entry.item, count: entry.count });
    }
    return grouped;
  }, [data]);

  const handleAddRecipe = (e: React.FormEvent) => {
    e.preventDefault();
    if (!recipeName.trim() || !ingredientsCsv.trim()) return;
    const ingredients = ingredientsCsv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((item) => ({ item, category: ingCategory }));
    const id = generateId();
    setData((prev) => ({ ...prev, recipes: [...prev.recipes, { id, name: recipeName.trim(), ingredients }] }));
    setRecipeName('');
    setIngredientsCsv('');
    toast.success('Recipe added to planner menu.');
  };

  const toggleItem = (item: string) => {
    setData((prev) => ({
      ...prev,
      checkedItems: prev.checkedItems.includes(item)
        ? prev.checkedItems.filter((x) => x !== item)
        : [...prev.checkedItems, item],
    }));
  };

  const copyShoppingList = () => {
    const lines: string[] = [];
    for (const [cat, list] of Object.entries(groceryByCategory)) {
      const unchecked = list.filter((i) => !data.checkedItems.includes(i.item));
      if (unchecked.length === 0) continue;
      lines.push(`${cat}:`);
      for (const i of unchecked) lines.push(`- ${i.item}${i.count > 1 ? ` (x${i.count} meals)` : ''}`);
    }
    void navigator.clipboard.writeText(lines.join('\n'));
    toast.success('Unchecked grocery list copied to clipboard.');
  };

  const [sendingToShopping, setSendingToShopping] = useState(false);

  const sendUncheckedToShopping = async () => {
    const categoryMap: Record<string, string> = {
      Produce: 'Vegetables and fruit',
      Dairy: 'Dairy',
      Grains: 'Grocery',
      Pantry: 'Grocery',
      Protein: 'Grocery',
    };
    const toSend: { item: string; category: string; count: number }[] = [];
    for (const [cat, list] of Object.entries(groceryByCategory)) {
      for (const entry of list) {
        if (!data.checkedItems.includes(entry.item)) {
          toSend.push({
            item: entry.item,
            category: categoryMap[cat] ?? 'Grocery',
            count: entry.count,
          });
        }
      }
    }
    if (toSend.length === 0) {
      toast.info('All grocery items are already checked.');
      return;
    }
    setSendingToShopping(true);
    try {
      let added = 0;
      let merged = 0;
      for (const entry of toSend) {
        const res = await addToShopping({
          name: entry.item,
          quantity: 1,
          category: entry.category,
          priority: 'normal',
          notes: entry.count > 1 ? `Needed for ${entry.count} weekly meals` : 'From Meal Planner',
          source: 'kitchen-low-stock',
        });
        if (res.duplicateMerged) merged += 1;
        else added += 1;
      }
      toast.success(
        `Sent to Shopping Quick list: ${added} added${merged > 0 ? `, ${merged} updated` : ''}.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send to Shopping.');
    } finally {
      setSendingToShopping(false);
    }
  };

  return (
    <ModuleShell
      moduleId="meal-planner"
      exportData={data}
      onImportData={(inc) => {
        if (inc && typeof inc === 'object' && 'plan' in inc) void replace(inc as MealState);
      }}
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Weekly Meal Grid */}
        <div className="lg:col-span-8 space-y-6">
          <Card className="overflow-hidden">
            <div className="border-b border-border px-5 py-3.5">
              <h2 className="text-sm font-semibold text-foreground">Weekly Meal Plan</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                    <th className="px-3 py-2 text-left font-medium w-16">Day</th>
                    {SLOTS.map((s) => (
                      <th key={s} className="px-3 py-2 text-left font-medium">
                        {s}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {DAYS.map((day) => (
                    <tr key={day}>
                      <td className="px-3 py-2 font-semibold text-foreground">{day}</td>
                      {SLOTS.map((slot) => (
                        <td key={slot} className="px-2 py-2">
                          <Select
                            aria-label={`${day} ${slot}`}
                            value={data.plan[day]?.[slot] || ''}
                            onChange={(e) =>
                              setData((prev) => ({
                                ...prev,
                                plan: {
                                  ...prev.plan,
                                  [day]: { ...prev.plan[day], [slot]: e.target.value },
                                },
                              }))
                            }
                            className="h-8 text-xs"
                          >
                            <option value="">— Skip / Dine Out —</option>
                            {data.recipes.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                          </Select>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="p-5">
            <h2 className="text-sm font-semibold text-foreground mb-3">Add Custom Recipe</h2>
            <form onSubmit={handleAddRecipe} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <Label htmlFor="mp-name">Dish Name</Label>
                <Input id="mp-name" value={recipeName} onChange={(e) => setRecipeName(e.target.value)} placeholder="e.g. Rajma Chawal" required />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="mp-ing">Ingredients (comma-separated)</Label>
                <Input id="mp-ing" value={ingredientsCsv} onChange={(e) => setIngredientsCsv(e.target.value)} placeholder="Rajma, Onions, Tomatoes, Basmati rice" required />
              </div>
              <div>
                <Label htmlFor="mp-cat">Default Aisle</Label>
                <Select id="mp-cat" value={ingCategory} onChange={(e) => setIngCategory(e.target.value)}>
                  <option value="Produce">Produce</option>
                  <option value="Grains">Grains &amp; Pulses</option>
                  <option value="Dairy">Dairy</option>
                  <option value="Protein">Protein</option>
                  <option value="Pantry">Pantry &amp; Spices</option>
                </Select>
              </div>
              <div className="sm:col-span-4 flex justify-end">
                <Button type="submit" size="sm">
                  <Plus className="h-4 w-4" />
                  Save Recipe
                </Button>
              </div>
            </form>
          </Card>
        </div>

        {/* Auto-Generated Grocery List */}
        <div className="lg:col-span-4">
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">Generated Grocery List</h2>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  disabled={sendingToShopping}
                  onClick={() => void sendUncheckedToShopping()}
                >
                  <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                  {sendingToShopping ? 'Sending...' : 'Send to Shopping'}
                </Button>
                <Button variant="outline" size="sm" onClick={copyShoppingList}>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setData((p) => ({ ...p, checkedItems: [] }))}
                  title="Uncheck all"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>

            <div className="space-y-4">
              {Object.entries(groceryByCategory).map(([cat, list]) => (
                <div key={cat} className="space-y-1.5">
                  <h3 className="text-xs font-semibold text-muted-foreground">{cat}</h3>
                  {list.map((entry) => {
                    const checked = data.checkedItems.includes(entry.item);
                    return (
                      <label
                        key={entry.item}
                        className="flex items-center justify-between gap-2 text-xs py-1 cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleItem(entry.item)}
                            className="accent-primary"
                          />
                          <span className={checked ? 'line-through text-muted-foreground' : 'text-foreground'}>
                            {entry.item}
                          </span>
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">×{entry.count}</span>
                      </label>
                    );
                  })}
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </ModuleShell>
  );
};
