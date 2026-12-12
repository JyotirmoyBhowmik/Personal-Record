import React, { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calculator,
  Download,
  Home,
  Info,
  Scale,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Input,
  Label,
  SegmentedTabs,
  Select,
  StatusText,
} from '../../../components/ui/primitives';
import { INDIAN_STATES_AND_UTS } from '../../../lib/relocation-engine';
import {
  COL_CATEGORY_LABELS,
  type ColBreakEvenResult,
  type ColMonthlySide,
  type CompSide,
  type HraDetails,
  type LandlordRelationship,
  type OfferComparisonResult,
} from '../../../lib/relocation-role-pay-engine';
import { formatINR } from '../../../lib/utils';
import { LANDLORD_RELATIONSHIP_LABELS, type RolePayBundleResponse } from './rolePayTypes';

interface RolePayOfferColPanelProps {
  mode: 'offer_tax' | 'col';
  fy: string;
  currentComp: CompSide;
  newComp: CompSide;
  hraDetails: HraDetails;
  colCurrent: ColMonthlySide;
  colNew: ColMonthlySide;
  comparison: OfferComparisonResult;
  colSummary: ColBreakEvenResult;
  payslipCount: number;
  importingPayslips: boolean;
  referenceData: RolePayBundleResponse['referenceData'];
  onChangeCurrentComp: (next: CompSide) => void;
  onChangeNewComp: (next: CompSide) => void;
  onChangeHraDetails: (next: HraDetails) => void;
  onChangeColCurrent: (next: ColMonthlySide) => void;
  onChangeColNew: (next: ColMonthlySide) => void;
  onImportPayslips: () => void;
}

type CompFieldKey =
  | 'basic'
  | 'da'
  | 'hra'
  | 'special_allowance'
  | 'lta'
  | 'bonus_variable'
  | 'employer_pf'
  | 'gratuity'
  | 'insurance'
  | 'nps'
  | 'relocation_allowance'
  | 'joining_bonus'
  | 'shift_city_allowance'
  | 'share_plans'
  | 'other';

const COMP_ROWS: Array<{
  key: CompFieldKey;
  label: string;
  group: 'Fixed Cash' | 'Variable & One-Time' | 'Retirals & Benefits';
  hint?: string;
}> = [
  { key: 'basic', label: 'Basic Salary', group: 'Fixed Cash' },
  { key: 'da', label: 'Dearness Allowance (DA)', group: 'Fixed Cash', hint: 'Included in HRA base' },
  { key: 'hra', label: 'House Rent Allowance (HRA)', group: 'Fixed Cash' },
  { key: 'special_allowance', label: 'Special Allowance', group: 'Fixed Cash' },
  { key: 'lta', label: 'Leave Travel Allowance (LTA)', group: 'Fixed Cash' },
  { key: 'shift_city_allowance', label: 'Shift / City Compensatory Allowance', group: 'Fixed Cash' },
  { key: 'other', label: 'Other Fixed Allowances', group: 'Fixed Cash' },
  { key: 'bonus_variable', label: 'Bonus / Variable Pay', group: 'Variable & One-Time' },
  {
    key: 'relocation_allowance',
    label: 'Relocation Allowance / Lump Sum',
    group: 'Variable & One-Time',
    hint: 'Taxability not auto-calculated — ask payroll',
  },
  { key: 'joining_bonus', label: 'Joining Bonus (One-Time)', group: 'Variable & One-Time' },
  { key: 'share_plans', label: 'Share Plans / ESOP / RSU (Annualized)', group: 'Variable & One-Time' },
  { key: 'employer_pf', label: 'Employer PF Contribution', group: 'Retirals & Benefits' },
  { key: 'gratuity', label: 'Gratuity Accrual', group: 'Retirals & Benefits' },
  { key: 'insurance', label: 'Employer Medical / Term Insurance', group: 'Retirals & Benefits' },
  { key: 'nps', label: 'Employer NPS — Sec 80CCD(2)', group: 'Retirals & Benefits', hint: 'Deductible under New & Old regimes' },
];

function formatDeltaINR(val: number, suffix = ''): string {
  const sign = val > 0 ? '+' : val < 0 ? '−' : '';
  return `${sign}${formatINR(Math.abs(val))}${suffix}`;
}

