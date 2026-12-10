import React, { useMemo, useState } from 'react';
import { Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  Select,
  StatusText,
} from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import {
  evaluatePortfolioDecimal,
  type PortfolioAssetClass,
  type PortfolioHoldingItem,
} from '../../lib/engines/moneyCalculators';
import { formatINR, generateId } from '../../lib/utils';

interface PortfolioState {
  holdings: PortfolioHoldingItem[];
  targets: Record<PortfolioAssetClass, number>;
  driftThresholdPct?: number;
}

const SAMPLE_PORTFOLIO: PortfolioState = {
  holdings: [
    {
      id: 'h1',
      name: 'UTI Nifty 50 Index Direct Growth',
      schemeCode: '120716',
      assetClass: 'Equity',
      units: 7200,
      avgBuyPrice: 118.06,
      currentNav: 165.28,
      invested: 850_000,
      currentValue: 1_190_016,
      yearsHeld: 2.5,
    },
    {
      id: 'h2',
      name: 'Parag Parikh Flexi Cap Direct Growth',
      schemeCode: '122639',
      assetClass: 'Equity',
      units: 8500,
      avgBuyPrice: 70.59,
      currentNav: 95.3,
      invested: 600_000,
      currentValue: 810_050,
      yearsHeld: 2.0,
    },
    {
      id: 'h3',
      name: 'EPF + PPF + Arbitrage Debt',
      assetClass: 'Debt',
      invested: 700_000,
      currentValue: 820_000,
      yearsHeld: 3.0,
    },
    {
      id: 'h4',
      name: 'Sovereign Gold Bond (SGB)',
      assetClass: 'Gold',
      invested: 200_000,
      currentValue: 295_000,
      yearsHeld: 2.2,
    },
    {
      id: 'h5',
      name: 'Motilal Oswal Nasdaq 100 FoF Direct',
      schemeCode: '145552',
      assetClass: 'International',
      units: 8200,
      avgBuyPrice: 30.49,
      currentNav: 40.85,
      invested: 250_000,
      currentValue: 334_970,
      yearsHeld: 1.8,
    },
  ],
  targets: { Equity: 55, Debt: 25, Gold: 10, International: 10 },
  driftThresholdPct: 5,
};

const ASSET_CLASSES: PortfolioAssetClass[] = ['Equity', 'Debt', 'Gold', 'International'];

