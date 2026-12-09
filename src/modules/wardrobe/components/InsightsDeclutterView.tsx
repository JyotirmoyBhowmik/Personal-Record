import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Gift, Trash2 } from 'lucide-react';
import { formatInr, type WardrobeInsights } from '../engine';
import type { WardrobeItem } from '../types';
import { Button, Card, StatusText } from '../../../components/ui/primitives';

interface InsightsDeclutterViewProps {
  items: WardrobeItem[];
  insights: WardrobeInsights;
  onSelectItem: (item: WardrobeItem) => void;
  onDonateOrDiscard: (
    id: string,
    name: string,
    outcome: 'Donated' | 'Discarded',
  ) => Promise<void>;
}

export const InsightsDeclutterView: React.FC<InsightsDeclutterViewProps> = ({
  items,
  insights,
  onSelectItem,
  onDonateOrDiscard,
}) => {
  const retiredItems = useMemo(
    () =>
      items
        .filter((i) => !i.archived && (i.status === 'Donated' || i.status === 'Discarded'))
        .sort((a, b) => (b.statusChangedAt ?? b.updatedAt).localeCompare(a.statusChangedAt ?? a.updatedAt)),
    [items],
  );

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Active Wardrobe</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-foreground">
            {insights.activeCount}
          </div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            {insights.inLaundryCount} laundry · {insights.needsRepairCount} repair
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Total Recorded Spend</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-foreground">
            {formatInr(insights.totalSpend)}
          </div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">Active wardrobe value</div>
        </Card>

        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Avg Cost per Wear</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-foreground">
            {insights.averageCostPerWear !== null ? formatInr(insights.averageCostPerWear) : '—'}
          </div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">Across worn priced items</div>
        </Card>

        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Unworn 90+ Days</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-foreground">
            {insights.unworn90Days.length}
          </div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            {insights.declutterCandidates.length} unworn 12+ months
          </div>
        </Card>
      </div>

      {/* Charts Row: Spend per Category & Spend per Year */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-semibold text-foreground">Spend by Category (INR)</h3>
          {insights.spendByCategory.filter((c) => c.spend > 0).length === 0 ? (
            <p className="text-xs text-muted-foreground py-8 text-center">
              Add purchase prices to items to chart spending per category.
            </p>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={insights.spendByCategory.filter((c) => c.spend > 0).slice(0, 8)}
                  margin={{ top: 8, right: 12, left: 0, bottom: 24 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                  <XAxis
                    dataKey="category"
                    tick={{ fontSize: 11, fill: 'var(--color-muted-foreground)' }}
                    angle={-20}
                    textAnchor="end"
                    height={52}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: 'var(--color-muted-foreground)' }}
                    tickFormatter={(v) => `₹${v}`}
                  />
                  <Tooltip
                    formatter={(val: unknown) => [formatInr(Number(val)), 'Spend']}
                    contentStyle={{
                      backgroundColor: 'var(--color-card)',
                      borderColor: 'var(--color-border)',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="spend" fill="var(--color-primary)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-semibold text-foreground">Spend by Year (INR)</h3>
          {insights.spendByYear.length === 0 ? (
            <p className="text-xs text-muted-foreground py-8 text-center">
              Record purchase dates and INR prices to view yearly clothing spend.
            </p>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={insights.spendByYear}
                  margin={{ top: 8, right: 12, left: 0, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                  <XAxis
                    dataKey="year"
                    tick={{ fontSize: 11, fill: 'var(--color-muted-foreground)' }}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: 'var(--color-muted-foreground)' }}
                    tickFormatter={(v) => `₹${v}`}
                  />
                  <Tooltip
                    formatter={(val: unknown) => [formatInr(Number(val)), 'Spend']}
                    contentStyle={{
                      backgroundColor: 'var(--color-card)',
                      borderColor: 'var(--color-border)',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="spend" fill="#0D9488" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      {/* Colour Distribution Chart */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground">Colour Distribution</h3>
          <span className="text-xs text-muted-foreground font-mono tabular-nums">
            {insights.colorDistribution.length} colours
          </span>
        </div>

        {insights.colorDistribution.length === 0 ? (
          <p className="text-xs text-muted-foreground py-4">Add garments to see your palette breakdown.</p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
            <div className="lg:col-span-7 h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={insights.colorDistribution.slice(0, 10)}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: 'var(--color-muted-foreground)' }}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={84}
                    tick={{ fontSize: 11, fill: 'var(--color-muted-foreground)' }}
                  />
                  <Tooltip
                    formatter={(val: unknown) => [`${val} items`, 'Count']}
                    contentStyle={{
                      backgroundColor: 'var(--color-card)',
                      borderColor: 'var(--color-border)',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" radius={[0, 4, 4, 0]}>
                    {insights.colorDistribution.slice(0, 10).map((entry) => (
                      <Cell
                        key={entry.name}
                        fill={entry.hex === '#F8FAFC' ? '#CBD5E1' : entry.hex}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="lg:col-span-5 space-y-2">
              {insights.colorDistribution.slice(0, 8).map((c) => (
                <div key={c.name} className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-3.5 w-3.5 rounded-full border border-border shrink-0"
                      style={{ backgroundColor: c.hex }}
                      aria-hidden="true"
                    />
                    <span className="text-foreground truncate">{c.name}</span>
                  </span>
                  <span className="font-mono tabular-nums text-muted-foreground">
                    {c.count} ({c.pct}%)
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Cost per Wear Leaders & Unworn 90+ Days */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-semibold text-foreground">Best Cost per Wear</h3>
          {insights.bestValueItems.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Log wears on priced garments to calculate cost per wear.
            </p>
          ) : (
            <ul className="divide-y divide-border/70">
              {insights.bestValueItems.map(({ item, cpw }) => (
                <li key={item.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                  <button
                    type="button"
                    onClick={() => onSelectItem(item)}
                    className="text-left min-w-0 hover:text-primary cursor-pointer"
                  >
                    <div className="font-medium text-foreground truncate">{item.name}</div>
                    <div className="text-muted-foreground">
                      {item.category} · worn {item.wearCount}× · {formatInr(item.purchasePrice ?? 0)}
                    </div>
                  </button>
                  <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400 shrink-0">
                    {formatInr(cpw)}/wear
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground">Unworn in 90+ Days</h3>
            <span className="text-xs font-mono tabular-nums text-muted-foreground">
              {insights.unworn90Days.length} items
            </span>
          </div>
          {insights.unworn90Days.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Great rotation — no active items have sat unworn for 90+ days.
            </p>
          ) : (
            <ul className="divide-y divide-border/70 max-h-64 overflow-y-auto">
              {insights.unworn90Days.map(({ item, daysUnworn }) => (
                <li key={item.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                  <button
                    type="button"
                    onClick={() => onSelectItem(item)}
                    className="text-left min-w-0 hover:text-primary cursor-pointer"
                  >
                    <div className="font-medium text-foreground truncate">{item.name}</div>
                    <div className="text-muted-foreground">
                      {item.category} · {item.location || 'No location'}
                    </div>
                  </button>
                  <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400 shrink-0">
                    {daysUnworn}d
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Declutter Suggestions (Never Worn in 12+ Months) */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Declutter Suggestions — Not Worn in 12+ Months
            </h3>
            <p className="text-xs text-muted-foreground">
              Donating or discarding keeps a permanent record of the garment so your spend history stays accurate.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-muted-foreground">
            {insights.declutterCandidates.length} candidates
          </span>
        </div>

        {insights.declutterCandidates.length === 0 ? (
          <p className="text-xs text-muted-foreground py-2">
            No items have gone 12 months without being worn.
          </p>
        ) : (
          <ul className="divide-y divide-border/70">
            {insights.declutterCandidates.map(({ item, reason }) => (
              <li
                key={item.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3"
              >
                <button
                  type="button"
                  onClick={() => onSelectItem(item)}
                  className="text-left min-w-0 hover:text-primary cursor-pointer"
                >
                  <div className="text-sm font-medium text-foreground truncate">{item.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {item.category} · {reason}
                    {item.purchasePrice ? ` · Bought for ${formatInr(item.purchasePrice)}` : ''}
                  </div>
                </button>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void onDonateOrDiscard(item.id, item.name, 'Donated')}
                  >
                    <Gift className="h-3.5 w-3.5" aria-hidden="true" />
                    Donate
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void onDonateOrDiscard(item.id, item.name, 'Discarded')}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Discard
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {retiredItems.length > 0 && (
          <div className="border-t border-border pt-4 space-y-2">
            <div className="text-xs font-semibold text-foreground">
              Donated &amp; Discarded Record ({retiredItems.length})
            </div>
            <ul className="divide-y divide-border/60">
              {retiredItems.map((it) => (
                <li key={it.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                  <button
                    type="button"
                    onClick={() => onSelectItem(it)}
                    className="text-left min-w-0 hover:text-primary cursor-pointer"
                  >
                    <span className="font-medium text-foreground">{it.name}</span>
                    <span className="text-muted-foreground ml-2">
                      {it.statusNote || it.category}
                    </span>
                  </button>
                  <StatusText tone="neutral">{it.status}</StatusText>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </div>
  );
};
