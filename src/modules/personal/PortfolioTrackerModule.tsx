import React, { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Input, Label, Select, StatusText } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { formatINR, generateId } from '../../lib/utils';

type AssetClass = 'Equity' | 'Debt' | 'Gold' | 'International';

interface Holding {
  id: string;
  name: string;
  assetClass: AssetClass;
  invested: number;
  currentValue: number;
  yearsHeld: number;
}

interface PortfolioState {
  holdings: Holding[];
  targets: Record<AssetClass, number>;
}

const DEFAULT_PORTFOLIO: PortfolioState = {
  holdings: [
    { id: 'h1', name: 'UTI Nifty 50 Index Direct Growth', assetClass: 'Equity', invested: 850_000, currentValue: 1_190_000, yearsHeld: 2.5 },
    { id: 'h2', name: 'Parag Parikh Flexi Cap Direct', assetClass: 'Equity', invested: 600_000, currentValue: 810_000, yearsHeld: 2.0 },
    { id: 'h3', name: 'EPF + PPF + Arbitrage Debt', assetClass: 'Debt', invested: 700_000, currentValue: 820_000, yearsHeld: 3.0 },
    { id: 'h4', name: 'Sovereign Gold Bond (SGB)', assetClass: 'Gold', invested: 200_000, currentValue: 295_000, yearsHeld: 2.2 },
    { id: 'h5', name: 'Nasdaq 100 FoF Direct', assetClass: 'International', invested: 250_000, currentValue: 335_000, yearsHeld: 1.8 },
  ],
  targets: { Equity: 55, Debt: 25, Gold: 10, International: 10 },
};

const ASSET_CLASSES: AssetClass[] = ['Equity', 'Debt', 'Gold', 'International'];

