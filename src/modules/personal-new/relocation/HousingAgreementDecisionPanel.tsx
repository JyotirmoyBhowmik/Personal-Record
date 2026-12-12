import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  ClipboardCheck,
  ExternalLink,
  FileCheck2,
  Info,
  Plus,
  Save,
  Scale,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Badge,
  Button,
  Card,
  Input,
  Label,
  Select,
  Textarea,
} from '../../../components/ui/primitives';
import type { StateStampDutyEntry } from '../../../lib/admin-types';
import {
  AGREEMENT_CLAUSE_KEYS,
  computeDecisionAid,
  type AgreementMoveInState,
  type DecisionAidState,
  type FirstWeekIssueItem,
  type MoveInInventoryItem,
} from '../../../lib/relocation-housing-engine';
import { formatINR } from '../../../lib/utils';

interface HousingAgreementDecisionPanelProps {
  mode: 'agreement' | 'decision';
  destState: string;
  agreementState: AgreementMoveInState;
  decisionAidState: DecisionAidState;
  stampDutyRef: StateStampDutyEntry;
  allStampDutyStates: string[];
  saving: boolean;
  onChangeAgreement: (next: AgreementMoveInState) => void;
  onChangeDecisionAid: (next: DecisionAidState) => void;
  onSave: () => Promise<void>;
}

