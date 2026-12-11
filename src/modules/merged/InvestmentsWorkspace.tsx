import React, { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  Bell,
  ChevronDown,
  ChevronUp,
  Plus,
  RefreshCw,
  Target,
  Trash2,
} from 'lucide-react';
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
import { useDbModuleCollection } from '../../hooks/useDbModuleCollection';
import { useModuleState } from '../../hooks/useModuleState';
import { apiFetch } from '../../lib/csrf-client';
import {
  buildLadderGapView,
  calculateGoalSipRequirementDecimal,
  evaluatePortfolioDecimal,
  projectLadderInstrument,
  type CompoundingFreq,
  type LadderInstrument,
  type PortfolioAssetClass,
  type PortfolioHoldingItem,
  type SipNavPoint,
} from '../../lib/engines/moneyCalculators';
import { daysUntil, formatDate, formatINR } from '../../lib/utils';

type InvestTab = 'fds-rds' | 'sips' | 'mutual-funds' | 'goals' | 'overview';

function resolveInvestTab(search: string): InvestTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'sips') return 'sips';
  if (tab === 'mutual-funds') return 'mutual-funds';
  if (tab === 'goals') return 'goals';
  if (tab === 'overview') return 'overview';
  if (tab === 'fds-rds' || tab === 'fds-sips') return 'fds-rds';
  return 'fds-rds';
}

export interface UnifiedInvestmentHolding {
  id: string;
  kind: 'fd' | 'rd' | 'sip' | 'bond' | 'mutual_fund' | 'equity' | 'gold' | 'epf_ppf' | 'debt' | 'cash';
  name: string;
  institution: string;
  folioOrSymbol?: string | null;
  principalOrInvested: number;
  currentValue: number;
  monthlyInstallment: number;
  units: number;
  nav: number;
  interestRate: number;
  compounding: CompoundingFreq;
  startDate?: string | null;
  maturityDate?: string | null;
  tenureMonths: number;
  maturityAmount: number;
  autoRenew: boolean;
  stepUpPercent: number;
  tdsApplicable: boolean;
  seniorCitizen: boolean;
  assetClass: PortfolioAssetClass;
  yearsHeld: number;
  navEntries: SipNavPoint[];
  goalId?: string | null;
  targetAllocationPct: number;
  status: string;
  notes?: string | null;
  archivedAt?: string | null;
}

export interface UnifiedInvestmentGoal {
  id: string;
  title: string;
  targetAmount: number;
  allocatedAmount: number;
  targetDate?: string | null;
  expectedReturnPct: number;
  priority: 'low' | 'medium' | 'high' | 'critical';
  status: 'active' | 'achieved' | 'paused';
  notes?: string | null;
  archivedAt?: string | null;
}

interface TargetsConfig {
  targets: Record<PortfolioAssetClass, number>;
  driftThresholdPct: number;
}

const DEFAULT_TARGETS: TargetsConfig = {
  targets: { Equity: 55, Debt: 25, Gold: 10, International: 10 },
  driftThresholdPct: 5,
};

const ASSET_CLASSES: PortfolioAssetClass[] = ['Equity', 'Debt', 'Gold', 'International'];

function toLadderInstrument(h: UnifiedInvestmentHolding): LadderInstrument {
  const kind = h.kind === 'rd' ? 'RD' : h.kind === 'sip' ? 'SIP' : 'FD';
  return {
    id: h.id,
    kind,
    institution: h.institution || h.name,
    name: h.name,
    amount: kind === 'FD' ? Number(h.principalOrInvested || 0) : Number(h.monthlyInstallment || h.principalOrInvested || 0),
    ratePercent: Number(h.interestRate || 7),
    compounding: (['monthly', 'quarterly', 'half_yearly', 'yearly'].includes(h.compounding)
      ? h.compounding
      : 'quarterly') as CompoundingFreq,
    startDate: (h.startDate || new Date().toISOString().slice(0, 10)).slice(0, 10),
    tenureMonths: Math.max(1, Number(h.tenureMonths || 12)),
    endDate: h.maturityDate ? h.maturityDate.slice(0, 10) : undefined,
    stepUpPercent: Number(h.stepUpPercent || 0),
    tdsApplicable: Boolean(h.tdsApplicable),
    seniorCitizen: Boolean(h.seniorCitizen),
    navEntries: Array.isArray(h.navEntries) ? h.navEntries : [],
    notes: h.notes || undefined,
  };
}

function toPortfolioItem(h: UnifiedInvestmentHolding, computedCurrentValue: number): PortfolioHoldingItem {
  const cls: PortfolioAssetClass = ASSET_CLASSES.includes(h.assetClass)
    ? h.assetClass
    : h.kind === 'gold'
      ? 'Gold'
      : h.kind === 'fd' || h.kind === 'rd' || h.kind === 'bond' || h.kind === 'debt' || h.kind === 'epf_ppf' || h.kind === 'cash'
        ? 'Debt'
        : 'Equity';
  return {
    id: h.id,
    name: h.name,
    schemeCode: h.folioOrSymbol || undefined,
    assetClass: cls,
    units: Number(h.units || 0) > 0 ? Number(h.units) : undefined,
    avgBuyPrice: Number(h.units || 0) > 0 && Number(h.principalOrInvested || 0) > 0
      ? Number(h.principalOrInvested) / Number(h.units)
      : undefined,
    currentNav: Number(h.nav || 0) > 0 ? Number(h.nav) : undefined,
    invested: Number(h.principalOrInvested || 0),
    currentValue: computedCurrentValue,
    yearsHeld: Math.max(0.1, Number(h.yearsHeld || 1)),
  };
}

