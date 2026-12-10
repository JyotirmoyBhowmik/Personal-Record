import React, { useMemo, useState } from 'react';
import { Calculator, Plus, Sparkles, Trash2 } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  SegmentedTabs,
  StatusText,
} from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import {
  analyzeUtilityReadingsDecimal,
  DEFAULT_INDIA_ELECTRICITY_SLABS,
  estimateUtilitySlabBillDecimal,
  type UtilitySeriesEntry,
} from '../../lib/engines/moneyCalculators';
import { formatDate, formatINR, generateId } from '../../lib/utils';

type UtilityKind = UtilitySeriesEntry['utility'];

const UNITS: Record<UtilityKind, string> = {
  Electricity: 'kWh',
  Water: 'kL',
  'PNG Gas': 'SCM',
};

const SAMPLE_READINGS: UtilitySeriesEntry[] = [
  { id: 'u1', utility: 'Electricity', date: '2026-07-01', reading: 14200, billAmount: 3240 },
  { id: 'u2', utility: 'Electricity', date: '2026-08-01', reading: 14560, billAmount: 3180 },
  { id: 'u3', utility: 'Electricity', date: '2026-09-01', reading: 14910, billAmount: 3090 },
  { id: 'u4', utility: 'Electricity', date: '2026-10-01', reading: 15280, billAmount: 3290 },
  { id: 'u5', utility: 'Electricity', date: '2026-11-01', reading: 15795, billAmount: 4680 },
  { id: 'u6', utility: 'PNG Gas', date: '2026-10-01', reading: 312, billAmount: 980 },
  { id: 'u7', utility: 'PNG Gas', date: '2026-11-01', reading: 334, billAmount: 1090 },
];

