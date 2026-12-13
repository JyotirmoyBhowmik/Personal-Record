import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BedDouble,
  CheckCircle2,
  ExternalLink,
  Plus,
  ShieldCheck,
} from 'lucide-react';
import { Button, Card, Input, Label, Select, Textarea } from '../../../components/ui/primitives';
import {
  analyzeStayTimeline,
  type DamageClaimStatus,
  type InsuranceClaimsPlan,
  type TempStayOptionType,
  type TempStayPlan,
} from '../../../lib/relocation-move-engine';
import { formatINR } from '../../../lib/utils';
import type { MoveTransportBundle } from './moveTypes';

interface Props {
  mode: 'temp_stay' | 'insurance';
  bundle: MoveTransportBundle;
  onSavePlanPatch: (patch: Record<string, unknown>, message?: string) => Promise<boolean>;
}

const STAY_TYPE_LABELS: Record<TempStayOptionType, string> = {
  company_guest_house: 'Company Guest House',
  service_apartment: 'Service Apartment',
  hotel: 'Hotel',
  pg: 'PG / Co-living',
  friend: 'Friend / Family',
};

const CLAIM_STATUS_LABELS: Record<DamageClaimStatus, string> = {
  logged: 'Logged',
  submitted: 'Submitted',
  in_review: 'In Review',
  approved: 'Approved',
  rejected: 'Rejected',
  settled: 'Settled',
};

