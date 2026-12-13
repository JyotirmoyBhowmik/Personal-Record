import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  CheckSquare,
  ExternalLink,
  FileCheck2,
  KeyRound,
  Lock,
  Save,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, Label, Select } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import type {
  BeforeJoiningDocs,
  BgvStatus,
  BgvTracker,
  DayOneWeekOnePlan,
  HrDocStatus,
  ItPrivilegedAccessPlan,
} from '../../../lib/relocation-joining-engine';

interface Props {
  planId: string;
  beforeJoiningDocs: BeforeJoiningDocs;
  bgvTracker: BgvTracker;
  dayOneWeekOne: DayOneWeekOnePlan;
  insuranceEnrolmentDeadline: string | null;
  itRoleMode: boolean;
  itPrivilegedAccess: ItPrivilegedAccessPlan;
  linkedSummary: {
    runbooksCount: number;
    changesCount: number;
    kbArticlesCount: number;
  };
  onRefresh: () => Promise<void>;
}

const HR_DOC_STATUS_LABELS: Record<HrDocStatus, string> = {
  missing: 'Missing',
  ready: 'Ready in Vault',
  submitted: 'Submitted to HR',
  verified: 'Verified',
  not_applicable: 'N/A',
};

const BGV_STATUS_LABELS: Record<BgvStatus, string> = {
  not_started: 'Not started',
  initiated: 'Initiated',
  in_progress: 'In progress',
  insufficiency: 'Insufficiency raised',
  cleared: 'Cleared',
};

