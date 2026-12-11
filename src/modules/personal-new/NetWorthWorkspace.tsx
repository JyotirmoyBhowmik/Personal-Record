import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Camera,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  SegmentedTabs,
  Select,
} from '../../components/ui/primitives';
import { useDbModuleCollection, type DbCollectionItem } from '../../hooks/useDbModuleCollection';
import { apiFetch } from '../../lib/csrf-client';
import { formatINR } from '../../lib/utils';

interface LiveNetWorthResponse {
  live: {
    asOfDate: string;
    netWorth: number;
    assets: {
      investments: number;
      assetsItems: number;
      bankBalances: number;
      gold: number;
      property: number;
      otherAssets: number;
      total: number;
    };
    liabilities: {
      loans: number;
      creditCardDues: number;
      otherLiabilities: number;
      total: number;
    };
    allocation: Array<{ name: string; value: number; category: string }>;
  };
  snapshots: Array<{
    id: string;
    snapshotDate: string;
    snapshotMonth: string;
    source: string;
    totalAssets: number;
    totalLiabilities: number;
    netWorth: number;
  }>;
}

interface ManualAccountRow extends DbCollectionItem {
  accountName: string;
  bucket: 'asset' | 'liability';
  category: string;
  balanceInr: number | string;
  asOfDate: string;
  institution?: string | null;
}

const ALLOCATION_COLORS = ['#0f766e', '#2563eb', '#d97706', '#7c3aed', '#059669', '#64748b'];

type NetWorthTab = 'overview' | 'manual' | 'snapshots';

