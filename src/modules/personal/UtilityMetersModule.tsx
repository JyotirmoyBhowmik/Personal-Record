import React, { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Input, Label, SegmentedTabs, StatusText } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { formatDate, formatINR, generateId } from '../../lib/utils';

type UtilityKind = 'Electricity' | 'Water' | 'PNG Gas';

interface MeterReading {
  id: string;
  utility: UtilityKind;
  date: string;
  reading: number;
  billAmount: number;
}

const UNITS: Record<UtilityKind, string> = {
  Electricity: 'kWh',
  Water: 'kL',
  'PNG Gas': 'SCM',
};

const DEFAULT_READINGS: MeterReading[] = [
  { id: 'u1', utility: 'Electricity', date: '2026-07-01', reading: 14200, billAmount: 3240 },
  { id: 'u2', utility: 'Electricity', date: '2026-08-01', reading: 14560, billAmount: 3180 },
  { id: 'u3', utility: 'Electricity', date: '2026-09-01', reading: 14910, billAmount: 3090 },
  { id: 'u4', utility: 'Electricity', date: '2026-10-01', reading: 15280, billAmount: 3290 },
  { id: 'u5', utility: 'Electricity', date: '2026-11-01', reading: 15795, billAmount: 4680 },
  { id: 'u6', utility: 'PNG Gas', date: '2026-10-01', reading: 312, billAmount: 980 },
  { id: 'u7', utility: 'PNG Gas', date: '2026-11-01', reading: 334, billAmount: 1090 },
];

export const UtilityMetersModule: React.FC = () => {
  const { data: readings, setData, replace } = useModuleState<MeterReading[]>('utility-meters', DEFAULT_READINGS);
  const [activeUtility, setActiveUtility] = useState<UtilityKind>('Electricity');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [reading, setReading] = useState<number>(0);
  const [billAmount, setBillAmount] = useState<number>(0);

  const series = useMemo(() => {
    const filtered = readings
      .filter((r) => r.utility === activeUtility)
      .sort((a, b) => a.date.localeCompare(b.date));

    const deltas: (MeterReading & { usage: number; perUnit: number; spike: boolean })[] = [];
    for (let i = 0; i < filtered.length; i++) {
      const prev = i > 0 ? filtered[i - 1] : null;
      const usage = prev ? Math.max(0, filtered[i].reading - prev.reading) : 0;
      const priorUsages = deltas.slice(1).map((d) => d.usage).filter((u) => u > 0);
      const trailingAvg =
        priorUsages.length > 0 ? priorUsages.reduce((s, u) => s + u, 0) / priorUsages.length : 0;
      const spike = trailingAvg > 0 && usage > trailingAvg * 1.25;
      deltas.push({
        ...filtered[i],
        usage,
        perUnit: usage > 0 ? filtered[i].billAmount / usage : 0,
        spike,
      });
    }
    return deltas;
  }, [readings, activeUtility]);

  const spikes = series.filter((s) => s.spike);
  const latest = series[series.length - 1];

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (reading <= 0) return;
    setData((prev) => [
      ...prev,
      { id: generateId(), utility: activeUtility, date, reading, billAmount },
    ]);
    setReading(0);
    setBillAmount(0);
  };

  return (
    <ModuleShell
      moduleId="utility-meters"
      exportData={readings}
      onImportData={(inc) => {
        if (Array.isArray(inc)) void replace(inc as MeterReading[]);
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
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Latest Period Usage ({UNITS[activeUtility]})</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">
            {latest ? `${latest.usage} ${UNITS[activeUtility]}` : '—'}
          </div>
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
          <div className="text-xs text-muted-foreground">Spike Detection (&gt;25% above avg)</div>
          <div className="mt-1">
            <StatusText tone={spikes.length > 0 ? 'warn' : 'ok'}>
              {spikes.length > 0
                ? `${spikes.length} spike detected (latest: ${formatDate(spikes[spikes.length - 1].date)})`
                : 'Normal consumption trend'}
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
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series.slice(1)}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area type="monotone" dataKey="usage" name={`Usage (${UNITS[activeUtility]})`} stroke="#1d4ed8" fill="#1d4ed8" fillOpacity={0.14} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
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
            <Input id="um-read" type="number" step="0.1" value={reading || ''} onChange={(e) => setReading(Number(e.target.value) || 0)} required />
          </div>
          <div>
            <Label htmlFor="um-bill">Bill Amount (₹)</Label>
            <Input id="um-bill" type="number" value={billAmount || ''} onChange={(e) => setBillAmount(Number(e.target.value) || 0)} required />
          </div>
          <Button type="submit" className="w-full">
            <Plus className="h-4 w-4" />
            Save Reading
          </Button>
        </form>
      </Card>

      {series.length === 0 ? (
        <EmptyState title={`No ${activeUtility} readings yet`} description="Enter at least two cumulative meter readings to chart consumption and detect spikes." />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Date</th>
                  <th className="px-4 py-2.5 text-right font-medium">Meter Reading</th>
                  <th className="px-4 py-2.5 text-right font-medium">Units Used</th>
                  <th className="px-4 py-2.5 text-right font-medium">Bill (₹)</th>
                  <th className="px-4 py-2.5 text-left font-medium">Anomaly</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-mono text-xs tabular-nums">
                {[...series].reverse().map((r) => (
                  <tr key={r.id} className="hover:bg-muted/30">
                    <td className="px-4 py-2.5 font-sans">{formatDate(r.date)}</td>
                    <td className="px-4 py-2.5 text-right">{r.reading}</td>
                    <td className="px-4 py-2.5 text-right">{r.usage > 0 ? `${r.usage} ${UNITS[activeUtility]}` : 'Baseline'}</td>
                    <td className="px-4 py-2.5 text-right font-semibold">{formatINR(r.billAmount)}</td>
                    <td className="px-4 py-2.5 font-sans">
                      <StatusText tone={r.spike ? 'danger' : 'ok'}>
                        {r.spike ? 'Usage Spike (>25%)' : 'Normal'}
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
