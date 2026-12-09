import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card } from '../../../components/ui/primitives';
import { formatInr, formatQty, type KitchenInsights } from '../engine';

interface InsightsViewProps {
  insights: KitchenInsights;
}

export const InsightsView: React.FC<InsightsViewProps> = ({ insights }) => {
  return (
    <div className="space-y-5">
      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Spend This Month</p>
          <p className="text-xl font-bold font-mono tabular-nums text-foreground mt-1">
            {formatInr(insights.monthlySpendThisMonth)}
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Logged total: {formatInr(insights.totalSpendLogged)}
          </p>
        </Card>

        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Active Kitchen Items</p>
          <p className="text-xl font-bold font-mono tabular-nums text-foreground mt-1">
            {insights.totalActiveItems}
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            {insights.statusCounts.needed} needed · {insights.equipmentCount} equipment
          </p>
        </Card>

        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Waste / Expired Events</p>
          <p className="text-xl font-bold font-mono tabular-nums text-foreground mt-1">
            {insights.totalWasteEvents}
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Across {insights.wasteByMonth.length} {insights.wasteByMonth.length === 1 ? 'month' : 'months'}
          </p>
        </Card>

        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Est. Waste Loss</p>
          <p className="text-xl font-bold font-mono tabular-nums text-rose-700 dark:text-rose-400 mt-1">
            {formatInr(insights.totalWasteLossInr)}
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            From wasted &amp; expired logs
          </p>
        </Card>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Spend by Category */}
        <Card className="p-4 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Spend by Category (INR)</h3>
            <p className="text-xs text-muted-foreground">
              Calculated from purchase &amp; restock logs.
            </p>
          </div>
          {insights.spendByCategory.length === 0 ? (
            <p className="text-xs text-muted-foreground py-8 text-center">
              Restock items from Shopping or tap + with a price to see category spend.
            </p>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={insights.spendByCategory.slice(0, 8)}
                  margin={{ top: 8, right: 12, left: 0, bottom: 24 }}
                >
                  <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                  <XAxis
                    dataKey="category"
                    tick={{ fontSize: 11 }}
                    interval={0}
                    angle={-20}
                    textAnchor="end"
                    height={54}
                  />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(value) => formatInr(Number(value ?? 0))} />
                  <Bar dataKey="spend" name="Spend (INR)" fill="#d97706" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        {/* Waste Over Time */}
        <Card className="p-4 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Waste &amp; Expired Over Time</h3>
            <p className="text-xs text-muted-foreground">
              Monthly count of wasted and expired discard logs.
            </p>
          </div>
          {insights.wasteByMonth.length === 0 ? (
            <p className="text-xs text-muted-foreground py-8 text-center">
              Zero waste logged so far — great job keeping kitchen waste down!
            </p>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={insights.wasteByMonth}
                  margin={{ top: 8, right: 12, left: 0, bottom: 12 }}
                >
                  <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="wastedCount" name="Wasted" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="expiredCount" name="Expired" fill="#e11d48" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      {/* Average Monthly Consumption per Item */}
      <Card className="p-4 space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Average Monthly Consumption</h3>
          <p className="text-xs text-muted-foreground">
            Top items by logged monthly usage to help calibrate your reorder minimums.
          </p>
        </div>

        {insights.topMonthlyUse.length === 0 ? (
          <p className="text-xs text-muted-foreground py-6 text-center">
            Use the − and &ldquo;Used up&rdquo; buttons on kitchen items to build monthly usage averages.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Item</th>
                  <th className="py-2 px-3 font-medium">Category</th>
                  <th className="py-2 px-3 font-medium text-right">Avg / Month</th>
                  <th className="py-2 pl-3 font-medium text-right">Total Used</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {insights.topMonthlyUse.map((row) => (
                  <tr key={row.itemId}>
                    <td className="py-2 pr-3 font-medium text-foreground">{row.itemName}</td>
                    <td className="py-2 px-3 text-muted-foreground">{row.category}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-foreground">
                      {formatQty(row.avgMonthlyUse)} {row.unit}
                    </td>
                    <td className="py-2 pl-3 text-right font-mono tabular-nums text-muted-foreground">
                      {formatQty(row.totalUsed)} {row.unit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
};