export const PortfolioTrackerModule: React.FC = () => {
  const { data, setData, replace } = useModuleState<PortfolioState>(
    'portfolio-tracker',
    SAMPLE_PORTFOLIO,
  );
  const [syncingNav, setSyncingNav] = useState(false);
  const [form, setForm] = useState({
    name: '',
    schemeCode: '',
    assetClass: 'Equity' as PortfolioAssetClass,
    units: 0,
    avgBuyPrice: 0,
    currentNav: 0,
    invested: 100_000,
    currentValue: 115_000,
    yearsHeld: 1,
  });

  const driftThreshold = data.driftThresholdPct ?? 5;

  const stats = useMemo(
    () => evaluatePortfolioDecimal(data.holdings || [], data.targets, driftThreshold),
    [data.holdings, data.targets, driftThreshold],
  );

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    const useUnits = form.units > 0 && form.avgBuyPrice > 0;
    const invested = useUnits ? form.units * form.avgBuyPrice : form.invested;
    const currentValue =
      useUnits && form.currentNav > 0 ? form.units * form.currentNav : form.currentValue;

    const item: PortfolioHoldingItem = {
      id: generateId(),
      name: form.name.trim(),
      schemeCode: form.schemeCode.trim() || undefined,
      assetClass: form.assetClass,
      units: useUnits ? form.units : undefined,
      avgBuyPrice: useUnits ? form.avgBuyPrice : undefined,
      currentNav: form.currentNav > 0 ? form.currentNav : undefined,
      invested,
      currentValue,
      yearsHeld: Math.max(0.1, form.yearsHeld || 1),
    };
    setData((prev) => ({ ...prev, holdings: [...prev.holdings, item] }));
    setForm({
      name: '',
      schemeCode: '',
      assetClass: 'Equity',
      units: 0,
      avgBuyPrice: 0,
      currentNav: 0,
      invested: 50_000,
      currentValue: 55_000,
      yearsHeld: 1,
    });
    toast.success(`Added ${item.name}`);
  };

  const handleSyncAmfiNav = async () => {
    const codes = data.holdings
      .map((h) => h.schemeCode?.trim())
      .filter((c): c is string => Boolean(c && /^\d{4,8}$/.test(c)));
    if (codes.length === 0) {
      toast.info('Add a 6-digit AMFI scheme code to mutual fund holdings to sync NAVs automatically.');
      return;
    }
    setSyncingNav(true);
    try {
      const res = await fetch('/api/portfolio-nav', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify({ schemeCodes: codes }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        fallbackToManual?: boolean;
        error?: string;
        matched?: Record<string, { nav: number; date: string }>;
      };

      if (!json.ok || !json.matched) {
        toast.warning(json.error || 'AMFI NAV feed unavailable; continue using manual NAV edits.');
        return;
      }

      let updatedCount = 0;
      setData((prev) => ({
        ...prev,
        holdings: prev.holdings.map((h) => {
          const hit = h.schemeCode ? json.matched?.[h.schemeCode.trim()] : undefined;
          if (!hit) return h;
          updatedCount++;
          const nextValue = h.units && h.units > 0 ? Math.round(h.units * hit.nav) : h.currentValue;
          return {
            ...h,
            currentNav: hit.nav,
            currentValue: nextValue,
            navUpdatedAt: hit.date,
          };
        }),
      }));
      toast.success(
        updatedCount > 0
          ? `Updated ${updatedCount} holding NAV(s) from AMFI.`
          : 'No matching AMFI scheme codes found; manual NAVs preserved.',
      );
    } catch {
      toast.warning('Could not reach AMFI NAV sync endpoint; manual NAVs remain active.');
    } finally {
      setSyncingNav(false);
    }
  };

  const handleManualNavUpdate = (holdingId: string, newNav: number) => {
    if (newNav <= 0) return;
    setData((prev) => ({
      ...prev,
      holdings: prev.holdings.map((h) => {
        if (h.id !== holdingId) return h;
        const nextVal = h.units && h.units > 0 ? Math.round(h.units * newNav) : newNav;
        return {
          ...h,
          currentNav: h.units ? newNav : h.currentNav,
          currentValue: nextVal,
          navUpdatedAt: new Date().toISOString().slice(0, 10),
        };
      }),
    }));
  };

  return (
    <ModuleShell
      moduleId="portfolio-tracker"
      exportData={data}
      onImportData={(inc) => {
        if (inc && typeof inc === 'object' && 'holdings' in inc) void replace(inc as PortfolioState);
      }}
      getCsvRows={() =>
        stats.holdings.map((h) => ({
          Name: h.name,
          AMFI_SchemeCode: h.schemeCode || '',
          AssetClass: h.assetClass,
          Units: h.units ?? '',
          AvgBuyPrice: h.avgBuyPrice ?? '',
          CurrentNAV: h.currentNav ?? '',
          Invested_INR: h.computedInvested,
          CurrentValue_INR: h.computedCurrent,
          YearsHeld: h.yearsHeld,
          AbsReturn_Pct: h.absReturnPct,
          CAGR_Pct: h.cagrPct,
        }))
      }
      onImportCsv={(rows) => {
        const imported: PortfolioHoldingItem[] = rows
          .filter((r) => r.Name || r.name)
          .map((r) => ({
            id: generateId(),
            name: r.Name || r.name,
            schemeCode: r.AMFI_SchemeCode || r.schemeCode || undefined,
            assetClass: (ASSET_CLASSES.includes((r.AssetClass || '') as PortfolioAssetClass)
              ? r.AssetClass
              : 'Equity') as PortfolioAssetClass,
            units: Number(r.Units) || undefined,
            avgBuyPrice: Number(r.AvgBuyPrice) || undefined,
            currentNav: Number(r.CurrentNAV) || undefined,
            invested: Number(r.Invested_INR || r.invested || 0),
            currentValue: Number(r.CurrentValue_INR || r.currentValue || 0),
            yearsHeld: Number(r.YearsHeld || 1) || 1,
          }));
        if (imported.length > 0) {
          void replace({ ...data, holdings: [...data.holdings, ...imported] });
        }
      }}
      actions={
        <Button variant="outline" size="sm" onClick={() => void handleSyncAmfiNav()} disabled={syncingNav}>
          <RefreshCw className={`h-3.5 w-3.5 ${syncingNav ? 'animate-spin' : ''}`} />
          <span>{syncingNav ? 'Syncing AMFI…' : 'Sync AMFI NAVs'}</span>
        </Button>
      }
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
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
          <div className="text-xs text-muted-foreground">Absolute Return / Drift</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{stats.absReturnPct.toFixed(1)}%</div>
          <div className="text-[11px] text-muted-foreground">
            {stats.driftingClasses.length > 0
              ? `${stats.driftingClasses.length} class drifting >= ±${driftThreshold}%`
              : 'All classes within target'}
          </div>
        </Card>
      </div>

      {/* Allocation vs Target & Rebalancing */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-7 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">
              Rebalancing Alerts (Drift Threshold: ±{driftThreshold}%)
            </h2>
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-muted-foreground">Drift %</span>
              <input
                type="number"
                min={1}
                max={25}
                value={driftThreshold}
                onChange={(e) =>
                  setData((prev) => ({
                    ...prev,
                    driftThresholdPct: Math.max(1, Number(e.target.value) || 5),
                  }))
                }
                aria-label="Rebalancing drift threshold percentage"
                className="w-14 rounded border border-input bg-card px-1.5 py-0.5 text-right text-xs font-mono"
              />
            </div>
          </div>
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
                {stats.allocation.map((row) => (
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
                      <StatusText tone={row.needsRebalance ? 'warn' : 'ok'}>
                        {row.needsRebalance
                          ? `Drift ${row.driftPct > 0 ? '+' : ''}${row.driftPct.toFixed(1)}%`
                          : 'On Target'}
                      </StatusText>
                    </td>
                  </tr>
                ))}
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
        <h2 className="text-sm font-semibold text-foreground mb-3">
          Add Holding (Optional AMFI Scheme Code for Daily NAV Sync)
        </h2>
        <form onSubmit={handleAdd} className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
          <div className="col-span-2">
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
            <Label htmlFor="pf-amfi">AMFI Code (Opt.)</Label>
            <Input
              id="pf-amfi"
              value={form.schemeCode}
              onChange={(e) => setForm({ ...form, schemeCode: e.target.value })}
              placeholder="e.g. 120716"
            />
          </div>
          <div>
            <Label htmlFor="pf-cls">Asset Class</Label>
            <Select
              id="pf-cls"
              value={form.assetClass}
              onChange={(e) => setForm({ ...form, assetClass: e.target.value as PortfolioAssetClass })}
            >
              {ASSET_CLASSES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="pf-units">Units (Opt.)</Label>
            <Input
              id="pf-units"
              type="number"
              step="0.001"
              value={form.units || ''}
              onChange={(e) => setForm({ ...form, units: Number(e.target.value) || 0 })}
              placeholder="For NAV×Units"
            />
          </div>
          <div>
            <Label htmlFor="pf-nav">Current NAV (₹)</Label>
            <Input
              id="pf-nav"
              type="number"
              step="0.01"
              value={form.currentNav || ''}
              onChange={(e) => setForm({ ...form, currentNav: Number(e.target.value) || 0 })}
              placeholder="Manual/AMFI"
            />
          </div>
          <div>
            <Label htmlFor="pf-avg">Avg Buy NAV (₹)</Label>
            <Input
              id="pf-avg"
              type="number"
              step="0.01"
              value={form.avgBuyPrice || ''}
              onChange={(e) => setForm({ ...form, avgBuyPrice: Number(e.target.value) || 0 })}
            />
          </div>
          <div>
            <Label htmlFor="pf-inv">Or Invested (₹)</Label>
            <Input
              id="pf-inv"
              type="number"
              value={form.invested}
              onChange={(e) => setForm({ ...form, invested: Number(e.target.value) || 0 })}
            />
          </div>
          <div>
            <Label htmlFor="pf-cur">Or Current Value (₹)</Label>
            <Input
              id="pf-cur"
              type="number"
              value={form.currentValue}
              onChange={(e) => setForm({ ...form, currentValue: Number(e.target.value) || 0 })}
            />
          </div>
          <div>
            <Label htmlFor="pf-yrs">Years Held</Label>
            <Input
              id="pf-yrs"
              type="number"
              step="0.1"
              value={form.yearsHeld}
              onChange={(e) => setForm({ ...form, yearsHeld: Number(e.target.value) || 1 })}
            />
          </div>
          <div className="col-span-2">
            <Button type="submit" className="w-full">
              <Plus className="h-4 w-4" />
              Add Holding
            </Button>
          </div>
        </form>
      </Card>

      {stats.holdings.length === 0 ? (
        <EmptyState
          title="No portfolio holdings yet"
          description="Add your Indian mutual funds, ETFs, EPF/PPF, or gold holdings—or load a sample portfolio."
          action={
            <Button onClick={() => void replace(SAMPLE_PORTFOLIO)}>
              <Sparkles className="h-4 w-4" />
              Load Sample Portfolio
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Holding / AMFI</th>
                  <th className="px-4 py-2.5 text-left font-medium">Class</th>
                  <th className="px-4 py-2.5 text-right font-medium">Invested</th>
                  <th className="px-4 py-2.5 text-right font-medium">NAV / Value</th>
                  <th className="px-4 py-2.5 text-right font-medium">Gain %</th>
                  <th className="px-4 py-2.5 text-right font-medium">CAGR</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {stats.holdings.map((h) => (
                  <tr key={h.id} className="hover:bg-muted/30">
                    <td className="px-4 py-3">
                      <div className="font-medium text-foreground">{h.name}</div>
                      <div className="text-[11px] text-muted-foreground font-mono">
                        {h.schemeCode ? `AMFI ${h.schemeCode}` : 'Manual valuation'}
                        {h.units ? ` · ${h.units.toLocaleString('en-IN')} units` : ''}
                        {h.navUpdatedAt ? ` · Updated ${h.navUpdatedAt}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{h.assetClass}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                      {formatINR(h.computedInvested)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                      <div className="font-semibold text-foreground">{formatINR(h.computedCurrent)}</div>
                      {h.units ? (
                        <div className="mt-0.5 flex items-center justify-end gap-1 text-[11px] text-muted-foreground">
                          <span>NAV ₹</span>
                          <input
                            type="number"
                            step="0.01"
                            value={h.currentNav ?? 0}
                            onChange={(e) => handleManualNavUpdate(h.id, Number(e.target.value) || 0)}
                            aria-label={`Manual NAV for ${h.name}`}
                            className="w-16 rounded border border-input bg-card px-1 py-0.5 text-right text-[11px]"
                          />
                        </div>
                      ) : null}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono text-xs tabular-nums ${
                        h.gain >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {h.absReturnPct >= 0 ? '+' : ''}
                      {h.absReturnPct.toFixed(1)}%
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                      {h.cagrPct.toFixed(1)}%
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setData((prev) => ({
                            ...prev,
                            holdings: prev.holdings.filter((x) => x.id !== h.id),
                          }))
                        }
                        aria-label={`Delete ${h.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </ModuleShell>
  );
};