export const InvestmentsWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveInvestTab(location.search);

  const holdingsCollection = useDbModuleCollection<UnifiedInvestmentHolding>({
    moduleId: 'investments',
    apiSlug: 'investments',
  });
  const goalsCollection = useDbModuleCollection<UnifiedInvestmentGoal>({
    moduleId: 'investment-goals',
    apiSlug: 'investment-goals',
  });
  const targetsState = useModuleState<TargetsConfig>('investments-targets', DEFAULT_TARGETS);

  const holdings = holdingsCollection.items;
  const goals = goalsCollection.items;
  const goalTitleMap = useMemo(
    () => new Map(goals.map((g) => [g.id, g.title])),
    [goals],
  );

  // Separate views & unified enrichment
  const enrichedHoldings = useMemo(() => {
    return holdings.map((raw) => {
      const h: UnifiedInvestmentHolding = {
        ...raw,
        principalOrInvested: Number(raw.principalOrInvested ?? 0),
        currentValue: Number(raw.currentValue ?? 0),
        monthlyInstallment: Number(raw.monthlyInstallment ?? 0),
        units: Number(raw.units ?? 0),
        nav: Number(raw.nav ?? 0),
        interestRate: Number(raw.interestRate ?? 0),
        tenureMonths: Number(raw.tenureMonths ?? 12) || 12,
        maturityAmount: Number(raw.maturityAmount ?? 0),
        stepUpPercent: Number(raw.stepUpPercent ?? 0),
        yearsHeld: Number(raw.yearsHeld ?? 1) || 1,
        navEntries: Array.isArray(raw.navEntries) ? raw.navEntries : [],
        assetClass: (ASSET_CLASSES.includes(raw.assetClass)
          ? raw.assetClass
          : raw.kind === 'gold'
            ? 'Gold'
            : raw.kind === 'fd' || raw.kind === 'rd' || raw.kind === 'bond' || raw.kind === 'debt' || raw.kind === 'epf_ppf' || raw.kind === 'cash'
              ? 'Debt'
              : 'Equity') as PortfolioAssetClass,
      };
      const isLadder = h.kind === 'fd' || h.kind === 'rd' || h.kind === 'sip' || h.kind === 'bond' || h.kind === 'epf_ppf';
      const ladderProj = isLadder ? projectLadderInstrument(toLadderInstrument(h)) : null;
      const effectiveCurrent =
        h.units > 0 && h.nav > 0
          ? Math.round(h.units * h.nav)
          : h.currentValue > 0
            ? h.currentValue
            : ladderProj
              ? ladderProj.invested
              : h.principalOrInvested;
      const effectiveMaturityDate = h.maturityDate ? h.maturityDate.slice(0, 10) : ladderProj?.maturityDate ?? null;
      const daysLeft = effectiveMaturityDate ? daysUntil(effectiveMaturityDate) : null;
      return {
        ...h,
        ladderProj,
        effectiveCurrent,
        effectiveMaturityDate,
        daysLeft,
      };
    });
  }, [holdings]);

  const fdRdHoldings = useMemo(
    () =>
      enrichedHoldings
        .filter((h) => h.kind === 'fd' || h.kind === 'rd' || h.kind === 'bond' || h.kind === 'epf_ppf')
        .sort((a, b) => (a.effectiveMaturityDate || '9999').localeCompare(b.effectiveMaturityDate || '9999')),
    [enrichedHoldings],
  );
  const sipHoldings = useMemo(
    () => enrichedHoldings.filter((h) => h.kind === 'sip'),
    [enrichedHoldings],
  );
  const mfHoldings = useMemo(
    () => enrichedHoldings.filter((h) => h.kind === 'mutual_fund' || h.kind === 'equity' || h.kind === 'gold' || h.kind === 'debt' || h.kind === 'cash'),
    [enrichedHoldings],
  );

  const ladderGap = useMemo(
    () => buildLadderGapView(fdRdHoldings.map(toLadderInstrument), undefined, 12),
    [fdRdHoldings],
  );
  const gapMonthsCount = ladderGap.filter((b) => b.isGap).length;

  const portfolioStats = useMemo(() => {
    const itemsForAllocation = enrichedHoldings.map((h) => toPortfolioItem(h, h.effectiveCurrent));
    return evaluatePortfolioDecimal(
      itemsForAllocation,
      targetsState.data.targets || DEFAULT_TARGETS.targets,
      targetsState.data.driftThresholdPct ?? 5,
    );
  }, [enrichedHoldings, targetsState.data]);

  const mfOnlyStats = useMemo(() => {
    const mfItems = mfHoldings.map((h) => toPortfolioItem(h, h.effectiveCurrent));
    return evaluatePortfolioDecimal(
      mfItems,
      targetsState.data.targets || DEFAULT_TARGETS.targets,
      targetsState.data.driftThresholdPct ?? 5,
    );
  }, [mfHoldings, targetsState.data]);

  // Combined Overview stats (including average XIRR across SIPs with NAV entries & Net Worth export value)
  const overviewStats = useMemo(() => {
    const totalCurrentValue = enrichedHoldings.reduce((s, h) => s + h.effectiveCurrent, 0);
    const totalInvested = enrichedHoldings.reduce(
      (s, h) => s + (h.kind === 'sip' && h.ladderProj ? h.ladderProj.invested : h.principalOrInvested),
      0,
    );
    const sipXirrs = sipHoldings
      .map((h) => h.ladderProj?.xirrPct)
      .filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
    const avgXirrPct =
      sipXirrs.length > 0
        ? Math.round((sipXirrs.reduce((a, b) => a + b, 0) / sipXirrs.length) * 100) / 100
        : null;
    const upcomingMaturities = fdRdHoldings.filter(
      (h) => h.daysLeft !== null && h.daysLeft >= -7 && h.daysLeft <= 90,
    );
    const maturingSoon30d = fdRdHoldings.filter(
      (h) => h.daysLeft !== null && h.daysLeft >= 0 && h.daysLeft <= 30,
    ).length;
    return {
      totalCurrentValue,
      totalInvested,
      unrealizedGain: totalCurrentValue - totalInvested,
      avgXirrPct,
      upcomingMaturities,
      maturingSoon30d,
    };
  }, [enrichedHoldings, fdRdHoldings, sipHoldings]);

  // Forms state
  const [fdForm, setFdForm] = useState({
    kind: 'fd' as 'fd' | 'rd' | 'bond' | 'epf_ppf',
    institution: '',
    name: '',
    amount: 100_000,
    interestRate: 7.25,
    compounding: 'quarterly' as CompoundingFreq,
    startDate: new Date().toISOString().slice(0, 10),
    tenureMonths: 12,
    maturityDate: '',
    tdsApplicable: true,
    seniorCitizen: false,
    goalId: '',
    notes: '',
  });

  const [sipForm, setSipForm] = useState({
    institution: '',
    name: '',
    folioOrSymbol: '',
    monthlyInstallment: 15_000,
    interestRate: 12,
    startDate: new Date().toISOString().slice(0, 10),
    tenureMonths: 60,
    stepUpPercent: 10,
    assetClass: 'Equity' as PortfolioAssetClass,
    goalId: '',
    notes: '',
  });

  const [mfForm, setMfForm] = useState({
    kind: 'mutual_fund' as 'mutual_fund' | 'equity' | 'gold' | 'debt' | 'cash',
    assetClass: 'Equity' as PortfolioAssetClass,
    name: '',
    institution: '',
    folioOrSymbol: '',
    units: 0,
    nav: 0,
    principalOrInvested: 100_000,
    currentValue: 112_000,
    yearsHeld: 1,
    goalId: '',
    notes: '',
  });

  const [goalForm, setGoalForm] = useState({
    title: '',
    targetAmount: 1_000_000,
    allocatedAmount: 0,
    targetDate: '',
    expectedReturnPct: 12,
    priority: 'medium' as 'low' | 'medium' | 'high' | 'critical',
    notes: '',
  });

  const [expandedSipId, setExpandedSipId] = useState<string | null>(null);
  const [navDate, setNavDate] = useState(new Date().toISOString().slice(0, 10));
  const [navValue, setNavValue] = useState(100);
  const [navAmt, setNavAmt] = useState(0);
  const [syncingNav, setSyncingNav] = useState(false);

  const handleAddFdRd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fdForm.institution.trim() || fdForm.amount <= 0) return;
    const tempInstr: LadderInstrument = {
      id: 'temp',
      kind: fdForm.kind === 'rd' ? 'RD' : 'FD',
      institution: fdForm.institution.trim(),
      amount: fdForm.amount,
      ratePercent: fdForm.interestRate,
      compounding: fdForm.compounding,
      startDate: fdForm.startDate,
      tenureMonths: fdForm.tenureMonths,
      endDate: fdForm.maturityDate || undefined,
      tdsApplicable: fdForm.tdsApplicable,
      seniorCitizen: fdForm.seniorCitizen,
    };
    const proj = projectLadderInstrument(tempInstr);
    const saved = await holdingsCollection.createItem({
      kind: fdForm.kind,
      name: fdForm.name.trim() || `${fdForm.institution.trim()} ${fdForm.kind.toUpperCase()}`,
      institution: fdForm.institution.trim(),
      folioOrSymbol: null,
      principalOrInvested: fdForm.kind === 'rd' ? proj.invested : fdForm.amount,
      currentValue: fdForm.amount,
      monthlyInstallment: fdForm.kind === 'rd' ? fdForm.amount : 0,
      units: 0,
      nav: 0,
      interestRate: fdForm.interestRate,
      compounding: fdForm.compounding,
      startDate: fdForm.startDate,
      maturityDate: proj.maturityDate,
      tenureMonths: fdForm.tenureMonths,
      maturityAmount: proj.postTdsMaturity,
      autoRenew: false,
      stepUpPercent: 0,
      tdsApplicable: fdForm.tdsApplicable,
      seniorCitizen: fdForm.seniorCitizen,
      assetClass: 'Debt',
      yearsHeld: Math.max(0.1, fdForm.tenureMonths / 12),
      navEntries: [],
      goalId: fdForm.goalId || null,
      targetAllocationPct: 0,
      status: 'active',
      notes: fdForm.notes.trim() || null,
    });
    if (saved) {
      toast.success(`Saved ${fdForm.kind.toUpperCase()} at ${fdForm.institution}`);
      setFdForm((f) => ({ ...f, institution: '', name: '', notes: '', maturityDate: '' }));
    }
  };

  const handleAddSip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sipForm.name.trim() || sipForm.monthlyInstallment <= 0) return;
    const proj = projectLadderInstrument({
      id: 'temp',
      kind: 'SIP',
      institution: sipForm.institution.trim() || sipForm.name.trim(),
      name: sipForm.name.trim(),
      amount: sipForm.monthlyInstallment,
      ratePercent: sipForm.interestRate,
      compounding: 'monthly',
      startDate: sipForm.startDate,
      tenureMonths: sipForm.tenureMonths,
      stepUpPercent: sipForm.stepUpPercent,
    });
    const saved = await holdingsCollection.createItem({
      kind: 'sip',
      name: sipForm.name.trim(),
      institution: sipForm.institution.trim() || 'AMC',
      folioOrSymbol: sipForm.folioOrSymbol.trim() || null,
      principalOrInvested: sipForm.monthlyInstallment,
      currentValue: sipForm.monthlyInstallment,
      monthlyInstallment: sipForm.monthlyInstallment,
      units: 0,
      nav: 0,
      interestRate: sipForm.interestRate,
      compounding: 'monthly',
      startDate: sipForm.startDate,
      maturityDate: proj.maturityDate,
      tenureMonths: sipForm.tenureMonths,
      maturityAmount: proj.postTdsMaturity,
      autoRenew: false,
      stepUpPercent: sipForm.stepUpPercent,
      tdsApplicable: false,
      seniorCitizen: false,
      assetClass: sipForm.assetClass,
      yearsHeld: Math.max(0.1, sipForm.tenureMonths / 12),
      navEntries: [],
      goalId: sipForm.goalId || null,
      targetAllocationPct: 0,
      status: 'active',
      notes: sipForm.notes.trim() || null,
    });
    if (saved) {
      toast.success(`Added SIP ${sipForm.name}`);
      setSipForm((f) => ({ ...f, name: '', institution: '', folioOrSymbol: '', notes: '' }));
    }
  };

  const handleAddMf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfForm.name.trim()) return;
    const calcCurrent = mfForm.units > 0 && mfForm.nav > 0 ? Math.round(mfForm.units * mfForm.nav) : mfForm.currentValue;
    const saved = await holdingsCollection.createItem({
      kind: mfForm.kind,
      assetClass: mfForm.assetClass,
      name: mfForm.name.trim(),
      institution: mfForm.institution.trim() || 'Demat / AMC',
      folioOrSymbol: mfForm.folioOrSymbol.trim() || null,
      units: mfForm.units,
      nav: mfForm.nav,
      principalOrInvested: mfForm.principalOrInvested,
      currentValue: calcCurrent,
      monthlyInstallment: 0,
      interestRate: 0,
      compounding: 'quarterly',
      startDate: null,
      maturityDate: null,
      tenureMonths: 12,
      maturityAmount: calcCurrent,
      autoRenew: false,
      stepUpPercent: 0,
      tdsApplicable: false,
      seniorCitizen: false,
      yearsHeld: Math.max(0.1, mfForm.yearsHeld),
      navEntries: [],
      goalId: mfForm.goalId || null,
      targetAllocationPct: 0,
      status: 'active',
      notes: mfForm.notes.trim() || null,
    });
    if (saved) {
      toast.success(`Added holding ${mfForm.name}`);
      setMfForm((f) => ({ ...f, name: '', folioOrSymbol: '', notes: '' }));
    }
  };

  const handleAddNavPoint = async (holding: UnifiedInvestmentHolding) => {
    if (!navDate || navValue <= 0) return;
    const nextEntries = [
      ...(holding.navEntries || []),
      { date: navDate, nav: navValue, investedAmount: navAmt > 0 ? navAmt : undefined },
    ].sort((a, b) => a.date.localeCompare(b.date));
    const ok = await holdingsCollection.updateItem(holding.id, { navEntries: nextEntries });
    if (ok) toast.success('Saved NAV entry & updated XIRR');
  };

  const handleSyncAmfiNavs = async () => {
    const codes = holdings
      .map((h) => h.folioOrSymbol?.trim())
      .filter((c): c is string => Boolean(c && /^\d{4,8}$/.test(c)));
    if (codes.length === 0) {
      toast.info('Add a 6-digit AMFI scheme code to mutual fund or SIP holdings to sync NAVs.');
      return;
    }
    setSyncingNav(true);
    try {
      const res = await apiFetch('/api/portfolio-nav', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schemeCodes: codes }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        matched?: Record<string, { nav: number; date: string }>;
      };
      if (!json.ok || !json.matched) {
        toast.warning(json.error || 'AMFI NAV feed unavailable; manual edits preserved.');
        return;
      }
      let updated = 0;
      for (const h of holdings) {
        const hit = h.folioOrSymbol ? json.matched[h.folioOrSymbol.trim()] : undefined;
        if (!hit) continue;
        updated++;
        const nextVal = Number(h.units || 0) > 0 ? Math.round(Number(h.units) * hit.nav) : h.currentValue;
        await holdingsCollection.updateItem(h.id, { nav: hit.nav, currentValue: nextVal });
      }
      toast.success(updated > 0 ? `Synced NAV for ${updated} holding(s)` : 'No AMFI scheme matches found');
    } catch {
      toast.warning('Failed to reach AMFI NAV endpoint');
    } finally {
      setSyncingNav(false);
    }
  };

  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalForm.title.trim() || goalForm.targetAmount <= 0) return;
    const saved = await goalsCollection.createItem({
      title: goalForm.title.trim(),
      targetAmount: goalForm.targetAmount,
      allocatedAmount: goalForm.allocatedAmount,
      targetDate: goalForm.targetDate || null,
      expectedReturnPct: goalForm.expectedReturnPct,
      priority: goalForm.priority,
      status: 'active',
      notes: goalForm.notes.trim() || null,
    });
    if (saved) {
      toast.success(`Created goal "${goalForm.title}"`);
      setGoalForm({
        title: '',
        targetAmount: 1_000_000,
        allocatedAmount: 0,
        targetDate: '',
        expectedReturnPct: 12,
        priority: 'medium',
        notes: '',
      });
    }
  };

  return (
    <ModuleShell
      moduleId="investments"
      exportData={{ holdings, goals, targets: targetsState.data }}
      getCsvRows={() =>
        enrichedHoldings.map((h) => ({
          Type: h.kind,
          AssetClass: h.assetClass,
          Name: h.name,
          Institution: h.institution,
          Symbol_Or_AMFI: h.folioOrSymbol || '',
          Invested_INR: h.principalOrInvested,
          CurrentValue_INR: h.effectiveCurrent,
          MonthlySIP_INR: h.monthlyInstallment,
          RatePct: h.interestRate,
          StartDate: h.startDate || '',
          MaturityDate: h.effectiveMaturityDate || '',
          PostTDS_Maturity_INR: h.ladderProj?.postTdsMaturity ?? h.maturityAmount,
          XIRR_Pct: h.ladderProj?.xirrPct ?? '',
          LinkedGoal: h.goalId ? goalTitleMap.get(h.goalId) || h.goalId : '',
        }))
      }
      actions={
        <Button variant="outline" size="sm" onClick={() => void handleSyncAmfiNavs()} disabled={syncingNav}>
          <RefreshCw className={`h-3.5 w-3.5 ${syncingNav ? 'animate-spin' : ''}`} />
          <span>{syncingNav ? 'Syncing AMFI…' : 'Sync AMFI NAVs'}</span>
        </Button>
      }
    >
      <div className="space-y-6">
        {(holdingsCollection.dbError || goalsCollection.dbError) && (
          <Card className="p-4 border-destructive/40 bg-destructive/5 text-sm text-destructive">
            Database connection required: {holdingsCollection.dbError || goalsCollection.dbError}
          </Card>
        )}

        {/* TAB 1: FDs & RDs */}
        {activeTab === 'fds-rds' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">Active FD / Bond Principal</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums">
                  {formatINR(
                    fdRdHoldings
                      .filter((h) => h.kind !== 'rd')
                      .reduce((s, h) => s + h.principalOrInvested, 0),
                  )}
                </div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">Monthly RD Outflow</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums">
                  {formatINR(
                    fdRdHoldings
                      .filter((h) => h.kind === 'rd')
                      .reduce((s, h) => s + h.monthlyInstallment, 0),
                  )}
                  /mo
                </div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">Projected Post-TDS Maturity</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatINR(fdRdHoldings.reduce((s, h) => s + (h.ladderProj?.postTdsMaturity ?? h.maturityAmount), 0))}
                </div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">Maturity Reminders (30d / 7d)</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums flex items-center gap-2">
                  <Bell className="h-4 w-4 text-primary" />
                  <span>{overviewStats.maturingSoon30d} upcoming</span>
                </div>
                <div className="text-[11px] text-muted-foreground mt-0.5">Active via daily outbox cron</div>
              </Card>
            </div>

            <Card className="p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">12-Month Maturity Ladder &amp; Gap View</h2>
                  <p className="text-xs text-muted-foreground">
                    Staggers FD/RD renewals and alerts on empty maturity months.
                  </p>
                </div>
                <StatusText tone={gapMonthsCount > 8 ? 'warn' : 'ok'}>
                  {gapMonthsCount} gap {gapMonthsCount === 1 ? 'month' : 'months'} in next 12m
                </StatusText>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
                {ladderGap.map((bucket) => (
                  <div
                    key={bucket.ym}
                    className={`rounded-lg border p-2.5 text-xs ${
                      bucket.isGap
                        ? 'border-dashed border-amber-500/40 bg-amber-500/5'
                        : 'border-emerald-500/40 bg-emerald-500/10'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-foreground">{bucket.label}</span>
                      {bucket.isGap && <AlertTriangle className="h-3 w-3 text-amber-600 dark:text-amber-400" />}
                    </div>
                    <div className="mt-1 font-mono font-bold tabular-nums text-foreground">
                      {bucket.isGap ? 'Gap' : formatINR(bucket.maturityTotal)}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      {bucket.isGap ? 'No maturity' : `${bucket.count} maturing`}
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-5">
              <h2 className="text-sm font-semibold text-foreground mb-3">Add FD, RD, Bond or EPF/PPF</h2>
              <form onSubmit={(e) => void handleAddFdRd(e)} className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
                <div>
                  <Label htmlFor="fd-kind">Type</Label>
                  <Select
                    id="fd-kind"
                    value={fdForm.kind}
                    onChange={(e) => setFdForm({ ...fdForm, kind: e.target.value as 'fd' | 'rd' | 'bond' | 'epf_ppf' })}
                  >
                    <option value="fd">Fixed Deposit (FD)</option>
                    <option value="rd">Recurring Deposit (RD)</option>
                    <option value="bond">Bond / RBI Floater</option>
                    <option value="epf_ppf">EPF / PPF</option>
                  </Select>
                </div>
                <div className="col-span-1 sm:col-span-2">
                  <Label htmlFor="fd-inst">Institution / Bank</Label>
                  <Input
                    id="fd-inst"
                    value={fdForm.institution}
                    onChange={(e) => setFdForm({ ...fdForm, institution: e.target.value })}
                    placeholder="HDFC / SBI / ICICI"
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="fd-name">Label</Label>
                  <Input
                    id="fd-name"
                    value={fdForm.name}
                    onChange={(e) => setFdForm({ ...fdForm, name: e.target.value })}
                    placeholder="Optional"
                  />
                </div>
                <div>
                  <Label htmlFor="fd-amt">{fdForm.kind === 'rd' ? 'Monthly (₹)' : 'Principal (₹)'}</Label>
                  <Input
                    id="fd-amt"
                    type="number"
                    value={fdForm.amount}
                    onChange={(e) => setFdForm({ ...fdForm, amount: Number(e.target.value) || 0 })}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="fd-rate">Interest Rate %</Label>
                  <Input
                    id="fd-rate"
                    type="number"
                    step="0.05"
                    value={fdForm.interestRate}
                    onChange={(e) => setFdForm({ ...fdForm, interestRate: Number(e.target.value) || 0 })}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="fd-comp">Compounding</Label>
                  <Select
                    id="fd-comp"
                    value={fdForm.compounding}
                    onChange={(e) => setFdForm({ ...fdForm, compounding: e.target.value as CompoundingFreq })}
                  >
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="half_yearly">Half-Yearly</option>
                    <option value="yearly">Yearly</option>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="fd-start">Start Date</Label>
                  <Input
                    id="fd-start"
                    type="date"
                    value={fdForm.startDate}
                    onChange={(e) => setFdForm({ ...fdForm, startDate: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="fd-tenure">Tenure (Months)</Label>
                  <Input
                    id="fd-tenure"
                    type="number"
                    min={1}
                    value={fdForm.tenureMonths}
                    onChange={(e) => setFdForm({ ...fdForm, tenureMonths: Number(e.target.value) || 12 })}
                  />
                </div>
                <div>
                  <Label htmlFor="fd-mat">Or Maturity Date</Label>
                  <Input
                    id="fd-mat"
                    type="date"
                    value={fdForm.maturityDate}
                    onChange={(e) => setFdForm({ ...fdForm, maturityDate: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="fd-goal">Link Goal</Label>
                  <Select
                    id="fd-goal"
                    value={fdForm.goalId}
                    onChange={(e) => setFdForm({ ...fdForm, goalId: e.target.value })}
                  >
                    <option value="">None</option>
                    {goals.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.title}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="flex flex-col justify-end gap-1 pb-1">
                  <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fdForm.tdsApplicable}
                      onChange={(e) => setFdForm({ ...fdForm, tdsApplicable: e.target.checked })}
                      className="accent-primary"
                    />
                    <span>10% TDS &gt;₹40k</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fdForm.seniorCitizen}
                      onChange={(e) => setFdForm({ ...fdForm, seniorCitizen: e.target.checked })}
                      className="accent-primary"
                    />
                    <span>Senior citizen (₹50k)</span>
                  </label>
                </div>
                <div className="col-span-2 lg:col-span-5">
                  <Label htmlFor="fd-notes">Notes</Label>
                  <Input
                    id="fd-notes"
                    value={fdForm.notes}
                    onChange={(e) => setFdForm({ ...fdForm, notes: e.target.value })}
                    placeholder="Auto-renew / Emergency liquidity"
                  />
                </div>
                <Button type="submit">
                  <Plus className="h-4 w-4" />
                  Save Holding
                </Button>
              </form>
            </Card>

            {fdRdHoldings.length === 0 ? (
              <EmptyState title="No FDs or RDs logged" description="Add your first Fixed or Recurring Deposit above." />
            ) : (
              <Card className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                        <th className="px-4 py-2.5 text-left font-medium">Instrument</th>
                        <th className="px-4 py-2.5 text-right font-medium">Amount / Rate</th>
                        <th className="px-4 py-2.5 text-left font-medium">Maturity &amp; Reminder</th>
                        <th className="px-4 py-2.5 text-right font-medium">Post-TDS Value</th>
                        <th className="px-4 py-2.5 text-left font-medium">Goal</th>
                        <th className="px-4 py-2.5 text-right font-medium">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {fdRdHoldings.map((item) => {
                        const dLeft = item.daysLeft ?? 999;
                        const tone = dLeft <= 7 ? 'danger' : dLeft <= 30 ? 'warn' : 'ok';
                        return (
                          <tr key={item.id} className="hover:bg-muted/30">
                            <td className="px-4 py-3">
                              <div className="font-medium text-foreground">
                                <span className="font-mono text-[11px] uppercase px-1.5 py-0.5 rounded bg-muted mr-1.5">
                                  {item.kind}
                                </span>
                                {item.name}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {[item.institution, item.compounding, item.notes].filter(Boolean).join(' · ')}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                              <div>
                                {item.kind === 'rd'
                                  ? `${formatINR(item.monthlyInstallment)}/mo`
                                  : formatINR(item.principalOrInvested)}
                              </div>
                              <div className="text-muted-foreground">{item.interestRate}% p.a.</div>
                            </td>
                            <td className="px-4 py-3 text-xs">
                              <div className="font-mono tabular-nums">
                                {item.effectiveMaturityDate ? formatDate(item.effectiveMaturityDate) : 'Open-ended'}
                              </div>
                              {item.daysLeft !== null && (
                                <StatusText tone={tone}>
                                  {dLeft < 0
                                    ? `Matured ${Math.abs(dLeft)}d ago`
                                    : dLeft <= 7
                                      ? `7d Reminder · ${dLeft}d left`
                                      : dLeft <= 30
                                        ? `30d Reminder · ${dLeft}d left`
                                        : `In ${dLeft}d`}
                                </StatusText>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-xs tabular-nums font-semibold">
                              {formatINR(item.ladderProj?.postTdsMaturity ?? item.maturityAmount)}
                            </td>
                            <td className="px-4 py-3 text-xs">
                              {item.goalId ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 text-primary px-2 py-0.5 text-[11px]">
                                  <Target className="h-3 w-3" />
                                  {goalTitleMap.get(item.goalId) || 'Goal'}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => void holdingsCollection.deleteItem(item.id)}
                                aria-label={`Archive ${item.name}`}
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
          </div>
        )}

        {/* TAB 2: SIPs (with step-up projection + NAV XIRR ledger) */}
        {activeTab === 'sips' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">Active SIPs</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums">{sipHoldings.length}</div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">Monthly SIP Commitment</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums">
                  {formatINR(sipHoldings.reduce((s, h) => s + h.monthlyInstallment, 0))}/mo
                </div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">Projected SIP Corpus</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatINR(sipHoldings.reduce((s, h) => s + (h.ladderProj?.postTdsMaturity ?? h.effectiveCurrent), 0))}
                </div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">Avg SIP XIRR</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums">
                  {overviewStats.avgXirrPct !== null ? `${overviewStats.avgXirrPct}%` : 'Add NAVs'}
                </div>
              </Card>
            </div>

            <Card className="p-5">
              <h2 className="text-sm font-semibold text-foreground mb-3">Add Systematic Investment Plan (SIP)</h2>
              <form onSubmit={(e) => void handleAddSip(e)} className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 items-end">
                <div className="col-span-2">
                  <Label htmlFor="sip-name">Fund / SIP Name</Label>
                  <Input
                    id="sip-name"
                    value={sipForm.name}
                    onChange={(e) => setSipForm({ ...sipForm, name: e.target.value })}
                    placeholder="Parag Parikh Flexi Cap Direct"
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="sip-inst">AMC / Platform</Label>
                  <Input
                    id="sip-inst"
                    value={sipForm.institution}
                    onChange={(e) => setSipForm({ ...sipForm, institution: e.target.value })}
                    placeholder="PPFAS / Zerodha"
                  />
                </div>
                <div>
                  <Label htmlFor="sip-code">AMFI Code (Opt)</Label>
                  <Input
                    id="sip-code"
                    value={sipForm.folioOrSymbol}
                    onChange={(e) => setSipForm({ ...sipForm, folioOrSymbol: e.target.value })}
                    placeholder="122639"
                  />
                </div>
                <div>
                  <Label htmlFor="sip-amt">Monthly SIP (₹)</Label>
                  <Input
                    id="sip-amt"
                    type="number"
                    value={sipForm.monthlyInstallment}
                    onChange={(e) => setSipForm({ ...sipForm, monthlyInstallment: Number(e.target.value) || 0 })}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="sip-rate">Expected Return %</Label>
                  <Input
                    id="sip-rate"
                    type="number"
                    step="0.5"
                    value={sipForm.interestRate}
                    onChange={(e) => setSipForm({ ...sipForm, interestRate: Number(e.target.value) || 12 })}
                  />
                </div>
                <div>
                  <Label htmlFor="sip-step">Annual Step-Up %</Label>
                  <Input
                    id="sip-step"
                    type="number"
                    min={0}
                    max={100}
                    value={sipForm.stepUpPercent}
                    onChange={(e) => setSipForm({ ...sipForm, stepUpPercent: Number(e.target.value) || 0 })}
                  />
                </div>
                <div>
                  <Label htmlFor="sip-tenure">Horizon (Months)</Label>
                  <Input
                    id="sip-tenure"
                    type="number"
                    min={1}
                    value={sipForm.tenureMonths}
                    onChange={(e) => setSipForm({ ...sipForm, tenureMonths: Number(e.target.value) || 60 })}
                  />
                </div>
                <div>
                  <Label htmlFor="sip-cls">Asset Class</Label>
                  <Select
                    id="sip-cls"
                    value={sipForm.assetClass}
                    onChange={(e) => setSipForm({ ...sipForm, assetClass: e.target.value as PortfolioAssetClass })}
                  >
                    {ASSET_CLASSES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="sip-goal">Link Goal</Label>
                  <Select
                    id="sip-goal"
                    value={sipForm.goalId}
                    onChange={(e) => setSipForm({ ...sipForm, goalId: e.target.value })}
                  >
                    <option value="">None</option>
                    {goals.map((g) => (
                      <option key={g.id} value={g.id}>{g.title}</option>
                    ))}
                  </Select>
                </div>
                <div className="col-span-2 lg:col-span-4">
                  <Label htmlFor="sip-notes">Notes</Label>
                  <Input
                    id="sip-notes"
                    value={sipForm.notes}
                    onChange={(e) => setSipForm({ ...sipForm, notes: e.target.value })}
                    placeholder="Debited 5th of every month"
                  />
                </div>
                <Button type="submit">
                  <Plus className="h-4 w-4" />
                  Add SIP
                </Button>
              </form>
            </Card>

            {sipHoldings.length === 0 ? (
              <EmptyState title="No SIPs tracked" description="Add a monthly SIP above to calculate step-up corpus and NAV-based XIRR." />
            ) : (
              <Card className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                        <th className="px-4 py-2.5 text-left font-medium">SIP Fund</th>
                        <th className="px-4 py-2.5 text-right font-medium">Monthly / Step-Up</th>
                        <th className="px-4 py-2.5 text-right font-medium">Projected Corpus</th>
                        <th className="px-4 py-2.5 text-right font-medium">XIRR / NAV Ledger</th>
                        <th className="px-4 py-2.5 text-right font-medium">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {sipHoldings.map((item) => {
                        const isOpen = expandedSipId === item.id;
                        return (
                          <React.Fragment key={item.id}>
                            <tr className="hover:bg-muted/30">
                              <td className="px-4 py-3">
                                <div className="font-medium text-foreground">{item.name}</div>
                                <div className="text-xs text-muted-foreground">
                                  {[item.institution, item.assetClass, item.goalId ? goalTitleMap.get(item.goalId) : ''].filter(Boolean).join(' · ')}
                                </div>
                              </td>
                              <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                                <div>{formatINR(item.monthlyInstallment)}/mo</div>
                                <div className="text-muted-foreground">+{item.stepUpPercent}%/yr · {item.interestRate}% exp</div>
                              </td>
                              <td className="px-4 py-3 text-right font-mono text-xs tabular-nums font-semibold">
                                {formatINR(item.ladderProj?.postTdsMaturity ?? item.effectiveCurrent)}
                              </td>
                              <td className="px-4 py-3 text-right">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setExpandedSipId(isOpen ? null : item.id)}
                                >
                                  <span className="font-mono text-xs">
                                    {item.ladderProj?.xirrPct !== null && item.ladderProj?.xirrPct !== undefined
                                      ? `XIRR ${item.ladderProj.xirrPct}%`
                                      : 'Enter NAVs'}
                                  </span>
                                  {isOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                                </Button>
                              </td>
                              <td className="px-4 py-3 text-right">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => void holdingsCollection.deleteItem(item.id)}
                                  aria-label={`Archive ${item.name}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                                </Button>
                              </td>
                            </tr>
                            {isOpen && (
                              <tr className="bg-muted/20">
                                <td colSpan={5} className="px-4 py-4 space-y-3">
                                  <div className="text-xs font-semibold text-foreground">
                                    Manual NAV Cashflow Ledger for {item.name}
                                  </div>
                                  <div className="flex flex-wrap items-end gap-2">
                                    <div>
                                      <Label htmlFor={`nav-d-${item.id}`}>Date</Label>
                                      <Input id={`nav-d-${item.id}`} type="date" value={navDate} onChange={(e) => setNavDate(e.target.value)} />
                                    </div>
                                    <div>
                                      <Label htmlFor={`nav-v-${item.id}`}>NAV (₹)</Label>
                                      <Input id={`nav-v-${item.id}`} type="number" step="0.01" value={navValue} onChange={(e) => setNavValue(Number(e.target.value) || 0)} className="w-28" />
                                    </div>
                                    <div>
                                      <Label htmlFor={`nav-a-${item.id}`}>Installment (₹, 0 = final valuation)</Label>
                                      <Input id={`nav-a-${item.id}`} type="number" value={navAmt} onChange={(e) => setNavAmt(Number(e.target.value) || 0)} className="w-44" />
                                    </div>
                                    <Button size="sm" onClick={() => void handleAddNavPoint(item)}>Add NAV Point</Button>
                                  </div>
                                  {item.navEntries.length > 0 && (
                                    <div className="flex flex-wrap gap-2 text-xs">
                                      {item.navEntries.map((pt, i) => (
                                        <span key={`${pt.date}-${i}`} className="rounded border border-border bg-card px-2 py-1 font-mono">
                                          {pt.date} · NAV {pt.nav} {pt.investedAmount ? `· ₹${pt.investedAmount}` : '(Val)'}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </div>
        )}

        {/* TAB 3: Mutual Funds & Equity Portfolio + Drift */}
        {activeTab === 'mutual-funds' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">Invested Cost Basis</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatINR(mfOnlyStats.totalInvested)}</div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">Current Value</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatINR(mfOnlyStats.totalCurrent)}</div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">Unrealized P&amp;L</div>
                <div className={`mt-1 text-lg font-bold font-mono tabular-nums ${mfOnlyStats.totalGain >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                  {mfOnlyStats.totalGain >= 0 ? '+' : ''}
                  {formatINR(mfOnlyStats.totalGain)}
                </div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">Drift vs Targets</div>
                <div className="mt-1 text-lg font-bold font-mono tabular-nums">{mfOnlyStats.absReturnPct.toFixed(1)}%</div>
                <div className="text-[11px] text-muted-foreground">
                  {portfolioStats.driftingClasses.length > 0
                    ? `${portfolioStats.driftingClasses.length} asset class drifting >= ±${targetsState.data.driftThresholdPct}%`
                    : 'All classes within target'}
                </div>
              </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-5 space-y-3">
                <h2 className="text-sm font-semibold text-foreground">Total Allocation vs Target Drift (All Investments)</h2>
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={portfolioStats.allocation.map((a) => ({
                        name: a.assetClass,
                        Actual: Number(a.actualPct.toFixed(1)),
                        Target: a.targetPct,
                      }))}
                    >
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} unit="%" />
                      <Tooltip />
                      <Bar dataKey="Actual" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="Target" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-foreground">Target Weights &amp; Rebalance Action</h2>
                  <span className="text-xs text-muted-foreground">Threshold ±{targetsState.data.driftThresholdPct}%</span>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {ASSET_CLASSES.map((cls) => (
                    <div key={cls}>
                      <Label htmlFor={`tgt-${cls}`}>{cls} %</Label>
                      <Input
                        id={`tgt-${cls}`}
                        type="number"
                        value={targetsState.data.targets?.[cls] ?? 0}
                        onChange={(e) => {
                          const val = Number(e.target.value) || 0;
                          targetsState.setData((prev) => ({
                            ...prev,
                            targets: { ...(prev.targets || DEFAULT_TARGETS.targets), [cls]: val },
                          }));
                        }}
                      />
                    </div>
                  ))}
                </div>
                <div className="space-y-1.5 text-xs">
                  {portfolioStats.allocation.map((row) => (
                    <div key={row.assetClass} className="flex items-center justify-between border-b border-border/50 pb-1">
                      <span className="font-medium">{row.assetClass}</span>
                      <span className="font-mono tabular-nums">
                        {row.actualPct.toFixed(1)}% vs {row.targetPct}% ({row.driftPct >= 0 ? '+' : ''}{row.driftPct.toFixed(1)}%)
                      </span>
                      <span className={`font-mono ${row.needsRebalance ? 'font-semibold text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}`}>
                        {row.actionAmount >= 0 ? `Buy ${formatINR(row.actionAmount)}` : `Trim ${formatINR(Math.abs(row.actionAmount))}`}
                      </span>
                    </div>
                  ))}
                </div>
              </Card>
            </div>

            <Card className="p-5">
              <h2 className="text-sm font-semibold text-foreground mb-3">Add Mutual Fund / Equity / Gold Holding</h2>
              <form onSubmit={(e) => void handleAddMf(e)} className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
                <div className="col-span-2">
                  <Label htmlFor="mf-name">Scheme / Security Name</Label>
                  <Input id="mf-name" value={mfForm.name} onChange={(e) => setMfForm({ ...mfForm, name: e.target.value })} placeholder="Nifty 50 Index Direct / Sovereign Gold Bond" required />
                </div>
                <div>
                  <Label htmlFor="mf-kind">Type</Label>
                  <Select id="mf-kind" value={mfForm.kind} onChange={(e) => setMfForm({ ...mfForm, kind: e.target.value as 'mutual_fund' | 'equity' | 'gold' | 'debt' | 'cash' })}>
                    <option value="mutual_fund">Mutual Fund</option>
                    <option value="equity">Direct Equity</option>
                    <option value="gold">Gold / SGB</option>
                    <option value="debt">Debt Fund</option>
                    <option value="cash">Cash / Liquid</option>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="mf-cls">Asset Class</Label>
                  <Select id="mf-cls" value={mfForm.assetClass} onChange={(e) => setMfForm({ ...mfForm, assetClass: e.target.value as PortfolioAssetClass })}>
                    {ASSET_CLASSES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="mf-code">AMFI Code / Ticker</Label>
                  <Input id="mf-code" value={mfForm.folioOrSymbol} onChange={(e) => setMfForm({ ...mfForm, folioOrSymbol: e.target.value })} placeholder="120716" />
                </div>
                <div>
                  <Label htmlFor="mf-units">Units (Opt)</Label>
                  <Input id="mf-units" type="number" step="0.001" value={mfForm.units} onChange={(e) => setMfForm({ ...mfForm, units: Number(e.target.value) || 0 })} />
                </div>
                <div>
                  <Label htmlFor="mf-nav">Current NAV (Opt)</Label>
                  <Input id="mf-nav" type="number" step="0.01" value={mfForm.nav} onChange={(e) => setMfForm({ ...mfForm, nav: Number(e.target.value) || 0 })} />
                </div>
                <div>
                  <Label htmlFor="mf-inv">Invested Cost (₹)</Label>
                  <Input id="mf-inv" type="number" value={mfForm.principalOrInvested} onChange={(e) => setMfForm({ ...mfForm, principalOrInvested: Number(e.target.value) || 0 })} />
                </div>
                <div>
                  <Label htmlFor="mf-cur">Current Value (₹)</Label>
                  <Input id="mf-cur" type="number" value={mfForm.currentValue} onChange={(e) => setMfForm({ ...mfForm, currentValue: Number(e.target.value) || 0 })} />
                </div>
                <div>
                  <Label htmlFor="mf-yrs">Years Held</Label>
                  <Input id="mf-yrs" type="number" step="0.1" min="0.1" value={mfForm.yearsHeld} onChange={(e) => setMfForm({ ...mfForm, yearsHeld: Number(e.target.value) || 1 })} />
                </div>
                <div>
                  <Label htmlFor="mf-goal">Link Goal</Label>
                  <Select id="mf-goal" value={mfForm.goalId} onChange={(e) => setMfForm({ ...mfForm, goalId: e.target.value })}>
                    <option value="">None</option>
                    {goals.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
                  </Select>
                </div>
                <Button type="submit">
                  <Plus className="h-4 w-4" />
                  Add Holding
                </Button>
              </form>
            </Card>

            {mfOnlyStats.holdings.length === 0 ? (
              <EmptyState title="No Mutual Funds or Equity holdings" description="Add your funds above or sync via 6-digit AMFI codes." />
            ) : (
              <Card className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                        <th className="px-4 py-2.5 text-left font-medium">Holding</th>
                        <th className="px-4 py-2.5 text-right font-medium">Units / NAV</th>
                        <th className="px-4 py-2.5 text-right font-medium">Invested</th>
                        <th className="px-4 py-2.5 text-right font-medium">Current Value</th>
                        <th className="px-4 py-2.5 text-right font-medium">CAGR / Gain</th>
                        <th className="px-4 py-2.5 text-right font-medium">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {mfOnlyStats.holdings.map((h) => (
                        <tr key={h.id} className="hover:bg-muted/30">
                          <td className="px-4 py-3">
                            <div className="font-medium text-foreground">{h.name}</div>
                            <div className="text-xs text-muted-foreground">
                              {[h.assetClass, h.schemeCode ? `Code ${h.schemeCode}` : ''].filter(Boolean).join(' · ')}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                            {h.units ? `${h.units.toFixed(2)} @ ₹${(h.currentNav ?? 0).toFixed(2)}` : 'Lump sum'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">{formatINR(h.computedInvested)}</td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums font-semibold">
                            {formatINR(h.computedCurrent)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                            <div className={h.gain >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                              {h.cagrPct.toFixed(1)}% CAGR
                            </div>
                            <div className="text-muted-foreground">
                              {h.gain >= 0 ? '+' : ''}
                              {formatINR(h.gain)}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <Button variant="ghost" size="sm" onClick={() => void holdingsCollection.deleteItem(h.id)} aria-label={`Archive ${h.name}`}>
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
          </div>
        )}

        {/* TAB 4: Goals (Linked Holdings + Progress + Required Monthly SIP) */}
        {activeTab === 'goals' && (
          <div className="space-y-6">
            <Card className="p-5">
              <h2 className="text-sm font-semibold text-foreground mb-3">Create Investment Goal</h2>
              <form onSubmit={(e) => void handleCreateGoal(e)} className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
                <div className="col-span-2">
                  <Label htmlFor="goal-title">Goal Name</Label>
                  <Input
                    id="goal-title"
                    value={goalForm.title}
                    onChange={(e) => setGoalForm({ ...goalForm, title: e.target.value })}
                    placeholder="House Down Payment / Retirement"
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="goal-target">Target Amount (₹)</Label>
                  <Input
                    id="goal-target"
                    type="number"
                    value={goalForm.targetAmount}
                    onChange={(e) => setGoalForm({ ...goalForm, targetAmount: Number(e.target.value) || 0 })}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="goal-date">Target Date</Label>
                  <Input
                    id="goal-date"
                    type="date"
                    value={goalForm.targetDate}
                    onChange={(e) => setGoalForm({ ...goalForm, targetDate: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="goal-ret">Assumed Return %</Label>
                  <Input
                    id="goal-ret"
                    type="number"
                    step="0.5"
                    value={goalForm.expectedReturnPct}
                    onChange={(e) => setGoalForm({ ...goalForm, expectedReturnPct: Number(e.target.value) || 12 })}
                  />
                </div>
                <Button type="submit">
                  <Plus className="h-4 w-4" />
                  Add Goal
                </Button>
              </form>
            </Card>

            {goals.length === 0 ? (
              <EmptyState title="No investment goals yet" description="Define a target corpus and date above, then link your FDs, SIPs, or Mutual Funds." />
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {goals.map((g) => {
                  const linked = enrichedHoldings.filter((h) => h.goalId === g.id);
                  const linkedSum = linked.reduce((s, h) => s + h.effectiveCurrent, 0);
                  const currentFunded = Number(g.allocatedAmount ?? 0) + linkedSum;
                  const req = calculateGoalSipRequirementDecimal({
                    targetAmount: Number(g.targetAmount ?? 0),
                    currentFundedAmount: currentFunded,
                    targetDate: g.targetDate,
                    expectedAnnualReturnPct: Number(g.expectedReturnPct ?? 12),
                  });
                  const unlinkedHoldings = enrichedHoldings.filter((h) => !h.goalId);
                  return (
                    <Card key={g.id} className="p-5 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-base font-semibold text-foreground">{g.title}</h3>
                          <p className="text-xs text-muted-foreground">
                            Target {formatINR(Number(g.targetAmount))} {g.targetDate ? `by ${formatDate(g.targetDate)} (${req.monthsRemaining}m left)` : ''} · Assumed {Number(g.expectedReturnPct || 12)}% p.a.
                          </p>
                        </div>
                        <Button variant="ghost" size="sm" onClick={() => void goalsCollection.deleteItem(g.id)} aria-label={`Archive ${g.title}`}>
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </div>

                      <div className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span>Funded: <strong className="font-mono">{formatINR(currentFunded)}</strong></span>
                          <span className="font-mono">{req.progressPct}%</span>
                        </div>
                        <div className="h-2 rounded-full bg-muted overflow-hidden">
                          <div className="h-full bg-primary transition-all" style={{ width: `${Math.min(100, req.progressPct)}%` }} />
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 rounded-lg bg-muted/40 p-3 text-xs">
                        <div>
                          <div className="text-muted-foreground">Projected Corpus</div>
                          <div className="font-mono font-semibold">{formatINR(req.projectedExistingValue)}</div>
                        </div>
                        <div>
                          <div className="text-muted-foreground">Projected Shortfall</div>
                          <div className="font-mono font-semibold">{formatINR(req.shortfallAmount)}</div>
                        </div>
                        <div>
                          <div className="text-muted-foreground">Required Monthly SIP</div>
                          <div className="font-mono font-bold text-primary">{formatINR(req.requiredMonthlySip)}/mo</div>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="text-xs font-medium text-foreground">Linked Holdings ({linked.length})</div>
                        {linked.length === 0 ? (
                          <div className="text-xs text-muted-foreground">No holdings linked yet.</div>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {linked.map((h) => (
                              <span key={h.id} className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-[11px]">
                                <span>{h.name} ({formatINR(h.effectiveCurrent)})</span>
                                <button
                                  type="button"
                                  className="text-muted-foreground hover:text-foreground"
                                  onClick={() => void holdingsCollection.updateItem(h.id, { goalId: null })}
                                  aria-label={`Unlink ${h.name}`}
                                >
                                  ×
                                </button>
                              </span>
                            ))}
                          </div>
                        )}
                        {unlinkedHoldings.length > 0 && (
                          <Select
                            aria-label={`Link holding to ${g.title}`}
                            value=""
                            onChange={(e) => {
                              if (e.target.value) void holdingsCollection.updateItem(e.target.value, { goalId: g.id });
                            }}
                          >
                            <option value="">+ Link an unlinked holding…</option>
                            {unlinkedHoldings.map((h) => (
                              <option key={h.id} value={h.id}>
                                {h.name} ({h.kind.toUpperCase()} · {formatINR(h.effectiveCurrent)})
                              </option>
                            ))}
                          </Select>
                        )}
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 5: Combined Overview (Allocation, XIRR, Upcoming Maturities, Net Worth Total) */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">Net Worth Export Total</div>
                <div className="mt-1 text-xl font-bold font-mono tabular-nums text-primary">
                  {formatINR(overviewStats.totalCurrentValue)}
                </div>
                <div className="text-[11px] text-muted-foreground">Synced live to Net Worth module</div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">Total Invested</div>
                <div className="mt-1 text-xl font-bold font-mono tabular-nums">{formatINR(overviewStats.totalInvested)}</div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">Unrealized Gain</div>
                <div className={`mt-1 text-xl font-bold font-mono tabular-nums ${overviewStats.unrealizedGain >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                  {overviewStats.unrealizedGain >= 0 ? '+' : ''}
                  {formatINR(overviewStats.unrealizedGain)}
                </div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-muted-foreground">SIP XIRR Benchmark</div>
                <div className="mt-1 text-xl font-bold font-mono tabular-nums">
                  {overviewStats.avgXirrPct !== null ? `${overviewStats.avgXirrPct}%` : 'N/A'}
                </div>
                <div className="text-[11px] text-muted-foreground">{enrichedHoldings.length} total instruments</div>
              </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-5 space-y-3">
                <h2 className="text-sm font-semibold text-foreground">Asset Class Allocation</h2>
                <div className="space-y-2 text-xs">
                  {portfolioStats.allocation.map((a) => (
                    <div key={a.assetClass} className="space-y-1">
                      <div className="flex justify-between">
                        <span className="font-medium">{a.assetClass}</span>
                        <span className="font-mono tabular-nums">{formatINR(a.actualValue)} ({a.actualPct.toFixed(1)}% vs {a.targetPct}%)</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                        <div className="h-full bg-primary" style={{ width: `${Math.min(100, a.actualPct)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </Card>

              <Card className="p-5 space-y-3">
                <h2 className="text-sm font-semibold text-foreground">Upcoming Maturities (Next 90 Days)</h2>
                {overviewStats.upcomingMaturities.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No FD/RD maturities due within the next 90 days.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {overviewStats.upcomingMaturities.map((m) => (
                      <div key={m.id} className="flex items-center justify-between border-b border-border/50 pb-1.5">
                        <div>
                          <div className="font-medium">{m.name}</div>
                          <div className="text-muted-foreground">{m.institution} · {m.effectiveMaturityDate}</div>
                        </div>
                        <div className="text-right font-mono">
                          <div className="font-semibold">{formatINR(m.ladderProj?.postTdsMaturity ?? m.maturityAmount)}</div>
                          <div className={(m.daysLeft ?? 99) <= 7 ? 'text-red-600' : 'text-amber-600'}>
                            {(m.daysLeft ?? 0) <= 0 ? 'Due/Matured' : `${m.daysLeft}d left`}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          </div>
        )}
      </div>
    </ModuleShell>
  );
};

export default InvestmentsWorkspace;
