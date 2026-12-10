import Decimal from 'decimal.js';

export type MealDayOfWeek =
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday';

export type MealSlotType = 'breakfast' | 'lunch' | 'dinner';

export const MEAL_DAYS: { value: MealDayOfWeek; short: string; label: string }[] = [
  { value: 'monday', short: 'Mon', label: 'Monday' },
  { value: 'tuesday', short: 'Tue', label: 'Tuesday' },
  { value: 'wednesday', short: 'Wed', label: 'Wednesday' },
  { value: 'thursday', short: 'Thu', label: 'Thursday' },
  { value: 'friday', short: 'Fri', label: 'Friday' },
  { value: 'saturday', short: 'Sat', label: 'Saturday' },
  { value: 'sunday', short: 'Sun', label: 'Sunday' },
];

export const MEAL_SLOTS: { value: MealSlotType; label: string }[] = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'lunch', label: 'Lunch' },
  { value: 'dinner', label: 'Dinner' },
];

export interface MealRecipeIngredient {
  name: string;
  quantity: number;
  unit: string;
  category: string;
}

export interface MealRecipeRecord {
  id: string;
  title: string;
  cuisine: string;
  prepMinutes: number;
  servings: number;
  isFavourite: boolean;
  instructions?: string;
  ingredients: MealRecipeIngredient[];
  tags?: string[];
  archived?: boolean;
}

export interface MealPlanSlotRecord {
  id: string;
  weekStartDate: string; // YYYY-MM-DD (Monday)
  dayOfWeek: MealDayOfWeek;
  mealSlot: MealSlotType;
  recipeId?: string | null;
  dishName: string;
  status: 'planned' | 'cooked' | 'skipped';
  meta?: Record<string, unknown>;
  archived?: boolean;
}

export interface PantryStockSnapshot {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  archived?: boolean;
}

export interface AggregatedGroceryItem {
  key: string;
  name: string;
  category: string;
  unit: string;
  requiredQty: number;
  inPantryQty: number;
  toBuyQty: number;
  mealCount: number;
  matchedPantryName?: string;
  coveredByPantry: boolean;
}

export interface PantrySubtractedGrocerySummary {
  needed: AggregatedGroceryItem[];
  covered: AggregatedGroceryItem[];
  totalRequiredIngredients: number;
  coveredByPantryCount: number;
  toBuyCount: number;
}

export function normalizeFoodKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function getMondayOfWeek(date: Date = new Date()): string {
  const copy = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = copy.getUTCDay(); // 0=Sun, 1=Mon
  const diff = day === 0 ? -6 : 1 - day;
  copy.setUTCDate(copy.getUTCDate() + diff);
  return copy.toISOString().slice(0, 10);
}

