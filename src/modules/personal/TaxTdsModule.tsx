import React, { useMemo } from 'react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Card, Input, Label } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { calculateIndiaTax, type TaxInput } from '../../lib/engines/taxEngine';
import { formatINR } from '../../lib/utils';

const DEFAULT_TAX: TaxInput = {
  basicSalary: 1_200_000,
  hraReceived: 480_000,
  specialAllowance: 620_000,
  bonusAndOther: 200_000,
  rentPaidAnnual: 360_000,
  isMetroCity: true,
  employerNps80CCD2: 120_000,
  section80C: 150_000,
  section80D: 50_000,
  section80CCD1B: 50_000,
  homeLoanInterest24b: 0,
  otherDeductions: 0,
  tdsAlreadyPaid: 120_000,
  monthsRemaining: 6,
};

export const TaxTdsModule: React.FC = () => {
  const { data, setData, replace } = useModuleState<TaxInput>('tax-tds', DEFAULT_TAX);
  const result = useMemo(() => calculateIndiaTax(data), [data]);

  const setNum = (field: keyof TaxInput) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Math.max(0, Number(e.target.value) || 0);
    setData((prev) => ({ ...prev, [field]: val }));
  };

  return (
    <ModuleShell
      moduleId="tax-tds"
      exportData={data}
      onImportData={(incoming) => {
        if (incoming && typeof incoming === 'object') {
          void replace({ ...DEFAULT_TAX, ...(incoming as Partial<TaxInput>) });
        }
      }}
    >
      {/* Recommendation banner */}
      <Card className="p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="text-xs text-muted-foreground">Recommended for FY 2025-26 / 2026-27 (India)</div>
          <h2 className="mt-1 text-xl font-bold text-foreground">
            {result.recommended === 'new' ? 'New Tax Regime' : 'Old Tax Regime'} saves{' '}
            <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              {formatINR(result.annualSavings)}
            </span>{' '}
            / year
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Gross salary {formatINR(result.newRegime.grossSalary)} · Remaining monthly TDS estimate:{' '}
            <strong className="font-mono tabular-nums text-foreground">
              {formatINR(
                result.recommended === 'new'
                  ? result.newRegime.monthlyTds
                  : result.oldRegime.monthlyTds,
              )}
              /mo
            </strong>
          </p>
        </div>
        <div className="grid grid-cols-2 gap-4 shrink-0">
          <div>
            <div className="text-xs text-muted-foreground">New Regime Tax</div>
            <div className="text-lg font-bold font-mono tabular-nums text-foreground">
              {formatINR(result.newRegime.totalTax)}
            </div>
            <div className="text-xs text-muted-foreground font-mono tabular-nums">
              {result.newRegime.effectiveRate.toFixed(1)}% eff.
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Old Regime Tax</div>
            <div className="text-lg font-bold font-mono tabular-nums text-foreground">
              {formatINR(result.oldRegime.totalTax)}
            </div>
            <div className="text-xs text-muted-foreground font-mono tabular-nums">
              {result.oldRegime.effectiveRate.toFixed(1)}% eff.
            </div>
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Inputs */}
        <div className="lg:col-span-7 space-y-6">
          <Card className="p-5 space-y-4">
            <h3 className="text-sm font-semibold text-foreground">Annual Salary Components (INR)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="tax-basic">Basic Salary</Label>
                <Input id="tax-basic" type="number" value={data.basicSalary} onChange={setNum('basicSalary')} />
              </div>
              <div>
                <Label htmlFor="tax-hra">HRA Received</Label>
                <Input id="tax-hra" type="number" value={data.hraReceived} onChange={setNum('hraReceived')} />
              </div>
              <div>
                <Label htmlFor="tax-special">Special &amp; Other Allowances</Label>
                <Input
                  id="tax-special"
                  type="number"
                  value={data.specialAllowance}
                  onChange={setNum('specialAllowance')}
                />
              </div>
              <div>
                <Label htmlFor="tax-bonus">Annual Bonus / Variable Pay</Label>
                <Input id="tax-bonus" type="number" value={data.bonusAndOther} onChange={setNum('bonusAndOther')} />
              </div>
            </div>
          </Card>

          <Card className="p-5 space-y-4">
            <h3 className="text-sm font-semibold text-foreground">Deductions &amp; Exemptions (INR)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="tax-rent">Annual Rent Paid (for HRA)</Label>
                <Input id="tax-rent" type="number" value={data.rentPaidAnnual} onChange={setNum('rentPaidAnnual')} />
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-sm text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={data.isMetroCity}
                    onChange={(e) => setData((p) => ({ ...p, isMetroCity: e.target.checked }))}
                    className="h-4 w-4 rounded border-input accent-primary"
                  />
                  Metro City (Delhi, Mumbai, Kolkata, Chennai)
                </label>
              </div>
              <div>
                <Label htmlFor="tax-80c">Section 80C (EPF/PPF/ELSS, max ₹1.5L)</Label>
                <Input id="tax-80c" type="number" value={data.section80C} onChange={setNum('section80C')} />
              </div>
              <div>
                <Label htmlFor="tax-80d">Section 80D Health Insurance</Label>
                <Input id="tax-80d" type="number" value={data.section80D} onChange={setNum('section80D')} />
              </div>
              <div>
                <Label htmlFor="tax-nps1b">80CCD(1B) Self NPS (max ₹50k)</Label>
                <Input id="tax-nps1b" type="number" value={data.section80CCD1B} onChange={setNum('section80CCD1B')} />
              </div>
              <div>
                <Label htmlFor="tax-nps2">80CCD(2) Employer NPS (Both Regimes)</Label>
                <Input
                  id="tax-nps2"
                  type="number"
                  value={data.employerNps80CCD2}
                  onChange={setNum('employerNps80CCD2')}
                />
              </div>
              <div>
                <Label htmlFor="tax-24b">Section 24(b) Home Loan Interest (max ₹2L)</Label>
                <Input
                  id="tax-24b"
                  type="number"
                  value={data.homeLoanInterest24b}
                  onChange={setNum('homeLoanInterest24b')}
                />
              </div>
              <div>
                <Label htmlFor="tax-other">Other Deductions (80E / 80G / 80TTA)</Label>
                <Input
                  id="tax-other"
                  type="number"
                  value={data.otherDeductions}
                  onChange={setNum('otherDeductions')}
                />
              </div>
            </div>
          </Card>

          <Card className="p-5 space-y-4">
            <h3 className="text-sm font-semibold text-foreground">TDS Projection</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="tax-paid">TDS Already Deducted YTD</Label>
                <Input id="tax-paid" type="number" value={data.tdsAlreadyPaid} onChange={setNum('tdsAlreadyPaid')} />
              </div>
              <div>
                <Label htmlFor="tax-months">Remaining Salary Months in FY (1–12)</Label>
                <Input
                  id="tax-months"
                  type="number"
                  min={1}
                  max={12}
                  value={data.monthsRemaining}
                  onChange={setNum('monthsRemaining')}
                />
              </div>
            </div>
          </Card>
        </div>

        {/* Comparison Table */}
        <div className="lg:col-span-5">
          <Card className="overflow-hidden">
            <div className="border-b border-border px-5 py-3.5">
              <h3 className="text-sm font-semibold text-foreground">Side-by-Side Regime Breakdown</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                    <th className="px-4 py-2.5 text-left font-medium">Component</th>
                    <th className="px-4 py-2.5 text-right font-medium">New Regime</th>
                    <th className="px-4 py-2.5 text-right font-medium">Old Regime</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border font-mono text-xs tabular-nums">
                  <tr>
                    <td className="px-4 py-2.5 font-sans text-muted-foreground">Gross Salary</td>
                    <td className="px-4 py-2.5 text-right">{formatINR(result.newRegime.grossSalary)}</td>
                    <td className="px-4 py-2.5 text-right">{formatINR(result.oldRegime.grossSalary)}</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-sans text-muted-foreground">Standard Deduction</td>
                    <td className="px-4 py-2.5 text-right">-{formatINR(result.newRegime.standardDeduction)}</td>
                    <td className="px-4 py-2.5 text-right">-{formatINR(result.oldRegime.standardDeduction)}</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-sans text-muted-foreground">HRA Exemption</td>
                    <td className="px-4 py-2.5 text-right">₹0</td>
                    <td className="px-4 py-2.5 text-right">-{formatINR(result.oldRegime.hraExemption)}</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-sans text-muted-foreground">Chapter VI-A / 24(b)</td>
                    <td className="px-4 py-2.5 text-right">-{formatINR(result.newRegime.chapterVIADeductions)}</td>
                    <td className="px-4 py-2.5 text-right">-{formatINR(result.oldRegime.chapterVIADeductions)}</td>
                  </tr>
                  <tr className="bg-muted/30 font-semibold">
                    <td className="px-4 py-2.5 font-sans text-foreground">Net Taxable Income</td>
                    <td className="px-4 py-2.5 text-right">{formatINR(result.newRegime.taxableIncome)}</td>
                    <td className="px-4 py-2.5 text-right">{formatINR(result.oldRegime.taxableIncome)}</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-sans text-muted-foreground">Slab Tax</td>
                    <td className="px-4 py-2.5 text-right">{formatINR(result.newRegime.slabTax)}</td>
                    <td className="px-4 py-2.5 text-right">{formatINR(result.oldRegime.slabTax)}</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-sans text-muted-foreground">Section 87A Rebate</td>
                    <td className="px-4 py-2.5 text-right text-emerald-700 dark:text-emerald-400">
                      -{formatINR(result.newRegime.rebate87A)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-emerald-700 dark:text-emerald-400">
                      -{formatINR(result.oldRegime.rebate87A)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-sans text-muted-foreground">Surcharge</td>
                    <td className="px-4 py-2.5 text-right">{formatINR(result.newRegime.surcharge)}</td>
                    <td className="px-4 py-2.5 text-right">{formatINR(result.oldRegime.surcharge)}</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-sans text-muted-foreground">4% Health &amp; Ed. Cess</td>
                    <td className="px-4 py-2.5 text-right">{formatINR(result.newRegime.healthEducationCess)}</td>
                    <td className="px-4 py-2.5 text-right">{formatINR(result.oldRegime.healthEducationCess)}</td>
                  </tr>
                  <tr className="bg-primary/5 font-bold text-foreground text-sm">
                    <td className="px-4 py-3 font-sans">Total Annual Tax</td>
                    <td className="px-4 py-3 text-right">{formatINR(result.newRegime.totalTax)}</td>
                    <td className="px-4 py-3 text-right">{formatINR(result.oldRegime.totalTax)}</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-2.5 font-sans text-muted-foreground">Est. Monthly TDS</td>
                    <td className="px-4 py-2.5 text-right">{formatINR(result.newRegime.monthlyTds)}</td>
                    <td className="px-4 py-2.5 text-right">{formatINR(result.oldRegime.monthlyTds)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      </div>
    </ModuleShell>
  );
};
