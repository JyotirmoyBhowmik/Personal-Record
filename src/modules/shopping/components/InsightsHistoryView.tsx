import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { computeShoppingInsights, formatInrAmount } from '../engine';
import type { CatalogueItem, ShoppingTrip } from '../types';
import { Card, EmptyState, Select } from '../../../components/ui/primitives';
import { cn } from '../../../lib/utils';

interface InsightsHistoryViewProps {
  trips: ShoppingTrip[];
  catalogue: CatalogueItem[];
}

export const InsightsHistoryView: React.FC<InsightsHistoryViewProps> = ({
  trips,
  catalogue,
}) => {
  const insights = useMemo(() => computeShoppingInsights(trips, catalogue), [trips, catalogue]);
  const [selectedItemName, setSelectedItemName] = useState<string>('');

  const activePriceItem = useMemo(() => {
    if (!insights.trackedItemsWithPriceHistory.length) return null;
    return (
      insights.trackedItemsWithPriceHistory.find((i) => i.name === selectedItemName) ??
      insights.trackedItemsWithPriceHistory[0]
    );
  }, [insights.trackedItemsWithPriceHistory, selectedItemName]);

  if (trips.length === 0 && catalogue.length === 0) {
    return (
      <EmptyState
        title="No shopping history yet"
        description="Complete a shopping list with actual prices to unlock monthly spend charts, category breakdowns, most-bought items, and item price trends."
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Top KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Total Logged Spend</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-foreground">
            {formatInrAmount(insights.totalSpend)}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Across {insights.tripCount} completed {insights.tripCount === 1 ? 'trip' : 'trips'}
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Average Trip Spend</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-foreground">
            {formatInrAmount(insights.averageTripSpend)}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">Actual billed INR</div>
        </Card>

        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Learned Catalogue Items</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-foreground">
            {catalogue.length}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Auto-used for fast add &amp; price recall
          </div>
        </Card>
      </div>

      {/* Charts: Monthly Spend & Category Spend */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-4 sm:p-5 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Spend per Month (INR)</h3>
            <p className="text-xs text-muted-foreground">Actual total from completed shopping trips</p>
          </div>
          {insights.monthlySpend.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">Complete a trip to view monthly spend.</p>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={insights.monthlySpend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `₹${v}`} />
                  <Tooltip formatter={(val: unknown) => [formatInrAmount(Number(val)), 'Spend']} />
                  <Bar dataKey="spend" fill="#10b981" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="p-4 sm:p-5 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Spend per Category (INR)</h3>
            <p className="text-xs text-muted-foreground">Where your shopping budget goes</p>
          </div>
          {insights.categorySpend.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">No category spend data yet.</p>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={insights.categorySpend.slice(0, 8)}
                  layout="vertical"
                  margin={{ top: 8, right: 16, left: 16, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                  <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={(v) => `₹${v}`} />
                  <YAxis type="category" dataKey="category" width={110} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(val: unknown) => [formatInrAmount(Number(val)), 'Spend']} />
                  <Bar dataKey="spend" fill="#3b82f6" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      {/* Price Change per Item & Most Bought Items */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-4 sm:p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Price Change per Item</h3>
              <p className="text-xs text-muted-foreground">Unit price history recorded on trip completion</p>
            </div>
            {insights.trackedItemsWithPriceHistory.length > 0 && (
              <Select
                value={activePriceItem?.name ?? ''}
                onChange={(e) => setSelectedItemName(e.target.value)}
                aria-label="Select item for price history"
                className="h-9 sm:w-48 text-xs"
              >
                {insights.trackedItemsWithPriceHistory.map((item) => (
                  <option key={item.name} value={item.name}>
                    {item.name} ({item.points.length})
                  </option>
                ))}
              </Select>
            )}
          </div>

          {!activePriceItem ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              Complete trips with unit prices to track item price movement over time.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
                <span>
                  First: <strong className="text-foreground">{formatInrAmount(activePriceItem.firstPrice)}</strong>
                </span>
                <span>
                  Latest: <strong className="text-foreground">{formatInrAmount(activePriceItem.latestPrice)}</strong>
                </span>
                <span
                  className={cn(
                    'font-semibold',
                    activePriceItem.changePct > 0
                      ? 'text-red-600 dark:text-red-400'
                      : activePriceItem.changePct < 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-muted-foreground',
                  )}
                >
                  {activePriceItem.changePct > 0 ? `+${activePriceItem.changePct}%` : `${activePriceItem.changePct}%`}
                </span>
              </div>
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={activePriceItem.points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `₹${v}`} />
                    <Tooltip formatter={(val: unknown) => [formatInrAmount(Number(val)), 'Unit Price']} />
                    <Line
                      type="monotone"
                      dataKey="price"
                      stroke="#f59e0b"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </>
          )}
        </Card>

        <Card className="p-4 sm:p-5 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Most Bought Items</h3>
            <p className="text-xs text-muted-foreground">Top recurring purchases learned from completed lists</p>
          </div>
          {insights.mostBought.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">No items learned yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="py-2 pr-2 font-medium">Item</th>
                    <th className="py-2 pr-2 font-medium">Category</th>
                    <th className="py-2 pr-2 font-medium text-right">Bought</th>
                    <th className="py-2 font-medium text-right">Last Price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {insights.mostBought.map((item) => (
                    <tr key={item.name}>
                      <td className="py-2 pr-2 font-medium text-foreground">{item.name}</td>
                      <td className="py-2 pr-2 text-muted-foreground">{item.category}</td>
                      <td className="py-2 pr-2 text-right font-mono tabular-nums text-foreground">
                        {item.timesBought}x
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-foreground">
                        {item.lastPrice !== undefined
                          ? `${formatInrAmount(item.lastPrice)}/${item.usualUnit}`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      {/* Completed Trips Ledger */}
      <Card className="p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-semibold text-foreground">Completed Trip History</h3>
        {trips.length === 0 ? (
          <p className="py-4 text-xs text-muted-foreground">No completed trips recorded yet.</p>
        ) : (
          <div className="divide-y divide-border/70">
            {trips.map((trip) => (
              <div key={trip.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-foreground">{trip.listName}</div>
                  <div className="text-xs text-muted-foreground">
                    {trip.completedAt.slice(0, 10)}
                    {trip.store ? ` · ${trip.store}` : ''} · {trip.itemCount} items
                  </div>
                </div>
                <div className="flex items-center gap-3 text-xs font-mono tabular-nums shrink-0">
                  <span className="text-muted-foreground">
                    Est. {formatInrAmount(trip.estimatedTotal)}
                  </span>
                  <span className="font-semibold text-foreground">
                    Actual {formatInrAmount(trip.actualTotal)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
};