export const NetWorthWorkspace: React.FC = () => {
  const [tab, setTab] = useState<NetWorthTab>('overview');
  const [liveData, setLiveData] = useState<LiveNetWorthResponse | null>(null);
  const [loadingLive, setLoadingLive] = useState(false);
  const [capturing, setCapturing] = useState(false);

  const manualCol = useDbModuleCollection<ManualAccountRow>({
    moduleId: 'net-worth',
    apiSlug: 'net-worth',
  });

  // Manual account form
  const [showManualForm, setShowManualForm] = useState(false);
  const [accountName, setAccountName] = useState('');
  const [bucket, setBucket] = useState<'asset' | 'liability'>('asset');
  const [category, setCategory] = useState('bank');
  const [balanceInr, setBalanceInr] = useState('');
  const [institution, setInstitution] = useState('');
  const [asOfDate, setAsOfDate] = useState(() => new Date().toISOString().slice(0, 10));

  const fetchLive = useCallback(async () => {
    setLoadingLive(true);
    try {
      const res = await apiFetch('/api/net-worth/live');
      if (res.ok) {
        const json = (await res.json()) as LiveNetWorthResponse;
        setLiveData(json);
      }
    } finally {
      setLoadingLive(false);
    }
  }, []);

  useEffect(() => {
    void fetchLive();
    const onUnlocked = () => void fetchLive();
    window.addEventListener('pr:level2-unlocked', onUnlocked);
    return () => window.removeEventListener('pr:level2-unlocked', onUnlocked);
  }, [fetchLive]);

  const handleCaptureSnapshot = async () => {
    setCapturing(true);
    try {
      const res = await apiFetch('/api/net-worth/live', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: 'Manual snapshot from Net Worth workspace' }),
      });
      if (!res.ok) {
        toast.error('Could not capture snapshot.');
        return;
      }
      toast.success('Monthly net worth snapshot captured.');
      await fetchLive();
    } finally {
      setCapturing(false);
    }
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountName.trim()) return;
    await manualCol.createItem({
      accountName: accountName.trim(),
      bucket,
      category,
      balanceInr: Number(balanceInr) || 0,
      asOfDate,
      institution: institution.trim() || null,
    });
    toast.success('Manual account saved.');
    setShowManualForm(false);
    setAccountName('');
    setBalanceInr('');
    setInstitution('');
    await fetchLive();
  };

  const trendSeries = useMemo(() => {
    const snaps = [...(liveData?.snapshots || [])].reverse();
    return snaps.map((s) => ({
      month: s.snapshotMonth || s.snapshotDate.slice(0, 7),
      netWorth: s.netWorth,
      assets: s.totalAssets,
      liabilities: s.totalLiabilities,
    }));
  }, [liveData?.snapshots]);

  const live = liveData?.live;

  return (
    <ModuleShell
      moduleId="net-worth"
      actions={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void fetchLive()} disabled={loadingLive}>
            <RefreshCw className={`h-4 w-4 ${loadingLive ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => void handleCaptureSnapshot()} disabled={capturing}>
            <Camera className="h-4 w-4" />
            {capturing ? 'Saving...' : 'Capture Snapshot'}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Top KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Live Net Worth (INR)</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums font-mono text-foreground">
              {formatINR(live?.netWorth ?? 0)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Auto-snapshotted monthly via daily cron
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Total Assets</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono text-emerald-600 dark:text-emerald-400">
              {formatINR(live?.assets.total ?? 0)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Investments + Assets & Items + Bank / Gold / Property
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Total Liabilities</p>
            <p className="mt-1 text-xl font-semibold tabular-nums font-mono text-rose-600 dark:text-rose-400">
              {formatINR(live?.liabilities.total ?? 0)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Active Loans + Credit Card Dues + Manual
            </p>
          </Card>
        </div>

        <SegmentedTabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'overview', label: 'Overview & Charts' },
            { value: 'manual', label: `Manual Balances (${manualCol.items.length})` },
            { value: 'snapshots', label: `Monthly Snapshots (${liveData?.snapshots.length ?? 0})` },
          ]}
        />

        {/* Overview & Charts */}
        {tab === 'overview' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Trend Chart */}
              <Card className="p-4">
                <h3 className="text-sm font-semibold text-foreground mb-3">Net Worth Trend</h3>
                {trendSeries.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-12 text-center">
                    Click &ldquo;Capture Snapshot&rdquo; to record your first monthly data point.
                  </p>
                ) : (
                  <div className="h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={trendSeries}>
                        <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                        <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} width={76} tickFormatter={(v) => `₹${Math.round(Number(v) / 100000)}L`} />
                        <Tooltip formatter={(val) => formatINR(Number(val ?? 0))} />
                        <Area
                          type="monotone"
                          dataKey="netWorth"
                          name="Net Worth"
                          stroke="#0f766e"
                          fill="#0f766e"
                          fillOpacity={0.14}
                          strokeWidth={2}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </Card>

              {/* Allocation Chart */}
              <Card className="p-4">
                <h3 className="text-sm font-semibold text-foreground mb-3">Asset Allocation</h3>
                {!live || live.allocation.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-12 text-center">
                    Add investments, assets, or manual bank/gold/property balances to see allocation.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                    <div className="h-52 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={live.allocation}
                            dataKey="value"
                            nameKey="name"
                            innerRadius={45}
                            outerRadius={78}
                            paddingAngle={2}
                          >
                            {live.allocation.map((entry, idx) => (
                              <Cell key={entry.category} fill={ALLOCATION_COLORS[idx % ALLOCATION_COLORS.length]} />
                            ))}
                          </Pie>
                          <Tooltip formatter={(val) => formatINR(Number(val ?? 0))} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="space-y-2 text-xs">
                      {live.allocation.map((item, idx) => {
                        const pct =
                          live.assets.total > 0 ? Math.round((item.value / live.assets.total) * 1000) / 10 : 0;
                        return (
                          <div key={item.category} className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-2 text-foreground truncate">
                              <span
                                className="h-2.5 w-2.5 rounded-xs shrink-0"
                                style={{ backgroundColor: ALLOCATION_COLORS[idx % ALLOCATION_COLORS.length] }}
                              />
                              {item.name}
                            </span>
                            <span className="tabular-nums font-mono text-muted-foreground shrink-0">
                              {formatINR(item.value)} ({pct}%)
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </Card>
            </div>

            {/* Live Balance Sheet Breakdown */}
            {live && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Card className="p-4 space-y-2">
                  <h3 className="text-sm font-semibold text-foreground">Live Assets Breakdown</h3>
                  <div className="divide-y divide-border text-xs">
                    {[
                      { label: 'Investments (MF, Equity, FD, PPF/EPF)', val: live.assets.investments },
                      { label: 'Assets & Items (Estimated Value)', val: live.assets.assetsItems },
                      { label: 'Bank & Savings Balances (Manual)', val: live.assets.bankBalances },
                      { label: 'Gold & Bullion (Manual)', val: live.assets.gold },
                      { label: 'Property & Real Estate (Manual)', val: live.assets.property },
                      { label: 'Other Manual Assets', val: live.assets.otherAssets },
                    ].map((row) => (
                      <div key={row.label} className="py-2 flex items-center justify-between">
                        <span className="text-muted-foreground">{row.label}</span>
                        <span className="tabular-nums font-mono font-medium text-foreground">{formatINR(row.val)}</span>
                      </div>
                    ))}
                  </div>
                </Card>

                <Card className="p-4 space-y-2">
                  <h3 className="text-sm font-semibold text-foreground">Live Liabilities Breakdown</h3>
                  <div className="divide-y divide-border text-xs">
                    {[
                      { label: 'Active Borrowed Loans (Loans & Lending)', val: live.liabilities.loans },
                      { label: 'Credit Card Outstanding Dues', val: live.liabilities.creditCardDues },
                      { label: 'Other Manual Liabilities', val: live.liabilities.otherLiabilities },
                    ].map((row) => (
                      <div key={row.label} className="py-2 flex items-center justify-between">
                        <span className="text-muted-foreground">{row.label}</span>
                        <span className="tabular-nums font-mono font-medium text-foreground">{formatINR(row.val)}</span>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
            )}
          </div>
        )}

        {/* Manual Accounts Tab */}
        {tab === 'manual' && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <Button size="sm" onClick={() => setShowManualForm((v) => !v)}>
                <Plus className="h-4 w-4" />
                Add Bank / Gold / Property
              </Button>
            </div>

            {showManualForm && (
              <Card className="p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-semibold text-foreground">Add Manual Balance</h3>
                  <Button size="icon" variant="ghost" onClick={() => setShowManualForm(false)}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <form onSubmit={handleSaveManual} className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <Label>Account / Asset Name *</Label>
                    <Input required value={accountName} onChange={(e) => setAccountName(e.target.value)} placeholder="HDFC Savings, Sovereign Gold, Flat" />
                  </div>
                  <div>
                    <Label>Bucket</Label>
                    <Select value={bucket} onChange={(e) => setBucket(e.target.value as 'asset' | 'liability')}>
                      <option value="asset">Asset</option>
                      <option value="liability">Liability</option>
                    </Select>
                  </div>
                  <div>
                    <Label>Category</Label>
                    <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                      <option value="bank">Bank / Cash</option>
                      <option value="gold">Gold</option>
                      <option value="property">Property / Real Estate</option>
                      <option value="other_asset">Other Asset</option>
                      <option value="liability">Liability / Payable</option>
                    </Select>
                  </div>
                  <div>
                    <Label>Balance / Valuation (₹) *</Label>
                    <Input type="number" required min="0" value={balanceInr} onChange={(e) => setBalanceInr(e.target.value)} />
                  </div>
                  <div>
                    <Label>Institution / Location</Label>
                    <Input value={institution} onChange={(e) => setInstitution(e.target.value)} placeholder="HDFC Bank, Locker, City" />
                  </div>
                  <div>
                    <Label>As Of Date</Label>
                    <Input type="date" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} />
                  </div>
                  <div className="md:col-span-3 flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setShowManualForm(false)}>Cancel</Button>
                    <Button type="submit">Save Balance</Button>
                  </div>
                </form>
              </Card>
            )}

            {manualCol.items.length === 0 ? (
              <EmptyState
                title="No manual accounts added"
                description="Add bank balances, physical gold, or property valuations here to combine with your live Investments, Assets, Loans, and Credit Cards."
                actionLabel="Add Manual Balance"
                onAction={() => setShowManualForm(true)}
              />
            ) : (
              <Card className="divide-y divide-border overflow-hidden">
                {manualCol.items.map((m) => (
                  <div key={m.id} className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-foreground">{m.accountName}</p>
                      <p className="text-xs text-muted-foreground">
                        {m.bucket} · {m.category} {m.institution ? `· ${m.institution}` : ''} · as of {m.asOfDate.slice(0, 10)}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-semibold tabular-nums font-mono">
                        {formatINR(Number(m.balanceInr) || 0)}
                      </span>
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={async () => {
                          await manualCol.deleteItem(m.id);
                          await fetchLive();
                        }}
                      >
                        <Trash2 className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    </div>
                  </div>
                ))}
              </Card>
            )}
          </div>
        )}

        {/* Monthly Snapshots Table */}
        {tab === 'snapshots' && (
          <Card className="overflow-x-auto">
            {!liveData || liveData.snapshots.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                No snapshots recorded yet. Snapshots are captured automatically by the daily cron job and on demand.
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="py-2.5 px-3 font-medium">Month</th>
                    <th className="py-2.5 px-3 font-medium">Captured On</th>
                    <th className="py-2.5 px-3 font-medium">Source</th>
                    <th className="py-2.5 px-3 font-medium text-right">Assets</th>
                    <th className="py-2.5 px-3 font-medium text-right">Liabilities</th>
                    <th className="py-2.5 px-3 font-medium text-right">Net Worth</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border tabular-nums font-mono">
                  {liveData.snapshots.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 px-3 font-medium">{s.snapshotMonth}</td>
                      <td className="py-2.5 px-3 text-muted-foreground">{s.snapshotDate.slice(0, 10)}</td>
                      <td className="py-2.5 px-3 font-sans text-muted-foreground">{s.source}</td>
                      <td className="py-2.5 px-3 text-right">{formatINR(s.totalAssets)}</td>
                      <td className="py-2.5 px-3 text-right">{formatINR(s.totalLiabilities)}</td>
                      <td className="py-2.5 px-3 text-right font-semibold text-foreground">{formatINR(s.netWorth)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        )}
      </div>
    </ModuleShell>
  );
};