export const PortfolioTrackerModule: React.FC = () => {
  const { data, setData, replace } = useModuleState<PortfolioState>('portfolio-tracker', DEFAULT_PORTFOLIO);
  const [form, setForm] = useState<Omit<Holding, 'id'>>({
    name: '',
    assetClass: 'Equity',
    invested: 100_000,
    currentValue: 115_000,
    yearsHeld: 1,
  });

  const stats = useMemo(() => {
    const totalInvested = data.holdings.reduce((s, h) => s + h.invested, 0);
    const totalCurrent = data.holdings.reduce((s, h) => s + h.currentValue, 0);
    const totalGain = totalCurrent - totalInvested;
    const absReturn = totalInvested > 0 ? (totalGain / totalInvested) * 100 : 0;

    const allocation = ASSET_CLASSES.map((cls) => {
      const actualValue = data.holdings.filter((h) => h.assetClass === cls).reduce((s, h) => s + h.currentValue, 0);
      const actualPct = totalCurrent > 0 ? (actualValue / totalCurrent) * 100 : 0;
      const targetPct = data.targets[cls] || 0;
      const drift = actualPct - targetPct;
      const actionAmount = (targetPct / 100) * totalCurrent - actualValue;
      return { assetClass: cls, actualValue, actualPct, targetPct, drift, actionAmount };
    });

    return { totalInvested, totalCurrent, totalGain, absReturn, allocation };
  }, [data]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setData((prev) => ({ ...prev, holdings: [...prev.holdings, { ...form, id: generateId() }] }));
    setForm({ name: '', assetClass: 'Equity', invested: 50_000, currentValue: 55_000, yearsHeld: 1 });
  };

  return (
    <ModuleShell
      moduleId="portfolio-tracker"
      exportData={data}
      onImportData={(inc) => {
        if (inc && typeof inc === 'object' && 'holdings' in inc) void replace(inc as PortfolioState);
      }}
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Total Invested</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatINR(stats.totalInvested)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Current Value</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatINR(stats.totalCurrent)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Unrealized P&amp;L</div>
          <div
            className={`mt-1 text-lg font-bold font-mono tabular-nums ${
              stats.totalGain >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
            }`}
          >
            {stats.totalGain >= 0 ? '+' : ''}
            {formatINR(stats.totalGain)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Absolute Return</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{stats.absReturn.toFixed(1)}%</div>
        </Card>
      </div>

      {/* Allocation vs Target & Rebalancing */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-7 p-5 space-y-4">
          <h2 className="text-sm font-semibold text-foreground">Rebalancing Alerts (Threshold: ±5%)</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="py-2 text-left font-medium">Asset Class</th>
                  <th className="py-2 text-right font-medium">Actual %</th>
                  <th className="py-2 text-right font-medium">Target %</th>
                  <th className="py-2 text-right font-medium">Rebalance Action</th>
                  <th className="py-2 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-mono tabular-nums">
                {stats.allocation.map((row) => {
                  const needsAction = Math.abs(row.drift) >= 5;
                  return (
                    <tr key={row.assetClass}>
                      <td className="py-2.5 font-sans font-medium text-foreground">{row.assetClass}</td>
                      <td className="py-2.5 text-right">{row.actualPct.toFixed(1)}%</td>
                      <td className="py-2.5 text-right">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={row.targetPct}
                          onChange={(e) =>
                            setData((prev) => ({
                              ...prev,
                              targets: { ...prev.targets, [row.assetClass]: Number(e.target.value) || 0 },
                            }))
                          }
                          aria-label={`Target percentage for ${row.assetClass}`}
                          className="w-16 rounded border border-input bg-card px-1.5 py-0.5 text-right text-xs"
                        />
                      </td>
                      <td className="py-2.5 text-right">
                        {row.actionAmount >= 0
                          ? `Buy ${formatINR(Math.abs(row.actionAmount))}`
                          : `Trim ${formatINR(Math.abs(row.actionAmount))}`}
                      </td>
                      <td className="py-2.5 text-right font-sans">
                        <StatusText tone={needsAction ? 'warn' : 'ok'}>
                          {needsAction ? `Drift ${row.drift > 0 ? '+' : ''}${row.drift.toFixed(1)}%` : 'On Target'}
                        </StatusText>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="lg:col-span-5 p-5">
          <h2 className="text-sm font-semibold text-foreground mb-3">Actual vs Target Allocation (%)</h2>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.allocation}>
                <XAxis dataKey="assetClass" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} unit="%" />
                <Tooltip />
                <Bar dataKey="actualPct" name="Actual %" fill="#1d4ed8" radius={[3, 3, 0, 0]} />
                <Bar dataKey="targetPct" name="Target %" fill="#94a3b8" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {/* Add Holding */}
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground mb-3">Add Mutual Fund / Holding</h2>
        <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div className="lg:col-span-2">
            <Label htmlFor="pf-name">Fund / Asset Name</Label>
            <Input
              id="pf-name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. HDFC Mid-Cap Opportunities Direct"
              required
            />
          </div>
          <div>
            <Label htmlFor="pf-cls">Asset Class</Label>
            <Select
              id="pf-cls"
              value={form.assetClass}
              onChange={(e) => setForm({ ...form, assetClass: e.target.value as AssetClass })}
            >
              {ASSET_CLASSES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="pf-inv">Invested (₹)</Label>
            <Input
              id="pf-inv"
              type="number"
              value={form.invested}
              onChange={(e) => setForm({ ...form, invested: Number(e.target.value) || 0 })}
            />
          </div>
          <div>
            <Label htmlFor="pf-cur">Current Value (₹)</Label>
            <Input
              id="pf-cur"
              type="number"
              value={form.currentValue}
              onChange={(e) => setForm({ ...form, currentValue: Number(e.target.value) || 0 })}
            />
          </div>
          <Button type="submit" className="w-full">
            <Plus className="h-4 w-4" />
            Add Holding
          </Button>
        </form>
      </Card>

      {data.holdings.length === 0 ? (
        <EmptyState title="No portfolio holdings yet" description="Add your Indian mutual funds, ETFs, EPF/PPF, or gold holdings to track returns and rebalancing drift." />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Holding</th>
                  <th className="px-4 py-2.5 text-left font-medium">Class</th>
                  <th className="px-4 py-2.5 text-right font-medium">Invested</th>
                  <th className="px-4 py-2.5 text-right font-medium">Current</th>
                  <th className="px-4 py-2.5 text-right font-medium">Gain %</th>
                  <th className="px-4 py-2.5 text-right font-medium">Approx CAGR</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.holdings.map((h) => {
                  const gain = h.currentValue - h.invested;
                  const pct = h.invested > 0 ? (gain / h.invested) * 100 : 0;
                  const cagr =
                    h.invested > 0 && h.yearsHeld > 0
                      ? (Math.pow(h.currentValue / h.invested, 1 / h.yearsHeld) - 1) * 100
                      : 0;
                  return (
                    <tr key={h.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3 font-medium text-foreground">{h.name}</td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">{h.assetClass}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">{formatINR(h.invested)}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">
                        {formatINR(h.currentValue)}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono text-xs tabular-nums ${
                          gain >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {pct >= 0 ? '+' : ''}
                        {pct.toFixed(1)}%
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">{cagr.toFixed(1)}%</td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setData((prev) => ({ ...prev, holdings: prev.holdings.filter((x) => x.id !== h.id) }))
                          }
                          aria-label={`Delete ${h.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </ModuleShell>
  );
};