export const RolePayOfferColPanel: React.FC<RolePayOfferColPanelProps> = ({
  mode,
  fy,
  currentComp,
  newComp,
  hraDetails,
  colCurrent,
  colNew,
  comparison,
  colSummary,
  payslipCount,
  importingPayslips,
  referenceData,
  onChangeCurrentComp,
  onChangeNewComp,
  onChangeHraDetails,
  onChangeColCurrent,
  onChangeColNew,
  onImportPayslips,
}) => {
  const [periodView, setPeriodView] = useState<'monthly' | 'annual'>('annual');
  const divisor = periodView === 'monthly' ? 12 : 1;

  const toDisplay = (annualVal: number) =>
    periodView === 'monthly' ? Math.round(annualVal / 12) : Math.round(annualVal);

  const fromDisplay = (raw: string) => {
    const num = Math.max(0, Number(raw) || 0);
    return periodView === 'monthly' ? Math.round(num * 12) : Math.round(num);
  };

  if (mode === 'col') {
    const colKeys = Object.keys(COL_CATEGORY_LABELS) as Array<keyof ColMonthlySide>;
    return (
      <div className="space-y-5">
        {/* Verdict & Break-Even Summary */}
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <Scale className="h-4 w-4 text-primary" />
                <span>Real Take-Home Change &amp; Lump-Sum Break-Even</span>
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Compares recommended monthly in-hand (from Offer &amp; Tax) minus monthly living costs entered below.
              </p>
            </div>
            <StatusText tone={colSummary.monthlyRealTakeHomeDelta >= 0 ? 'ok' : 'warn'}>
              {formatDeltaINR(colSummary.monthlyRealTakeHomeDelta, '/mo real surplus')}
            </StatusText>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-lg border border-border bg-background p-3">
              <div className="text-xs text-muted-foreground">Current Real Take-Home</div>
              <div className="text-lg font-bold text-foreground tabular-nums mt-0.5">
                {formatINR(colSummary.currentRealTakeHomeMonthly)}
                <span className="text-xs font-normal text-muted-foreground">/mo</span>
              </div>
              <div className="text-xs text-muted-foreground tabular-nums mt-0.5">
                In-hand {formatINR(colSummary.currentMonthlyInHand)} − Cost{' '}
                {formatINR(colSummary.currentMonthlyLivingCost)}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-background p-3">
              <div className="text-xs text-muted-foreground">New Real Take-Home</div>
              <div className="text-lg font-bold text-foreground tabular-nums mt-0.5">
                {formatINR(colSummary.newRealTakeHomeMonthly)}
                <span className="text-xs font-normal text-muted-foreground">/mo</span>
              </div>
              <div className="text-xs text-muted-foreground tabular-nums mt-0.5">
                In-hand {formatINR(colSummary.newMonthlyInHand)} − Cost{' '}
                {formatINR(colSummary.newMonthlyLivingCost)}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-background p-3">
              <div className="text-xs text-muted-foreground">Monthly Living Cost Delta</div>
              <div
                className={`text-lg font-bold tabular-nums mt-0.5 ${
                  colSummary.monthlyLivingCostDelta > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {formatDeltaINR(colSummary.monthlyLivingCostDelta, '/mo')}
              </div>
              <div className="text-xs text-muted-foreground tabular-nums mt-0.5">
                {formatDeltaINR(colSummary.annualLivingCostDelta, '/yr')}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-background p-3">
              <div className="text-xs text-muted-foreground">Lump-Sum / Move Break-Even</div>
              <div className="text-lg font-bold text-foreground tabular-nums mt-0.5">
                {colSummary.outOfPocketBreakEvenMonths !== null
                  ? colSummary.outOfPocketBreakEvenMonths === 0
                    ? 'Covered'
                    : `${colSummary.outOfPocketBreakEvenMonths} mo`
                  : colSummary.lumpSumRunwayMonths !== null
                    ? `${colSummary.lumpSumRunwayMonths} mo runway`
                    : '—'}
              </div>
              <div className="text-xs text-muted-foreground tabular-nums mt-0.5">
                Lump sum {formatINR(colSummary.relocationLumpSumInr)} vs Move{' '}
                {formatINR(colSummary.estimatedMoveCostInr)}
              </div>
            </div>
          </div>

          <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-foreground flex items-start gap-2">
            {colSummary.monthlyRealTakeHomeDelta >= 0 ? (
              <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <TrendingDown className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            )}
            <span>{colSummary.verdictSummary}</span>
          </div>
        </Card>

        {/* Monthly Cost-of-Living Table */}
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Monthly Cost-of-Living Comparator</h3>
              <p className="text-xs text-muted-foreground">
                Enter your expected monthly household costs for old and new city (INR / month).
              </p>
            </div>
            <div className="text-xs text-muted-foreground tabular-nums">
              Old: <strong className="text-foreground">{formatINR(colSummary.currentMonthlyLivingCost)}</strong> · New:{' '}
              <strong className="text-foreground">{formatINR(colSummary.newMonthlyLivingCost)}</strong>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Category</th>
                  <th className="py-2 px-2 font-medium w-40">
                    Old City ({currentComp.city || 'Origin'})
                  </th>
                  <th className="py-2 px-2 font-medium w-40">
                    New City ({newComp.city || 'Destination'})
                  </th>
                  <th className="py-2 pl-2 font-medium text-right w-32">Monthly Delta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {colKeys.map((key) => {
                  const curVal = colCurrent[key];
                  const newVal = colNew[key];
                  const delta = newVal - curVal;
                  return (
                    <tr key={key}>
                      <td className="py-2 pr-3 font-medium text-foreground">{COL_CATEGORY_LABELS[key]}</td>
                      <td className="py-1.5 px-2">
                        <Input
                          type="number"
                          min={0}
                          value={curVal || ''}
                          placeholder="0"
                          onChange={(e) =>
                            onChangeColCurrent({
                              ...colCurrent,
                              [key]: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="h-8 text-xs tabular-nums"
                          aria-label={`Old city ${COL_CATEGORY_LABELS[key]}`}
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <Input
                          type="number"
                          min={0}
                          value={newVal || ''}
                          placeholder="0"
                          onChange={(e) =>
                            onChangeColNew({
                              ...colNew,
                              [key]: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="h-8 text-xs tabular-nums"
                          aria-label={`New city ${COL_CATEGORY_LABELS[key]}`}
                        />
                      </td>
                      <td
                        className={`py-2 pl-2 text-right font-mono tabular-nums ${
                          delta > 0
                            ? 'text-amber-600 dark:text-amber-400'
                            : delta < 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-muted-foreground'
                        }`}
                      >
                        {formatDeltaINR(delta)}
                      </td>
                    </tr>
                  );
                })}
                <tr className="bg-muted/30 font-semibold">
                  <td className="py-2.5 pr-3 text-foreground">Total Monthly Living Costs</td>
                  <td className="py-2.5 px-2 tabular-nums text-foreground">
                    {formatINR(colSummary.currentMonthlyLivingCost)}
                  </td>
                  <td className="py-2.5 px-2 tabular-nums text-foreground">
                    {formatINR(colSummary.newMonthlyLivingCost)}
                  </td>
                  <td className="py-2.5 pl-2 text-right font-mono tabular-nums text-foreground">
                    {formatDeltaINR(colSummary.monthlyLivingCostDelta)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // SUB-TAB 1: OFFER & TRANSFER COMPARISON + TAX & TDS + HRA + STATE PT
  // ---------------------------------------------------------------------------
  const tf = referenceData.taxFramework;
  const hraRef = referenceData.hraCityClassification;

  return (
    <div className="space-y-5">
      {/* Tax & TDS Framework Provenance Banner */}
      <Card className="p-3.5 bg-muted/30 border-border">
        <div className="flex flex-wrap items-start justify-between gap-2 text-xs">
          <div className="flex items-start gap-2 min-w-0">
            <Info className="h-4 w-4 text-primary shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-medium text-foreground">
                Powered by Tax &amp; TDS Engine · {tf.taxYearLabel} ({tf.actFramework}) · Default Regime:{' '}
                <span className="uppercase">{tf.defaultRegime}</span>
              </div>
              <div className="text-muted-foreground">
                Source: {tf.source} · Last verified: <span className="font-mono">{tf.lastVerified}</span> · FY{' '}
                <span className="font-mono">{fy}</span>
              </div>
            </div>
          </div>
          <Badge tone="warn">Verify</Badge>
        </div>
      </Card>

      {/* Offer & Transfer Comparison Table */}
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Calculator className="h-4 w-4 text-primary" />
              <span>Offer &amp; Transfer Comparison (Current vs New)</span>
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Toggle monthly or annual entry; values are stored canonically in annual INR and evaluated via Tax &amp; TDS.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={importingPayslips}
              onClick={onImportPayslips}
              title={
                payslipCount > 0
                  ? `Import latest figures from ${payslipCount} payslip record(s)`
                  : 'Add a payslip in Income & Payslips first'
              }
            >
              <Download className="h-3.5 w-3.5" />
              <span>
                {importingPayslips
                  ? 'Importing…'
                  : `Import from Payslips${payslipCount > 0 ? ` (${payslipCount})` : ''}`}
              </span>
            </Button>
            <SegmentedTabs<'monthly' | 'annual'>
              value={periodView}
              onChange={setPeriodView}
              options={[
                { value: 'monthly', label: 'Monthly' },
                { value: 'annual', label: 'Annual' },
              ]}
            />
          </div>
        </div>

        {/* City & State Selectors (Drive HRA 8-City Rate & State PT) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-lg border border-border bg-muted/20 p-3">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-foreground">Current Work Location</div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Current City</Label>
                <Input
                  value={currentComp.city}
                  onChange={(e) => {
                    const city = e.target.value;
                    onChangeCurrentComp({ ...currentComp, city });
                    onChangeHraDetails({
                      ...hraDetails,
                      current: { ...hraDetails.current, city },
                    });
                  }}
                  placeholder="e.g. Pune"
                  className="h-8 text-xs mt-1"
                />
              </div>
              <div>
                <Label className="text-xs">Current State</Label>
                <Select
                  value={currentComp.state}
                  onChange={(e) => onChangeCurrentComp({ ...currentComp, state: e.target.value })}
                  className="h-8 text-xs mt-1"
                >
                  <option value="">Select state…</option>
                  {INDIAN_STATES_AND_UTS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-foreground">New Work Location</div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">New City</Label>
                <Input
                  value={newComp.city}
                  onChange={(e) => {
                    const city = e.target.value;
                    onChangeNewComp({ ...newComp, city });
                    onChangeHraDetails({
                      ...hraDetails,
                      new_city: { ...hraDetails.new_city, city },
                    });
                  }}
                  placeholder="e.g. Bengaluru"
                  className="h-8 text-xs mt-1"
                />
              </div>
              <div>
                <Label className="text-xs">New State</Label>
                <Select
                  value={newComp.state}
                  onChange={(e) => onChangeNewComp({ ...newComp, state: e.target.value })}
                  className="h-8 text-xs mt-1"
                >
                  <option value="">Select state…</option>
                  {INDIAN_STATES_AND_UTS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          </div>
        </div>

        {/* 15-Component Matrix */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="py-2 pr-3 font-medium">
                  Component ({periodView === 'monthly' ? '₹ / month' : '₹ / year'})
                </th>
                <th className="py-2 px-2 font-medium w-40">Current</th>
                <th className="py-2 px-2 font-medium w-40">New Offer / Transfer</th>
                <th className="py-2 pl-2 font-medium text-right w-32">Delta</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {COMP_ROWS.map((row) => {
                const curAnnual = currentComp[row.key];
                const newAnnual = newComp[row.key];
                const deltaDisplay = Math.round((newAnnual - curAnnual) / divisor);
                return (
                  <tr key={row.key}>
                    <td className="py-2 pr-3">
                      <div className="font-medium text-foreground">{row.label}</div>
                      {row.hint && <div className="text-[11px] text-muted-foreground">{row.hint}</div>}
                    </td>
                    <td className="py-1.5 px-2">
                      <Input
                        type="number"
                        min={0}
                        value={toDisplay(curAnnual) || ''}
                        placeholder="0"
                        onChange={(e) =>
                          onChangeCurrentComp({ ...currentComp, [row.key]: fromDisplay(e.target.value) })
                        }
                        className="h-8 text-xs tabular-nums"
                        aria-label={`Current ${row.label}`}
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <Input
                        type="number"
                        min={0}
                        value={toDisplay(newAnnual) || ''}
                        placeholder="0"
                        onChange={(e) =>
                          onChangeNewComp({ ...newComp, [row.key]: fromDisplay(e.target.value) })
                        }
                        className="h-8 text-xs tabular-nums"
                        aria-label={`New ${row.label}`}
                      />
                    </td>
                    <td
                      className={`py-2 pl-2 text-right font-mono tabular-nums ${
                        deltaDisplay > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : deltaDisplay < 0
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-muted-foreground'
                      }`}
                    >
                      {formatDeltaINR(deltaDisplay)}
                    </td>
                  </tr>
                );
              })}

              {/* Summary Totals */}
              <tr className="bg-muted/30 font-semibold">
                <td className="py-2.5 pr-3 text-foreground">
                  Total CTC ({periodView === 'monthly' ? 'Monthly Avg' : 'Annual'})
                </td>
                <td className="py-2.5 px-2 tabular-nums text-foreground">
                  {formatINR(
                    periodView === 'monthly'
                      ? comparison.current.monthlyTotalCtc
                      : comparison.current.annualTotalCtc,
                  )}
                </td>
                <td className="py-2.5 px-2 tabular-nums text-foreground">
                  {formatINR(
                    periodView === 'monthly'
                      ? comparison.newOffer.monthlyTotalCtc
                      : comparison.newOffer.annualTotalCtc,
                  )}
                </td>
                <td className="py-2.5 pl-2 text-right font-mono tabular-nums text-foreground">
                  {formatDeltaINR(
                    periodView === 'monthly'
                      ? comparison.deltas.monthlyTotalCtcDelta
                      : comparison.deltas.annualTotalCtcDelta,
                  )}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Joining Bonus Clawback Terms & Deductions for Old Regime */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div>
            <Label className="text-xs">Current Joining / Retention Bonus Clawback Terms</Label>
            <Input
              value={currentComp.joining_bonus_clawback_terms}
              onChange={(e) =>
                onChangeCurrentComp({ ...currentComp, joining_bonus_clawback_terms: e.target.value })
              }
              placeholder="e.g. Nil / completed 12-month lock-in"
              className="h-8 text-xs mt-1"
            />
          </div>
          <div>
            <Label className="text-xs">New Joining Bonus Clawback Terms</Label>
            <Input
              value={newComp.joining_bonus_clawback_terms}
              onChange={(e) =>
                onChangeNewComp({ ...newComp, joining_bonus_clawback_terms: e.target.value })
              }
              placeholder="e.g. 100% recovery if resign within 12 months (gross/net?)"
              className="h-8 text-xs mt-1"
            />
          </div>
        </div>

        <details className="rounded-lg border border-border bg-muted/20 p-3">
          <summary className="text-xs font-medium text-foreground cursor-pointer">
            Employee PF &amp; Old-Regime Chapter VI-A Deductions (Optional, Annual INR)
          </summary>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-3">
            {(['current', 'new'] as const).map((side) => {
              const comp = side === 'current' ? currentComp : newComp;
              const setter = side === 'current' ? onChangeCurrentComp : onChangeNewComp;
              return (
                <div key={side} className="space-y-2">
                  <div className="text-xs font-semibold text-foreground">
                    {side === 'current' ? 'Current Deductions' : 'New Offer Deductions'}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label className="text-[11px]">Employee PF (Annual)</Label>
                      <Input
                        type="number"
                        min={0}
                        value={comp.employee_pf_annual || ''}
                        placeholder="Defaults to Employer PF"
                        onChange={(e) =>
                          setter({ ...comp, employee_pf_annual: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="h-8 text-xs mt-0.5 tabular-nums"
                      />
                    </div>
                    <div>
                      <Label className="text-[11px]">Sec 80C (max ₹1.5L)</Label>
                      <Input
                        type="number"
                        min={0}
                        value={comp.section_80c || ''}
                        onChange={(e) =>
                          setter({ ...comp, section_80c: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="h-8 text-xs mt-0.5 tabular-nums"
                      />
                    </div>
                    <div>
                      <Label className="text-[11px]">Sec 80D Health Ins.</Label>
                      <Input
                        type="number"
                        min={0}
                        value={comp.section_80d || ''}
                        onChange={(e) =>
                          setter({ ...comp, section_80d: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="h-8 text-xs mt-0.5 tabular-nums"
                      />
                    </div>
                    <div>
                      <Label className="text-[11px]">Home Loan Int. 24(b)</Label>
                      <Input
                        type="number"
                        min={0}
                        value={comp.home_loan_24b || ''}
                        onChange={(e) =>
                          setter({ ...comp, home_loan_24b: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="h-8 text-xs mt-0.5 tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </details>
      </Card>

      {/* Old vs New Regime In-Hand Comparison */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              In-Hand Estimate — Old vs New Regime ({tf.taxYearLabel})
            </h3>
            <p className="text-xs text-muted-foreground">
              Deducts Income Tax (with 87A rebate, surcharge &amp; 4% cess), Employee PF, and State PT/LWF.
            </p>
          </div>
          <Badge tone="neutral">
            Recommended: Current {comparison.current.recommendedRegime.toUpperCase()} · New{' '}
            {comparison.newOffer.recommendedRegime.toUpperCase()}
          </Badge>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[
            { label: 'New Regime (Default)', key: 'new' as const },
            { label: 'Old Regime (with HRA + Chapter VI-A)', key: 'old' as const },
          ].map((reg) => {
            const curMonthly =
              reg.key === 'new'
                ? comparison.current.newRegimeInHandMonthly
                : comparison.current.oldRegimeInHandMonthly;
            const newMonthly =
              reg.key === 'new'
                ? comparison.newOffer.newRegimeInHandMonthly
                : comparison.newOffer.oldRegimeInHandMonthly;
            const curTax =
              reg.key === 'new'
                ? comparison.current.newRegimeTaxAnnual
                : comparison.current.oldRegimeTaxAnnual;
            const newTax =
              reg.key === 'new'
                ? comparison.newOffer.newRegimeTaxAnnual
                : comparison.newOffer.oldRegimeTaxAnnual;
            const monthlyDelta = newMonthly - curMonthly;

            return (
              <div key={reg.key} className="rounded-lg border border-border bg-background p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-foreground">{reg.label}</span>
                  <StatusText tone={monthlyDelta >= 0 ? 'ok' : 'warn'}>
                    {formatDeltaINR(monthlyDelta, '/mo')}
                  </StatusText>
                </div>
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <div className="text-[11px] text-muted-foreground">Current Monthly In-Hand</div>
                    <div className="text-base font-bold text-foreground tabular-nums">
                      {formatINR(curMonthly)}
                    </div>
                    <div className="text-[11px] text-muted-foreground tabular-nums">
                      Tax {formatINR(curTax)}/yr
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-muted-foreground">New Monthly In-Hand</div>
                    <div className="text-base font-bold text-foreground tabular-nums">
                      {formatINR(newMonthly)}
                    </div>
                    <div className="text-[11px] text-muted-foreground tabular-nums">
                      Tax {formatINR(newTax)}/yr
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* HRA Before & After Move (8-City 50% Table + Landlord Disclosure) */}
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Home className="h-4 w-4 text-primary" />
              <span>HRA Classification &amp; Exemption (Before vs After Move)</span>
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Eight 50% cities effective {hraRef.effectiveFrom}:{' '}
              {hraRef.metroCities.map((c) => c.canonical).join(', ')} (all other cities 40%). Source:{' '}
              {hraRef.source} · Verified {hraRef.lastVerified}.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <StatusText tone={comparison.deltas.hraExemptionAnnualDelta >= 0 ? 'ok' : 'warn'}>
              {formatDeltaINR(comparison.deltas.hraExemptionAnnualDelta, '/yr HRA exempt')}
            </StatusText>
            <Badge tone="warn">Verify</Badge>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {([
            {
              key: 'current' as const,
              title: 'Before Move (Current City)',
              side: hraDetails.current,
              calc: comparison.current,
            },
            {
              key: 'new_city' as const,
              title: 'After Move (New City)',
              side: hraDetails.new_city,
              calc: comparison.newOffer,
            },
          ] as const).map(({ key, title, side, calc }) => (
            <div key={key} className="rounded-lg border border-border bg-background p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-foreground">{title}</div>
                <Badge tone={calc.hraClassification.isMetro ? 'ok' : 'neutral'}>
                  {calc.hraClassification.ratePct}%{' '}
                  {calc.hraClassification.matchedCity
                    ? `(${calc.hraClassification.matchedCity})`
                    : '(Non-Metro)'}
                </Badge>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <Label className="text-xs">City (for 50% / 40% lookup)</Label>
                  <Input
                    value={side.city}
                    onChange={(e) =>
                      onChangeHraDetails({
                        ...hraDetails,
                        [key]: { ...side, city: e.target.value },
                      })
                    }
                    placeholder="e.g. Hyderabad"
                    className="h-8 text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs">Monthly Rent Paid (₹)</Label>
                  <Input
                    type="number"
                    min={0}
                    value={side.monthly_rent_paid || ''}
                    placeholder="0"
                    onChange={(e) =>
                      onChangeHraDetails({
                        ...hraDetails,
                        [key]: { ...side, monthly_rent_paid: Math.max(0, Number(e.target.value) || 0) },
                      })
                    }
                    className="h-8 text-xs mt-1 tabular-nums"
                  />
                </div>
                <div>
                  <Label className="text-xs">Landlord Name</Label>
                  <Input
                    value={side.landlord_name}
                    onChange={(e) =>
                      onChangeHraDetails({
                        ...hraDetails,
                        [key]: { ...side, landlord_name: e.target.value },
                      })
                    }
                    placeholder="Name on rent agreement"
                    className="h-8 text-xs mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs">
                    Landlord PAN (Last 4 Only){calc.landlordPanRequired ? ' *' : ''}
                  </Label>
                  <Input
                    value={side.landlord_pan_last4}
                    onChange={(e) =>
                      onChangeHraDetails({
                        ...hraDetails,
                        [key]: { ...side, landlord_pan_last4: e.target.value },
                      })
                    }
                    placeholder="XXXX-123F (auto-masked)"
                    className="h-8 text-xs mt-1 font-mono"
                  />
                </div>
                <div className="col-span-2">
                  <Label className="text-xs">
                    Landlord Relationship (Required Disclosure under Income-tax Rules)
                  </Label>
                  <Select
                    value={side.landlord_relationship}
                    onChange={(e) =>
                      onChangeHraDetails({
                        ...hraDetails,
                        [key]: {
                          ...side,
                          landlord_relationship: e.target.value as LandlordRelationship,
                        },
                      })
                    }
                    className="h-8 text-xs mt-1"
                  >
                    {(Object.keys(LANDLORD_RELATIONSHIP_LABELS) as LandlordRelationship[]).map((rel) => (
                      <option key={rel} value={rel}>
                        {LANDLORD_RELATIONSHIP_LABELS[rel]}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              {calc.landlordPanRequired && !side.landlord_pan_last4.trim() && (
                <div className="text-[11px] text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Annual rent exceeds ₹{hraRef.landlordPanThresholdAnnualInr.toLocaleString('en-IN')}:
                    landlord PAN is required for HRA claims (store last 4 digits here; keep full PAN in Vault).
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between border-t border-border pt-2.5 text-xs">
                <span className="text-muted-foreground">Estimated HRA Exemption (Old Regime)</span>
                <span className="font-semibold text-foreground tabular-nums">
                  {formatINR(calc.hraExemptionAnnual)}/yr ({formatINR(calc.hraExemptionMonthly)}/mo)
                </span>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* State Professional Tax & LWF Reference Comparison */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Building2 className="h-4 w-4 text-primary" />
              <span>State Professional Tax &amp; LWF Deductions (Reference Table)</span>
            </h3>
            <p className="text-xs text-muted-foreground">
              Automatically looked up from the selected work state. Verify exact employer payroll deduction slabs.
            </p>
          </div>
          <Badge tone="warn">Verify</Badge>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {[
            { label: 'Current State', data: comparison.current.statePayroll },
            { label: 'New State', data: comparison.newOffer.statePayroll },
          ].map(({ label, data }) => (
            <div key={label} className="rounded-lg border border-border bg-background p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground">
                  {label}: {data.state || 'Not selected'}
                </span>
                <span className="font-mono tabular-nums text-foreground">
                  PT {formatINR(data.ptAnnualMax)}/yr · LWF {formatINR(data.lwfEmployeeAnnual)}/yr
                </span>
              </div>
              <p className="text-muted-foreground">{data.notes}</p>
              <div className="text-[11px] text-muted-foreground">
                Source: {data.source} · Verified {data.lastVerified}
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
};
