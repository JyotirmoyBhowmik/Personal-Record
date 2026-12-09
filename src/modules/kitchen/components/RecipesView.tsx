import React, { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChefHat,
  Edit3,
  Plus,
  ShoppingCart,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Button, Card, Input, Label, Textarea } from '../../../components/ui/primitives';
import { cn } from '../../../lib/utils';
import { formatQty, type RecipeCheckResult } from '../engine';
import {
  KITCHEN_UNITS,
  kitchenRecipeDraftSchema,
  type KitchenItem,
  type KitchenRecipe,
  type KitchenRecipeDraft,
} from '../types';

interface RecipesViewProps {
  recipeChecks: RecipeCheckResult[];
  activeItems: KitchenItem[];
  onCreateRecipe: (draft: KitchenRecipeDraft) => Promise<unknown>;
  onUpdateRecipe: (id: string, draft: KitchenRecipeDraft) => Promise<unknown>;
  onArchiveRecipe: (id: string, name: string) => Promise<void>;
  onSeedSamples: () => Promise<void>;
  onAddMissingToShopping: (check: RecipeCheckResult) => Promise<void>;
}

interface IngredientDraftRow {
  name: string;
  quantity: string;
  unit: string;
}

export const RecipesView: React.FC<RecipesViewProps> = ({
  recipeChecks,
  activeItems,
  onCreateRecipe,
  onUpdateRecipe,
  onArchiveRecipe,
  onSeedSamples,
  onAddMissingToShopping,
}) => {
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRecipe, setEditingRecipe] = useState<KitchenRecipe | null>(null);
  const [name, setName] = useState('');
  const [servings, setServings] = useState('3');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState<IngredientDraftRow[]>([{ name: '', quantity: '100', unit: 'g' }]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const openCreate = () => {
    setEditingRecipe(null);
    setName('');
    setServings('3');
    setNotes('');
    setRows([
      { name: '', quantity: '200', unit: 'g' },
      { name: '', quantity: '10', unit: 'g' },
    ]);
    setError(null);
    setEditorOpen(true);
  };

  const openEdit = (recipe: KitchenRecipe) => {
    setEditingRecipe(recipe);
    setName(recipe.name);
    setServings(String(recipe.servings ?? 2));
    setNotes(recipe.notes ?? '');
    setRows(
      recipe.ingredients.map((i) => ({
        name: i.name,
        quantity: String(i.quantity),
        unit: i.unit,
      })),
    );
    setError(null);
    setEditorOpen(true);
  };

  const updateRow = (index: number, patch: Partial<IngredientDraftRow>) => {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanedIngredients = rows
      .filter((r) => r.name.trim())
      .map((r) => ({
        name: r.name.trim(),
        quantity: Number(r.quantity),
        unit: r.unit.trim() || 'pcs',
      }));

    const parsed = kitchenRecipeDraftSchema.safeParse({
      name,
      servings: Number(servings) || 2,
      ingredients: cleanedIngredients,
      notes,
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Please check the recipe fields.');
      return;
    }

    setSaving(true);
    try {
      if (editingRecipe) {
        await onUpdateRecipe(editingRecipe.id, parsed.data);
      } else {
        await onCreateRecipe(parsed.data);
      }
      setEditorOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const readyCount = recipeChecks.filter((r) => r.canCook).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Can I Cook This? ({readyCount}/{recipeChecks.length} ready)
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Offline meal readiness check against your non-expired kitchen stock.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void onSeedSamples()}>
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Load Sample Recipes
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add Recipe
          </Button>
        </div>
      </div>

      {/* Inline Add / Edit Recipe Card */}
      {editorOpen && (
        <Card className="p-4 border-primary/35">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">
                {editingRecipe ? `Edit "${editingRecipe.name}"` : 'New Recipe'}
              </h3>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-muted cursor-pointer"
                aria-label="Close recipe editor"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {error && (
              <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="sm:col-span-3 space-y-1">
                <Label htmlFor="rec-name">Recipe name</Label>
                <Input
                  id="rec-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Dal Tadka, Poha, Paneer Bhurji"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rec-servings">Servings</Label>
                <Input
                  id="rec-servings"
                  type="number"
                  min="1"
                  max="50"
                  value={servings}
                  onChange={(e) => setServings(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Ingredients (matched automatically against Kitchen stock)</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setRows((prev) => [...prev, { name: '', quantity: '1', unit: 'pcs' }])}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add Row
                </Button>
              </div>
              <datalist id="kitchen-item-names">
                {activeItems
                  .filter((i) => i.type === 'consumable')
                  .map((i) => (
                    <option key={i.id} value={i.name} />
                  ))}
              </datalist>
              <div className="space-y-2">
                {rows.map((row, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <Input
                      className="col-span-6"
                      list="kitchen-item-names"
                      placeholder="Ingredient name"
                      value={row.name}
                      onChange={(e) => updateRow(idx, { name: e.target.value })}
                    />
                    <Input
                      className="col-span-3"
                      type="number"
                      step="any"
                      min="0.01"
                      placeholder="Qty"
                      value={row.quantity}
                      onChange={(e) => updateRow(idx, { quantity: e.target.value })}
                    />
                    <Input
                      className="col-span-2"
                      list="recipe-units"
                      placeholder="Unit"
                      value={row.unit}
                      onChange={(e) => updateRow(idx, { unit: e.target.value })}
                    />
                    <button
                      type="button"
                      onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                      disabled={rows.length <= 1}
                      aria-label="Remove ingredient"
                      className="col-span-1 flex items-center justify-center min-h-[40px] rounded-md text-muted-foreground hover:text-rose-600 disabled:opacity-40 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                ))}
                <datalist id="recipe-units">
                  {KITCHEN_UNITS.map((u) => (
                    <option key={u} value={u} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="rec-notes">Notes (optional)</Label>
              <Textarea
                id="rec-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Quick prep notes or tips..."
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setEditorOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? 'Saving...' : editingRecipe ? 'Save Recipe' : 'Create Recipe'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Recipe Readiness Grid */}
      {recipeChecks.length === 0 ? (
        <Card className="p-8 text-center space-y-3">
          <ChefHat className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-foreground">No saved recipes yet</h3>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              Save your regular home meals to instantly see what you can cook right now and add missing ingredients to Shopping in one tap.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button size="sm" onClick={() => void onSeedSamples()}>
              Load Sample Recipes
            </Button>
            <Button variant="outline" size="sm" onClick={openCreate}>
              Add Custom Recipe
            </Button>
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {recipeChecks.map((check) => (
            <Card key={check.recipe.id} className="p-4 flex flex-col justify-between gap-3">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-foreground">{check.recipe.name}</h3>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {check.recipe.servings ? `${check.recipe.servings} servings · ` : ''}
                      {check.haveCount}/{check.ingredients.length} ingredients ready
                    </p>
                  </div>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold shrink-0',
                      check.canCook
                        ? 'border-emerald-600/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-amber-600/30 bg-amber-500/15 text-amber-800 dark:text-amber-300',
                    )}
                  >
                    {check.canCook ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Ready
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        Missing {check.missingCount}
                      </>
                    )}
                  </span>
                </div>

                {check.recipe.notes && (
                  <p className="text-xs text-muted-foreground">{check.recipe.notes}</p>
                )}

                <ul className="space-y-1.5">
                  {check.ingredients.map((ing, idx) => (
                    <li
                      key={`${ing.ingredientName}-${idx}`}
                      className="flex items-center justify-between gap-2 text-xs py-1 border-b border-border/50 last:border-0"
                    >
                      <span
                        className={cn(
                          'truncate',
                          ing.state === 'have' ? 'text-foreground' : 'font-medium text-rose-700 dark:text-rose-300',
                        )}
                      >
                        {ing.ingredientName}{' '}
                        <span className="font-mono text-muted-foreground">
                          ({formatQty(ing.requiredQuantity)} {ing.requiredUnit})
                        </span>
                      </span>
                      <span
                        className={cn(
                          'text-[11px] shrink-0 font-medium',
                          ing.state === 'have'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : ing.state === 'partial'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-rose-700 dark:text-rose-400',
                        )}
                      >
                        {ing.state === 'have'
                          ? ing.availableUnit
                            ? `Have ${formatQty(ing.availableQuantity)} ${ing.availableUnit}`
                            : 'In stock'
                          : ing.reason ?? 'Missing'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/70">
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => openEdit(check.recipe)}
                    aria-label={`Edit ${check.recipe.name}`}
                  >
                    <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void onArchiveRecipe(check.recipe.id, check.recipe.name)}
                    aria-label={`Archive ${check.recipe.name}`}
                  >
                    <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>

                {!check.canCook && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-[40px]"
                    onClick={() => void onAddMissingToShopping(check)}
                  >
                    <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                    Add missing to Shopping
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
};