export const JoiningOnboardingPanel: React.FC<Props> = ({
  planId,
  beforeJoiningDocs,
  bgvTracker,
  dayOneWeekOne,
  insuranceEnrolmentDeadline,
  itRoleMode,
  itPrivilegedAccess,
  linkedSummary,
  onRefresh,
}) => {
  const [docs, setDocs] = useState<BeforeJoiningDocs>(beforeJoiningDocs);
  const [bgv, setBgv] = useState<BgvTracker>(bgvTracker);
  const [dayOne, setDayOne] = useState<DayOneWeekOnePlan>(dayOneWeekOne);
  const [insDeadline, setInsDeadline] = useState<string>(insuranceEnrolmentDeadline ?? '');
  const [itMode, setItMode] = useState<boolean>(itRoleMode);
  const [itAccess, setItAccess] = useState<ItPrivilegedAccessPlan>(itPrivilegedAccess);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDocs(beforeJoiningDocs);
    setBgv(bgvTracker);
    setDayOne(dayOneWeekOne);
    setInsDeadline(insuranceEnrolmentDeadline ?? '');
    setItMode(itRoleMode);
    setItAccess(itPrivilegedAccess);
  }, [
    planId,
    beforeJoiningDocs,
    bgvTracker,
    dayOneWeekOne,
    insuranceEnrolmentDeadline,
    itRoleMode,
    itPrivilegedAccess,
  ]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/relocation/joining', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert_joining_plan',
          planId,
          before_joining_docs: docs,
          bgv_tracker: bgv,
          day_one_week_one: dayOne,
          insurance_enrolment_deadline: insDeadline || null,
          it_role_mode: itMode,
          it_privileged_access: itAccess,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not save onboarding details.');
        return;
      }
      toast.success('Saved Joining & Onboarding checklist.');
      await onRefresh();
    } catch {
      toast.error('Network error saving onboarding checklist.');
    } finally {
      setSaving(false);
    }
  };

  const day1Items = dayOne.items.filter((i) => i.window === 'day1');
  const week1Items = dayOne.items.filter((i) => i.window === 'week1');
  const dayOneDone = dayOne.items.filter((i) => i.done).length;

  return (
    <div className="space-y-5">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-muted-foreground">
          Day 1 &amp; Week 1 completion:{' '}
          <strong className="font-mono tabular-nums text-foreground">
            {dayOneDone}/{dayOne.items.length}
          </strong>
          {insDeadline && (
            <>
              {' '}· Insurance enrolment cut-off:{' '}
              <strong className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                {insDeadline}
              </strong>
            </>
          )}
        </div>
        <Button size="sm" disabled={saving} onClick={() => void handleSave()}>
          <Save className="h-3.5 w-3.5" />
          <span>{saving ? 'Saving...' : 'Save Onboarding Plan'}</span>
        </Button>
      </div>

      {/* Before Joining: HR Documents + BGV Tracker */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="p-4 lg:col-span-2 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <FileCheck2 className="h-4 w-4 text-primary" />
                <span>Before Joining — Documents for HR</span>
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Keep full PDFs encrypted in Vault and record only last 4 digits of UAN &amp; salary bank here.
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-2 border-b border-border">
            <div>
              <Label htmlFor="join-uan-last4">UAN (Last 4 digits only)</Label>
              <Input
                id="join-uan-last4"
                value={docs.uanLast4}
                onChange={(e) => setDocs({ ...docs, uanLast4: e.target.value })}
                placeholder="e.g., 8912 (auto-masked to XXXX-8912)"
                className="font-mono"
              />
            </div>
            <div>
              <Label htmlFor="join-bank-last4">Salary Bank A/C (Last 4 digits only)</Label>
              <Input
                id="join-bank-last4"
                value={docs.salaryBankLast4}
                onChange={(e) => setDocs({ ...docs, salaryBankLast4: e.target.value })}
                placeholder="e.g., 3409 (auto-masked to XXXX-3409)"
                className="font-mono"
              />
            </div>
          </div>

          <div className="divide-y divide-border">
            {docs.items.map((item, idx) => (
              <div
                key={item.key}
                className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <span className="font-medium text-foreground flex-1">{item.label}</span>
                <div className="flex items-center gap-2 shrink-0">
                  <Input
                    value={item.vaultRef}
                    onChange={(e) => {
                      const next = [...docs.items];
                      next[idx] = { ...item, vaultRef: e.target.value };
                      setDocs({ ...docs, items: next });
                    }}
                    placeholder="Vault ref / label"
                    className="h-7 text-xs w-32"
                  />
                  <Select
                    value={item.status}
                    onChange={(e) => {
                      const next = [...docs.items];
                      next[idx] = { ...item, status: e.target.value as HrDocStatus };
                      setDocs({ ...docs, items: next });
                    }}
                    className="h-7 text-xs w-32"
                  >
                    {(Object.keys(HR_DOC_STATUS_LABELS) as HrDocStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {HR_DOC_STATUS_LABELS[st]}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* BGV Tracker */}
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-primary" />
            <span>Background Verification (BGV)</span>
          </h3>
          <div className="space-y-2.5">
            <div>
              <Label htmlFor="bgv-vendor">BGV Vendor</Label>
              <Input
                id="bgv-vendor"
                value={bgv.vendorName}
                onChange={(e) => setBgv({ ...bgv, vendorName: e.target.value })}
                placeholder="e.g., First Advantage / AuthBridge / HireRight"
              />
            </div>
            <div>
              <Label htmlFor="bgv-case">Case Ref (Last 4 only)</Label>
              <Input
                id="bgv-case"
                value={bgv.caseRefLast4}
                onChange={(e) => setBgv({ ...bgv, caseRefLast4: e.target.value })}
                placeholder="Last 4 digits"
                className="font-mono"
              />
            </div>
            <div>
              <Label htmlFor="bgv-status">BGV Status</Label>
              <Select
                id="bgv-status"
                value={bgv.status}
                onChange={(e) => setBgv({ ...bgv, status: e.target.value as BgvStatus })}
              >
                {(Object.keys(BGV_STATUS_LABELS) as BgvStatus[]).map((st) => (
                  <option key={st} value={st}>
                    {BGV_STATUS_LABELS[st]}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label htmlFor="bgv-init">Initiated On</Label>
                <Input
                  id="bgv-init"
                  type="date"
                  value={bgv.initiatedOn}
                  onChange={(e) => setBgv({ ...bgv, initiatedOn: e.target.value })}
                  className="font-mono tabular-nums"
                />
              </div>
              <div>
                <Label htmlFor="bgv-target">Target Clear Date</Label>
                <Input
                  id="bgv-target"
                  type="date"
                  value={bgv.targetCompletionDate}
                  onChange={(e) => setBgv({ ...bgv, targetCompletionDate: e.target.value })}
                  className="font-mono tabular-nums"
                />
              </div>
            </div>
            <div className="pt-1 space-y-1.5 text-xs">
              <div className="font-medium text-muted-foreground">Verification Checks Cleared</div>
              {(
                [
                  ['employment', 'Previous Employment'],
                  ['education', 'Education'],
                  ['address', 'Current & Permanent Address'],
                  ['identity', 'Identity'],
                  ['courtRecord', 'Court / Criminal Record'],
                ] as const
              ).map(([k, lbl]) => (
                <label key={k} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bgv.checks[k]}
                    onChange={(e) =>
                      setBgv({ ...bgv, checks: { ...bgv.checks, [k]: e.target.checked } })
                    }
                  />
                  <span>{lbl}</span>
                </label>
              ))}
            </div>
            <div>
              <Label htmlFor="bgv-notes">Discrepancies / Follow-up Notes</Label>
              <Input
                id="bgv-notes"
                value={bgv.discrepancyNotes}
                onChange={(e) => setBgv({ ...bgv, discrepancyNotes: e.target.value })}
                placeholder="Any pending document clarifications..."
              />
            </div>
          </div>
        </Card>
      </div>

      {/* Day 1 & Week 1 Checklist + Insurance Cut-Off */}
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <CheckSquare className="h-4 w-4 text-primary" />
              <span>Day 1 &amp; Week 1 Onboarding Checklist</span>
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Set up authenticator &amp; MFA on your new/primary phone first, and enrol dependants in group health insurance before the cut-off.
            </p>
          </div>
          <div className="w-56">
            <Label htmlFor="ins-enrol-cutoff">Insurance Enrolment Cut-Off Date</Label>
            <Input
              id="ins-enrol-cutoff"
              type="date"
              value={insDeadline}
              onChange={(e) => setInsDeadline(e.target.value)}
              className="font-mono tabular-nums"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-foreground">Day 1 Essentials</div>
            <div className="divide-y divide-border border border-border rounded-md">
              {day1Items.map((item) => {
                const realIdx = dayOne.items.findIndex((i) => i.key === item.key);
                return (
                  <label
                    key={item.key}
                    className="flex items-start gap-2.5 px-3 py-2 text-xs hover:bg-muted/20 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={item.done}
                      onChange={(e) => {
                        const next = [...dayOne.items];
                        next[realIdx] = { ...item, done: e.target.checked };
                        setDayOne({ ...dayOne, items: next });
                      }}
                    />
                    <span className={item.done ? 'line-through text-muted-foreground' : 'text-foreground'}>
                      {item.label}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-foreground">Week 1 Setup &amp; Benefits</div>
            <div className="divide-y divide-border border border-border rounded-md">
              {week1Items.map((item) => {
                const realIdx = dayOne.items.findIndex((i) => i.key === item.key);
                return (
                  <label
                    key={item.key}
                    className="flex items-start gap-2.5 px-3 py-2 text-xs hover:bg-muted/20 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={item.done}
                      onChange={(e) => {
                        const next = [...dayOne.items];
                        next[realIdx] = { ...item, done: e.target.checked };
                        setDayOne({ ...dayOne, items: next });
                      }}
                    />
                    <span className={item.done ? 'line-through text-muted-foreground' : 'text-foreground'}>
                      {item.label}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      </Card>

      {/* Security Habits + IT Role Privileged Access */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <Lock className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <span>Workplace Security Habits</span>
          </h3>
          <p className="text-xs text-muted-foreground">
            Strict separation between personal and corporate identity protects both you and your employer during onboarding and future offboarding.
          </p>
          <div className="space-y-2 text-xs">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={dayOne.securityHabits.noPasswordReuse}
                onChange={(e) =>
                  setDayOne({
                    ...dayOne,
                    securityHabits: { ...dayOne.securityHabits, noPasswordReuse: e.target.checked },
                  })
                }
              />
              <span>
                <strong>No password reuse:</strong> every work SSO, VPN, and service password is unique and generated fresh.
              </span>
            </label>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={dayOne.securityHabits.companyPasswordManager}
                onChange={(e) =>
                  setDayOne({
                    ...dayOne,
                    securityHabits: {
                      ...dayOne.securityHabits,
                      companyPasswordManager: e.target.checked,
                    },
                  })
                }
              />
              <span>
                <strong>Use company password manager:</strong> store work credentials only in the employer-approved password manager (never in personal browser sync).
              </span>
            </label>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={dayOne.securityHabits.separatePersonalWorkAccounts}
                onChange={(e) =>
                  setDayOne({
                    ...dayOne,
                    securityHabits: {
                      ...dayOne.securityHabits,
                      separatePersonalWorkAccounts: e.target.checked,
                    },
                  })
                }
              />
              <span>
                <strong>Keep personal and work accounts strictly separate:</strong> no personal cloud drives, personal email login, or personal banking on company devices.
              </span>
            </label>
          </div>
        </Card>

        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <KeyRound className="h-4 w-4 text-primary" />
              <span>IT / Engineering Roles — Privileged Access</span>
            </h3>
            <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={itMode}
                onChange={(e) => setItMode(e.target.checked)}
              />
              <span>IT Role</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs border-b border-border pb-2.5">
            <a
              href="/professional/cloud-platform/operations"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              <Terminal className="h-3.5 w-3.5" />
              <span>
                Operations ({linkedSummary.runbooksCount} runbooks · {linkedSummary.changesCount} change plans)
              </span>
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href="/professional/productivity-knowledge/knowledge-base"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>Knowledge Base ({linkedSummary.kbArticlesCount} notes)</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          {!itMode ? (
            <p className="text-xs text-muted-foreground">
              Enable <strong>IT Role</strong> above to track privileged access (PAM, break-glass, production approval workflows) alongside Operations runbooks and Knowledge Base documentation.
            </p>
          ) : (
            <div className="space-y-2.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <Label htmlFor="it-pam">PAM / Bastion Tool</Label>
                  <Input
                    id="it-pam"
                    value={itAccess.pamTool}
                    onChange={(e) => setItAccess({ ...itAccess, pamTool: e.target.value })}
                    placeholder="e.g., CyberArk / Teleport / AWS IAM Identity Center"
                  />
                </div>
                <div>
                  <Label htmlFor="it-chg">Change Approval Workflow</Label>
                  <Input
                    id="it-chg"
                    value={itAccess.changeApprovalWorkflow}
                    onChange={(e) =>
                      setItAccess({ ...itAccess, changeApprovalWorkflow: e.target.value })
                    }
                    placeholder="e.g., ServiceNow CAB / GitHub PR + 2 reviewers"
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="it-bg">Break-Glass Procedure &amp; Audit Notes</Label>
                <Input
                  id="it-bg"
                  value={itAccess.breakGlassProcedure}
                  onChange={(e) => setItAccess({ ...itAccess, breakGlassProcedure: e.target.value })}
                  placeholder="How emergency elevation is requested, approved & audited..."
                />
              </div>
              <div className="space-y-1.5 pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={itAccess.prodReadOnlyFirst}
                    onChange={(e) =>
                      setItAccess({ ...itAccess, prodReadOnlyFirst: e.target.checked })
                    }
                  />
                  <span>Request read-only / least-privilege access first before write/admin roles</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={itAccess.sshKeysHardwareBacked}
                    onChange={(e) =>
                      setItAccess({ ...itAccess, sshKeysHardwareBacked: e.target.checked })
                    }
                  />
                  <span>Hardware-backed MFA / FIDO2 / short-lived SSH certificates configured</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={itAccess.onCallRunbooksReviewed}
                    onChange={(e) =>
                      setItAccess({ ...itAccess, onCallRunbooksReviewed: e.target.checked })
                    }
                  />
                  <span>Reviewed core change plans &amp; incident runbooks in Operations</span>
                </label>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
};
