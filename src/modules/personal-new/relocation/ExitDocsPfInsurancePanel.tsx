import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  FileCheck2,
  Info,
  Landmark,
  Save,
  Shield,
} from 'lucide-react';
import {
  Button,
  Card,
  Input,
  Label,
  Select,
  StatusText,
  Textarea,
} from '../../../components/ui/primitives';
import type { ExitSettlementReferenceData } from '../../../lib/admin-types';
import {
  type ExitTaxDocumentItem,
  type Form12bSummaryState,
  type InsuranceBenefitsState,
  type PfUanChecklistState,
} from '../../../lib/relocation-exit-engine';
import { formatINR } from '../../../lib/utils';
import type { ExitPlanDto } from './exitTypes';

interface ExitDocsPfInsurancePanelProps {
  mode: 'tax_docs' | 'pf_uan' | 'insurance';
  exitPlan: ExitPlanDto;
  referenceData: ExitSettlementReferenceData;
  onSaveSection: (patch: Record<string, unknown>, successMsg: string) => Promise<void>;
}

export const ExitDocsPfInsurancePanel: React.FC<ExitDocsPfInsurancePanelProps> = ({
  mode,
  exitPlan,
  referenceData,
  onSaveSection,
}) => {
  const [docs, setDocs] = useState<ExitTaxDocumentItem[]>(exitPlan.tax_documents);
  const [form12b, setForm12b] = useState<Form12bSummaryState>(exitPlan.form12b_summary);
  const [pf, setPf] = useState<PfUanChecklistState>(exitPlan.pf_uan_checklist);
  const [ins, setIns] = useState<InsuranceBenefitsState>(exitPlan.insurance_benefits);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDocs(exitPlan.tax_documents);
    setForm12b(exitPlan.form12b_summary);
    setPf(exitPlan.pf_uan_checklist);
    setIns(exitPlan.insurance_benefits);
  }, [exitPlan]);

  const handleSave = async (patch: Record<string, unknown>, msg: string) => {
    setSaving(true);
    try {
      await onSaveSection(patch, msg);
    } finally {
      setSaving(false);
    }
  };

  if (mode === 'tax_docs') {
    const missingCount = docs.filter((d) => d.status !== 'received_in_vault').length;
    return (
      <div className="space-y-5">
        <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
          <Info className="h-4 w-4 text-primary shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="leading-relaxed">
              <strong className="text-foreground">Reference Tax Year {referenceData.taxForms.fy} (Verify):</strong>{' '}
              {referenceData.taxForms.form16Label} — confirm notified form numbers under the Income-tax Act, 2025 for your assessment year (last verified{' '}
              <span className="font-mono">{referenceData.taxForms.lastVerified}</span>).
            </p>
            <p className="leading-relaxed">
              Store every exit document encrypted in the{' '}
              <a href="/personal/vault" className="text-primary underline underline-offset-2">
                Vault
              </a>{' '}
              and link the Vault reference here (do not store unmasked PAN/Aadhaar in notes).
            </p>
          </div>
        </div>

        {/* Exit Documents Checklist */}
        <Card className="overflow-hidden">
          <div className="border-b border-border px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <FileCheck2 className="h-4 w-4 text-primary" />
                <span>Mandatory Exit &amp; Tax Documents</span>
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {missingCount === 0
                  ? 'All exit documents received and linked to Vault.'
                  : `${missingCount} document(s) still missing or pending — reminders will alert you automatically.`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <a
                href="/personal/money/tax-tds"
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
              >
                <span>Open Tax &amp; TDS</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <Button
                size="sm"
                disabled={saving}
                onClick={() =>
                  void handleSave(
                    { tax_documents: docs, form12b_summary: form12b },
                    'Saved exit documents & Form 12B summary.',
                  )
                }
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? 'Saving...' : 'Save Changes'}</span>
              </Button>
            </div>
          </div>

          <div className="divide-y divide-border">
            {docs.map((doc, idx) => (
              <div
                key={doc.key}
                className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-3 items-start"
              >
                <div className="lg:col-span-5">
                  <div className="text-sm font-medium text-foreground">{doc.label}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    Expected within ~{doc.dueAfterLwdDays}d of LWD · {doc.notes}
                  </div>
                </div>
                <div className="lg:col-span-3">
                  <Select
                    value={doc.status}
                    onChange={(e) => {
                      const next = [...docs];
                      next[idx] = {
                        ...doc,
                        status: e.target.value as ExitTaxDocumentItem['status'],
                      };
                      setDocs(next);
                    }}
                    aria-label={`Status for ${doc.label}`}
                    className="h-9 text-xs"
                  >
                    <option value="missing">Missing</option>
                    <option value="requested">Requested from HR</option>
                    <option value="received_in_vault">Received &amp; Linked in Vault</option>
                  </Select>
                </div>
                <div className="lg:col-span-4">
                  <Input
                    value={doc.vaultRef}
                    onChange={(e) => {
                      const next = [...docs];
                      next[idx] = { ...doc, vaultRef: e.target.value };
                      setDocs(next);
                    }}
                    placeholder="Vault item ID or link (e.g., vault:relieving-2026)"
                    className="h-9 text-xs"
                    aria-label={`Vault slot reference for ${doc.label}`}
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* Form 12B Previous Employer Income Summary */}
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                {referenceData.taxForms.form12bLabel}
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Share this mid-year previous-employer income summary with your new employer&apos;s payroll so TDS slabs are not double-counted (prevents surprise advance-tax demand).
              </p>
            </div>
            <a
              href="/personal/money/tax-tds"
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
            >
              <span>Project F&amp;F in Tax &amp; TDS</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div>
              <Label htmlFor="f12b-fy">Financial Year</Label>
              <Input
                id="f12b-fy"
                value={form12b.financialYear}
                onChange={(e) => setForm12b({ ...form12b, financialYear: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="f12b-gross">Gross Salary (₹)</Label>
              <Input
                id="f12b-gross"
                type="number"
                min="0"
                value={form12b.grossSalaryInr}
                onChange={(e) =>
                  setForm12b({ ...form12b, grossSalaryInr: Number(e.target.value) || 0 })
                }
              />
            </div>
            <div>
              <Label htmlFor="f12b-exempt">Exempt Allowances (₹)</Label>
              <Input
                id="f12b-exempt"
                type="number"
                min="0"
                value={form12b.exemptAllowancesInr}
                onChange={(e) =>
                  setForm12b({ ...form12b, exemptAllowancesInr: Number(e.target.value) || 0 })
                }
              />
            </div>
            <div>
              <Label htmlFor="f12b-pt">Prof. Tax (₹)</Label>
              <Input
                id="f12b-pt"
                type="number"
                min="0"
                value={form12b.professionalTaxInr}
                onChange={(e) =>
                  setForm12b({ ...form12b, professionalTaxInr: Number(e.target.value) || 0 })
                }
              />
            </div>
            <div>
              <Label htmlFor="f12b-tds">TDS Deducted (₹)</Label>
              <Input
                id="f12b-tds"
                type="number"
                min="0"
                value={form12b.tdsDeductedInr}
                onChange={(e) =>
                  setForm12b({ ...form12b, tdsDeductedInr: Number(e.target.value) || 0 })
                }
              />
            </div>
            <div>
              <Label htmlFor="f12b-epf">Employee EPF (₹)</Label>
              <Input
                id="f12b-epf"
                type="number"
                min="0"
                value={form12b.employeePfInr}
                onChange={(e) =>
                  setForm12b({ ...form12b, employeePfInr: Number(e.target.value) || 0 })
                }
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={form12b.sharedWithNewEmployer}
                onChange={(e) =>
                  setForm12b({ ...form12b, sharedWithNewEmployer: e.target.checked })
                }
              />
              <span>Form 12B / previous-employer income summary shared with new employer payroll</span>
            </label>
            <div className="text-xs text-muted-foreground tabular-nums">
              Net taxable base estimate:{' '}
              <strong className="text-foreground">
                {formatINR(
                  Math.max(
                    0,
                    form12b.grossSalaryInr -
                      form12b.exemptAllowancesInr -
                      form12b.professionalTaxInr,
                  ),
                )}
              </strong>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  if (mode === 'pf_uan') {
    return (
      <div className="space-y-5">
        {/* Do not withdraw callout */}
        <Card className="p-4 border-amber-500/40 bg-amber-500/5 space-y-1.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>Do Not Withdraw EPF If Continuing to Work (Transfer Instead)</span>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            {referenceData.epfo.doNotWithdrawNote}
          </p>
          <p className="text-xs text-muted-foreground leading-relaxed">
            <strong className="text-foreground">Transfer path ({referenceData.epfo.transferFormName} · Verify):</strong>{' '}
            {referenceData.epfo.autoTransferNote} (verified{' '}
            <span className="font-mono">{referenceData.epfo.lastVerified}</span>).
          </p>
        </Card>

        <Card className="p-4 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <Landmark className="h-4 w-4 text-primary" />
                <span>EPF &amp; UAN Transfer Tracker</span>
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Data minimisation: enter only the last 4 digits of UAN and Claim ID (full numbers are masked automatically).
              </p>
            </div>
            <Button
              size="sm"
              disabled={saving}
              onClick={() =>
                void handleSave(
                  { pf_uan_checklist: pf },
                  'Saved PF & UAN checklist (IDs minimised to last 4 digits).',
                )
              }
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save PF & UAN'}</span>
            </Button>
          </div>

          {/* Checklist checkboxes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              {
                key: 'uanActive' as const,
                label: 'UAN activated & mobile number linked on EPFO Unified Member Portal',
              },
              {
                key: 'kycSeeded' as const,
                label: 'Aadhaar, PAN & Bank IFSC KYC seeded and verified in EPFO profile',
              },
              {
                key: 'employerExitDateFiled' as const,
                label: 'Employer Date of Exit (DOE) filed and matches Relieving Letter',
              },
              {
                key: 'nominationUpdated' as const,
                label: 'EPFO e-Nomination updated with family nominee shares',
              },
              {
                key: 'duplicateUanChecked' as const,
                label: 'Checked for duplicate UANs across prior employers & merged if needed',
              },
            ].map((item) => (
              <label
                key={item.key}
                className="flex items-start gap-2.5 rounded-md border border-border p-3 text-xs text-foreground cursor-pointer hover:bg-muted/20"
              >
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={Boolean(pf[item.key])}
                  onChange={(e) => setPf({ ...pf, [item.key]: e.target.checked })}
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <Label htmlFor="pf-uan-last4">UAN (last 4 digits only)</Label>
              <Input
                id="pf-uan-last4"
                value={pf.uanLast4}
                onChange={(e) => setPf({ ...pf, uanLast4: e.target.value })}
                placeholder="XXXX-1234"
              />
            </div>
            <div>
              <Label htmlFor="pf-doe">Employer Exit Date</Label>
              <Input
                id="pf-doe"
                type="date"
                value={pf.employerExitDate ?? ''}
                onChange={(e) => setPf({ ...pf, employerExitDate: e.target.value || null })}
              />
            </div>
            <div>
              <Label htmlFor="pf-mode">Transfer Mode</Label>
              <Select
                id="pf-mode"
                value={pf.transferMode}
                onChange={(e) =>
                  setPf({
                    ...pf,
                    transferMode: e.target.value as PfUanChecklistState['transferMode'],
                  })
                }
              >
                <option value="not_started">Not Started</option>
                <option value="form_13">Form 13 (EPFO Member Portal)</option>
                <option value="auto_transfer">Auto-Transfer (Verify EPFO status)</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="pf-claim-last4">Claim ID (last 4 digits)</Label>
              <Input
                id="pf-claim-last4"
                value={pf.claimIdLast4}
                onChange={(e) => setPf({ ...pf, claimIdLast4: e.target.value })}
                placeholder="XXXX-5678"
              />
            </div>
            <div>
              <Label htmlFor="pf-status">Transfer Claim Status</Label>
              <Select
                id="pf-status"
                value={pf.claimStatus}
                onChange={(e) =>
                  setPf({
                    ...pf,
                    claimStatus: e.target.value as PfUanChecklistState['claimStatus'],
                  })
                }
              >
                <option value="not_started">Not Started</option>
                <option value="submitted">Submitted</option>
                <option value="employer_approved">Employer Approved</option>
                <option value="epfo_settled">EPFO Settled</option>
                <option value="rejected">Rejected (Action Needed)</option>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="pf-dup">Duplicate UAN / Trust (Exempted Establishment) Notes</Label>
              <Input
                id="pf-dup"
                value={pf.duplicateUanAction}
                onChange={(e) => setPf({ ...pf, duplicateUanAction: e.target.value })}
                placeholder="e.g., Old employer has private PF trust; Annexure K required"
              />
            </div>
            <div>
              <Label htmlFor="pf-notes">Additional PF Notes (no raw ID numbers)</Label>
              <Input
                id="pf-notes"
                value={pf.notes}
                onChange={(e) => setPf({ ...pf, notes: e.target.value })}
                placeholder="e.g., Verified EPS service history continuity"
              />
            </div>
          </div>
        </Card>
      </div>
    );
  }

  // mode === 'insurance'
  return (
    <div className="space-y-5">
      <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
        <Shield className="h-4 w-4 text-primary shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong className="text-foreground">Avoid any health cover gap between employers.</strong>{' '}
          Corporate group health cover usually stops on your Last Working Day. Initiate group-to-individual portability (typically 30–45 days before exit — verify with insurer) or secure a personal family floater before leaving.
        </p>
      </div>

      <Card className="p-4 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Insurance &amp; Benefits Gap Planner
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Track group policy end dates, personal gap cover, new employer enrolment window, NPS, and ESOP/RSU timelines.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="/personal/money/insurance"
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
            >
              <span>Open Insurance</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <Button
              size="sm"
              disabled={saving}
              onClick={() =>
                void handleSave(
                  { insurance_benefits: ins },
                  'Saved Insurance & Benefits gap plan.',
                )
              }
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save Benefits'}</span>
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <Label htmlFor="ins-health-end">Group Health End Date</Label>
            <Input
              id="ins-health-end"
              type="date"
              value={ins.groupHealthEndDate ?? ''}
              onChange={(e) => setIns({ ...ins, groupHealthEndDate: e.target.value || null })}
            />
          </div>
          <div>
            <Label htmlFor="ins-life-end">Group Term Life End Date</Label>
            <Input
              id="ins-life-end"
              type="date"
              value={ins.groupLifeEndDate ?? ''}
              onChange={(e) => setIns({ ...ins, groupLifeEndDate: e.target.value || null })}
            />
          </div>
          <div>
            <Label htmlFor="ins-acc-end">Group Accident End Date</Label>
            <Input
              id="ins-acc-end"
              type="date"
              value={ins.groupAccidentEndDate ?? ''}
              onChange={(e) => setIns({ ...ins, groupAccidentEndDate: e.target.value || null })}
            />
          </div>
          <div>
            <Label htmlFor="ins-new-enrol">New Employer Enrolment Deadline</Label>
            <Input
              id="ins-new-enrol"
              type="date"
              value={ins.newEmployerEnrolmentDeadline ?? ''}
              onChange={(e) =>
                setIns({ ...ins, newEmployerEnrolmentDeadline: e.target.value || null })
              }
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <div className="lg:col-span-2">
            <Label htmlFor="ins-gap-plan">Gap-Cover Plan (Portability or Individual Policy)</Label>
            <Input
              id="ins-gap-plan"
              value={ins.gapCoverPlan}
              onChange={(e) => setIns({ ...ins, gapCoverPlan: e.target.value })}
              placeholder="e.g., Personal ₹15L family floater active + parents cover ported before LWD"
            />
          </div>
          <div className="flex items-end pb-1">
            <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={ins.gapCoverSecured}
                onChange={(e) => setIns({ ...ins, gapCoverSecured: e.target.checked })}
              />
              <span>Gap cover confirmed active</span>
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <Label htmlFor="ins-nps-status">Corporate NPS Transition</Label>
            <Select
              id="ins-nps-status"
              value={ins.npsStatus}
              onChange={(e) =>
                setIns({
                  ...ins,
                  npsStatus: e.target.value as InsuranceBenefitsState['npsStatus'],
                })
              }
            >
              <option value="not_applicable">Not Applicable</option>
              <option value="corporate_to_all_citizen">
                Shift Corporate NPS → All Citizen Model
              </option>
              <option value="shifting_to_new_employer">
                Shift Corporate NPS → New Employer POP
              </option>
              <option value="completed">NPS Shift Completed</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="ins-pran">NPS PRAN (last 4 digits only)</Label>
            <Input
              id="ins-pran"
              value={ins.npsPranLast4}
              onChange={(e) => setIns({ ...ins, npsPranLast4: e.target.value })}
              placeholder="XXXX-9012"
            />
          </div>
          <div className="flex items-end">
            <StatusText tone={ins.gapCoverSecured ? 'ok' : 'warn'}>
              {ins.gapCoverSecured
                ? 'Personal gap cover marked secured'
                : 'Reminder active until gap cover is confirmed'}
            </StatusText>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div>
            <Label htmlFor="ins-share">Share Plans / ESOP / RSU Exercise Window &amp; Vesting Notes</Label>
            <Textarea
              id="ins-share"
              value={ins.sharePlanNotes}
              onChange={(e) => setIns({ ...ins, sharePlanNotes: e.target.value })}
              placeholder="e.g., Vested options exercise window closes 90 days post-LWD; confirm perquisite TDS treatment..."
            />
          </div>
          <div>
            <Label htmlFor="ins-notes">Other Benefits Notes (Meal cards, super-top-up, car lease)</Label>
            <Textarea
              id="ins-notes"
              value={ins.notes}
              onChange={(e) => setIns({ ...ins, notes: e.target.value })}
              placeholder="e.g., Redeem meal card balance before deactivation; close corporate car lease..."
            />
          </div>
        </div>
      </Card>
    </div>
  );
};
