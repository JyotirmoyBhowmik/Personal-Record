import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  CheckSquare,
  ExternalLink,
  RotateCcw,
  Sparkles,
  Square,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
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
  Input,
  Label,
  Select,
  StatusText,
} from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { DEFAULT_REFERENCE_DATA, type ReferenceDataConfig } from '../../lib/admin-types';
import {
  calculateIndiaTaxFull,
  INDIAN_FY_MONTHS,
  type FullTaxProfileInput,
  type ReconciliationCheckItem,
} from '../../lib/engines/moneyCalculators';
import { formatINR } from '../../lib/utils';

const DEFAULT_CHECKLIST: ReconciliationCheckItem[] = [
  { id: 'c1', label: 'Verify gross salary & perquisites in Form 16 Part B vs payslips', source: 'Form 16', done: false },
  { id: 'c2', label: 'Match quarterly TDS totals in Form 16 Part A with Form 26AS', source: 'Form 26AS', done: false },
  { id: 'c3', label: 'Confirm employer TAN & PAN on Form 16 Part A', source: 'Form 16', done: false },
  { id: 'c4', label: 'Reconcile savings & FD interest entries against AIS / TIS', source: 'AIS / TIS', done: false },
  { id: 'c5', label: 'Verify STCG / LTCG capital gains statements with AIS', source: 'AIS / TIS', done: false },
  { id: 'c6', label: 'Confirm advance tax / self-assessment challan BSR codes in 26AS', source: 'Form 26AS', done: false },
];

const SAMPLE_TAX_PROFILE: FullTaxProfileInput = {
  fy: '2026-27',
  salary: {
    basic: 85_000,
    hra: 42_500,
    specialAllowance: 52_500,
    ltaAnnual: 40_000,
    bonusAnnual: 200_000,
    employerPfMonthly: 10_200,
    otherAllowancesMonthly: 5_000,
  },
  monthlyTds: [
    26_000, 26_000, 26_000, 26_000, 26_000, 26_000, 26_000, 26_000, 0, 0, 0, 0,
  ],
  otherIncome: {
    interestIncome: 38_000,
    rentalIncomeAnnual: 0,
    stcgEquity: 15_000,
    ltcgEquity: 0,
  },
  deductions: {
    rentPaidMonthly: 32_000,
    isMetroCity: true,
    section80C: 150_000,
    section80D: 50_000,
    section80CCD1B: 50_000,
    employerNps80CCD2: 0,
    homeLoanInterest24b: 0,
    otherDeductions: 10_000,
  },
  checklist: DEFAULT_CHECKLIST,
};

const EMPTY_TAX_PROFILE: FullTaxProfileInput = {
  fy: '2026-27',
  salary: {
    basic: 0,
    hra: 0,
    specialAllowance: 0,
    ltaAnnual: 0,
    bonusAnnual: 0,
    employerPfMonthly: 0,
    otherAllowancesMonthly: 0,
  },
  monthlyTds: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  otherIncome: {
    interestIncome: 0,
    rentalIncomeAnnual: 0,
    stcgEquity: 0,
    ltcgEquity: 0,
  },
  deductions: {
    rentPaidMonthly: 0,
    isMetroCity: true,
    section80C: 0,
    section80D: 0,
    section80CCD1B: 0,
    employerNps80CCD2: 0,
    homeLoanInterest24b: 0,
    otherDeductions: 0,
  },
  checklist: DEFAULT_CHECKLIST,
};

