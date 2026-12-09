import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Plus, ShoppingCart } from 'lucide-react';
import { toast } from 'sonner';
import {
  ACCENT_SURFACE_CLASSES,
  MODULE_GROUPS_BY_ID,
  MODULE_REGISTRY_BY_ID,
} from '../core/moduleRegistry';
import { addToShopping } from '../core/shoppingIntegration';
import type { ShoppingItemSource } from '../modules/shopping/types';
import { ModuleShell } from '../components/layout/ModuleShell';
import { Button, Card, Input, Label, SegmentedTabs } from '../components/ui/primitives';
import { cn } from '../lib/utils';

interface ShoppingBridgeConfig {
  source: ShoppingItemSource;
  heading: string;
  description: string;
  placeholder: string;
  allowWishlist: boolean;
  defaultCategory: string;
}

const SHOPPING_BRIDGE_BY_MODULE: Record<string, ShoppingBridgeConfig> = {
  kitchen: {
    source: 'kitchen-low-stock',
    heading: 'Send low-stock item to Shopping',
    description:
      'Add a pantry or kitchen item directly to your Shopping Quick list tagged as Kitchen low-stock (marked urgent by default).',
    placeholder: 'e.g. Mustard oil, Toor dal, Ginger',
    allowWishlist: false,
    defaultCategory: 'Grocery',
  },
  'home-inventory': {
    source: 'home-wishlist',
    heading: 'Send household item to Shopping',
    description:
      'Log a needed home replacement or appliance straight into Shopping (tagged Home) with an optional INR budget.',
    placeholder: 'e.g. LED tube light 20W, Surge protector',
    allowWishlist: true,
    defaultCategory: 'Household',
  },
};

export const PlannedModulePage: React.FC<{ moduleId: string }> = ({ moduleId }) => {
  const [params] = useSearchParams();
  const isAddIntent = params.get('action') === 'add';
  const mod = MODULE_REGISTRY_BY_ID[moduleId];
  const bridge = SHOPPING_BRIDGE_BY_MODULE[moduleId];

  const [itemName, setItemName] = useState('');
  const [priceText, setPriceText] = useState('');
  const [destination, setDestination] = useState<'list' | 'wishlist'>(
    bridge?.allowWishlist ? 'wishlist' : 'list',
  );
  const [saving, setSaving] = useState(false);

  if (!mod) {
    return (
      <Card className="p-8 text-center">
        <h1 className="text-lg font-semibold text-foreground">Module not found</h1>
        <div className="mt-4">
          <Link to="/">
            <Button size="sm">Return Home</Button>
          </Link>
        </div>
      </Card>
    );
  }

  const Icon = mod.icon;
  const group = MODULE_GROUPS_BY_ID[mod.group];

  const handleBridgeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bridge || !itemName.trim()) return;
    setSaving(true);
    try {
      const parsedPrice = priceText.trim() ? Number(priceText) : undefined;
      const validPrice =
        parsedPrice !== undefined && Number.isFinite(parsedPrice) && parsedPrice >= 0
          ? parsedPrice
          : undefined;

      const res = await addToShopping({
        name: itemName.trim(),
        category: bridge.defaultCategory,
        estimatedPrice: validPrice,
        targetPrice: validPrice,
        source: bridge.source,
        toWishlist: bridge.allowWishlist && destination === 'wishlist',
      });

      if (res.kind === 'wishlist-item') {
        toast.success(`Added "${res.wishlistItem?.name}" to Shopping Wishlist.`);
      } else {
        toast.success(
          res.duplicateMerged
            ? `Updated "${res.item?.name}" on ${res.listName}.`
            : `Added "${res.item?.name}" to ${res.listName}.`,
        );
      }
      setItemName('');
      setPriceText('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send to Shopping.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModuleShell moduleId={moduleId}>
      <div className="space-y-6 max-w-2xl">
        <Card className="p-6 sm:p-8">
          <div className="flex items-start gap-4">
            <div
              className={cn(
                'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg',
                ACCENT_SURFACE_CLASSES[mod.accentColor],
              )}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">
                {group.title} · Scheduled Next in Rollout
              </p>
              <h2 className="mt-1 text-lg font-semibold text-foreground">
                {isAddIntent && mod.quickAdd
                  ? `${mod.quickAdd.label} — Coming Next`
                  : `${mod.title} is registered and ready to build`}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {mod.shortDescription} This route, global search slot, quick-add trigger, and attention hooks are already wired into the central module registry so it plugs in cleanly in the next build step.
              </p>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            {mod.relatedLiveRoute && mod.relatedLiveTitle && (
              <Link to={mod.relatedLiveRoute}>
                <Button size="sm">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Open {mod.relatedLiveTitle}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </Link>
            )}
            <Link to="/">
              <Button variant="outline" size="sm">
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Back to Home
              </Button>
            </Link>
          </div>
        </Card>

        {bridge && (
          <Card className="p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <ShoppingCart className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span>{bridge.heading}</span>
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">{bridge.description}</p>
              </div>
              <Link
                to="/personal/shopping"
                className="text-xs font-medium text-primary hover:underline shrink-0"
              >
                Open Shopping
              </Link>
            </div>

            <form onSubmit={(e) => void handleBridgeSubmit(e)} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div className="sm:col-span-2">
                  <Label htmlFor="bridge-item-name">Item Name</Label>
                  <Input
                    id="bridge-item-name"
                    value={itemName}
                    onChange={(e) => setItemName(e.target.value)}
                    placeholder={bridge.placeholder}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="bridge-item-price">
                    {bridge.allowWishlist && destination === 'wishlist' ? 'Target ₹' : 'Est. ₹'}
                  </Label>
                  <Input
                    id="bridge-item-price"
                    type="number"
                    min={0}
                    step="any"
                    value={priceText}
                    onChange={(e) => setPriceText(e.target.value)}
                    placeholder="Optional"
                    className="font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                {bridge.allowWishlist ? (
                  <SegmentedTabs
                    value={destination}
                    onChange={setDestination}
                    options={[
                      { value: 'wishlist', label: 'Shopping Wishlist' },
                      { value: 'list', label: 'Quick List' },
                    ]}
                  />
                ) : (
                  <span className="text-xs text-muted-foreground">
                    Adds to Quick list · Priority: Urgent
                  </span>
                )}

                <Button type="submit" size="sm" disabled={!itemName.trim() || saving}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {saving ? 'Sending...' : 'Send to Shopping'}
                </Button>
              </div>
            </form>
          </Card>
        )}
      </div>
    </ModuleShell>
  );
};