export const UtilityMetersModule: React.FC = () => {
  const { data: readings, setData, replace } = useModuleState<UtilitySeriesEntry[]>(
    'utility-meters',
    SAMPLE_READINGS,
  );
  const [activeUtility, setActiveUtility] = useState<UtilityKind>('Electricity');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [reading, setReading] = useState<number>(0);
  const [billAmount, setBillAmount] = useState<number>(0);
  const [slabUnits, setSlabUnits] = useState<number>(360);
  const [fixedCharge, setFixedCharge] = useState<number>(150);

  const series = useMemo(
    () => analyzeUtilityReadingsDecimal(readings || [], activeUtility),
    [readings, activeUtility],
  );

  const spikes = series.filter((s) => s.isSpike);
  const latest = series[series.length - 1];

  const slabEstimate = useMemo(
    () => estimateUtilitySlabBillDecimal(slabUnits, DEFAULT_INDIA_ELECTRICITY_SLABS, fixedCharge),
    [slabUnits, fixedCharge],
  );

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (reading <= 0) return;
    setData((prev) => [
      ...prev,
      { id: generateId(), utility: activeUtility, date, reading, billAmount },
    ]);
    setReading(0);
    setBillAmount(0);
    toast.success(`Saved ${activeUtility} reading`);
  };

  return (
    <ModuleShell
      moduleId="utility-meters"
      exportData={readings}
      onImportData={(inc) => {
        if (Array.isArray(inc)) void replace(inc as UtilitySeriesEntry[]);
      }}
      getCsvRows={() =>
        readings.map((r) => ({
          Utility: r.utility,
          Date: r.date,
          CumulativeReading: r.reading,
          BillAmount_INR: r.billAmount,
        }))
      }
      onImportCsv={(rows) => {
        const imported: UtilitySeriesEntry[] = rows
          .filter((r) => r.Date || r.date)
          .map((r) => ({
            id: generateId(),
            utility: (r.Utility === 'Water' || r.Utility === 'PNG Gas' ? r.Utility : 'Electricity') as UtilityKind,
            date: r.Date || r.date,
            reading: Number(r.CumulativeReading || r.reading || 0),
            billAmount: Number(r.BillAmount_INR || r.billAmount || 0),
          }));
        if (imported.length > 0) void replace([...readings, ...imported]);
      }}
      actions={
        <SegmentedTabs
          value={activeUtility}
          onChange={setActiveUtility}
          options={[
            { value: 'Electricity', label: 'Electricity' },
            { value: 'Water', label: 'Water' },
            { value: 'PNG Gas', label: 'PNG Gas' },
          ]}
        />
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Latest Period Usage ({UNITS[activeUtility]})</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">
            {latest ? `${latest.usage} ${UNITS[activeUtility]}` : '—'}
          </div>
          {latest && latest.trailing6MonthAvg > 0 && (
            <div className="text-[11px] text-muted-foreground mt-0.5">
              6-mo avg: {latest.trailing6MonthAvg} {UNITS[activeUtility]}
            </div>
          )}
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Latest Bill &amp; Effective Tariff</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">
            {latest ? formatINR(latest.billAmount) : '—'}{' '}
            {latest && latest.perUnit > 0 && (
              <span className="text-xs font-normal text-muted-foreground">
                (₹{latest.perUnit.toFixed(2)}/{UNITS[activeUtility]})
              </span>
            )}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Spike Alert (≥25% vs 6-mo avg)</div>
          <div className="mt-1">
            <StatusText tone={spikes.length > 0 ? 'danger' : 'ok'}>
              {spikes.length > 0
                ? `${spikes.length} spike detected (latest: +${spikes[spikes.length - 1].spikePct}% on ${formatDate(spikes[spikes.length - 1].date)})`
                : 'Within normal 6-month trend'}
            </StatusText>
          </div>
        </Card>
      </div>

      {/* Usage Chart */}
      {series.length > 1 && (
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-foreground mb-3">
            {activeUtility} Consumption ({UNITS[activeUtility]})
          </h2>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series.slice(1)}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="usage"
                  name={`Usage (${UNITS[activeUtility]})`}
                  stroke="#1d4ed8"
                  fill="#1d4ed8"
                  fillOpacity={0.14}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {/* Indian Slab-Rate Estimator */}
      {activeUtility === 'Electricity' && (
        <Card className="p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Calculator className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">
              Telescopic Slab-Rate Bill Estimator (India DISCOM Reference)
            </h2>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
            <div>
              <Label htmlFor="slab-units">Units Consumed (kWh)</Label>
              <Input
                id="slab-units"
                type="number"
                value={slabUnits}
                onChange={(e) => setSlabUnits(Math.max(0, Number(e.target.value) || 0))}
              />
            </div>
            <div>
              <Label htmlFor="slab-fixed">Fixed Charge (₹)</Label>
              <Input
                id="slab-fixed"
                type="number"
                value={fixedCharge}
                onChange={(e) => setFixedCharge(Math.max(0, Number(e.target.value) || 0))}
              />
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-2.5 text-xs">
              <div className="text-muted-foreground">Energy + Fixed</div>
              <div className="font-mono font-bold text-foreground mt-0.5">
                {formatINR(slabEstimate.totalBill)}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-2.5 text-xs">
              <div className="text-muted-foreground">Avg Effective Rate</div>
              <div className="font-mono font-bold text-foreground mt-0.5">
                ₹{slabEstimate.avgRatePerUnit.toFixed(2)}/kWh
              </div>
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Default slabs: 0–100 @ ₹4.5 · 101–200 @ ₹6.5 · 201–400 @ ₹8.0 · 400+ @ ₹9.5 per kWh.
          </p>
        </Card>
      )}

      {/* Add Reading */}
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground mb-3">Log {activeUtility} Meter Reading</h2>
        <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div>
            <Label htmlFor="um-date">Reading Date</Label>
            <Input id="um-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </div>
          <div>
            <Label htmlFor="um-read">Cumulative Reading ({UNITS[activeUtility]})</Label>
            <Input
              id="um-read"
              type="number"
              step="0.1"
              value={reading || ''}
              onChange={(e) => setReading(Number(e.target.value) || 0)}
              required
            />
          </div>
          <div>
            <Label htmlFor="um-bill">Bill Amount (₹)</Label>
            <Input
              id="um-bill"
              type="number"
              value={billAmount || ''}
              onChange={(e) => setBillAmount(Number(e.target.value) || 0)}
              required
            />
          </div>
          <Button type="submit" className="w-full">
            <Plus className="h-4 w-4" />
            Save Reading
          </Button>
        </form>
      </Card>

      {series.length === 0 ? (
        <EmptyState
          title={`No ${activeUtility} readings yet`}
          description="Enter at least two cumulative meter readings to chart usage and detect ≥25% spikes."
          action={
            <Button onClick={() => void replace(SAMPLE_READINGS)}>
              <Sparkles className="h-4 w-4" />
              Load Sample Readings
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Date</th>
                  <th className="px-4 py-2.5 text-right font-medium">Meter</th>
                  <th className="px-4 py-2.5 text-right font-medium">Units</th>
                  <th className="px-4 py-2.5 text-right font-medium">6-Mo Avg</th>
                  <th className="px-4 py-2.5 text-right font-medium">Bill (₹)</th>
                  <th className="px-4 py-2.5 text-left font-medium">Spike Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-mono text-xs tabular-nums">
                {[...series].reverse().map((r) => (
                  <tr key={r.id} className="hover:bg-muted/30">
                    <td className="px-4 py-2.5 font-sans">{formatDate(r.date)}</td>
                    <td className="px-4 py-2.5 text-right">{r.reading}</td>
                    <td className="px-4 py-2.5 text-right">
                      {r.usage > 0 ? `${r.usage} ${UNITS[activeUtility]}` : 'Baseline'}
                    </td>
                    <td className="px-4 py-2.5 text-right text-muted-foreground">
                      {r.trailing6MonthAvg > 0 ? r.trailing6MonthAvg : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold">{formatINR(r.billAmount)}</td>
                    <td className="px-4 py-2.5 font-sans">
                      <StatusText tone={r.isSpike ? 'danger' : 'ok'}>
                        {r.isSpike ? `Spike +${r.spikePct}%` : 'Normal'}
                      </StatusText>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setData((p) => p.filter((x) => x.id !== r.id))}
                        aria-label={`Delete reading on ${r.date}`}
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