function normalizeTaxProfile(raw: unknown): FullTaxProfileInput {
  if (!raw || typeof raw !== 'object') return SAMPLE_TAX_PROFILE;
  const obj = raw as Record<string, unknown>;
  if (obj.salary && typeof obj.salary === 'object' && obj.deductions) {
    const p = obj as unknown as FullTaxProfileInput;
    return {
      ...SAMPLE_TAX_PROFILE,
      ...p,
      salary: { ...SAMPLE_TAX_PROFILE.salary, ...p.salary },
      otherIncome: { ...SAMPLE_TAX_PROFILE.otherIncome, ...(p.otherIncome ?? {}) },
      deductions: { ...SAMPLE_TAX_PROFILE.deductions, ...p.deductions },
      monthlyTds:
        Array.isArray(p.monthlyTds) && p.monthlyTds.length === 12
          ? p.monthlyTds.map((v) => Number(v) || 0)
          : SAMPLE_TAX_PROFILE.monthlyTds,
      checklist:
        Array.isArray(p.checklist) && p.checklist.length > 0
          ? p.checklist
          : DEFAULT_CHECKLIST,
    };
  }
  // Migrate legacy TaxInput shape gracefully
  return {
    fy: '2026-27',
    salary: {
      basic: Math.round((Number(obj.basicSalary) || 0) / 12),
      hra: Math.round((Number(obj.hraReceived) || 0) / 12),
      specialAllowance: Math.round((Number(obj.specialAllowance) || 0) / 12),
      ltaAnnual: 0,
      bonusAnnual: Number(obj.bonusAndOther) || 0,
      employerPfMonthly: 0,
      otherAllowancesMonthly: 0,
    },
    monthlyTds: [Number(obj.tdsAlreadyPaid) || 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    otherIncome: { interestIncome: 0, rentalIncomeAnnual: 0, stcgEquity: 0, ltcgEquity: 0 },
    deductions: {
      rentPaidMonthly: Math.round((Number(obj.rentPaidAnnual) || 0) / 12),
      isMetroCity: Boolean(obj.isMetroCity ?? true),
      section80C: Number(obj.section80C) || 0,
      section80D: Number(obj.section80D) || 0,
      section80CCD1B: Number(obj.section80CCD1B) || 0,
      employerNps80CCD2: Number(obj.employerNps80CCD2) || 0,
      homeLoanInterest24b: Number(obj.homeLoanInterest24b) || 0,
      otherDeductions: Number(obj.otherDeductions) || 0,
    },
    checklist: DEFAULT_CHECKLIST,
  };
}

export const TaxTdsModule: React.FC = () => {
  const { data: rawData, setData, replace } = useModuleState<FullTaxProfileInput>(
    'tax-tds',
    SAMPLE_TAX_PROFILE,
  );
  const profile = useMemo(() => normalizeTaxProfile(rawData), [rawData]);

  const [referenceData, setReferenceData] = useState<ReferenceDataConfig>(DEFAULT_REFERENCE_DATA);
  const [refSource, setRefSource] = useState<'db' | 'default'>('default');

  useEffect(() => {
    let active = true;
    fetch('/api/reference-data')
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { referenceData?: ReferenceDataConfig; source?: 'db' | 'default' } | null) => {
        if (!active || !json?.referenceData) return;
        setReferenceData(json.referenceData);
        setRefSource(json.source === 'db' ? 'db' : 'default');
      })
      .catch(() => {
        // Offline fallback to seeded admin reference table
      });
    return () => {
      active = false;
    };
  }, []);

  const availableFys = useMemo(() => {
    const set = new Set<string>(['2025-26', '2026-27']);
    for (const s of referenceData.taxSlabs) {
      if (s.fy) set.add(s.fy);
    }
    return Array.from(set).sort().reverse();
  }, [referenceData]);

  const result = useMemo(
    () => calculateIndiaTaxFull(profile, referenceData),
    [profile, referenceData],
  );

  const updateSalary = (key: keyof FullTaxProfileInput['salary'], value: number) => {
    setData({
      ...profile,
      salary: { ...profile.salary, [key]: Math.max(0, value) },
    });
  };

  const updateOther = (key: keyof FullTaxProfileInput['otherIncome'], value: number) => {
    setData({
      ...profile,
      otherIncome: { ...profile.otherIncome, [key]: Math.max(0, value) },
    });
  };

  const updateDed = <K extends keyof FullTaxProfileInput['deductions']>(
    key: K,
    value: FullTaxProfileInput['deductions'][K],
  ) => {
    setData({
      ...profile,
      deductions: { ...profile.deductions, [key]: value },
    });
  };

  const updateMonthlyTds = (index: number, value: number) => {
    const next = [...profile.monthlyTds];
    next[index] = Math.max(0, value);
    setData({ ...profile, monthlyTds: next });
  };

  const toggleChecklist = (id: string) => {
    setData({
      ...profile,
      checklist: profile.checklist.map((item) =>
        item.id === id ? { ...item, done: !item.done } : item,
      ),
    });
  };

  const chartData = [
    {
      name: 'New Regime',
      Taxable: result.newRegime.taxableIncome,
      TotalTax: result.newRegime.totalTax,
    },
    {
      name: 'Old Regime',
      Taxable: result.oldRegime.taxableIncome,
      TotalTax: result.oldRegime.totalTax,
    },
  ];

  const isEmpty = result.newRegime.grossTotalIncome === 0;
  const completedChecks = profile.checklist.filter((c) => c.done).length;

  return (
    <ModuleShell
      moduleId="tax-tds"
      exportData={profile}
      onImportData={(incoming) => {
        if (incoming && typeof incoming === 'object') {
          void replace(normalizeTaxProfile(incoming));
        }
      }}
      getCsvRows={() =>
        result.monthlySchedule.map((row) => ({
          FY: profile.fy,
          Month: row.month,
          TDS_Deducted_INR: row.tdsDeducted,
          Projected_TDS_INR: row.projectedTds,
          Cumulative_TDS_INR: row.cumulativeTds,
          Cumulative_Target_INR: row.cumulativeLiabilityTarget,
        }))
      }
      onImportCsv={(rows) => {
        const nextTds = [...profile.monthlyTds];
        for (const r of rows) {
          const idx = INDIAN_FY_MONTHS.findIndex(
            (m) => m.toLowerCase() === (r.Month || r.month || '').toLowerCase(),
          );
          if (idx >= 0) {
            nextTds[idx] = Math.max(0, Number(r.TDS_Deducted_INR || r.tds || 0) || 0);
          }
        }
        void replace({ ...profile, monthlyTds: nextTds });
      }}
      actions={
        <div className="flex items-center gap-2">
          <Select
            aria-label="Financial Year"
            value={profile.fy}
            onChange={(e) => setData({ ...profile, fy: e.target.value })}
            className="h-8 text-xs w-28"
          >
            {availableFys.map((fy) => (
              <option key={fy} value={fy}>
                FY {fy}
              </option>
            ))}
          </Select>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void replace(SAMPLE_TAX_PROFILE);
              toast.success('Loaded sample Indian salaried profile');
            }}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Sample</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void replace(EMPTY_TAX_PROFILE)}
            aria-label="Clear tax inputs"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </Button>
        </div>
      }
    >
      {/* Reference Table Banner & Disclaimer */}
      <Card className="p-3.5 bg-amber-500/5 border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div className="flex items-start gap-2 text-amber-800 dark:text-amber-300">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <strong>Estimate only — not tax advice.</strong> Rates loaded from Admin Reference Tables (
            <span className="font-mono">{refSource === 'db' ? 'Admin DB' : 'Seeded FY defaults'}</span>
            ). {result.verificationNotice}.
          </div>
        </div>
        <Link
          to="/admin/reference-data"
          className="inline-flex items-center gap-1 font-medium text-primary hover:underline shrink-0"
        >
          <span>Edit Tax Slabs</span>
          <ExternalLink className="h-3 w-3" />
        </Link>
      </Card>

      {isEmpty ? (
        <Card className="p-8 text-center space-y-3">
          <h2 className="text-base font-semibold text-foreground">Start your FY {profile.fy} Tax Plan</h2>
          <p className="text-xs text-muted-foreground max-w-md mx-auto">
            Enter your monthly salary structure below or load a realistic Indian salaried example to compare Old vs New regimes, TDS projection, and advance tax dates.
          </p>
          <Button onClick={() => void replace(SAMPLE_TAX_PROFILE)}>
            <Sparkles className="h-4 w-4" />
            Load Sample FY {profile.fy} Profile
          </Button>
        </Card>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card className="p-4">
            <div className="text-xs text-muted-foreground">Recommended (FY {profile.fy})</div>
            <div className="mt-1 text-lg font-bold text-foreground">
              {result.recommended === 'new' ? 'New Regime' : 'Old Regime'}
            </div>
            <div className="mt-0.5 text-xs text-emerald-700 dark:text-emerald-400 font-medium">
              Saves {formatINR(result.annualSavings)}/yr
            </div>
          </Card>

          <Card className="p-4">
            <div className="text-xs text-muted-foreground">New Regime Tax</div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-foreground">
              {formatINR(result.newRegime.totalTax)}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              Effective {result.newRegime.effectiveRatePct.toFixed(1)}%
            </div>
          </Card>

          <Card className="p-4">
            <div className="text-xs text-muted-foreground">Old Regime Tax</div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-foreground">
              {formatINR(result.oldRegime.totalTax)}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              Effective {result.oldRegime.effectiveRatePct.toFixed(1)}%
            </div>
          </Card>

          <Card className="p-4">
            <div className="text-xs text-muted-foreground">
              {result.recommendedShortfallOrRefund >= 0 ? 'Estimated Tax Shortfall' : 'Estimated Refund Due'}
            </div>
            <div
              className={`mt-1 text-lg font-bold font-mono tabular-nums ${
                result.recommendedShortfallOrRefund > 0
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {formatINR(Math.abs(result.recommendedShortfallOrRefund))}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              TDS Paid: {formatINR(result.totalTdsDeducted)}
            </div>
          </Card>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Inputs */}
        <div className="lg:col-span-5 space-y-4">
          <Card className="p-5 space-y-4">
            <h2 className="text-sm font-semibold text-foreground">Monthly Salary Components (₹)</h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="tax-basic">Monthly Basic</Label>
                <Input
                  id="tax-basic"
                  type="number"
                  value={profile.salary.basic}
                  onChange={(e) => updateSalary('basic', Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label htmlFor="tax-hra">Monthly HRA</Label>
                <Input
                  id="tax-hra"
                  type="number"
                  value={profile.salary.hra}
                  onChange={(e) => updateSalary('hra', Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label htmlFor="tax-spec">Special Allowance / mo</Label>
                <Input
                  id="tax-spec"
                  type="number"
                  value={profile.salary.specialAllowance}
                  onChange={(e) => updateSalary('specialAllowance', Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label htmlFor="tax-other-mo">Other Allowance / mo</Label>
                <Input
                  id="tax-other-mo"
                  type="number"
                  value={profile.salary.otherAllowancesMonthly}
                  onChange={(e) => updateSalary('otherAllowancesMonthly', Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label htmlFor="tax-lta">Annual LTA</Label>
                <Input
                  id="tax-lta"
                  type="number"
                  value={profile.salary.ltaAnnual}
                  onChange={(e) => updateSalary('ltaAnnual', Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label htmlFor="tax-bonus">Annual Bonus / Variable</Label>
                <Input
                  id="tax-bonus"
                  type="number"
                  value={profile.salary.bonusAnnual}
                  onChange={(e) => updateSalary('bonusAnnual', Number(e.target.value) || 0)}
                />
              </div>
              <div className="col-span-2">
                <Label htmlFor="tax-epf">Employer PF / mo (Exempt up to 12% basic)</Label>
                <Input
                  id="tax-epf"
                  type="number"
                  value={profile.salary.employerPfMonthly}
                  onChange={(e) => updateSalary('employerPfMonthly', Number(e.target.value) || 0)}
                />
              </div>
            </div>
          </Card>

          <Card className="p-5 space-y-4">
            <h2 className="text-sm font-semibold text-foreground">Other Income (Annual ₹)</h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="tax-int">Bank / FD Interest</Label>
                <Input
                  id="tax-int"
                  type="number"
                  value={profile.otherIncome.interestIncome}
                  onChange={(e) => updateOther('interestIncome', Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label htmlFor="tax-rent-inc">Rental Income (30% std ded.)</Label>
                <Input
                  id="tax-rent-inc"
                  type="number"
                  value={profile.otherIncome.rentalIncomeAnnual}
                  onChange={(e) => updateOther('rentalIncomeAnnual', Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label htmlFor="tax-stcg">Short-Term Capital Gains</Label>
                <Input
                  id="tax-stcg"
                  type="number"
                  value={profile.otherIncome.stcgEquity}
                  onChange={(e) => updateOther('stcgEquity', Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label htmlFor="tax-ltcg">Long-Term Capital Gains</Label>
                <Input
                  id="tax-ltcg"
                  type="number"
                  value={profile.otherIncome.ltcgEquity}
                  onChange={(e) => updateOther('ltcgEquity', Number(e.target.value) || 0)}
                />
              </div>
            </div>
          </Card>

          <Card className="p-5 space-y-4">
            <h2 className="text-sm font-semibold text-foreground">Old Regime Deductions &amp; HRA (₹)</h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="tax-rent-paid">Rent Paid / mo</Label>
                <Input
                  id="tax-rent-paid"
                  type="number"
                  value={profile.deductions.rentPaidMonthly}
                  onChange={(e) => updateDed('rentPaidMonthly', Number(e.target.value) || 0)}
                />
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={profile.deductions.isMetroCity}
                    onChange={(e) => updateDed('isMetroCity', e.target.checked)}
                    className="h-4 w-4 rounded border-input accent-primary"
                  />
                  <span>Metro City (50% Basic HRA)</span>
                </label>
              </div>
              <div>
                <Label htmlFor="tax-80c">Sec 80C (Cap ₹1.5L)</Label>
                <Input
                  id="tax-80c"
                  type="number"
                  value={profile.deductions.section80C}
                  onChange={(e) => updateDed('section80C', Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label htmlFor="tax-80d">Sec 80D Medical</Label>
                <Input
                  id="tax-80d"
                  type="number"
                  value={profile.deductions.section80D}
                  onChange={(e) => updateDed('section80D', Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label htmlFor="tax-nps1b">80CCD(1B) NPS (Cap ₹50k)</Label>
                <Input
                  id="tax-nps1b"
                  type="number"
                  value={profile.deductions.section80CCD1B}
                  onChange={(e) => updateDed('section80CCD1B', Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label htmlFor="tax-hl">Home Loan Sec 24(b) (Cap ₹2L)</Label>
                <Input
                  id="tax-hl"
                  type="number"
                  value={profile.deductions.homeLoanInterest24b}
                  onChange={(e) => updateDed('homeLoanInterest24b', Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label htmlFor="tax-nps2">Employer NPS 80CCD(2)</Label>
                <Input
                  id="tax-nps2"
                  type="number"
                  value={profile.deductions.employerNps80CCD2}
                  onChange={(e) => updateDed('employerNps80CCD2', Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <Label htmlFor="tax-other-ded">Other (80E / 80G / 80TTA)</Label>
                <Input
                  id="tax-other-ded"
                  type="number"
                  value={profile.deductions.otherDeductions}
                  onChange={(e) => updateDed('otherDeductions', Number(e.target.value) || 0)}
                />
              </div>
            </div>
          </Card>
        </div>

        {/* Outputs & Schedules */}
        <div className="lg:col-span-7 space-y-5">
          {/* Side-by-side Regime Comparison */}
          <Card className="p-5 space-y-4">
            <h2 className="text-sm font-semibold text-foreground">
              Side-by-Side Regime Comparison (FY {profile.fy})
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-2 text-left font-medium">Component</th>
                    <th className="py-2 text-right font-medium">New Regime</th>
                    <th className="py-2 text-right font-medium">Old Regime</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border font-mono tabular-nums">
                  {[
                    ['Annual Gross Salary', result.newRegime.grossSalary, result.oldRegime.grossSalary],
                    ['Taxable Other Income', result.newRegime.otherIncomeTaxable, result.oldRegime.otherIncomeTaxable],
                    ['Standard Deduction', -result.newRegime.standardDeduction, -result.oldRegime.standardDeduction],
                    ['HRA Exemption', 0, -result.oldRegime.hraExemption],
                    ['Chapter VI-A & Sec 24(b)', -result.newRegime.chapterVIADeductions, -result.oldRegime.chapterVIADeductions],
                    ['Net Taxable Income', result.newRegime.taxableIncome, result.oldRegime.taxableIncome],
                    ['Income Tax (Slabs)', result.newRegime.slabTax, result.oldRegime.slabTax],
                    ['Section 87A Rebate', -result.newRegime.rebate87A, -result.oldRegime.rebate87A],
                    ['Surcharge', result.newRegime.surcharge, result.oldRegime.surcharge],
                    [
                      `Health & Ed. Cess (${referenceData.cessAndRebate.healthEducationCessPct}%)`,
                      result.newRegime.healthEducationCess,
                      result.oldRegime.healthEducationCess,
                    ],
                  ].map(([label, nv, ov]) => (
                    <tr key={String(label)}>
                      <td className="py-2 font-sans text-foreground">{label}</td>
                      <td className="py-2 text-right">{formatINR(Number(nv))}</td>
                      <td className="py-2 text-right">{formatINR(Number(ov))}</td>
                    </tr>
                  ))}
                  <tr className="font-bold bg-muted/40">
                    <td className="py-2.5 font-sans text-foreground">Total Tax Liability</td>
                    <td className="py-2.5 text-right">{formatINR(result.newRegime.totalTax)}</td>
                    <td className="py-2.5 text-right">{formatINR(result.oldRegime.totalTax)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="h-44 w-full pt-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `₹${Math.round(v / 1000)}k`} />
                  <Tooltip formatter={(val) => formatINR(Number(val))} />
                  <Bar dataKey="Taxable" name="Taxable Income" fill="#94a3b8" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="TotalTax" name="Total Tax" fill="#1d4ed8" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          {/* Month-wise TDS Deducted vs Liability */}
          <Card className="p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Month-Wise TDS Deducted &amp; Projection</h2>
                <p className="text-xs text-muted-foreground">
                  Enter actual TDS deducted per month (Apr–Mar); remaining months project automatically.
                </p>
              </div>
              <StatusText tone={result.recommendedShortfallOrRefund > 0 ? 'warn' : 'ok'}>
                {result.recommendedShortfallOrRefund > 0
                  ? `Shortfall ${formatINR(result.recommendedShortfallOrRefund)}`
                  : `Refund ${formatINR(Math.abs(result.recommendedShortfallOrRefund))}`}
              </StatusText>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-2 text-left font-medium">Month</th>
                    <th className="py-2 text-right font-medium">TDS Deducted (₹)</th>
                    <th className="py-2 text-right font-medium">Projected TDS</th>
                    <th className="py-2 text-right font-medium">Cumulative TDS</th>
                    <th className="py-2 text-right font-medium">Target Liability</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border font-mono tabular-nums">
                  {result.monthlySchedule.map((row) => (
                    <tr key={row.month}>
                      <td className="py-1.5 font-sans font-medium text-foreground">{row.month}</td>
                      <td className="py-1.5 text-right">
                        <input
                          type="number"
                          min={0}
                          aria-label={`TDS deducted for ${row.month}`}
                          value={row.tdsDeducted}
                          onChange={(e) => updateMonthlyTds(row.monthIndex, Number(e.target.value) || 0)}
                          className="w-24 rounded border border-input bg-card px-2 py-1 text-right text-xs"
                        />
                      </td>
                      <td className="py-1.5 text-right text-muted-foreground">
                        {row.projectedTds > 0 ? formatINR(row.projectedTds) : '—'}
                      </td>
                      <td className="py-1.5 text-right font-medium">{formatINR(row.cumulativeTds)}</td>
                      <td className="py-1.5 text-right text-muted-foreground">
                        {formatINR(row.cumulativeLiabilityTarget)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Advance Tax Dates */}
          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-semibold text-foreground">
              Indian Advance Tax Schedule (Required if net tax &gt; ₹10,000)
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {result.advanceTaxSchedule.map((inst) => (
                <div key={inst.dueDate} className="rounded-lg border border-border p-3 bg-muted/20">
                  <div className="text-xs font-semibold text-foreground">{inst.dueDate}</div>
                  <div className="text-[11px] text-muted-foreground">Up to {inst.cumulativePct}% of tax</div>
                  <div className="mt-1.5 font-mono text-sm font-bold tabular-nums text-foreground">
                    {formatINR(inst.cumulativeTarget)}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">
                    After TDS: {formatINR(inst.netPayableAfterTds)}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* Form 16 & Form 26AS / AIS Reconciliation Checklist */}
          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">
                Form 16, Form 26AS &amp; AIS Reconciliation Checklist
              </h2>
              <span className="text-xs text-muted-foreground font-mono">
                {completedChecks}/{profile.checklist.length} done
              </span>
            </div>
            <div className="divide-y divide-border">
              {profile.checklist.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleChecklist(item.id)}
                  className="w-full py-2.5 flex items-start gap-2.5 text-left hover:bg-muted/30 rounded px-1 cursor-pointer"
                >
                  {item.done ? (
                    <CheckSquare className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <Square className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                  )}
                  <div className="flex-1 min-w-0">
                    <div
                      className={`text-xs ${
                        item.done ? 'line-through text-muted-foreground' : 'text-foreground'
                      }`}
                    >
                      {item.label}
                    </div>
                  </div>
                  <span className="text-[11px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground shrink-0">
                    {item.source}
                  </span>
                </button>
              ))}
            </div>
            {completedChecks === profile.checklist.length && profile.checklist.length > 0 && (
              <div className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
                <span>All Form 16, 26AS, and AIS reconciliation checks completed for FY {profile.fy}.</span>
              </div>
            )}
          </Card>
        </div>
      </div>
    </ModuleShell>
  );
};