export const HousingAgreementDecisionPanel: React.FC<HousingAgreementDecisionPanelProps> = ({
  mode,
  destState,
  agreementState,
  decisionAidState,
  stampDutyRef,
  allStampDutyStates,
  saving,
  onChangeAgreement,
  onChangeDecisionAid,
  onSave,
}) => {
  // Move-in inventory form state
  const [invRoom, setInvRoom] = useState('Living Room');
  const [invItem, setInvItem] = useState('');
  const [invQty, setInvQty] = useState('1');
  const [invCondition, setInvCondition] = useState<MoveInInventoryItem['condition']>('good');
  const [invRef, setInvRef] = useState('');

  // First-week issue form state
  const [issueTitle, setIssueTitle] = useState('');
  const [issueCategory, setIssueCategory] = useState<FirstWeekIssueItem['category']>('plumbing');
  const [issueRef, setIssueRef] = useState('');

  const decisionSummary = useMemo(
    () => computeDecisionAid(decisionAidState),
    [decisionAidState],
  );

  const clausesChecked = AGREEMENT_CLAUSE_KEYS.filter((c) => agreementState.clauses[c.key]).length;
  const annualRent = (Number(agreementState.monthlyRentInr) || 0) * 12;
  const panRequiredForHra = annualRent > 100000;

  const addInventoryItem = () => {
    if (!invItem.trim()) {
      toast.error('Enter an item name (e.g., Split AC 1.5T, Ceiling Fan).');
      return;
    }
    onChangeAgreement({
      ...agreementState,
      inventoryReport: {
        ...agreementState.inventoryReport,
        items: [
          ...agreementState.inventoryReport.items,
          {
            id: `inv-${Date.now()}`,
            room: invRoom.trim() || 'Living Room',
            item: invItem.trim(),
            quantity: Math.max(1, Number(invQty) || 1),
            condition: invCondition,
            photoOrVideoVaultRef: invRef.trim(),
            notes: '',
          },
        ],
      },
    });
    setInvItem('');
    setInvQty('1');
    setInvRef('');
  };

  const addFirstWeekIssue = () => {
    if (!issueTitle.trim()) {
      toast.error('Enter a brief description of the issue.');
      return;
    }
    onChangeAgreement({
      ...agreementState,
      firstWeekIssues: [
        ...agreementState.firstWeekIssues,
        {
          id: `iss-${Date.now()}`,
          reportedOn: new Date().toISOString().slice(0, 10),
          title: issueTitle.trim(),
          category: issueCategory,
          status: 'open',
          landlordResponse: '',
          evidenceVaultRef: issueRef.trim(),
        },
      ],
    });
    setIssueTitle('');
    setIssueRef('');
  };

  if (mode === 'decision') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Scale className="h-4 w-4 text-primary" />
              <span>Housing Strategy Decision Aid</span>
            </h3>
            <p className="text-xs text-muted-foreground">
              Compare company housing, renting now, temporary stay first, or buying later — explicitly pricing blocked security deposit money as a monthly cost of capital.
            </p>
          </div>
          <Button size="sm" disabled={saving} onClick={() => void onSave()}>
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? 'Saving...' : 'Save Decision Aid'}</span>
          </Button>
        </div>

        {/* Opportunity Cost Rate Control */}
        <Card className="p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="text-xs font-semibold text-foreground">
              Blocked Deposit Cost of Capital (% per year)
            </div>
            <p className="text-xs text-muted-foreground">
              A ₹3,00,000 security deposit locked at {decisionAidState.annualCostOfCapitalPct}% p.a. costs{' '}
              <span className="font-mono tabular-nums font-medium text-foreground">
                {formatINR((300000 * decisionAidState.annualCostOfCapitalPct) / 100 / 12)}/mo
              </span>{' '}
              in foregone interest (FD / liquid fund benchmark).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="coc-rate" className="text-xs whitespace-nowrap">
              Annual Rate (%)
            </Label>
            <Input
              id="coc-rate"
              type="number"
              step="0.25"
              min={0}
              max={30}
              className="w-24 font-mono tabular-nums"
              value={decisionAidState.annualCostOfCapitalPct}
              onChange={(e) =>
                onChangeDecisionAid({
                  ...decisionAidState,
                  annualCostOfCapitalPct: Math.max(0, Math.min(30, Number(e.target.value) || 0)),
                })
              }
            />
          </div>
        </Card>

        {/* Computed Comparison Matrix */}
        <Card className="overflow-hidden">
          <div className="border-b border-border bg-muted/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">
              Side-by-Side Economic Comparison
            </span>
            <span className="text-[11px] text-muted-foreground">
              All-In Monthly = Rent + Maint + Utilities + (Deposit × {decisionSummary.annualCostOfCapitalPct}% ÷ 12)
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="px-3 py-2.5 font-medium">Option</th>
                  <th className="px-3 py-2.5 font-medium text-right">Direct / mo</th>
                  <th className="px-3 py-2.5 font-medium text-right">Deposit Blocked</th>
                  <th className="px-3 py-2.5 font-medium text-right">Cost of Capital / mo</th>
                  <th className="px-3 py-2.5 font-medium text-right">All-In Monthly</th>
                  <th className="px-3 py-2.5 font-medium text-right">Upfront Cash</th>
                  <th className="px-3 py-2.5 font-medium text-right">12-Mo Total</th>
                  <th className="px-3 py-2.5 font-medium text-center">Flexibility</th>
                  <th className="px-3 py-2.5 font-medium text-right">Commute</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {decisionSummary.rows.map((row) => (
                  <tr
                    key={row.key}
                    className={`${row.enabled ? '' : 'opacity-50'} hover:bg-muted/20`}
                  >
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-foreground flex flex-wrap items-center gap-1.5">
                        <span>{row.label}</span>
                        {decisionSummary.lowestAllInMonthlyKey === row.key && (
                          <Badge tone="ok">Lowest All-In</Badge>
                        )}
                        {decisionSummary.lowestUpfrontCashKey === row.key && (
                          <Badge tone="neutral">Lowest Cash</Badge>
                        )}
                      </div>
                      {row.notes && (
                        <div className="text-[11px] text-muted-foreground mt-0.5">{row.notes}</div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {formatINR(row.monthlyDirectCostInr)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                      {formatINR(row.depositBlockedInr)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-600 dark:text-amber-400">
                      +{formatINR(row.monthlyCostOfCapitalInr)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-foreground">
                      {formatINR(row.allInMonthlyCostInr)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {formatINR(row.upfrontCashNeededInr)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                      {formatINR(row.twelveMonthTotalOutflowInr)}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                      {row.flexibilityScore}/5
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {row.commuteMinutes}m
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Editable Option Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {decisionAidState.options.map((opt) => {
            const updateOpt = (patch: Partial<typeof opt>) => {
              onChangeDecisionAid({
                ...decisionAidState,
                options: decisionAidState.options.map((item) =>
                  item.key === opt.key ? { ...item, ...patch } : item,
                ),
              });
            };

            return (
              <Card key={opt.key} className="p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                  <label className="inline-flex items-center gap-2 text-sm font-semibold text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={opt.enabled}
                      onChange={(e) => updateOpt({ enabled: e.target.checked })}
                    />
                    <span>{opt.label}</span>
                  </label>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                  <div>
                    <Label>Monthly Rent (₹)</Label>
                    <Input
                      type="number"
                      min={0}
                      className="h-8 text-xs font-mono"
                      value={opt.monthlyRentInr}
                      onChange={(e) => updateOpt({ monthlyRentInr: Math.max(0, Number(e.target.value) || 0) })}
                    />
                  </div>
                  <div>
                    <Label>Maintenance (₹)</Label>
                    <Input
                      type="number"
                      min={0}
                      className="h-8 text-xs font-mono"
                      value={opt.monthlyMaintenanceInr}
                      onChange={(e) =>
                        updateOpt({ monthlyMaintenanceInr: Math.max(0, Number(e.target.value) || 0) })
                      }
                    />
                  </div>
                  <div>
                    <Label>Utilities (₹)</Label>
                    <Input
                      type="number"
                      min={0}
                      className="h-8 text-xs font-mono"
                      value={opt.monthlyUtilitiesInr}
                      onChange={(e) =>
                        updateOpt({ monthlyUtilitiesInr: Math.max(0, Number(e.target.value) || 0) })
                      }
                    />
                  </div>
                  <div>
                    <Label>Deposit Blocked (₹)</Label>
                    <Input
                      type="number"
                      min={0}
                      className="h-8 text-xs font-mono"
                      value={opt.depositBlockedInr}
                      onChange={(e) =>
                        updateOpt({ depositBlockedInr: Math.max(0, Number(e.target.value) || 0) })
                      }
                    />
                  </div>
                  <div>
                    <Label>Brokerage / Setup (₹)</Label>
                    <Input
                      type="number"
                      min={0}
                      className="h-8 text-xs font-mono"
                      value={opt.brokerageOrSetupInr}
                      onChange={(e) =>
                        updateOpt({ brokerageOrSetupInr: Math.max(0, Number(e.target.value) || 0) })
                      }
                    />
                  </div>
                  <div>
                    <Label>Moving Cost (₹)</Label>
                    <Input
                      type="number"
                      min={0}
                      className="h-8 text-xs font-mono"
                      value={opt.movingCostInr}
                      onChange={(e) => updateOpt({ movingCostInr: Math.max(0, Number(e.target.value) || 0) })}
                    />
                  </div>
                  <div>
                    <Label>Flexibility (1–5)</Label>
                    <Select
                      className="h-8 text-xs"
                      value={String(opt.flexibilityScore)}
                      onChange={(e) => updateOpt({ flexibilityScore: Number(e.target.value) || 3 })}
                    >
                      <option value="1">1 — Rigid</option>
                      <option value="2">2 — Low</option>
                      <option value="3">3 — Moderate</option>
                      <option value="4">4 — Flexible</option>
                      <option value="5">5 — High</option>
                    </Select>
                  </div>
                  <div>
                    <Label>Commute (min)</Label>
                    <Input
                      type="number"
                      min={0}
                      className="h-8 text-xs font-mono"
                      value={opt.commuteMinutes}
                      onChange={(e) => updateOpt({ commuteMinutes: Math.max(0, Number(e.target.value) || 0) })}
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-3">
                    <Label>Trade-off Notes</Label>
                    <Input
                      className="h-8 text-xs"
                      value={opt.notes}
                      onChange={(e) => updateOpt({ notes: e.target.value })}
                    />
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      </div>
    );
  }

  // AGREEMENT & MOVE-IN VIEW
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Agreement, Move-In &amp; First-Week Log</h3>
          <p className="text-xs text-muted-foreground">
            Verify state stamp duty &amp; registration reference rules, review clauses, capture move-in condition, and track landlord fixes.
          </p>
        </div>
        <Button size="sm" disabled={saving} onClick={() => void onSave()}>
          <Save className="h-3.5 w-3.5" />
          <span>{saving ? 'Saving...' : 'Save Agreement & Move-In'}</span>
        </Button>
      </div>

      {/* State Stamp Duty & Registration Reference Card (flagged Verify) */}
      <Card className="p-4 space-y-3 border-amber-500/30 bg-amber-50/40 dark:bg-amber-950/15">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <h4 className="text-sm font-semibold text-foreground">
              State Stamp Duty &amp; Registration Reference · {stampDutyRef.state}
            </h4>
            {stampDutyRef.verify && <Badge tone="warn">Verify</Badge>}
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="agree-state-select" className="text-xs">
              State:
            </Label>
            <Select
              id="agree-state-select"
              className="h-8 text-xs w-44"
              value={agreementState.agreementState || destState}
              onChange={(e) =>
                onChangeAgreement({ ...agreementState, agreementState: e.target.value })
              }
            >
              {!allStampDutyStates.includes(agreementState.agreementState || destState) &&
                (agreementState.agreementState || destState) && (
                  <option value={agreementState.agreementState || destState}>
                    {agreementState.agreementState || destState}
                  </option>
                )}
              {allStampDutyStates.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-muted-foreground">
          <div>
            <strong className="text-foreground">Stamp Duty:</strong> {stampDutyRef.leaveAndLicenseRateNote}
          </div>
          <div>
            <strong className="text-foreground">Registration Fee:</strong> {stampDutyRef.registrationFeeNote}
          </div>
          <div>
            <strong className="text-foreground">11-Month vs ≥12-Month Rule:</strong> {stampDutyRef.elevenMonthRuleNote}
          </div>
          <div>
            <strong className="text-foreground">Police Verification:</strong>{' '}
            {stampDutyRef.policeVerificationRequired ? 'Required — ' : 'Advisory — '}
            {stampDutyRef.policeVerificationNote}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground border-t border-border/60 pt-2">
          <span>
            Portal: <strong className="text-foreground">{stampDutyRef.eStampPortal}</strong> · Source:{' '}
            {stampDutyRef.source}
          </span>
          <span className="font-mono">Last verified: {stampDutyRef.lastVerified} · Guidance only</span>
        </div>
      </Card>

      {/* Key Lease Terms, HRA Landlord Disclosure & Milestones */}
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div>
            <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <FileCheck2 className="h-4 w-4 text-primary" />
              <span>1. Lease Terms, HRA Landlord Disclosure &amp; Reminder Dates</span>
            </h4>
            <p className="text-xs text-muted-foreground">
              Enter only the last 4 digits of landlord PAN. Store the signed agreement encrypted in Vault.
            </p>
          </div>
          <a
            href="/personal/vault-health/vault"
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
          >
            <span>Open Vault</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <Label htmlFor="ag-owner">Owner Full Legal Name</Label>
            <Input
              id="ag-owner"
              value={agreementState.ownerName}
              onChange={(e) => onChangeAgreement({ ...agreementState, ownerName: e.target.value })}
            />
          </div>
          <div>
            <Label htmlFor="ag-rel">Landlord Relationship (HRA disclosure)</Label>
            <Select
              id="ag-rel"
              value={agreementState.landlordRelationship}
              onChange={(e) =>
                onChangeAgreement({
                  ...agreementState,
                  landlordRelationship: e.target.value as AgreementMoveInState['landlordRelationship'],
                })
              }
            >
              <option value="unrelated">Unrelated (Third-party owner)</option>
              <option value="parent">Parent</option>
              <option value="spouse">Spouse</option>
              <option value="sibling">Sibling</option>
              <option value="other_relative">Other Relative</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="ag-pan">
              Landlord PAN (Last 4 digits only){panRequiredForHra ? ' · Required (>₹1L/yr)' : ''}
            </Label>
            <Input
              id="ag-pan"
              value={agreementState.landlordPanLast4}
              onChange={(e) => onChangeAgreement({ ...agreementState, landlordPanLast4: e.target.value })}
              placeholder="e.g., XXXX-1234"
            />
          </div>
          <div>
            <Label htmlFor="ag-vault">Signed Agreement Vault Ref</Label>
            <Input
              id="ag-vault"
              value={agreementState.signedCopyVaultRef}
              onChange={(e) =>
                onChangeAgreement({ ...agreementState, signedCopyVaultRef: e.target.value })
              }
              placeholder="e.g., vault:rent-agreement-2026"
            />
          </div>

          <div className="sm:col-span-2">
            <Label htmlFor="ag-addr">Rented Property Address (for HRA Rent Receipt)</Label>
            <Input
              id="ag-addr"
              value={agreementState.propertyAddress}
              onChange={(e) =>
                onChangeAgreement({ ...agreementState, propertyAddress: e.target.value })
              }
              placeholder="Flat, Tower, Society, Locality, City, PIN"
            />
          </div>
          <div>
            <Label htmlFor="ag-rent">Monthly Rent (₹)</Label>
            <Input
              id="ag-rent"
              type="number"
              min={0}
              value={agreementState.monthlyRentInr}
              onChange={(e) =>
                onChangeAgreement({
                  ...agreementState,
                  monthlyRentInr: Math.max(0, Number(e.target.value) || 0),
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="ag-dep">Security Deposit (₹)</Label>
            <Input
              id="ag-dep"
              type="number"
              min={0}
              value={agreementState.depositAmountInr}
              onChange={(e) =>
                onChangeAgreement({
                  ...agreementState,
                  depositAmountInr: Math.max(0, Number(e.target.value) || 0),
                })
              }
            />
          </div>

          <div>
            <Label htmlFor="ag-lockin">Lock-In (months)</Label>
            <Input
              id="ag-lockin"
              type="number"
              min={0}
              value={agreementState.lockInMonths}
              onChange={(e) =>
                onChangeAgreement({
                  ...agreementState,
                  lockInMonths: Math.max(0, Number(e.target.value) || 0),
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="ag-notice">Notice Period (days)</Label>
            <Input
              id="ag-notice"
              type="number"
              min={0}
              value={agreementState.noticePeriodDays}
              onChange={(e) =>
                onChangeAgreement({
                  ...agreementState,
                  noticePeriodDays: Math.max(0, Number(e.target.value) || 0),
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="ag-esc">Annual Escalation (%)</Label>
            <Input
              id="ag-esc"
              type="number"
              step="0.5"
              min={0}
              value={agreementState.annualEscalationPct}
              onChange={(e) =>
                onChangeAgreement({
                  ...agreementState,
                  annualEscalationPct: Math.max(0, Number(e.target.value) || 0),
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="ag-start">Lease Start Date</Label>
            <Input
              id="ag-start"
              type="date"
              value={agreementState.leaseStartDate ?? ''}
              onChange={(e) =>
                onChangeAgreement({ ...agreementState, leaseStartDate: e.target.value || null })
              }
            />
          </div>

          <div>
            <Label htmlFor="ag-reg">Stamp Duty / Registration Date</Label>
            <Input
              id="ag-reg"
              type="date"
              value={agreementState.registrationDate ?? ''}
              onChange={(e) =>
                onChangeAgreement({ ...agreementState, registrationDate: e.target.value || null })
              }
            />
          </div>
          <div>
            <Label htmlFor="ag-police">Police Verification Due Date</Label>
            <Input
              id="ag-police"
              type="date"
              value={agreementState.policeVerificationDueDate ?? ''}
              onChange={(e) =>
                onChangeAgreement({
                  ...agreementState,
                  policeVerificationDueDate: e.target.value || null,
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="ag-lockin-end">Lock-In End Date</Label>
            <Input
              id="ag-lockin-end"
              type="date"
              value={agreementState.lockInEndDate ?? ''}
              onChange={(e) =>
                onChangeAgreement({ ...agreementState, lockInEndDate: e.target.value || null })
              }
            />
          </div>
          <div>
            <Label htmlFor="ag-renew">Renewal / Escalation Date</Label>
            <Input
              id="ag-renew"
              type="date"
              value={agreementState.renewalOrEscalationDate ?? ''}
              onChange={(e) =>
                onChangeAgreement({
                  ...agreementState,
                  renewalOrEscalationDate: e.target.value || null,
                })
              }
            />
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
          <input
            type="checkbox"
            checked={agreementState.policeVerificationDone}
            onChange={(e) =>
              onChangeAgreement({ ...agreementState, policeVerificationDone: e.target.checked })
            }
          />
          <span>Police verification / tenancy intimation completed (clears reminder)</span>
        </label>

        {/* HRA Rent Receipt Format Reference */}
        <div className="rounded-lg border border-border bg-muted/20 p-3 text-xs space-y-1">
          <div className="font-semibold text-foreground">HRA Rent Receipt Format Preview</div>
          <p className="text-muted-foreground">
            Received sum of{' '}
            <strong className="text-foreground font-mono tabular-nums">
              {formatINR(agreementState.monthlyRentInr)}
            </strong>{' '}
            per month towards rent of{' '}
            <strong className="text-foreground">
              {agreementState.propertyAddress || '[Property Address]'}
            </strong>{' '}
            · Landlord: <strong className="text-foreground">{agreementState.ownerName || '[Owner Name]'}</strong>{' '}
            ({agreementState.landlordRelationship}) · PAN:{' '}
            <span className="font-mono">
              {agreementState.landlordPanLast4 || (panRequiredForHra ? 'Required (>₹1L/yr)' : 'N/A')}
            </span>{' '}
            · Include month/period, mode of payment (UPI/NEFT ref), and owner signature.
          </p>
        </div>
      </Card>

      {/* 2. Agreement Clauses Checklist */}
      <Card className="p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-border pb-2.5">
          <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <ClipboardCheck className="h-4 w-4 text-primary" />
            <span>2. Agreement Clause Review Checklist</span>
          </h4>
          <span className="text-xs font-mono tabular-nums text-muted-foreground">
            {clausesChecked}/{AGREEMENT_CLAUSE_KEYS.length} checked
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {AGREEMENT_CLAUSE_KEYS.map((clause) => (
            <label
              key={clause.key}
              className="flex items-start gap-2 rounded-md border border-border/70 px-3 py-2 text-xs hover:bg-muted/20 cursor-pointer"
            >
              <input
                type="checkbox"
                className="mt-0.5"
                checked={Boolean(agreementState.clauses[clause.key])}
                onChange={(e) =>
                  onChangeAgreement({
                    ...agreementState,
                    clauses: {
                      ...agreementState.clauses,
                      [clause.key]: e.target.checked,
                    },
                  })
                }
              />
              <span className="text-foreground">{clause.label}</span>
            </label>
          ))}
        </div>
      </Card>

      {/* 3. Move-In Inventory & Condition Report */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
          <div>
            <h4 className="text-sm font-semibold text-foreground">
              3. Move-In Inventory &amp; Condition Report ({agreementState.inventoryReport.items.length} items)
            </h4>
            <p className="text-xs text-muted-foreground">
              Document existing fixtures, appliances, and pre-existing wear with photo/video refs in Vault before moving furniture in.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <Label htmlFor="inv-signed-date">Signed Report Date</Label>
            <Input
              id="inv-signed-date"
              type="date"
              value={agreementState.inventoryReport.signedDate ?? ''}
              onChange={(e) =>
                onChangeAgreement({
                  ...agreementState,
                  inventoryReport: {
                    ...agreementState.inventoryReport,
                    signedDate: e.target.value || null,
                  },
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="inv-signed-ref">Signed Copy Vault Ref</Label>
            <Input
              id="inv-signed-ref"
              value={agreementState.inventoryReport.signedReportVaultRef}
              onChange={(e) =>
                onChangeAgreement({
                  ...agreementState,
                  inventoryReport: {
                    ...agreementState.inventoryReport,
                    signedReportVaultRef: e.target.value,
                  },
                })
              }
              placeholder="e.g., vault:movein-condition-signed"
            />
          </div>
          <div>
            <Label htmlFor="inv-video-ref">Walkthrough Video Vault Ref</Label>
            <Input
              id="inv-video-ref"
              value={agreementState.inventoryReport.videoWalkthroughVaultRef}
              onChange={(e) =>
                onChangeAgreement({
                  ...agreementState,
                  inventoryReport: {
                    ...agreementState.inventoryReport,
                    videoWalkthroughVaultRef: e.target.value,
                  },
                })
              }
              placeholder="e.g., vault:movein-video-2026"
            />
          </div>
        </div>

        {agreementState.inventoryReport.items.length > 0 && (
          <div className="divide-y divide-border rounded-lg border border-border">
            {agreementState.inventoryReport.items.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                <div>
                  <span className="font-semibold text-foreground">{item.room}:</span>{' '}
                  <span className="text-foreground">
                    {item.item} × {item.quantity}
                  </span>
                  {item.photoOrVideoVaultRef && (
                    <span className="ml-2 font-mono text-muted-foreground">
                      ({item.photoOrVideoVaultRef})
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Badge
                    tone={
                      item.condition === 'good'
                        ? 'ok'
                        : item.condition === 'minor_wear'
                          ? 'warn'
                          : 'danger'
                    }
                  >
                    {item.condition.replace('_', ' ')}
                  </Badge>
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() =>
                      onChangeAgreement({
                        ...agreementState,
                        inventoryReport: {
                          ...agreementState.inventoryReport,
                          items: agreementState.inventoryReport.items.filter((x) => x.id !== item.id),
                        },
                      })
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-6 gap-2">
          <Input
            value={invRoom}
            onChange={(e) => setInvRoom(e.target.value)}
            placeholder="Room"
          />
          <Input
            value={invItem}
            onChange={(e) => setInvItem(e.target.value)}
            placeholder="Item (e.g., Geyser, AC, Wardrobe)"
            className="sm:col-span-2"
          />
          <Input
            type="number"
            min={1}
            value={invQty}
            onChange={(e) => setInvQty(e.target.value)}
            placeholder="Qty"
          />
          <Select
            value={invCondition}
            onChange={(e) => setInvCondition(e.target.value as MoveInInventoryItem['condition'])}
          >
            <option value="good">Good</option>
            <option value="minor_wear">Minor Wear</option>
            <option value="damaged">Damaged</option>
          </Select>
          <Button variant="outline" size="sm" onClick={addInventoryItem}>
            <Plus className="h-3.5 w-3.5" />
            <span>Add</span>
          </Button>
          <Input
            value={invRef}
            onChange={(e) => setInvRef(e.target.value)}
            placeholder="Optional photo/video Vault ref"
            className="sm:col-span-6"
          />
        </div>
      </Card>

      {/* 4. Society Move-In Steps & First-Week Issues Log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3">
          <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5 border-b border-border pb-2.5">
            <Building2 className="h-4 w-4 text-primary" />
            <span>4. Society Move-In Steps</span>
          </h4>
          <div className="space-y-2 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={agreementState.societyMoveIn.nocObtained}
                onChange={(e) =>
                  onChangeAgreement({
                    ...agreementState,
                    societyMoveIn: {
                      ...agreementState.societyMoveIn,
                      nocObtained: e.target.checked,
                    },
                  })
                }
              />
              <span>Society Move-In NOC / RWA onboarding form approved</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={agreementState.societyMoveIn.liftBooked}
                onChange={(e) =>
                  onChangeAgreement({
                    ...agreementState,
                    societyMoveIn: {
                      ...agreementState.societyMoveIn,
                      liftBooked: e.target.checked,
                    },
                  })
                }
              />
              <span>Service lift booked for movers</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={agreementState.societyMoveIn.vehicleStickerApplied}
                onChange={(e) =>
                  onChangeAgreement({
                    ...agreementState,
                    societyMoveIn: {
                      ...agreementState.societyMoveIn,
                      vehicleStickerApplied: e.target.checked,
                    },
                  })
                }
              />
              <span>Parking allotment &amp; vehicle sticker / FASTag gate access applied</span>
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <Label htmlFor="soc-lift-date">Service Lift Booking Date</Label>
              <Input
                id="soc-lift-date"
                type="date"
                value={agreementState.societyMoveIn.liftBookingDate ?? ''}
                onChange={(e) =>
                  onChangeAgreement({
                    ...agreementState,
                    societyMoveIn: {
                      ...agreementState.societyMoveIn,
                      liftBookingDate: e.target.value || null,
                    },
                  })
                }
              />
            </div>
            <div>
              <Label htmlFor="soc-charges">Move-In Charges (₹)</Label>
              <Input
                id="soc-charges"
                type="number"
                min={0}
                value={agreementState.societyMoveIn.moveInChargesInr}
                onChange={(e) =>
                  onChangeAgreement({
                    ...agreementState,
                    societyMoveIn: {
                      ...agreementState.societyMoveIn,
                      moveInChargesInr: Math.max(0, Number(e.target.value) || 0),
                    },
                  })
                }
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="soc-timing">Permitted Move Timing Window</Label>
              <Input
                id="soc-timing"
                value={agreementState.societyMoveIn.moveTimingWindow}
                onChange={(e) =>
                  onChangeAgreement({
                    ...agreementState,
                    societyMoveIn: {
                      ...agreementState.societyMoveIn,
                      moveTimingWindow: e.target.value,
                    },
                  })
                }
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="soc-notes">Society Office Notes</Label>
              <Textarea
                id="soc-notes"
                rows={2}
                value={agreementState.societyMoveIn.notes}
                onChange={(e) =>
                  onChangeAgreement({
                    ...agreementState,
                    societyMoveIn: { ...agreementState.societyMoveIn, notes: e.target.value },
                  })
                }
              />
            </div>
          </div>
        </Card>

        <Card className="p-4 space-y-3">
          <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5 border-b border-border pb-2.5">
            <AlertTriangle className="h-4 w-4 text-amber-500" />
            <span>5. First-Week Issues Log with Landlord ({agreementState.firstWeekIssues.length})</span>
          </h4>
          <p className="text-xs text-muted-foreground">
            Log snagging defects within 7 days of move-in with photos so repairs are covered by owner and never deducted on exit.
          </p>

          {agreementState.firstWeekIssues.length > 0 && (
            <div className="divide-y divide-border rounded-lg border border-border">
              {agreementState.firstWeekIssues.map((iss) => (
                <div key={iss.id} className="p-2.5 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-medium text-foreground">
                      {iss.title}{' '}
                      <span className="text-muted-foreground font-normal">
                        ({iss.category} · {iss.reportedOn})
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Select
                        className="h-7 text-[11px] w-28"
                        value={iss.status}
                        onChange={(e) =>
                          onChangeAgreement({
                            ...agreementState,
                            firstWeekIssues: agreementState.firstWeekIssues.map((x) =>
                              x.id === iss.id
                                ? { ...x, status: e.target.value as FirstWeekIssueItem['status'] }
                                : x,
                            ),
                          })
                        }
                      >
                        <option value="open">Open</option>
                        <option value="acknowledged">Acknowledged</option>
                        <option value="resolved">Resolved</option>
                      </Select>
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() =>
                          onChangeAgreement({
                            ...agreementState,
                            firstWeekIssues: agreementState.firstWeekIssues.filter(
                              (x) => x.id !== iss.id,
                            ),
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <Input
                    className="h-7 text-xs"
                    placeholder="Landlord response / fix date..."
                    value={iss.landlordResponse}
                    onChange={(e) =>
                      onChangeAgreement({
                        ...agreementState,
                        firstWeekIssues: agreementState.firstWeekIssues.map((x) =>
                          x.id === iss.id ? { ...x, landlordResponse: e.target.value } : x,
                        ),
                      })
                    }
                  />
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <Input
              value={issueTitle}
              onChange={(e) => setIssueTitle(e.target.value)}
              placeholder="e.g., Master bath geyser trip"
              className="sm:col-span-2"
            />
            <Select
              value={issueCategory}
              onChange={(e) => setIssueCategory(e.target.value as FirstWeekIssueItem['category'])}
            >
              <option value="plumbing">Plumbing</option>
              <option value="electrical">Electrical</option>
              <option value="appliances">Appliances</option>
              <option value="carpentry">Carpentry</option>
              <option value="cleaning">Cleaning</option>
              <option value="society">Society</option>
              <option value="other">Other</option>
            </Select>
            <Button variant="outline" size="sm" onClick={addFirstWeekIssue}>
              <Plus className="h-3.5 w-3.5" />
              <span>Log Issue</span>
            </Button>
            <Input
              value={issueRef}
              onChange={(e) => setIssueRef(e.target.value)}
              placeholder="Optional Vault photo ref"
              className="sm:col-span-4"
            />
          </div>
        </Card>
      </div>
    </div>
  );
};
