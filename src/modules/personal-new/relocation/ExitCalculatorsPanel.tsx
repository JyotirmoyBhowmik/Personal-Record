import React, { useMemo, useState } from 'react';
import { AlertTriangle, Calculator, CheckCircle2, Info, Send } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, Label, Select, StatusText } from '../../../components/ui/primitives';
import type { ExitSettlementReferenceData } from '../../../lib/admin-types';
import { apiFetch } from '../../../lib/csrf-client';
import {
  calculateGratuity,
  calculateLeaveEncashment,
  calculateNoticeShortfall,
  calculateProRataSalary,
  calculateProRataVariable,
  calculateRelocationClawback,
  type FnfComponentType,
  type FnfDirection,
  type ReconciliationSummary,
} from '../../../lib/relocation-exit-engine';
import { formatINR } from '../../../lib/utils';
import type { FnfItemDto } from './exitTypes';

interface ExitCalculatorsPanelProps {
  planId: string;
  leaveBalanceDefault: number;
  referenceData: ExitSettlementReferenceData;
  fnfItems: FnfItemDto[];
  reconciliation: ReconciliationSummary;
  onApplied: () => Promise<void>;
}

export const ExitCalculatorsPanel: React.FC<ExitCalculatorsPanelProps> = ({
  planId,
  leaveBalanceDefault,
  referenceData,
  fnfItems,
  reconciliation,
  onApplied,
}) => {
  const [applyingKey, setApplyingKey] = useState<string | null>(null);
  const [savingStmtId, setSavingStmtId] = useState<string | null>(null);

  // 1. Gratuity calculator state
  const [gratBasic, setGratBasic] = useState('80000');
  const [gratDa, setGratDa] = useState('0');
  const [gratYears, setGratYears] = useState('5');
  const [gratMonths, setGratMonths] = useState('4');
  const [gratEmpType, setGratEmpType] = useState<'regular' | 'fixed_term'>('regular');
  const [gratRounding, setGratRounding] = useState<'gt_6' | 'gte_6' | 'floor'>('gt_6');
  const [gratNumerator, setGratNumerator] = useState(String(referenceData.gratuity.formulaNumerator));
  const [gratDivisor, setGratDivisor] = useState(String(referenceData.gratuity.formulaDivisor));
  const [gratCapInr, setGratCapInr] = useState(String(referenceData.gratuity.capInr));
  const [gratApplyCap, setGratApplyCap] = useState(true);

  // 2. Leave encashment state
  const [leaveWageBase, setLeaveWageBase] = useState('80000');
  const [leaveDays, setLeaveDays] = useState(String(leaveBalanceDefault || 20));
  const [leaveDivisor, setLeaveDivisor] = useState(String(referenceData.leaveEncashment.defaultDivisor));
  const [leaveCapDays, setLeaveCapDays] = useState('30');

  // 3. Notice shortfall recovery state
  const [noticeBase, setNoticeBase] = useState('80000');
  const [noticeShortfallDays, setNoticeShortfallDays] = useState('15');
  const [noticeDivisor, setNoticeDivisor] = useState('30');

  // 4. Pro-rata salary state
  const [proRataGross, setProRataGross] = useState('180000');
  const [proRataWorkedDays, setProRataWorkedDays] = useState('18');
  const [proRataMonthDays, setProRataMonthDays] = useState('30');

  // 5. Pro-rata variable state
  const [varAnnualTarget, setVarAnnualTarget] = useState('240000');
  const [varEligibleMonths, setVarEligibleMonths] = useState('6');
  const [varCycleMonths, setVarCycleMonths] = useState('12');
  const [varPerfPct, setVarPerfPct] = useState('100');

  // 6. Relocation / joining bonus clawback state
  const [clawbackTotal, setClawbackTotal] = useState('150000');
  const [clawbackServed, setClawbackServed] = useState('9');
  const [clawbackRequired, setClawbackRequired] = useState('12');
  const [clawbackMode, setClawbackMode] = useState<'pro_rata' | 'full_cliff'>('pro_rata');

  // Inline statement reconciliation inputs keyed by F&F item ID
  const [stmtDrafts, setStmtDrafts] = useState<Record<string, string>>({});

  const gratuityResult = useMemo(
    () =>
      calculateGratuity(
        {
          lastDrawnBasic: Number(gratBasic) || 0,
          lastDrawnDa: Number(gratDa) || 0,
          completedYears: Number(gratYears) || 0,
          extraMonths: Number(gratMonths) || 0,
          employmentType: gratEmpType,
          roundingRule: gratRounding,
          numerator: Number(gratNumerator) || referenceData.gratuity.formulaNumerator,
          divisor: Number(gratDivisor) || referenceData.gratuity.formulaDivisor,
          capInr: Number(gratCapInr) || 0,
          applyStatutoryCap: gratApplyCap,
        },
        referenceData,
      ),
    [
      gratBasic,
      gratDa,
      gratYears,
      gratMonths,
      gratEmpType,
      gratRounding,
      gratNumerator,
      gratDivisor,
      gratCapInr,
      gratApplyCap,
      referenceData,
    ],
  );

  const leaveResult = useMemo(
    () =>
      calculateLeaveEncashment(
        {
          monthlyWageBase: Number(leaveWageBase) || 0,
          leaveDays: Number(leaveDays) || 0,
          divisor: Number(leaveDivisor) || 26,
          policyCapDays: leaveCapDays.trim() === '' ? null : Number(leaveCapDays),
        },
        referenceData,
      ),
    [leaveWageBase, leaveDays, leaveDivisor, leaveCapDays, referenceData],
  );

  const noticeResult = useMemo(
    () =>
      calculateNoticeShortfall({
        monthlyBase: Number(noticeBase) || 0,
        shortfallDays: Number(noticeShortfallDays) || 0,
        divisor: Number(noticeDivisor) || 30,
      }),
    [noticeBase, noticeShortfallDays, noticeDivisor],
  );

  const proRataSalaryResult = useMemo(
    () =>
      calculateProRataSalary({
        monthlyGross: Number(proRataGross) || 0,
        workedDays: Number(proRataWorkedDays) || 0,
        totalDaysInMonth: Number(proRataMonthDays) || 30,
      }),
    [proRataGross, proRataWorkedDays, proRataMonthDays],
  );

  const proRataVarResult = useMemo(
    () =>
      calculateProRataVariable({
        annualTargetVariable: Number(varAnnualTarget) || 0,
        eligibleMonths: Number(varEligibleMonths) || 0,
        cycleMonths: Number(varCycleMonths) || 12,
        performanceFactorPct: Number(varPerfPct) || 0,
      }),
    [varAnnualTarget, varEligibleMonths, varCycleMonths, varPerfPct],
  );

  const clawbackResult = useMemo(
    () =>
      calculateRelocationClawback({
        totalBonusOrRelocationPaid: Number(clawbackTotal) || 0,
        monthsServed: Number(clawbackServed) || 0,
        requiredMonths: Number(clawbackRequired) || 12,
        mode: clawbackMode,
      }),
    [clawbackTotal, clawbackServed, clawbackRequired, clawbackMode],
  );

  const applyToFnf = async (payload: {
    component_type: Extract<
      FnfComponentType,
      | 'final_salary'
      | 'leave_encashment'
      | 'bonus_variable'
      | 'gratuity'
      | 'notice_pay_recovery'
      | 'relocation_clawback'
    >;
    label: string;
    direction: FnfDirection;
    expected_amount: number;
    notes: string;
  }) => {
    setApplyingKey(payload.component_type);
    try {
      const res = await apiFetch('/api/relocation/exit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'apply_calculator_to_fnf',
          planId,
          ...payload,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Unable to apply calculation to F&F tracker.');
        return;
      }
      toast.success(`Applied ${payload.label} (${formatINR(payload.expected_amount)}) to F&F Tracker.`);
      await onApplied();
    } catch {
      toast.error('Network error applying calculator output.');
    } finally {
      setApplyingKey(null);
    }
  };

  const saveStatementLine = async (item: FnfItemDto) => {
    const raw = stmtDrafts[item.id];
    const parsed = raw === undefined ? item.statement_amount : raw.trim() === '' ? null : Number(raw);
    if (parsed !== null && (Number.isNaN(parsed) || parsed < 0)) {
      toast.error('Statement amount must be a non-negative number.');
      return;
    }
    setSavingStmtId(item.id);
    try {
      const res = await apiFetch('/api/relocation/exit', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'fnf',
          id: item.id,
          statement_amount: parsed,
          status: parsed !== null && item.status === 'expected' ? 'statement_received' : item.status,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not save employer statement line.');
        return;
      }
      toast.success(`Updated employer statement amount for ${item.label}.`);
      await onApplied();
    } catch {
      toast.error('Network error saving statement line.');
    } finally {
      setSavingStmtId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Reference data & precision notice */}
      <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
        <Info className="h-4 w-4 text-primary shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong className="text-foreground">Verify all statutory constants &amp; employer policy terms.</strong>{' '}
          All calculations use exact decimal arithmetic (Decimal.js) and load default ratios and caps from versioned Reference Data (last verified:{' '}
          <span className="font-mono">{referenceData.gratuity.lastVerified}</span>). Edit any ratio, divisor, or cap below to match your appointment letter or trust deed.
        </p>
      </div>

      {/* 6 Calculators Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* 1. Gratuity */}
        <Card className="p-4 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <Calculator className="h-4 w-4 text-primary" />
                <span>Gratuity Calculator</span>
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {referenceData.gratuity.citation} ·{' '}
                <StatusText tone="warn">Verify</StatusText>
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={applyingKey === 'gratuity'}
              onClick={() =>
                void applyToFnf({
                  component_type: 'gratuity',
                  label: 'Gratuity',
                  direction: 'credit',
                  expected_amount: gratuityResult.cappedAmount,
                  notes: `${gratuityResult.formulaLabel}${gratuityResult.capApplied ? ` (capped at ${formatINR(gratuityResult.capInr)})` : ''}`,
                })
              }
            >
              <Send className="h-3.5 w-3.5" />
              <span>Apply to F&amp;F</span>
            </Button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div>
              <Label htmlFor="grat-basic">Last Basic (₹)</Label>
              <Input
                id="grat-basic"
                type="number"
                min="0"
                value={gratBasic}
                onChange={(e) => setGratBasic(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="grat-da">Last DA (₹)</Label>
              <Input
                id="grat-da"
                type="number"
                min="0"
                value={gratDa}
                onChange={(e) => setGratDa(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="grat-type">Employment Type</Label>
              <Select
                id="grat-type"
                value={gratEmpType}
                onChange={(e) => setGratEmpType(e.target.value as 'regular' | 'fixed_term')}
              >
                <option value="regular">Regular (5 yrs)</option>
                <option value="fixed_term">Fixed-Term (1 yr pro-rata)</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="grat-yrs">Completed Years</Label>
              <Input
                id="grat-yrs"
                type="number"
                min="0"
                max="50"
                value={gratYears}
                onChange={(e) => setGratYears(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="grat-mos">Extra Months (0–11)</Label>
              <Input
                id="grat-mos"
                type="number"
                min="0"
                max="11"
                value={gratMonths}
                onChange={(e) => setGratMonths(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="grat-round">6-Month Rounding</Label>
              <Select
                id="grat-round"
                value={gratRounding}
                onChange={(e) => setGratRounding(e.target.value as 'gt_6' | 'gte_6' | 'floor')}
              >
                <option value="gt_6">&gt; 6 months rounds up</option>
                <option value="gte_6">&ge; 6 months rounds up</option>
                <option value="floor">No rounding (floor)</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="grat-num">Ratio Numerator</Label>
              <Input
                id="grat-num"
                type="number"
                min="1"
                value={gratNumerator}
                onChange={(e) => setGratNumerator(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="grat-div">Ratio Divisor</Label>
              <Input
                id="grat-div"
                type="number"
                min="1"
                value={gratDivisor}
                onChange={(e) => setGratDivisor(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="grat-cap">Statutory Cap (₹)</Label>
              <Input
                id="grat-cap"
                type="number"
                min="0"
                value={gratCapInr}
                onChange={(e) => setGratCapInr(e.target.value)}
              />
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={gratApplyCap}
              onChange={(e) => setGratApplyCap(e.target.checked)}
            />
            <span>Apply statutory cap ({formatINR(Number(gratCapInr) || 0)} — uncheck if employer pays uncapped)</span>
          </label>

          <div className="rounded-md border border-border bg-muted/30 p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">{gratuityResult.formulaLabel}</span>
              <span className="text-lg font-bold text-foreground tabular-nums">
                {formatINR(gratuityResult.cappedAmount)}
              </span>
            </div>
            {gratuityResult.capApplied && (
              <div className="text-xs text-amber-700 dark:text-amber-400 tabular-nums">
                Raw amount {formatINR(gratuityResult.rawAmount)} capped at {formatINR(gratuityResult.capInr)}.
              </div>
            )}
            <p className="text-xs text-muted-foreground leading-relaxed">
              {gratuityResult.eligibilityNote}
            </p>
          </div>
        </Card>

        {/* 2. Leave Encashment */}
        <Card className="p-4 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <Calculator className="h-4 w-4 text-primary" />
                <span>Leave Encashment Calculator</span>
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {referenceData.leaveEncashment.citation} ·{' '}
                <StatusText tone="warn">Verify</StatusText>
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={applyingKey === 'leave_encashment'}
              onClick={() =>
                void applyToFnf({
                  component_type: 'leave_encashment',
                  label: 'Leave Encashment',
                  direction: 'credit',
                  expected_amount: leaveResult.amount,
                  notes: `${leaveResult.eligibleDays} days × ${formatINR(leaveResult.perDayRate)}/day (divisor ${leaveResult.divisorUsed})`,
                })
              }
            >
              <Send className="h-3.5 w-3.5" />
              <span>Apply to F&amp;F</span>
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <Label htmlFor="le-base">Monthly Wage Base (₹)</Label>
              <Input
                id="le-base"
                type="number"
                min="0"
                value={leaveWageBase}
                onChange={(e) => setLeaveWageBase(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="le-days">Encashable Leave Days</Label>
              <Input
                id="le-days"
                type="number"
                min="0"
                step="0.5"
                value={leaveDays}
                onChange={(e) => setLeaveDays(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="le-div">Per-Day Divisor</Label>
              <Select
                id="le-div"
                value={leaveDivisor}
                onChange={(e) => setLeaveDivisor(e.target.value)}
              >
                <option value="26">26 working days / month</option>
                <option value="30">30 calendar days / month</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="le-cap">Company Policy Cap (days, blank = none)</Label>
              <Input
                id="le-cap"
                type="number"
                min="0"
                value={leaveCapDays}
                onChange={(e) => setLeaveCapDays(e.target.value)}
                placeholder="e.g. 30"
              />
            </div>
          </div>

          <div className="rounded-md border border-border bg-muted/30 p-3 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground tabular-nums">
                {leaveResult.eligibleDays} days × {formatINR(leaveResult.perDayRate)}/day
              </span>
              <span className="text-lg font-bold text-foreground tabular-nums">
                {formatINR(leaveResult.amount)}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {leaveResult.cappedByPolicy ? 'Company policy cap applied. ' : ''}
              Lifetime non-govt tax-exemption reference cap: {formatINR(leaveResult.taxExemptCapInr)} (verify under Income-tax Act).
            </p>
          </div>
        </Card>

        {/* 3. Pro-Rata Final Salary */}
        <Card className="p-4 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Pro-Rata Final Month Salary</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Days worked in final month ÷ calendar days in month.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={applyingKey === 'final_salary'}
              onClick={() =>
                void applyToFnf({
                  component_type: 'final_salary',
                  label: 'Final Salary (Pro-Rata)',
                  direction: 'credit',
                  expected_amount: proRataSalaryResult.amount,
                  notes: `${proRataSalaryResult.clampedWorkedDays}/${proRataMonthDays} days × ${formatINR(proRataSalaryResult.perDayRate)}/day`,
                })
              }
            >
              <Send className="h-3.5 w-3.5" />
              <span>Apply to F&amp;F</span>
            </Button>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <Label htmlFor="prs-gross">Monthly Gross (₹)</Label>
              <Input
                id="prs-gross"
                type="number"
                min="0"
                value={proRataGross}
                onChange={(e) => setProRataGross(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="prs-worked">Days Worked</Label>
              <Input
                id="prs-worked"
                type="number"
                min="0"
                max="31"
                step="0.5"
                value={proRataWorkedDays}
                onChange={(e) => setProRataWorkedDays(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="prs-total">Days in Month</Label>
              <Select
                id="prs-total"
                value={proRataMonthDays}
                onChange={(e) => setProRataMonthDays(e.target.value)}
              >
                <option value="28">28 (Feb)</option>
                <option value="29">29 (Leap Feb)</option>
                <option value="30">30</option>
                <option value="31">31</option>
              </Select>
            </div>
          </div>

          <div className="rounded-md border border-border bg-muted/30 p-3 flex items-center justify-between">
            <span className="text-xs text-muted-foreground tabular-nums">
              Per day: {formatINR(proRataSalaryResult.perDayRate)} × {proRataSalaryResult.clampedWorkedDays}d
            </span>
            <span className="text-lg font-bold text-foreground tabular-nums">
              {formatINR(proRataSalaryResult.amount)}
            </span>
          </div>
        </Card>

        {/* 4. Pro-Rata Variable / Bonus */}
        <Card className="p-4 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Pro-Rata Bonus / Variable Pay</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Check policy for whether resigning employees remain eligible for pro-rata payout.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={applyingKey === 'bonus_variable'}
              onClick={() =>
                void applyToFnf({
                  component_type: 'bonus_variable',
                  label: 'Bonus / Variable Pay (Pro-Rata)',
                  direction: 'credit',
                  expected_amount: proRataVarResult.amount,
                  notes: `${varEligibleMonths}/${varCycleMonths} months at ${varPerfPct}% factor`,
                })
              }
            >
              <Send className="h-3.5 w-3.5" />
              <span>Apply to F&amp;F</span>
            </Button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div>
              <Label htmlFor="var-annual">Target Bonus (₹)</Label>
              <Input
                id="var-annual"
                type="number"
                min="0"
                value={varAnnualTarget}
                onChange={(e) => setVarAnnualTarget(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="var-elig">Eligible Months</Label>
              <Input
                id="var-elig"
                type="number"
                min="0"
                step="0.5"
                value={varEligibleMonths}
                onChange={(e) => setVarEligibleMonths(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="var-cycle">Cycle Months</Label>
              <Input
                id="var-cycle"
                type="number"
                min="1"
                value={varCycleMonths}
                onChange={(e) => setVarCycleMonths(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="var-perf">Payout Factor %</Label>
              <Input
                id="var-perf"
                type="number"
                min="0"
                max="300"
                value={varPerfPct}
                onChange={(e) => setVarPerfPct(e.target.value)}
              />
            </div>
          </div>

          <div className="rounded-md border border-border bg-muted/30 p-3 flex items-center justify-between">
            <span className="text-xs text-muted-foreground tabular-nums">
              Pro-rata fraction: {(proRataVarResult.proRataFraction * 100).toFixed(1)}%
            </span>
            <span className="text-lg font-bold text-foreground tabular-nums">
              {formatINR(proRataVarResult.amount)}
            </span>
          </div>
        </Card>

        {/* 5. Notice Shortfall Recovery */}
        <Card className="p-4 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Notice Shortfall Recovery</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Verify whether recovery is on Basic or Gross in your appointment letter (deduction).
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={applyingKey === 'notice_pay_recovery'}
              onClick={() =>
                void applyToFnf({
                  component_type: 'notice_pay_recovery',
                  label: 'Notice Period Pay / Shortfall Recovery',
                  direction: 'deduction',
                  expected_amount: noticeResult.recoveryAmount,
                  notes: `${noticeShortfallDays} shortfall days × ${formatINR(noticeResult.perDayRate)}/day (divisor ${noticeResult.divisorUsed})`,
                })
              }
            >
              <Send className="h-3.5 w-3.5" />
              <span>Apply as Deduction</span>
            </Button>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <Label htmlFor="ns-base">Monthly Base (₹)</Label>
              <Input
                id="ns-base"
                type="number"
                min="0"
                value={noticeBase}
                onChange={(e) => setNoticeBase(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="ns-days">Shortfall Days</Label>
              <Input
                id="ns-days"
                type="number"
                min="0"
                value={noticeShortfallDays}
                onChange={(e) => setNoticeShortfallDays(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="ns-div">Divisor</Label>
              <Select
                id="ns-div"
                value={noticeDivisor}
                onChange={(e) => setNoticeDivisor(e.target.value)}
              >
                <option value="30">30 days</option>
                <option value="26">26 days</option>
              </Select>
            </div>
          </div>

          <div className="rounded-md border border-border bg-muted/30 p-3 flex items-center justify-between">
            <span className="text-xs text-muted-foreground tabular-nums">
              Per day: {formatINR(noticeResult.perDayRate)} · Deducted from F&amp;F
            </span>
            <span className="text-lg font-bold text-red-700 dark:text-red-400 tabular-nums">
              -{formatINR(noticeResult.recoveryAmount)}
            </span>
          </div>
        </Card>

        {/* 6. Relocation / Joining Bonus Clawback */}
        <Card className="p-4 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Relocation / Joining Bonus Clawback</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Confirm pro-rata vs full-cliff wording and whether GST/tax gross-up is recoverable.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={applyingKey === 'relocation_clawback'}
              onClick={() =>
                void applyToFnf({
                  component_type: 'relocation_clawback',
                  label: 'Relocation / Joining Bonus Clawback',
                  direction: 'deduction',
                  expected_amount: clawbackResult.clawbackAmount,
                  notes: `${clawbackResult.mode === 'full_cliff' ? 'Full cliff' : 'Pro-rata'}: ${clawbackServed}/${clawbackRequired} months served (${clawbackResult.unservedMonths} unserved)`,
                })
              }
            >
              <Send className="h-3.5 w-3.5" />
              <span>Apply as Deduction</span>
            </Button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div>
              <Label htmlFor="cb-total">Amount Paid (₹)</Label>
              <Input
                id="cb-total"
                type="number"
                min="0"
                value={clawbackTotal}
                onChange={(e) => setClawbackTotal(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="cb-served">Months Served</Label>
              <Input
                id="cb-served"
                type="number"
                min="0"
                step="0.5"
                value={clawbackServed}
                onChange={(e) => setClawbackServed(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="cb-req">Required Months</Label>
              <Input
                id="cb-req"
                type="number"
                min="1"
                value={clawbackRequired}
                onChange={(e) => setClawbackRequired(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="cb-mode">Clawback Clause</Label>
              <Select
                id="cb-mode"
                value={clawbackMode}
                onChange={(e) => setClawbackMode(e.target.value as 'pro_rata' | 'full_cliff')}
              >
                <option value="pro_rata">Pro-Rata</option>
                <option value="full_cliff">Full Cliff (100%)</option>
              </Select>
            </div>
          </div>

          <div className="rounded-md border border-border bg-muted/30 p-3 flex items-center justify-between">
            <span className="text-xs text-muted-foreground tabular-nums">
              {clawbackResult.clawbackApplies
                ? `${clawbackResult.unservedMonths} unserved month(s)`
                : 'No clawback — service commitment met'}
            </span>
            <span className="text-lg font-bold text-red-700 dark:text-red-400 tabular-nums">
              {clawbackResult.clawbackApplies ? `-${formatINR(clawbackResult.clawbackAmount)}` : formatINR(0)}
            </span>
          </div>
        </Card>
      </div>

      {/* F&F Statement Reconciliation */}
      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              F&amp;F Statement Reconciliation
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Enter each line from your employer&apos;s itemized F&amp;F sheet to compare against your calculated expected figures and flag unexplained deductions.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs tabular-nums">
            {reconciliation.discrepancyCount > 0 ? (
              <StatusText tone="danger">
                {reconciliation.discrepancyCount} discrepancy(ies)
                {reconciliation.unexplainedDeductionCount > 0
                  ? ` · ${reconciliation.unexplainedDeductionCount} unexplained deduction`
                  : ''}
              </StatusText>
            ) : (
              <StatusText tone="ok">No flagged discrepancies</StatusText>
            )}
          </div>
        </div>

        {/* Reconciliation Summary KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-border border-b border-border bg-muted/20">
          <div className="p-3.5">
            <div className="text-xs text-muted-foreground">Your Expected Net</div>
            <div className="text-base font-bold text-foreground tabular-nums mt-0.5">
              {formatINR(reconciliation.expectedNet)}
            </div>
            <div className="text-[11px] text-muted-foreground tabular-nums">
              +{formatINR(reconciliation.expectedCredits)} credits / -{formatINR(reconciliation.expectedDeductions)} deductions
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-xs text-muted-foreground">Employer Statement Net</div>
            <div className="text-base font-bold text-foreground tabular-nums mt-0.5">
              {formatINR(reconciliation.statementNet)}
            </div>
            <div className="text-[11px] text-muted-foreground tabular-nums">
              Variance vs expected:{' '}
              <span
                className={
                  reconciliation.netStatementVariance < -1
                    ? 'text-red-600 dark:text-red-400 font-semibold'
                    : 'text-foreground'
                }
              >
                {reconciliation.netStatementVariance >= 0 ? '+' : ''}
                {formatINR(reconciliation.netStatementVariance)}
              </span>
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-xs text-muted-foreground">Actual Received Net</div>
            <div className="text-base font-bold text-foreground tabular-nums mt-0.5">
              {formatINR(reconciliation.actualNet)}
            </div>
            <div className="text-[11px] text-muted-foreground tabular-nums">
              Variance vs expected:{' '}
              <span
                className={
                  reconciliation.netActualVariance < -1
                    ? 'text-red-600 dark:text-red-400 font-semibold'
                    : 'text-foreground'
                }
              >
                {reconciliation.netActualVariance >= 0 ? '+' : ''}
                {formatINR(reconciliation.netActualVariance)}
              </span>
            </div>
          </div>
        </div>

        {fnfItems.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-foreground">
            No F&amp;F components yet. Use &ldquo;Apply to F&amp;F&rdquo; above or seed standard components on the F&amp;F &amp; Two Clocks tab.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">Component</th>
                  <th className="px-3 py-2.5 font-medium text-right">Expected</th>
                  <th className="px-3 py-2.5 font-medium text-right">Employer Statement (₹)</th>
                  <th className="px-3 py-2.5 font-medium text-right">Diff</th>
                  <th className="px-3 py-2.5 font-medium text-right">Actual</th>
                  <th className="px-4 py-2.5 font-medium">Audit Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {reconciliation.lines.map((line) => {
                  const item = fnfItems.find((i) => i.id === line.id);
                  if (!item) return null;
                  const draftVal =
                    stmtDrafts[item.id] !== undefined
                      ? stmtDrafts[item.id]
                      : item.statement_amount === null
                        ? ''
                        : String(item.statement_amount);

                  return (
                    <tr
                      key={line.id}
                      className={
                        line.isUnexplainedDeduction
                          ? 'bg-red-500/5'
                          : line.hasDiscrepancy
                            ? 'bg-amber-500/5'
                            : ''
                      }
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-foreground">{line.label}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {line.direction === 'deduction' ? 'Deduction' : 'Credit'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-foreground">
                        {formatINR(line.expectedSigned)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Input
                            type="number"
                            min="0"
                            value={draftVal}
                            onChange={(e) =>
                              setStmtDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                            }
                            placeholder="Enter ₹"
                            className="h-8 w-28 text-right font-mono tabular-nums text-xs"
                            aria-label={`Employer statement amount for ${line.label}`}
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={savingStmtId === item.id}
                            onClick={() => void saveStatementLine(item)}
                            className="h-8 px-2"
                          >
                            Save
                          </Button>
                        </div>
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                          line.statementDiff !== null && Math.abs(line.statementDiff) > 1
                            ? 'text-red-600 dark:text-red-400 font-semibold'
                            : 'text-muted-foreground'
                        }`}
                      >
                        {line.statementDiff === null
                          ? '—'
                          : `${line.statementDiff >= 0 ? '+' : ''}${formatINR(line.statementDiff)}`}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-foreground">
                        {formatINR(line.actualSigned)}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-start gap-1.5">
                          {line.hasDiscrepancy ? (
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                          )}
                          <span className="text-muted-foreground">{line.reason}</span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
};