export const MoveStayInsurancePanel: React.FC<Props> = ({ mode, bundle, onSavePlanPatch }) => {
  const { movePlan, plan, linkedModules } = bundle;

  // Temporary Stay state
  const [stayPlan, setStayPlan] = useState<TempStayPlan>(movePlan.temp_stay_plan);
  const [savingStay, setSavingStay] = useState(false);

  const [optType, setOptType] = useState<TempStayOptionType>('service_apartment');
  const [optName, setOptName] = useState('');
  const [optCheckIn, setOptCheckIn] = useState(plan.move_out_date ?? '');
  const [optCheckOut, setOptCheckOut] = useState(plan.move_in_date ?? '');
  const [optNightly, setOptNightly] = useState('3200');
  const [optDeposit, setOptDeposit] = useState('0');
  const [optRef, setOptRef] = useState('');
  const [optCancel, setOptCancel] = useState('Free cancel up to 48h prior');
  const [optDistance, setOptDistance] = useState('15 mins / 5 km');
  const [optKitchen, setOptKitchen] = useState(true);

  // Live preview of stay timeline gaps & overlaps
  const liveTimeline = useMemo(
    () =>
      analyzeStayTimeline({
        moveOutDate: plan.move_out_date,
        moveInDate: plan.move_in_date,
        tempStayPlan: stayPlan,
      }),
    [plan.move_out_date, plan.move_in_date, stayPlan],
  );

  // Insurance & Claims state
  const [ins, setIns] = useState<InsuranceClaimsPlan>(movePlan.insurance_claims);
  const [savingIns, setSavingIns] = useState(false);

  useEffect(() => {
    setStayPlan(movePlan.temp_stay_plan);
    setIns(movePlan.insurance_claims);
  }, [movePlan.temp_stay_plan, movePlan.insurance_claims]);

  const [dmgRef, setDmgRef] = useState('');
  const [dmgDesc, setDmgDesc] = useState('');
  const [dmgLoss, setDmgLoss] = useState('');
  const [dmgDeadline, setDmgDeadline] = useState('');
  const [dmgPhotoRef, setDmgPhotoRef] = useState('');

  if (mode === 'temp_stay') {
    return (
      <div className="space-y-6">
        {/* Timeline & Gap / Overlap Analyzer */}
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div>
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <BedDouble className="h-4 w-4 text-primary" />
                <span>Old Home Exit → Temporary Stay → New Home Move-In Timeline</span>
              </h3>
              <p className="text-xs text-muted-foreground">
                Automatically flags unhoused gaps and double-rent overlaps along with their extra cost.
              </p>
            </div>
            <div className="text-xs font-mono tabular-nums text-foreground">
              {liveTimeline.status === 'aligned'
                ? 'Timeline aligned (0 gaps, 0 overlaps)'
                : liveTimeline.status === 'incomplete'
                  ? 'Set Move-Out & Move-In anchor dates to check alignment'
                  : `Gaps: ${liveTimeline.totalGapDays}d · Overlaps: ${liveTimeline.totalOverlapDays}d · Extra: ${formatINR(liveTimeline.totalExtraTimelineCostInr)}`}
            </div>
          </div>

          {/* 3-stage date strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-lg border border-border p-3">
              <div className="text-xs text-muted-foreground">1. Old Home Exit Anchor</div>
              <div className="text-base font-bold font-mono tabular-nums text-foreground mt-1">
                {plan.move_out_date ?? 'Not set'}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                {plan.origin_city || 'Origin city'}
              </div>
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="text-xs text-muted-foreground">2. Chosen Temporary Stay</div>
              <div className="text-base font-bold font-mono tabular-nums text-foreground mt-1">
                {liveTimeline.chosenOptionName
                  ? `${liveTimeline.chosenCheckIn ?? 'TBD'} → ${liveTimeline.chosenCheckOut ?? 'TBD'}`
                  : 'None selected'}
              </div>
              <div className="text-[11px] text-muted-foreground font-mono tabular-nums mt-0.5">
                {liveTimeline.tempStayNights} nights · {formatINR(liveTimeline.tempStayTotalCostInr)}
                {liveTimeline.tempStayDepositInr > 0
                  ? ` + ${formatINR(liveTimeline.tempStayDepositInr)} deposit`
                  : ''}
              </div>
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="text-xs text-muted-foreground">3. New Home Move-In Anchor</div>
              <div className="text-base font-bold font-mono tabular-nums text-foreground mt-1">
                {plan.move_in_date ?? 'Not set'}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                {plan.dest_city || 'Destination city'}
              </div>
            </div>
          </div>

          {/* Gap / Overlap Warnings */}
          {liveTimeline.warnings.length > 0 ? (
            <div className="space-y-2">
              {liveTimeline.warnings.map((w) => (
                <div
                  key={w.id}
                  className={`rounded-lg border px-4 py-3 flex items-start justify-between gap-3 text-xs ${
                    w.kind === 'gap'
                      ? 'border-red-300 dark:border-red-900 bg-red-50/50 dark:bg-red-950/30 text-red-900 dark:text-red-200'
                      : 'border-amber-300 dark:border-amber-900 bg-amber-50/50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold">{w.title}</div>
                      <p className="mt-0.5 opacity-90">{w.detail}</p>
                    </div>
                  </div>
                  <span className="font-mono tabular-nums font-bold shrink-0">
                    +{formatINR(w.extraCostInr)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            liveTimeline.status === 'aligned' && (
              <div className="rounded-lg border border-emerald-300 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20 px-4 py-2.5 flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Old-home exit, temporary stay, and new-home move-in align cleanly with zero gaps or double-rent overlaps.</span>
              </div>
            )
          )}

          {/* Daily cost assumptions for gap/overlap pricing */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <div>
              <Label htmlFor="stay-old-daily">Old Home Daily Holdover Cost (INR/day)</Label>
              <Input
                id="stay-old-daily"
                type="number"
                min="0"
                value={stayPlan.oldHomeDailyHoldoverCostInr}
                onChange={(e) =>
                  setStayPlan({
                    ...stayPlan,
                    oldHomeDailyHoldoverCostInr: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="font-mono tabular-nums"
              />
            </div>
            <div>
              <Label htmlFor="stay-new-daily">New Home Daily Rent Equivalent (INR/day)</Label>
              <Input
                id="stay-new-daily"
                type="number"
                min="0"
                value={stayPlan.newHomeDailyRentInr}
                onChange={(e) =>
                  setStayPlan({
                    ...stayPlan,
                    newHomeDailyRentInr: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="font-mono tabular-nums"
              />
            </div>
            <div>
              <Label htmlFor="stay-gap-rate">Fallback Gap Lodging Rate (INR/night)</Label>
              <Input
                id="stay-gap-rate"
                type="number"
                min="0"
                value={stayPlan.fallbackGapNightlyRateInr}
                onChange={(e) =>
                  setStayPlan({
                    ...stayPlan,
                    fallbackGapNightlyRateInr: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="font-mono tabular-nums"
              />
            </div>
          </div>
        </Card>

        {/* Temporary Stay Options Table & Add Form */}
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Temporary Stay Options</h3>
              <p className="text-xs text-muted-foreground">
                Compare company guest house, service apartment, hotel, PG, or friend stay and mark one as Chosen.
              </p>
            </div>
            <Button
              size="sm"
              disabled={savingStay}
              onClick={async () => {
                setSavingStay(true);
                try {
                  await onSavePlanPatch({ temp_stay_plan: stayPlan }, 'Saved Temporary Stay options & timeline.');
                } finally {
                  setSavingStay(false);
                }
              }}
            >
              {savingStay ? 'Saving...' : 'Save Temporary Stay'}
            </Button>
          </div>

          {stayPlan.options.length > 0 && (
            <div className="divide-y divide-border">
              {stayPlan.options.map((o) => {
                const nights =
                  o.checkIn && o.checkOut
                    ? Math.max(
                        0,
                        Math.round(
                          (new Date(`${o.checkOut}T00:00:00Z`).getTime() -
                            new Date(`${o.checkIn}T00:00:00Z`).getTime()) /
                            86_400_000,
                        ),
                      )
                    : 0;
                const total = nights * o.costPerNightInr;
                return (
                  <div
                    key={o.id}
                    className={`py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                      o.chosen ? 'bg-primary/5 -mx-2 px-2 rounded-md' : ''
                    }`}
                  >
                    <div className="space-y-0.5 text-xs">
                      <div className="font-semibold text-foreground flex flex-wrap items-center gap-2">
                        <span>{o.name}</span>
                        <span className="font-normal text-muted-foreground">
                          · {STAY_TYPE_LABELS[o.optionType]}
                          {o.hasKitchen ? ' · Kitchen' : ' · No kitchen'}
                          {o.distanceToOffice ? ` · ${o.distanceToOffice} to office` : ''}
                        </span>
                      </div>
                      <div className="text-muted-foreground font-mono tabular-nums">
                        {o.checkIn || 'TBD'} → {o.checkOut || 'TBD'} ({nights} nights) ·{' '}
                        {formatINR(o.costPerNightInr)}/night = {formatINR(total)}
                        {o.depositInr > 0 ? ` · Deposit ${formatINR(o.depositInr)}` : ''}
                        {o.bookingRef ? ` · Ref ${o.bookingRef}` : ''}
                      </div>
                      {o.cancellationTerms && (
                        <div className="text-[11px] text-muted-foreground">
                          Cancellation: {o.cancellationTerms}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        size="sm"
                        variant={o.chosen ? 'default' : 'outline'}
                        onClick={() =>
                          setStayPlan({
                            ...stayPlan,
                            options: stayPlan.options.map((x) => ({
                              ...x,
                              chosen: x.id === o.id ? !x.chosen : false,
                            })),
                          })
                        }
                      >
                        {o.chosen ? 'Chosen' : 'Choose'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setStayPlan({
                            ...stayPlan,
                            options: stayPlan.options.filter((x) => x.id !== o.id),
                          })
                        }
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Add stay option */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 border-t border-border pt-4">
            <div>
              <Label htmlFor="st-type">Option Type</Label>
              <Select
                id="st-type"
                value={optType}
                onChange={(e) => setOptType(e.target.value as TempStayOptionType)}
              >
                {(Object.keys(STAY_TYPE_LABELS) as TempStayOptionType[]).map((k) => (
                  <option key={k} value={k}>
                    {STAY_TYPE_LABELS[k]}
                  </option>
                ))}
              </Select>
            </div>
            <div className="lg:col-span-2">
              <Label htmlFor="st-name">Property / Host Name</Label>
              <Input
                id="st-name"
                value={optName}
                onChange={(e) => setOptName(e.target.value)}
                placeholder="e.g., Company Guest House / Oakwood Service Apt"
              />
            </div>
            <div>
              <Label htmlFor="st-in">Check-In</Label>
              <Input id="st-in" type="date" value={optCheckIn} onChange={(e) => setOptCheckIn(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="st-out">Check-Out</Label>
              <Input id="st-out" type="date" value={optCheckOut} onChange={(e) => setOptCheckOut(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="st-rate">Cost / Night (INR)</Label>
              <Input
                id="st-rate"
                type="number"
                min="0"
                value={optNightly}
                onChange={(e) => setOptNightly(e.target.value)}
                className="font-mono"
              />
            </div>
            <div>
              <Label htmlFor="st-dep">Deposit (INR)</Label>
              <Input
                id="st-dep"
                type="number"
                min="0"
                value={optDeposit}
                onChange={(e) => setOptDeposit(e.target.value)}
                className="font-mono"
              />
            </div>
            <div>
              <Label htmlFor="st-ref">Booking Ref</Label>
              <Input id="st-ref" value={optRef} onChange={(e) => setOptRef(e.target.value)} placeholder="Booking ref" />
            </div>
            <div>
              <Label htmlFor="st-dist">Distance to Office</Label>
              <Input id="st-dist" value={optDistance} onChange={(e) => setOptDistance(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="st-cancel">Cancellation Terms</Label>
              <Input id="st-cancel" value={optCancel} onChange={(e) => setOptCancel(e.target.value)} />
            </div>
          </div>
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={optKitchen}
                onChange={(e) => setOptKitchen(e.target.checked)}
              />
              <span>Kitchen / cooking facility available</span>
            </label>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (!optName.trim()) return;
                setStayPlan({
                  ...stayPlan,
                  options: [
                    ...stayPlan.options,
                    {
                      id: `stay-${Date.now()}`,
                      optionType: optType,
                      name: optName.trim(),
                      checkIn: optCheckIn || null,
                      checkOut: optCheckOut || null,
                      costPerNightInr: Math.max(0, Number(optNightly) || 0),
                      depositInr: Math.max(0, Number(optDeposit) || 0),
                      bookingRef: optRef.trim(),
                      cancellationTerms: optCancel.trim(),
                      distanceToOffice: optDistance.trim(),
                      hasKitchen: optKitchen,
                      chosen: stayPlan.options.length === 0,
                      notes: '',
                    },
                  ],
                });
                setOptName('');
                setOptRef('');
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Option</span>
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  // INSURANCE & CLAIMS MODE
  const totalEstimatedLoss = ins.damageLog.reduce((s, d) => s + d.estimatedLossInr, 0);
  const totalSettled = ins.damageLog.reduce((s, d) => s + d.settledAmountInr, 0);

  return (
    <div className="space-y-6">
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <span>Transit Insurance Policy &amp; Employer Reimbursement Linkage</span>
            </h3>
            <p className="text-xs text-muted-foreground">
              Store the policy PDF encrypted in Vault; enter only the last 4 digits of the policy number here.
            </p>
          </div>
          <a
            href="/personal/vault-health/vault?tab=documents"
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
          >
            <span>Open Vault</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <Label htmlFor="ins-name">Insurer / Policy Issuer</Label>
            <Input
              id="ins-name"
              value={ins.insurerName}
              onChange={(e) => setIns({ ...ins, insurerName: e.target.value })}
              placeholder="e.g., HDFC ERGO / ICICI Lombard"
            />
          </div>
          <div>
            <Label htmlFor="ins-pol">Policy Number (Last 4 Only)</Label>
            <Input
              id="ins-pol"
              value={ins.policyLast4}
              onChange={(e) => setIns({ ...ins, policyLast4: e.target.value })}
              placeholder="XXXX-7890"
            />
          </div>
          <div>
            <Label htmlFor="ins-type">Coverage Type</Label>
            <Select
              id="ins-type"
              value={ins.coverageType}
              onChange={(e) =>
                setIns({ ...ins, coverageType: e.target.value as InsuranceClaimsPlan['coverageType'] })
              }
            >
              <option value="comprehensive">Comprehensive All-Risk Transit</option>
              <option value="basic_transit">Basic Transit (Accident / Fire only)</option>
              <option value="mover_liability">Mover Carrier Liability</option>
              <option value="none">No separate transit cover</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="ins-cov">Coverage Amount (INR)</Label>
            <Input
              id="ins-cov"
              type="number"
              min="0"
              value={ins.coverageAmountInr}
              onChange={(e) => setIns({ ...ins, coverageAmountInr: Math.max(0, Number(e.target.value) || 0) })}
              className="font-mono tabular-nums"
            />
          </div>
          <div>
            <Label htmlFor="ins-prem">Premium Paid (INR)</Label>
            <Input
              id="ins-prem"
              type="number"
              min="0"
              value={ins.premiumInr}
              onChange={(e) => setIns({ ...ins, premiumInr: Math.max(0, Number(e.target.value) || 0) })}
              className="font-mono tabular-nums"
            />
          </div>
          <div>
            <Label htmlFor="ins-ded">Deductible / Excess (INR)</Label>
            <Input
              id="ins-ded"
              type="number"
              min="0"
              value={ins.deductibleInr}
              onChange={(e) => setIns({ ...ins, deductibleInr: Math.max(0, Number(e.target.value) || 0) })}
              className="font-mono tabular-nums"
            />
          </div>
          <div>
            <Label htmlFor="ins-win">Claim Reporting Window (days)</Label>
            <Input
              id="ins-win"
              type="number"
              min="1"
              max="90"
              value={ins.claimWindowDays}
              onChange={(e) => setIns({ ...ins, claimWindowDays: Math.max(1, Number(e.target.value) || 7) })}
              className="font-mono tabular-nums"
            />
          </div>
          <div>
            <Label htmlFor="ins-vref">Policy Certificate Vault Ref</Label>
            <Input
              id="ins-vref"
              value={ins.policyVaultRef}
              onChange={(e) => setIns({ ...ins, policyVaultRef: e.target.value })}
              placeholder="Vault document ID"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={ins.employerReimbursable}
                onChange={(e) => setIns({ ...ins, employerReimbursable: e.target.checked })}
              />
              <span>Premium eligible for Employer Relocation Reimbursement</span>
            </label>
          </div>
          <div>
            <Label htmlFor="ins-benefit">Link Employer Relocation Benefit (from Role &amp; Pay)</Label>
            <Select
              id="ins-benefit"
              value={ins.employerBenefitRef}
              onChange={(e) => setIns({ ...ins, employerBenefitRef: e.target.value })}
            >
              <option value="">None linked</option>
              {linkedModules.benefits.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label} (Limit {formatINR(b.limitAmount)} · {b.status})
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div>
          <Label htmlFor="ins-notes">Policy Exclusions &amp; Claim Process Notes</Label>
          <Textarea
            id="ins-notes"
            rows={2}
            value={ins.notes}
            onChange={(e) => setIns({ ...ins, notes: e.target.value })}
            placeholder="Note any fragile/electronics exclusions, survey requirement, or mandatory LR remarks..."
          />
        </div>
      </Card>

      {/* Damage Log */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Damage Log &amp; Claims Tracker</h3>
            <p className="text-xs text-muted-foreground font-mono tabular-nums">
              {ins.damageLog.length} item(s) logged · Est. Loss {formatINR(totalEstimatedLoss)} · Settled{' '}
              {formatINR(totalSettled)}
            </p>
          </div>
          <Button
            size="sm"
            disabled={savingIns}
            onClick={async () => {
              setSavingIns(true);
              try {
                await onSavePlanPatch({ insurance_claims: ins }, 'Saved transit insurance & damage log.');
              } finally {
                setSavingIns(false);
              }
            }}
          >
            {savingIns ? 'Saving...' : 'Save Insurance & Claims'}
          </Button>
        </div>

        {ins.damageLog.length === 0 ? (
          <p className="text-xs text-muted-foreground py-2">
            No transit damage recorded. Photograph any damaged carton before opening and note it on the delivery Lorry Receipt.
          </p>
        ) : (
          <div className="divide-y divide-border">
            {ins.damageLog.map((d) => (
              <div key={d.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <div className="font-semibold text-foreground">
                    {d.itemOrBoxRef ? `${d.itemOrBoxRef} — ` : ''}
                    {d.description}
                  </div>
                  <div className="text-muted-foreground font-mono tabular-nums">
                    Loss {formatINR(d.estimatedLossInr)} · Settled {formatINR(d.settledAmountInr)}
                    {d.claimDeadlineDate ? ` · Claim Deadline ${d.claimDeadlineDate}` : ''}
                    {d.photoVaultRefs.length > 0 ? ` · Photos: ${d.photoVaultRefs.join(', ')}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Select
                    value={d.status}
                    onChange={(e) =>
                      setIns({
                        ...ins,
                        damageLog: ins.damageLog.map((x) =>
                          x.id === d.id ? { ...x, status: e.target.value as DamageClaimStatus } : x,
                        ),
                      })
                    }
                    className="h-7 text-xs w-28"
                  >
                    {(Object.keys(CLAIM_STATUS_LABELS) as DamageClaimStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {CLAIM_STATUS_LABELS[st]}
                      </option>
                    ))}
                  </Select>
                  <Input
                    type="number"
                    min="0"
                    value={d.settledAmountInr}
                    onChange={(e) =>
                      setIns({
                        ...ins,
                        damageLog: ins.damageLog.map((x) =>
                          x.id === d.id ? { ...x, settledAmountInr: Math.max(0, Number(e.target.value) || 0) } : x,
                        ),
                      })
                    }
                    className="h-7 text-xs font-mono w-24"
                    aria-label="Settled amount"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setIns({ ...ins, damageLog: ins.damageLog.filter((x) => x.id !== d.id) })
                    }
                    className="text-muted-foreground hover:text-red-500"
                  >
                    ×
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 border-t border-border pt-3">
          <Input
            value={dmgRef}
            onChange={(e) => setDmgRef(e.target.value)}
            placeholder="Box # / Item name"
            className="h-8 text-xs"
          />
          <Input
            value={dmgDesc}
            onChange={(e) => setDmgDesc(e.target.value)}
            placeholder="Damage description"
            className="h-8 text-xs"
          />
          <Input
            type="number"
            min="0"
            value={dmgLoss}
            onChange={(e) => setDmgLoss(e.target.value)}
            placeholder="Est. loss (INR)"
            className="h-8 text-xs font-mono"
          />
          <Input
            type="date"
            value={dmgDeadline}
            onChange={(e) => setDmgDeadline(e.target.value)}
            className="h-8 text-xs"
            aria-label="Claim deadline date"
          />
          <div className="flex gap-1">
            <Input
              value={dmgPhotoRef}
              onChange={(e) => setDmgPhotoRef(e.target.value)}
              placeholder="Photo Vault ref"
              className="h-8 text-xs"
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (!dmgDesc.trim()) return;
                setIns({
                  ...ins,
                  damageLog: [
                    ...ins.damageLog,
                    {
                      id: `dmg-${Date.now()}`,
                      itemOrBoxRef: dmgRef.trim(),
                      description: dmgDesc.trim(),
                      discoveredOn: new Date().toISOString().slice(0, 10),
                      claimDeadlineDate: dmgDeadline || null,
                      estimatedLossInr: Math.max(0, Number(dmgLoss) || 0),
                      settledAmountInr: 0,
                      status: 'logged',
                      photoVaultRefs: dmgPhotoRef.trim() ? [dmgPhotoRef.trim()] : [],
                      notes: '',
                    },
                  ],
                });
                setDmgRef('');
                setDmgDesc('');
                setDmgLoss('');
                setDmgPhotoRef('');
              }}
            >
              Add
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
};