export function shiftWeekStart(weekStartDate: string, deltaWeeks: number): string {
  const base = new Date(`${weekStartDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return getMondayOfWeek();
  base.setUTCDate(base.getUTCDate() + deltaWeeks * 7);
  return base.toISOString().slice(0, 10);
}

function normalizeUnit(unit: string): string {
  const clean = unit.trim().toLowerCase();
  if (clean === 'kilogram' || clean === 'kilograms' || clean === 'kgs') return 'kg';
  if (clean === 'gram' || clean === 'grams' || clean === 'gm' || clean === 'gms') return 'g';
  if (clean === 'liter' || clean === 'litre' || clean === 'liters' || clean === 'litres' || clean === 'l')
    return 'L';
  if (clean === 'milliliter' || clean === 'millilitre' || clean === 'mls') return 'ml';
  if (clean === 'piece' || clean === 'pieces' || clean === 'pc') return 'pcs';
  if (clean === 'packet' || clean === 'packets' || clean === 'packs' || clean === 'pkt') return 'pack';
  if (clean === 'doz' || clean === 'dozens') return 'dozen';
  return clean === 'l' ? 'L' : clean || 'pcs';
}

/**
 * Converts a quantity from `fromUnit` into `toUnit` when units are compatible
 * (g <-> kg, ml <-> L). Returns null if incompatible.
 */
export function convertQuantityUnit(qty: number, fromUnit: string, toUnit: string): number | null {
  const f = normalizeUnit(fromUnit);
  const t = normalizeUnit(toUnit);
  const dec = new Decimal(Number.isFinite(qty) ? qty : 0);
  if (f === t) return dec.toDecimalPlaces(3).toNumber();
  if (f === 'g' && t === 'kg') return dec.div(1000).toDecimalPlaces(3).toNumber();
  if (f === 'kg' && t === 'g') return dec.mul(1000).toDecimalPlaces(3).toNumber();
  if (f === 'ml' && t === 'L') return dec.div(1000).toDecimalPlaces(3).toNumber();
  if (f === 'L' && t === 'ml') return dec.mul(1000).toDecimalPlaces(3).toNumber();
  return null;
}

/**
 * Parses an ingredient string like:
 * - "Toor dal 0.5 kg"
 * - "Paneer: 250 g"
 * - "Onions"
 */
export function parseIngredientLine(
  rawLine: string,
  defaultCategory = 'Grocery',
): MealRecipeIngredient | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;

  // Format: "Name : qty unit" or "Name - qty unit" or "Name qty unit"
  const match = trimmed.match(
    /^(.+?)[\s:-]+(\d+(?:\.\d+)?)\s*(kg|kgs|g|gm|gms|L|l|ml|pcs|pc|pack|packs|pkt|dozen|bottle|jar)\b/i,
  );
  if (match) {
    const name = match[1].replace(/[:,-]+$/, '').trim();
    const quantity = Number(match[2]);
    const unit = normalizeUnit(match[3]);
    if (name && Number.isFinite(quantity) && quantity > 0) {
      return { name, quantity, unit, category: defaultCategory };
    }
  }

  return {
    name: trimmed,
    quantity: 1,
    unit: 'pcs',
    category: defaultCategory,
  };
}

export function mapGroceryCategoryToShopping(category: string): string {
  const lower = category.toLowerCase();
  if (lower.includes('produce') || lower.includes('veg') || lower.includes('fruit')) {
    return 'Vegetables and fruit';
  }
  if (lower.includes('dairy') || lower.includes('milk') || lower.includes('paneer')) {
    return 'Dairy';
  }
  return 'Grocery';
}

function findMatchingPantryItem(
  ingredientName: string,
  pantryItems: readonly PantryStockSnapshot[],
): PantryStockSnapshot | undefined {
  const target = normalizeFoodKey(ingredientName);
  if (!target) return undefined;
  const active = pantryItems.filter((p) => !p.archived);
  const exact = active.find((p) => normalizeFoodKey(p.name) === target);
  if (exact) return exact;
  return active.find((p) => {
    const pKey = normalizeFoodKey(p.name);
    if (!pKey) return false;
    return (
      (pKey.length >= 4 && target.includes(pKey)) ||
      (target.length >= 4 && pKey.includes(target))
    );
  });
}

/**
 * Aggregates every ingredient needed for the planned week's meals, converts compatible
 * metric units (g <-> kg, ml <-> L), subtracts existing Pantry stock using exact
 * Decimal arithmetic, and returns both `needed` (to send to Shopping) and `covered`.
 */
export function computePantrySubtractedGroceryList(
  weekSlots: readonly MealPlanSlotRecord[],
  recipes: readonly MealRecipeRecord[],
  pantryItems: readonly PantryStockSnapshot[],
): PantrySubtractedGrocerySummary {
  const recipeMap = new Map(recipes.filter((r) => !r.archived).map((r) => [r.id, r]));

  interface Acc {
    key: string;
    name: string;
    category: string;
    unit: string;
    requiredDec: Decimal;
    mealCount: number;
  }

  const aggregated = new Map<string, Acc>();

  for (const slot of weekSlots) {
    if (slot.archived || slot.status === 'skipped') continue;
    const recipe = slot.recipeId ? recipeMap.get(slot.recipeId) : undefined;
    if (!recipe) continue;

    for (const ing of recipe.ingredients) {
      const name = String(ing.name ?? '').trim();
      if (!name) continue;
      const key = normalizeFoodKey(name);
      if (!key) continue;
      const unit = normalizeUnit(ing.unit || 'pcs');
      const qty = Number(ing.quantity ?? 1) > 0 ? Number(ing.quantity) : 1;

      const existing = aggregated.get(key);
      if (!existing) {
        aggregated.set(key, {
          key,
          name,
          category: ing.category || 'Grocery',
          unit,
          requiredDec: new Decimal(qty),
          mealCount: 1,
        });
      } else {
        existing.mealCount += 1;
        const converted = convertQuantityUnit(qty, unit, existing.unit);
        if (converted !== null) {
          existing.requiredDec = existing.requiredDec.plus(converted);
        } else if (existing.unit === 'g' && unit === 'kg') {
          existing.requiredDec = existing.requiredDec.div(1000).plus(qty);
          existing.unit = 'kg';
        } else {
          // Incompatible units fallback: sum count directly
          existing.requiredDec = existing.requiredDec.plus(qty);
        }
      }
    }
  }

  const needed: AggregatedGroceryItem[] = [];
  const covered: AggregatedGroceryItem[] = [];

  for (const acc of aggregated.values()) {
    // Auto-promote large gram/ml totals to kg/L for cleaner shopping quantities
    let displayUnit = acc.unit;
    let requiredDec = acc.requiredDec;
    if (displayUnit === 'g' && requiredDec.gte(1000)) {
      requiredDec = requiredDec.div(1000);
      displayUnit = 'kg';
    } else if (displayUnit === 'ml' && requiredDec.gte(1000)) {
      requiredDec = requiredDec.div(1000);
      displayUnit = 'L';
    }

    const match = findMatchingPantryItem(acc.name, pantryItems);
    let inPantryDec = new Decimal(0);
    if (match && Number(match.quantity) > 0) {
      const convertedStock = convertQuantityUnit(Number(match.quantity), match.unit, displayUnit);
      if (convertedStock !== null) {
        inPantryDec = new Decimal(convertedStock);
      } else if (normalizeUnit(match.unit) === displayUnit) {
        inPantryDec = new Decimal(match.quantity);
      }
    }

    const deficitDec = Decimal.max(new Decimal(0), requiredDec.minus(inPantryDec));
    const entry: AggregatedGroceryItem = {
      key: acc.key,
      name: acc.name,
      category: acc.category,
      unit: displayUnit,
      requiredQty: requiredDec.toDecimalPlaces(2).toNumber(),
      inPantryQty: inPantryDec.toDecimalPlaces(2).toNumber(),
      toBuyQty: deficitDec.toDecimalPlaces(2).toNumber(),
      mealCount: acc.mealCount,
      matchedPantryName: match?.name,
      coveredByPantry: deficitDec.lte(0.001),
    };

    if (entry.coveredByPantry) covered.push(entry);
    else needed.push(entry);
  }

  needed.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  covered.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

  return {
    needed,
    covered,
    totalRequiredIngredients: needed.length + covered.length,
    coveredByPantryCount: covered.length,
    toBuyCount: needed.length,
  };
}

export function buildRepeatWeekSlots(
  previousWeekSlots: readonly MealPlanSlotRecord[],
  targetWeekStartDate: string,
): Omit<MealPlanSlotRecord, 'id'>[] {
  return previousWeekSlots
    .filter((s) => !s.archived && s.status !== 'skipped')
    .map((s) => ({
      weekStartDate: targetWeekStartDate,
      dayOfWeek: s.dayOfWeek,
      mealSlot: s.mealSlot,
      recipeId: s.recipeId ?? null,
      dishName: s.dishName,
      status: 'planned' as const,
      meta: { repeatedFromWeek: s.weekStartDate },
    }));
}

export const STARTER_INDIAN_MEAL_RECIPES: Omit<MealRecipeRecord, 'id'>[] = [
  {
    title: 'Poha with Peanuts',
    cuisine: 'Indian',
    prepMinutes: 20,
    servings: 2,
    isFavourite: true,
    instructions: 'Rinse flattened rice, temper mustard seeds, curry leaves, peanuts, and onions.',
    ingredients: [
      { name: 'Poha (Flattened Rice)', quantity: 200, unit: 'g', category: 'Grains' },
      { name: 'Peanuts', quantity: 50, unit: 'g', category: 'Pantry' },
      { name: 'Onions', quantity: 150, unit: 'g', category: 'Produce' },
    ],
    tags: ['breakfast', 'quick'],
  },
  {
    title: 'Dal Tadka & Jeera Rice',
    cuisine: 'Indian',
    prepMinutes: 35,
    servings: 2,
    isFavourite: true,
    instructions: 'Pressure cook toor dal with turmeric; finish with ghee-cumin-garlic tadka.',
    ingredients: [
      { name: 'Toor Dal', quantity: 200, unit: 'g', category: 'Grains' },
      { name: 'Basmati Rice', quantity: 250, unit: 'g', category: 'Grains' },
      { name: 'Tomatoes', quantity: 150, unit: 'g', category: 'Produce' },
      { name: 'Pure Cow Ghee', quantity: 30, unit: 'ml', category: 'Dairy' },
    ],
    tags: ['lunch', 'comfort'],
  },
  {
    title: 'Paneer Bhurji & Whole Wheat Roti',
    cuisine: 'Indian',
    prepMinutes: 30,
    servings: 2,
    isFavourite: true,
    instructions: 'Sauté crumbled paneer with onions, tomatoes, capsicum, and garam masala.',
    ingredients: [
      { name: 'Paneer', quantity: 250, unit: 'g', category: 'Dairy' },
      { name: 'Whole Wheat Atta', quantity: 250, unit: 'g', category: 'Grains' },
      { name: 'Onions', quantity: 150, unit: 'g', category: 'Produce' },
      { name: 'Tomatoes', quantity: 150, unit: 'g', category: 'Produce' },
    ],
    tags: ['dinner', 'protein'],
  },
  {
    title: 'Moong Dal Chilla & Curd',
    cuisine: 'Indian',
    prepMinutes: 25,
    servings: 2,
    isFavourite: false,
    instructions: 'Soak and grind yellow moong dal with ginger & green chillies; pan-roast crisp.',
    ingredients: [
      { name: 'Yellow Moong Dal', quantity: 150, unit: 'g', category: 'Grains' },
      { name: 'Fresh Curd (Dahi)', quantity: 200, unit: 'g', category: 'Dairy' },
    ],
    tags: ['breakfast', 'protein'],
  },
  {
    title: 'Macher Jhol & Steamed Rice',
    cuisine: 'Bengali',
    prepMinutes: 40,
    servings: 2,
    isFavourite: true,
    instructions: 'Light Bengali rohu curry with potatoes, mustard oil, cumin, and green chillies.',
    ingredients: [
      { name: 'Rohu Fish', quantity: 500, unit: 'g', category: 'Protein' },
      { name: 'Potatoes', quantity: 250, unit: 'g', category: 'Produce' },
      { name: 'Mustard Oil', quantity: 40, unit: 'ml', category: 'Pantry' },
      { name: 'Basmati Rice', quantity: 250, unit: 'g', category: 'Grains' },
    ],
    tags: ['lunch', 'bengali'],
  },
  {
    title: 'Khichdi & Roasted Papad',
    cuisine: 'Indian',
    prepMinutes: 30,
    servings: 2,
    isFavourite: false,
    instructions: 'One-pot rice and yellow moong dal khichdi finished with ghee.',
    ingredients: [
      { name: 'Basmati Rice', quantity: 150, unit: 'g', category: 'Grains' },
      { name: 'Yellow Moong Dal', quantity: 150, unit: 'g', category: 'Grains' },
      { name: 'Pure Cow Ghee', quantity: 25, unit: 'ml', category: 'Dairy' },
    ],
    tags: ['dinner', 'light'],
  },
];

export function buildMealPlanCsvRows(
  slots: readonly MealPlanSlotRecord[],
): Record<string, string | number>[] {
  return slots
    .filter((s) => !s.archived)
    .map((s) => ({
      weekStartDate: String(s.weekStartDate).slice(0, 10),
      dayOfWeek: s.dayOfWeek,
      mealSlot: s.mealSlot,
      dishName: s.dishName,
      status: s.status,
    }));
}

export function parseMealPlanCsvRow(
  row: Record<string, string>,
): Omit<MealPlanSlotRecord, 'id'> | null {
  const dishName = (row.dishName || row.dish_name || row.dish || '').trim();
  if (!dishName) return null;
  const rawDay = (row.dayOfWeek || row.day_of_week || row.day || 'monday').trim().toLowerCase();
  const validDay = MEAL_DAYS.find((d) => d.value === rawDay || d.short.toLowerCase() === rawDay);
  const rawSlot = (row.mealSlot || row.meal_slot || row.slot || 'lunch').trim().toLowerCase();
  const validSlot = MEAL_SLOTS.find((s) => s.value === rawSlot);
  const weekStartDate =
    (row.weekStartDate || row.week_start_date || '').trim().slice(0, 10) || getMondayOfWeek();
  const rawStatus = (row.status || 'planned').trim().toLowerCase();
  const status: 'planned' | 'cooked' | 'skipped' =
    rawStatus === 'cooked' || rawStatus === 'skipped' ? rawStatus : 'planned';

  return {
    weekStartDate,
    dayOfWeek: validDay?.value ?? 'monday',
    mealSlot: validSlot?.value ?? 'lunch',
    recipeId: null,
    dishName,
    status,
  };
}
