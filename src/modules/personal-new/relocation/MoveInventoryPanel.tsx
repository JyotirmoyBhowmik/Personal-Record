import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Plus,
  Router,
  Server,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, Label, Select, Textarea } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import type {
  ItNetworkPlan,
  MoveItemDecision,
  MoveVolumeUnit,
} from '../../../lib/relocation-move-engine';
import { handOffBuyNewItemsToShopping } from '../../../lib/relocation-shopping-handoff';
import { formatINR } from '../../../lib/utils';
import { DECISION_LABELS, type MoveItemDto, type MoveTransportBundle } from './moveTypes';

interface Props {
  bundle: MoveTransportBundle;
  onRefresh: () => Promise<void>;
  onSavePlanPatch: (patch: Record<string, unknown>, message?: string) => Promise<boolean>;
}

export const MoveInventoryPanel: React.FC<Props> = ({ bundle, onRefresh, onSavePlanPatch }) => {
  const { movePlan, items, inventorySummary, sourceCatalogs, linkedModules, plan } = bundle;

  const [volumeUnit, setVolumeUnit] = useState<MoveVolumeUnit>(movePlan.volume_unit);
  const [ratePerVolume, setRatePerVolume] = useState<string>(String(movePlan.rate_per_volume));
  const [factor, setFactor] = useState<string>(String(movePlan.recommendation_factor));
  const [savingRule, setSavingRule] = useState(false);

  // Pull & Filter state
  const [pulling, setPulling] = useState(false);
  const [decisionFilter, setDecisionFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  // Manual add form
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState('Furniture');
  const [newRoom, setNewRoom] = useState('Living Room');
  const [newQty, setNewQty] = useState('1');
  const [newVolume, setNewVolume] = useState('2');
  const [newValue, setNewValue] = useState('15000');
  const [newResale, setNewResale] = useState('6000');
  const [newReplace, setNewReplace] = useState('18000');
  const [newFragile, setNewFragile] = useState(false);
  const [newDecision, setNewDecision] = useState<MoveItemDecision>('move');
  const [addingItem, setAddingItem] = useState(false);

  // Outputs preview
  const [outputView, setOutputView] = useState<'none' | 'sell' | 'donate'>('none');
  const [sendingShopping, setSendingShopping] = useState(false);

  // IT & Network Gear Plan state
  const [itPlan, setItPlan] = useState<ItNetworkPlan>(movePlan.it_network_plan);
  const [newShutdownStep, setNewShutdownStep] = useState('');
  const [savingIt, setSavingIt] = useState(false);

  const unitLabel = movePlan.volume_unit === 'cft' ? 'cu ft' : 'boxes';

  const unimportedAssets = sourceCatalogs.assets.filter((a) => !a.alreadyImported).length;
  const unimportedWardrobe = sourceCatalogs.wardrobe.filter((w) => !w.alreadyImported).length;
  const unimportedKitchen = sourceCatalogs.kitchen.filter((k) => !k.alreadyImported).length;

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) => {
      if (decisionFilter !== 'all' && i.decision !== decisionFilter) return false;
      if (sourceFilter !== 'all' && i.source_module !== sourceFilter) return false;
      if (q) {
        const hay = `${i.name} ${i.category} ${i.room} ${i.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, decisionFilter, sourceFilter, search]);

  const buyNewItems = useMemo(() => items.filter((i) => i.decision === 'buy_new'), [items]);

  const handleSaveRuleConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRule(true);
    try {
      await onSavePlanPatch(
        {
          volume_unit: volumeUnit,
          rate_per_volume: Math.max(0, Number(ratePerVolume) || 0),
          recommendation_factor: Math.max(0.1, Number(factor) || 1.25),
        },
        'Updated volume rate & recommendation rule.',
      );
    } finally {
      setSavingRule(false);
    }
  };

  const handlePullSources = async (sources: Array<'assets' | 'wardrobe' | 'kitchen'>) => {
    setPulling(true);
    try {
      const res = await apiFetch('/api/relocation/move-transport', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'pull_inventory',
          planId: plan.id,
          sources,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not pull inventory items.');
        return;
      }
      if (data.importedCount === 0) {
        toast.info('All available items from the selected module(s) are already in your move list.');
      } else {
        toast.success(`Pulled ${data.importedCount} item(s) with automatic Move vs. Sell recommendations.`);
      }
      await onRefresh();
    } catch {
      toast.error('Network error pulling inventory.');
    } finally {
      setPulling(false);
    }
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setAddingItem(true);
    try {
      const res = await apiFetch('/api/relocation/move-transport', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_item',
          planId: plan.id,
          source_module: 'manual',
          name: newName.trim(),
          category: newCategory.trim() || 'General',
          room: newRoom.trim(),
          quantity: Math.max(1, Number(newQty) || 1),
          decision: newDecision,
          volume: Math.max(0, Number(newVolume) || 0),
          fragile: newFragile,
          current_value: Math.max(0, Number(newValue) || 0),
          resale_estimate: Math.max(0, Number(newResale) || 0),
          replacement_cost: Math.max(0, Number(newReplace) || 0),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not add item.');
        return;
      }
      toast.success('Added item to Move inventory.');
      setNewName('');
      setShowAdd(false);
      await onRefresh();
    } catch {
      toast.error('Network error adding item.');
    } finally {
      setAddingItem(false);
    }
  };

  const handlePatchItem = async (id: string, patch: Record<string, unknown>) => {
    try {
      const res = await apiFetch('/api/relocation/move-transport', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'item', id, ...patch }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not update item.');
        return;
      }
      await onRefresh();
    } catch {
      toast.error('Network error updating item.');
    }
  };

  const handleDeleteItem = async (id: string) => {
    try {
      const res = await apiFetch('/api/relocation/move-transport', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'item', id }),
      });
      if (!res.ok) {
        toast.error('Could not remove item.');
        return;
      }
      toast.success('Removed item from move inventory.');
      await onRefresh();
    } catch {
      toast.error('Network error removing item.');
    }
  };

  const handleSendBuyNewToShopping = async () => {
    if (buyNewItems.length === 0) {
      toast.info('Mark items as "Buy new at destination" first.');
      return;
    }
    setSendingShopping(true);
    try {
      const result = await handOffBuyNewItemsToShopping(
        buyNewItems.map((i) => ({
          id: i.id,
          name: i.name,
          category: i.category,
          sourceModule: i.source_module,
          quantity: i.quantity,
          replacementCost: i.replacement_cost,
          decision: i.decision,
          notes: i.notes,
        })),
        {
          planTitle: plan.title,
          destCity: plan.dest_city,
        },
      );

      if (result.entries.length > 0) {
        await apiFetch('/api/relocation/move-transport', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'mark_shopping_sent',
            planId: plan.id,
            entries: result.entries.map((e) => ({
              moveItemId: e.moveItemId,
              shoppingItemId: e.shoppingItemId,
            })),
          }),
        });
      }

      toast.success(
        `Sent to Shopping: ${result.sentCount} added, ${result.mergedCount} merged into existing Shopping items.`,
      );
      await onRefresh();
    } catch {
      toast.error('Could not send items to Shopping.');
    } finally {
      setSendingShopping(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Copied ${label} to clipboard.`);
    } catch {
      toast.error('Clipboard access unavailable — select and copy text manually.');
    }
  };

  const handleSaveItPlan = async () => {
    setSavingIt(true);
    try {
      await onSavePlanPatch({ it_network_plan: itPlan }, 'Saved IT & Network gear migration plan.');
    } finally {
      setSavingIt(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 4-column Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Total Volume to Move</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-1">
            {inventorySummary.movedVolume} {unitLabel}
          </div>
          <div className="text-xs text-muted-foreground tabular-nums mt-1">
            {inventorySummary.countsByDecision.move} moving · {inventorySummary.fragileMovedCount} fragile · {inventorySummary.totalVolumeAll} {unitLabel} total
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Estimated Move Cost</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-1">
            {formatINR(inventorySummary.estimatedMoveCostInr)}
          </div>
          <div className="text-xs text-muted-foreground tabular-nums mt-1">
            At {formatINR(movePlan.rate_per_volume)} / {movePlan.volume_unit === 'cft' ? 'cu ft' : 'box'}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Expected Sale Proceeds</div>
          <div className="text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-1">
            {formatINR(inventorySummary.expectedSaleProceedsInr)}
          </div>
          <div className="text-xs text-muted-foreground tabular-nums mt-1">
            {inventorySummary.countsByDecision.sell} sell · {inventorySummary.countsByDecision.donate} donate
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Expected Replacement Spend</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-1">
            {formatINR(inventorySummary.expectedReplacementSpendInr)}
          </div>
          <div className="text-xs text-muted-foreground tabular-nums mt-1">
            {inventorySummary.countsByDecision.buy_new} buy new · Net outflow {formatINR(inventorySummary.netCashOutflowInr)}
          </div>
        </Card>
      </div>

      {/* Pricing & Recommendation Rule Config + Module Pull Bar */}
      <Card className="p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <form onSubmit={(e) => void handleSaveRuleConfig(e)} className="flex flex-wrap items-end gap-3">
            <div>
              <Label htmlFor="mv-unit">Volume Unit</Label>
              <Select
                id="mv-unit"
                value={volumeUnit}
                onChange={(e) => setVolumeUnit(e.target.value as MoveVolumeUnit)}
                className="w-32"
              >
                <option value="boxes">Boxes</option>
                <option value="cft">Cubic Feet (cft)</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="mv-rate">Rate per {volumeUnit === 'cft' ? 'cu ft' : 'box'} (INR)</Label>
              <Input
                id="mv-rate"
                type="number"
                min="0"
                step="10"
                value={ratePerVolume}
                onChange={(e) => setRatePerVolume(e.target.value)}
                className="w-36 font-mono tabular-nums"
              />
            </div>
            <div>
              <Label htmlFor="mv-factor">Move Factor (×)</Label>
              <Input
                id="mv-factor"
                type="number"
                min="0.1"
                max="10"
                step="0.05"
                value={factor}
                onChange={(e) => setFactor(e.target.value)}
                className="w-28 font-mono tabular-nums"
              />
            </div>
            <Button type="submit" size="sm" variant="outline" disabled={savingRule}>
              {savingRule ? 'Saving...' : 'Save Rule'}
            </Button>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={pulling}
              onClick={() => void handlePullSources(['assets', 'wardrobe', 'kitchen'])}
            >
              <Download className="h-3.5 w-3.5" />
              <span>Pull All ({unimportedAssets + unimportedWardrobe + unimportedKitchen} new)</span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={pulling || unimportedAssets === 0}
              onClick={() => void handlePullSources(['assets'])}
            >
              Assets ({unimportedAssets})
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={pulling || unimportedWardrobe === 0}
              onClick={() => void handlePullSources(['wardrobe'])}
            >
              Wardrobe ({unimportedWardrobe})
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={pulling || unimportedKitchen === 0}
              onClick={() => void handlePullSources(['kitchen'])}
            >
              Kitchen ({unimportedKitchen})
            </Button>
          </div>
        </div>

        <p className="text-xs text-muted-foreground border-t border-border pt-2.5">
          <strong className="text-foreground">Recommendation Rule:</strong> Suggests <strong>Move</strong> when{' '}
          <span className="font-mono">(Replacement Cost − Resale Estimate) &gt; (Move Cost × {movePlan.recommendation_factor})</span>. You can override any item&apos;s decision inline.
        </p>
      </Card>

      {/* Outputs & Actions Bar (Sell List, Donate List, Send Buy-New to Shopping) */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={outputView === 'sell' ? 'default' : 'outline'}
              onClick={() => setOutputView((v) => (v === 'sell' ? 'none' : 'sell'))}
            >
              <span>Sell List ({inventorySummary.countsByDecision.sell})</span>
            </Button>
            <Button
              size="sm"
              variant={outputView === 'donate' ? 'default' : 'outline'}
              onClick={() => setOutputView((v) => (v === 'donate' ? 'none' : 'donate'))}
            >
              <span>Donate List ({inventorySummary.countsByDecision.donate})</span>
            </Button>
            <Button
              size="sm"
              disabled={sendingShopping || buyNewItems.length === 0}
              onClick={() => void handleSendBuyNewToShopping()}
            >
              <ShoppingCart className="h-3.5 w-3.5" />
              <span>
                {sendingShopping
                  ? 'Sending...'
                  : `Send Buy-New to Shopping (${buyNewItems.length})`}
              </span>
            </Button>
            <a
              href="/personal/kitchen-food/kitchen?tab=shopping"
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline px-2"
            >
              <span>Open Shopping</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <Button size="sm" variant="outline" onClick={() => setShowAdd((v) => !v)}>
            <Plus className="h-3.5 w-3.5" />
            <span>Add Item Manually</span>
          </Button>
        </div>

        {outputView === 'sell' && (
          <div className="space-y-2 border-t border-border pt-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-foreground">Copyable Moving Sale Listing Text</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void copyText(bundle.sellListingText, 'sell listing')}
              >
                <Copy className="h-3.5 w-3.5" />
                <span>Copy Listing</span>
              </Button>
            </div>
            <Textarea value={bundle.sellListingText} readOnly rows={6} className="font-mono text-xs" />
          </div>
        )}

        {outputView === 'donate' && (
          <div className="space-y-2 border-t border-border pt-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-foreground">Copyable Donate List</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void copyText(bundle.donateListText, 'donate list')}
              >
                <Copy className="h-3.5 w-3.5" />
                <span>Copy Donate List</span>
              </Button>
            </div>
            <Textarea value={bundle.donateListText} readOnly rows={5} className="font-mono text-xs" />
          </div>
        )}

        {showAdd && (
          <form onSubmit={(e) => void handleAddItem(e)} className="border-t border-border pt-3 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="sm:col-span-2">
                <Label htmlFor="add-item-name">Item Name</Label>
                <Input
                  id="add-item-name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g., 55-inch OLED TV, Solid Wood Study Desk"
                  required
                />
              </div>
              <div>
                <Label htmlFor="add-item-cat">Category</Label>
                <Input id="add-item-cat" value={newCategory} onChange={(e) => setNewCategory(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="add-item-room">Room</Label>
                <Input id="add-item-room" value={newRoom} onChange={(e) => setNewRoom(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="add-item-vol">Volume ({unitLabel})</Label>
                <Input
                  id="add-item-vol"
                  type="number"
                  min="0"
                  step="0.25"
                  value={newVolume}
                  onChange={(e) => setNewVolume(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="add-item-val">Current Value (INR)</Label>
                <Input
                  id="add-item-val"
                  type="number"
                  min="0"
                  value={newValue}
                  onChange={(e) => setNewValue(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="add-item-resale">Resale Estimate (INR)</Label>
                <Input
                  id="add-item-resale"
                  type="number"
                  min="0"
                  value={newResale}
                  onChange={(e) => setNewResale(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="add-item-repl">Replacement Cost (INR)</Label>
                <Input
                  id="add-item-repl"
                  type="number"
                  min="0"
                  value={newReplace}
                  onChange={(e) => setNewReplace(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="add-item-qty">Quantity</Label>
                <Input
                  id="add-item-qty"
                  type="number"
                  min="1"
                  value={newQty}
                  onChange={(e) => setNewQty(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="add-item-dec">Initial Decision</Label>
                <Select
                  id="add-item-dec"
                  value={newDecision}
                  onChange={(e) => setNewDecision(e.target.value as MoveItemDecision)}
                >
                  {(Object.keys(DECISION_LABELS) as MoveItemDecision[]).map((d) => (
                    <option key={d} value={d}>
                      {DECISION_LABELS[d]}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newFragile}
                    onChange={(e) => setNewFragile(e.target.checked)}
                  />
                  <span>Fragile / Special handling</span>
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowAdd(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={addingItem}>
                {addingItem ? 'Adding...' : 'Save Item'}
              </Button>
            </div>
          </form>
        )}
      </Card>

      {/* Inventory Decision Table */}
      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter items..."
              className="h-8 text-xs w-48"
            />
            <Select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="h-8 text-xs w-36"
            >
              <option value="all">All Sources</option>
              <option value="assets">Assets &amp; Items</option>
              <option value="wardrobe">Wardrobe</option>
              <option value="kitchen">Kitchen</option>
              <option value="manual">Manual</option>
            </Select>
            <Select
              value={decisionFilter}
              onChange={(e) => setDecisionFilter(e.target.value)}
              className="h-8 text-xs w-44"
            >
              <option value="all">All Decisions</option>
              {(Object.keys(DECISION_LABELS) as MoveItemDecision[]).map((d) => (
                <option key={d} value={d}>
                  {DECISION_LABELS[d]} ({inventorySummary.countsByDecision[d]})
                </option>
              ))}
            </Select>
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">
            Showing {filteredItems.length} of {items.length} items
          </span>
        </div>

        {filteredItems.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No move items yet. Pull items from Assets &amp; Items, Wardrobe, or Kitchen above, or add items manually.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {filteredItems.map((item: MoveItemDto) => {
              const rec = item.recommendation;
              const matchesSuggestion = item.decision === rec.suggestedDecision;
              return (
                <div key={item.id} className="p-4 space-y-2 hover:bg-muted/20 transition-colors">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">{item.name}</span>
                        {item.fragile && (
                          <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                            · Fragile
                          </span>
                        )}
                        {item.shopping_sent_at && (
                          <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                            · <CheckCircle2 className="h-3 w-3" /> In Shopping
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {item.source_module} · {item.category}
                        {item.room ? ` · ${item.room}` : ''} · Qty {item.quantity} ·{' '}
                        <span className="font-mono tabular-nums">
                          {item.volume} {unitLabel}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="text-right text-xs font-mono tabular-nums mr-2">
                        <div className="text-foreground">
                          Move {formatINR(rec.effectiveMoveCost)} · Resale {formatINR(item.resale_estimate)} · Replace{' '}
                          {formatINR(item.replacement_cost)}
                        </div>
                        <div className="text-muted-foreground">
                          Value {formatINR(item.current_value)}
                          {!matchesSuggestion && ' · Overridden'}
                        </div>
                      </div>
                      <Select
                        value={item.decision}
                        onChange={(e) => {
                          const nextDec = e.target.value as MoveItemDecision;
                          void handlePatchItem(item.id, {
                            decision: nextDec,
                            decision_overridden: nextDec !== rec.suggestedDecision,
                          });
                        }}
                        className="h-8 text-xs w-44"
                        aria-label={`Decision for ${item.name}`}
                      >
                        {(Object.keys(DECISION_LABELS) as MoveItemDecision[]).map((d) => (
                          <option key={d} value={d}>
                            {DECISION_LABELS[d]}
                          </option>
                        ))}
                      </Select>
                      {!matchesSuggestion && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            void handlePatchItem(item.id, {
                              decision: rec.suggestedDecision,
                              decision_overridden: false,
                            })
                          }
                        >
                          Use {DECISION_LABELS[rec.suggestedDecision]}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void handleDeleteItem(item.id)}
                        aria-label={`Remove ${item.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                    </div>
                  </div>

                  {/* Editable numeric row + recommendation reasoning */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                    <div>
                      <label className="text-[11px] text-muted-foreground">Volume ({unitLabel})</label>
                      <Input
                        type="number"
                        min="0"
                        step="0.25"
                        defaultValue={item.volume}
                        onBlur={(e) => {
                          const v = Math.max(0, Number(e.target.value) || 0);
                          if (v !== item.volume) void handlePatchItem(item.id, { volume: v });
                        }}
                        className="h-7 text-xs font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-muted-foreground">Resale Est. (INR)</label>
                      <Input
                        type="number"
                        min="0"
                        defaultValue={item.resale_estimate}
                        onBlur={(e) => {
                          const v = Math.max(0, Number(e.target.value) || 0);
                          if (v !== item.resale_estimate) {
                            void handlePatchItem(item.id, { resale_estimate: v });
                          }
                        }}
                        className="h-7 text-xs font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-muted-foreground">Replacement Cost (INR)</label>
                      <Input
                        type="number"
                        min="0"
                        defaultValue={item.replacement_cost}
                        onBlur={(e) => {
                          const v = Math.max(0, Number(e.target.value) || 0);
                          if (v !== item.replacement_cost) {
                            void handlePatchItem(item.id, { replacement_cost: v });
                          }
                        }}
                        className="h-7 text-xs font-mono tabular-nums"
                      />
                    </div>
                    <div className="flex items-end pb-1">
                      <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                        <input
                          type="checkbox"
                          checked={item.fragile}
                          onChange={(e) => void handlePatchItem(item.id, { fragile: e.target.checked })}
                        />
                        <span>Fragile</span>
                      </label>
                    </div>
                  </div>

                  <p className="text-xs text-muted-foreground leading-relaxed">{rec.reasoning}</p>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* IT & Network Gear Migration Plan (Linked to Homelab & IPAM) */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              IT &amp; Network Gear Migration Plan
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Backups, cable labeling, graceful shut-down order, ISP cutover &amp; downtime window.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <a
              href="/professional/cloud-platform/homelab-dashboard"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              <Server className="h-3.5 w-3.5" />
              <span>Homelab ({linkedModules.homelabNodes.length} nodes)</span>
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href="/professional/network-security/ipam-vlan"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              <Router className="h-3.5 w-3.5" />
              <span>IPAM &amp; VLAN ({linkedModules.ipamSites.length} sites)</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <Label htmlFor="it-backup-dest">Backup Destination</Label>
            <Input
              id="it-backup-dest"
              value={itPlan.backupDestination}
              onChange={(e) => setItPlan({ ...itPlan, backupDestination: e.target.value })}
            />
          </div>
          <div>
            <Label htmlFor="it-cable-notes">Cable Labeling Scheme</Label>
            <Input
              id="it-cable-notes"
              value={itPlan.cableLabelNotes}
              onChange={(e) => setItPlan({ ...itPlan, cableLabelNotes: e.target.value })}
            />
          </div>
          <div>
            <Label htmlFor="it-hotspot">Hotspot / Failover Plan</Label>
            <Input
              id="it-hotspot"
              value={itPlan.hotspotBackupPlan}
              onChange={(e) => setItPlan({ ...itPlan, hotspotBackupPlan: e.target.value })}
            />
          </div>
          <div>
            <Label htmlFor="it-old-isp">Old ISP &amp; Disconnect Date</Label>
            <div className="grid grid-cols-2 gap-2">
              <Input
                id="it-old-isp"
                placeholder="e.g., Airtel Xstream"
                value={itPlan.oldIspProvider}
                onChange={(e) => setItPlan({ ...itPlan, oldIspProvider: e.target.value })}
              />
              <Input
                type="date"
                value={itPlan.oldIspDisconnectDate ?? ''}
                onChange={(e) => setItPlan({ ...itPlan, oldIspDisconnectDate: e.target.value || null })}
              />
            </div>
          </div>
          <div>
            <Label htmlFor="it-new-isp">New ISP &amp; Install Date</Label>
            <div className="grid grid-cols-2 gap-2">
              <Input
                id="it-new-isp"
                placeholder="e.g., ACT Fibernet"
                value={itPlan.newIspProvider}
                onChange={(e) => setItPlan({ ...itPlan, newIspProvider: e.target.value })}
              />
              <Input
                type="date"
                value={itPlan.newIspInstallDate ?? ''}
                onChange={(e) => setItPlan({ ...itPlan, newIspInstallDate: e.target.value || null })}
              />
            </div>
          </div>
          <div>
            <Label>Expected Downtime Window</Label>
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="date"
                value={itPlan.downtimeWindowStart ?? ''}
                onChange={(e) => setItPlan({ ...itPlan, downtimeWindowStart: e.target.value || null })}
                aria-label="Downtime window start"
              />
              <Input
                type="date"
                value={itPlan.downtimeWindowEnd ?? ''}
                onChange={(e) => setItPlan({ ...itPlan, downtimeWindowEnd: e.target.value || null })}
                aria-label="Downtime window end"
              />
            </div>
          </div>
        </div>

        {/* Shut-down Order & Checklist */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-foreground">Graceful Shut-Down Order</div>
            <ol className="space-y-1.5 text-xs text-foreground">
              {itPlan.shutdownOrder.map((step, idx) => (
                <li
                  key={idx}
                  className="flex items-center justify-between gap-2 rounded border border-border px-3 py-1.5"
                >
                  <span>{step}</span>
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-red-500 text-xs"
                    onClick={() =>
                      setItPlan({
                        ...itPlan,
                        shutdownOrder: itPlan.shutdownOrder.filter((_, i) => i !== idx),
                      })
                    }
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ol>
            <div className="flex gap-2">
              <Input
                value={newShutdownStep}
                onChange={(e) => setNewShutdownStep(e.target.value)}
                placeholder="Add shut-down step..."
                className="h-8 text-xs"
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  if (!newShutdownStep.trim()) return;
                  setItPlan({
                    ...itPlan,
                    shutdownOrder: [...itPlan.shutdownOrder, newShutdownStep.trim()],
                  });
                  setNewShutdownStep('');
                }}
              >
                Add
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-foreground">IT Cutover Checklist</div>
            <div className="space-y-1.5">
              {itPlan.checklist.map((step) => (
                <label
                  key={step.id}
                  className="flex items-start gap-2.5 text-xs text-foreground cursor-pointer py-1"
                >
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={step.done}
                    onChange={(e) =>
                      setItPlan({
                        ...itPlan,
                        checklist: itPlan.checklist.map((c) =>
                          c.id === step.id ? { ...c, done: e.target.checked } : c,
                        ),
                      })
                    }
                  />
                  <span className={step.done ? 'line-through text-muted-foreground' : ''}>
                    {step.label}
                  </span>
                </label>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div>
            <Label htmlFor="it-homelab-notes">New Home Homelab Rack / Placement Notes</Label>
            <Textarea
              id="it-homelab-notes"
              rows={2}
              value={itPlan.homelabPlanNotes}
              onChange={(e) => setItPlan({ ...itPlan, homelabPlanNotes: e.target.value })}
              placeholder="UPS placement, ventilation, Ethernet drops..."
            />
          </div>
          <div>
            <Label htmlFor="it-ipam-notes">New Network / IPAM &amp; VLAN Plan Notes</Label>
            <Textarea
              id="it-ipam-notes"
              rows={2}
              value={itPlan.ipamNewSubnetNotes}
              onChange={(e) => setItPlan({ ...itPlan, ipamNewSubnetNotes: e.target.value })}
              placeholder="New ISP ONT bridge mode, VLAN IDs, static IP reservations..."
            />
          </div>
        </div>

        <div className="flex justify-end">
          <Button size="sm" onClick={() => void handleSaveItPlan()} disabled={savingIt}>
            {savingIt ? 'Saving...' : 'Save IT & Network Plan'}
          </Button>
        </div>
      </Card>
    </div>
  );
};
