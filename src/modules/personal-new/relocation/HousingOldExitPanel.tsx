import React, { useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Wallet,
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
import {
  computeDepositSummary,
  computeNoticeDueDate,
  type DepositRefundStatus,
  type OldHomeExitState,
} from '../../../lib/relocation-housing-engine';
import { formatINR } from '../../../lib/utils';

interface HousingOldExitPanelProps {
  moveOutDate: string | null;
  originCity: string;
  state: OldHomeExitState;
  saving: boolean;
  syncingNetWorth: boolean;
  onChange: (next: OldHomeExitState) => void;
  onSave: (next?: OldHomeExitState) => Promise<void>;
  onSyncNetWorth: () => Promise<void>;
}

const NOTICE_STATUS_LABEL: Record<string, { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' }> = {
  not_set: { label: 'Move-out date not set', tone: 'neutral' },
  on_track: { label: 'On track', tone: 'ok' },
  due_soon: { label: 'Due within 7 days', tone: 'warn' },
  overdue: { label: 'Notice overdue', tone: 'danger' },
  sent: { label: 'Sent — awaiting ack', tone: 'warn' },
  acknowledged: { label: 'Acknowledged', tone: 'ok' },
};

export const HousingOldExitPanel: React.FC<HousingOldExitPanelProps> = ({
  moveOutDate,
  originCity,
  state,
  saving,
  syncingNetWorth,
  onChange,
  onSave,
  onSyncNetWorth,
}) => {
  const [newDeductionLabel, setNewDeductionLabel] = useState('');
  const [newDeductionAmt, setNewDeductionAmt] = useState('');
  const [newPhotoLabel, setNewPhotoLabel] = useState('');
  const [newPhotoRef, setNewPhotoRef] = useState('');

  const noticeSummary = useMemo(
    () =>
      computeNoticeDueDate({
        moveOutDate,
        leaseNoticePeriodDays: state.leaseNoticePeriodDays,
        customNoticeDueDate: state.customNoticeDueDate,
        noticeSentDate: state.noticeSentDate,
        noticeAcknowledged: state.noticeAcknowledged,
      }),
    [
      moveOutDate,
      state.leaseNoticePeriodDays,
      state.customNoticeDueDate,
      state.noticeSentDate,
      state.noticeAcknowledged,
    ],
  );

  const depositSummary = useMemo(() => computeDepositSummary(state.deposit), [state.deposit]);
  const noticeBadge = NOTICE_STATUS_LABEL[noticeSummary.status] ?? NOTICE_STATUS_LABEL.not_set;

  const settledCount = state.closureChecklist.filter((c) => c.settled).length;
  const totalClosureDues = state.closureChecklist.reduce((acc, c) => acc + (Number(c.finalDuesInr) || 0), 0);

  const handleCopyDraft = async () => {
    const rendered = state.noticeDraftMessage
      .replaceAll('<Landlord Name>', state.landlordName || 'Landlord')
      .replaceAll('<Move-Out Date>', moveOutDate || '[Move-Out Date]');
    try {
      await navigator.clipboard.writeText(rendered);
      toast.success('Copied landlord notice draft to clipboard.');
    } catch {
      toast.error('Unable to access clipboard.');
    }
  };

  const addDeduction = () => {
    const amt = Number(newDeductionAmt);
    if (!newDeductionLabel.trim() || !Number.isFinite(amt) || amt <= 0) {
      toast.error('Enter a deduction label and positive amount.');
      return;
    }
    const next: OldHomeExitState = {
      ...state,
      deposit: {
        ...state.deposit,
        deductions: [
          ...state.deposit.deductions,
          {
            id: `ded-${Date.now()}`,
            label: newDeductionLabel.trim(),
            amountInr: amt,
            disputed: false,
            notes: '',
          },
        ],
      },
    };
    onChange(next);
    setNewDeductionLabel('');
    setNewDeductionAmt('');
  };

  const addHandoverPhoto = () => {
    if (!newPhotoLabel.trim() || !newPhotoRef.trim()) {
      toast.error('Enter a photo label and Vault or Asset reference ID.');
      return;
    }
    const next: OldHomeExitState = {
      ...state,
      handoverInspection: {
        ...state.handoverInspection,
        photos: [
          ...state.handoverInspection.photos,
          {
            id: `hp-${Date.now()}`,
            label: newPhotoLabel.trim(),
            vaultOrAssetRef: newPhotoRef.trim(),
            capturedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
          },
        ],
      },
    };
    onChange(next);
    setNewPhotoLabel('');
    setNewPhotoRef('');
  };

  return (
    <div className="space-y-5">
      {/* Top Save Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            Old Home Exit {originCity ? `· ${originCity}` : ''}
          </h3>
          <p className="text-xs text-muted-foreground">
            Track landlord notice deadline, refundable deposit receivable, final meter readings, and key handover.
          </p>
        </div>
        <Button size="sm" disabled={saving} onClick={() => void onSave()}>
          <Save className="h-3.5 w-3.5" />
          <span>{saving ? 'Saving...' : 'Save Old Home Exit'}</span>
        </Button>
      </div>

      {/* 1. Notice to Landlord */}
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div>
            <h4 className="text-sm font-semibold text-foreground">1. Notice to Landlord</h4>
            <p className="text-xs text-muted-foreground">
              Due date auto-computed from plan Move-Out Date ({moveOutDate ?? 'not set in Edit Anchors'}).
            </p>
          </div>
          <Badge tone={noticeBadge.tone}>{noticeBadge.label}</Badge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <Label htmlFor="exit-landlord-name">Landlord / Owner Name</Label>
            <Input
              id="exit-landlord-name"
              value={state.landlordName}
              onChange={(e) => onChange({ ...state, landlordName: e.target.value })}
              placeholder="e.g., Ramesh Sharma"
            />
          </div>
          <div>
            <Label htmlFor="exit-notice-days">Lease Notice Period (days)</Label>
            <Input
              id="exit-notice-days"
              type="number"
              min={0}
              max={365}
              value={state.leaseNoticePeriodDays}
              onChange={(e) =>
                onChange({
                  ...state,
                  leaseNoticePeriodDays: Math.max(0, Number(e.target.value) || 0),
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="exit-computed-due">Notice Due Date (override optional)</Label>
            <Input
              id="exit-computed-due"
              type="date"
              value={state.customNoticeDueDate ?? noticeSummary.computedDueDate ?? ''}
              onChange={(e) =>
                onChange({
                  ...state,
                  customNoticeDueDate: e.target.value || null,
                })
              }
            />
            {noticeSummary.computedDueDate && (
              <div className="text-[11px] text-muted-foreground font-mono tabular-nums mt-1">
                Auto from move-out: {noticeSummary.computedDueDate}
              </div>
            )}
          </div>
          <div>
            <Label htmlFor="exit-notice-sent">Notice Sent Date</Label>
            <Input
              id="exit-notice-sent"
              type="date"
              value={state.noticeSentDate ?? ''}
              onChange={(e) =>
                onChange({
                  ...state,
                  noticeSentDate: e.target.value || null,
                })
              }
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={state.noticeAcknowledged}
              onChange={(e) =>
                onChange({
                  ...state,
                  noticeAcknowledged: e.target.checked,
                  noticeAcknowledgedDate: e.target.checked
                    ? state.noticeAcknowledgedDate ?? new Date().toISOString().slice(0, 10)
                    : null,
                })
              }
            />
            <span>Landlord acknowledged notice in writing (email / WhatsApp / signed letter)</span>
          </label>
          {state.noticeAcknowledged && (
            <Input
              type="date"
              aria-label="Acknowledgement date"
              className="w-40 h-8 text-xs"
              value={state.noticeAcknowledgedDate ?? ''}
              onChange={(e) =>
                onChange({ ...state, noticeAcknowledgedDate: e.target.value || null })
              }
            />
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="exit-notice-draft">Editable Notice Draft (never auto-sent)</Label>
            <Button variant="outline" size="sm" onClick={() => void handleCopyDraft()}>
              <Copy className="h-3.5 w-3.5" />
              <span>Copy Draft</span>
            </Button>
          </div>
          <Textarea
            id="exit-notice-draft"
            rows={5}
            value={state.noticeDraftMessage}
            onChange={(e) => onChange({ ...state, noticeDraftMessage: e.target.value })}
          />
        </div>
      </Card>

      {/* 2. Deposit Refund Tracker (Feeds Net Worth as Receivable) */}
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div>
            <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Wallet className="h-4 w-4 text-primary" />
              <span>2. Security Deposit Refund Tracker</span>
            </h4>
            <p className="text-xs text-muted-foreground">
              Tracks deductions and feeds the outstanding expected refund into Net Worth as a live receivable.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={syncingNetWorth}
              onClick={() => void onSyncNetWorth()}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingNetWorth ? 'animate-spin' : ''}`} />
              <span>
                {state.deposit.netWorthAccountId ? 'Update Net Worth Receivable' : 'Sync Receivable to Net Worth'}
              </span>
            </Button>
            <a
              href="/personal/money/net-worth"
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
            >
              <span>Open Net Worth</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        {/* Deposit Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 rounded-lg border border-border bg-muted/20 p-3">
          <div>
            <div className="text-[11px] text-muted-foreground">Gross Deposit Paid</div>
            <div className="text-base font-semibold text-foreground tabular-nums">
              {formatINR(depositSummary.grossDepositInr)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">Deductions Claimed</div>
            <div className="text-base font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
              −{formatINR(depositSummary.totalDeductionsInr)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">Net Expected Refund</div>
            <div className="text-base font-semibold text-foreground tabular-nums">
              {formatINR(depositSummary.netExpectedRefundInr)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">Net Worth Receivable</div>
            <div className="text-base font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
              {formatINR(depositSummary.outstandingReceivableInr)}
            </div>
            {state.deposit.netWorthSyncedAt && (
              <div className="text-[10px] text-muted-foreground">
                Synced {state.deposit.netWorthSyncedAt.slice(0, 10)}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <Label htmlFor="dep-amount">Deposit Amount (₹)</Label>
            <Input
              id="dep-amount"
              type="number"
              min={0}
              value={state.deposit.amountInr}
              onChange={(e) =>
                onChange({
                  ...state,
                  deposit: { ...state.deposit, amountInr: Math.max(0, Number(e.target.value) || 0) },
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="dep-expected-date">Expected Refund Date</Label>
            <Input
              id="dep-expected-date"
              type="date"
              value={state.deposit.expectedRefundDate ?? ''}
              onChange={(e) =>
                onChange({
                  ...state,
                  deposit: { ...state.deposit, expectedRefundDate: e.target.value || null },
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="dep-status">Refund Status</Label>
            <Select
              id="dep-status"
              value={state.deposit.status}
              onChange={(e) =>
                onChange({
                  ...state,
                  deposit: {
                    ...state.deposit,
                    status: e.target.value as DepositRefundStatus,
                  },
                })
              }
            >
              <option value="pending">Pending</option>
              <option value="partial_received">Partial Received</option>
              <option value="received">Received (Closed)</option>
              <option value="disputed">Disputed</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="dep-received-amt">Amount Received So Far (₹)</Label>
            <Input
              id="dep-received-amt"
              type="number"
              min={0}
              value={state.deposit.receivedAmountInr}
              onChange={(e) =>
                onChange({
                  ...state,
                  deposit: {
                    ...state.deposit,
                    receivedAmountInr: Math.max(0, Number(e.target.value) || 0),
                  },
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="dep-received-date">Received Date</Label>
            <Input
              id="dep-received-date"
              type="date"
              value={state.deposit.receivedDate ?? ''}
              onChange={(e) =>
                onChange({
                  ...state,
                  deposit: { ...state.deposit, receivedDate: e.target.value || null },
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="dep-evidence">Evidence Ref (Vault / Encrypted Attachment)</Label>
            <Input
              id="dep-evidence"
              value={state.deposit.evidenceRef}
              onChange={(e) =>
                onChange({
                  ...state,
                  deposit: { ...state.deposit, evidenceRef: e.target.value },
                })
              }
              placeholder="e.g., vault:deposit-receipt-2026"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <Label htmlFor="dep-conditions">Refund Conditions in Lease</Label>
            <Input
              id="dep-conditions"
              value={state.deposit.conditions}
              onChange={(e) =>
                onChange({
                  ...state,
                  deposit: { ...state.deposit, conditions: e.target.value },
                })
              }
              placeholder="e.g., 1 month painting deduction only if agreed; refund within 15 days of key return"
            />
          </div>
        </div>

        {/* Deductions Claimed */}
        <div className="space-y-2 pt-1">
          <div className="text-xs font-semibold text-foreground">Deductions Claimed by Landlord</div>
          {state.deposit.deductions.length > 0 && (
            <div className="divide-y divide-border rounded-lg border border-border">
              {state.deposit.deductions.map((ded) => (
                <div
                  key={ded.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-medium text-foreground">{ded.label}</span>
                    {ded.disputed && <Badge tone="danger">Disputed</Badge>}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono tabular-nums text-foreground">
                      {formatINR(ded.amountInr)}
                    </span>
                    <label className="inline-flex items-center gap-1 cursor-pointer text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={ded.disputed}
                        onChange={(e) =>
                          onChange({
                            ...state,
                            deposit: {
                              ...state.deposit,
                              deductions: state.deposit.deductions.map((item) =>
                                item.id === ded.id
                                  ? { ...item, disputed: e.target.checked }
                                  : item,
                              ),
                            },
                          })
                        }
                      />
                      <span>Dispute</span>
                    </label>
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-destructive"
                      aria-label={`Remove ${ded.label}`}
                      onClick={() =>
                        onChange({
                          ...state,
                          deposit: {
                            ...state.deposit,
                            deductions: state.deposit.deductions.filter((item) => item.id !== ded.id),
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
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={newDeductionLabel}
              onChange={(e) => setNewDeductionLabel(e.target.value)}
              placeholder="e.g., Repainting / Deep cleaning"
              className="flex-1 min-w-[200px]"
            />
            <Input
              type="number"
              min={0}
              value={newDeductionAmt}
              onChange={(e) => setNewDeductionAmt(e.target.value)}
              placeholder="Amount (₹)"
              className="w-36"
            />
            <Button variant="outline" size="sm" onClick={addDeduction}>
              <Plus className="h-3.5 w-3.5" />
              <span>Add Deduction</span>
            </Button>
          </div>
        </div>
      </Card>

      {/* 3. Closure Checklist with Final Readings & Dues */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div>
            <h4 className="text-sm font-semibold text-foreground">
              3. Utility &amp; Society Closure Checklist ({settledCount}/{state.closureChecklist.length} settled)
            </h4>
            <p className="text-xs text-muted-foreground">
              Record final meter readings and settle all dues before key handover · Total logged dues:{' '}
              <span className="font-mono tabular-nums font-medium text-foreground">
                {formatINR(totalClosureDues)}
              </span>
            </p>
          </div>
          <a
            href="/personal/money/bills"
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
          >
            <span>Open Bills &amp; Utilities</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                <th className="px-3 py-2 font-medium w-8">Done</th>
                <th className="px-3 py-2 font-medium">Utility / Due</th>
                <th className="px-3 py-2 font-medium">Final Reading / Ref</th>
                <th className="px-3 py-2 font-medium text-right">Final Dues (₹)</th>
                <th className="px-3 py-2 font-medium">Receipt / NOC Ref</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {state.closureChecklist.map((item) => (
                <tr key={item.key} className="hover:bg-muted/20">
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      checked={item.settled}
                      aria-label={`Settled ${item.label}`}
                      onChange={(e) =>
                        onChange({
                          ...state,
                          closureChecklist: state.closureChecklist.map((row) =>
                            row.key === item.key ? { ...row, settled: e.target.checked } : row,
                          ),
                        })
                      }
                    />
                  </td>
                  <td className="px-3 py-2 font-medium text-foreground">{item.label}</td>
                  <td className="px-3 py-2">
                    <Input
                      className="h-8 text-xs"
                      value={item.finalReading}
                      placeholder="Meter # / disconnection ID"
                      onChange={(e) =>
                        onChange({
                          ...state,
                          closureChecklist: state.closureChecklist.map((row) =>
                            row.key === item.key ? { ...row, finalReading: e.target.value } : row,
                          ),
                        })
                      }
                    />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Input
                      type="number"
                      min={0}
                      className="h-8 text-xs w-28 ml-auto text-right font-mono tabular-nums"
                      value={item.finalDuesInr}
                      onChange={(e) =>
                        onChange({
                          ...state,
                          closureChecklist: state.closureChecklist.map((row) =>
                            row.key === item.key
                              ? { ...row, finalDuesInr: Math.max(0, Number(e.target.value) || 0) }
                              : row,
                          ),
                        })
                      }
                    />
                  </td>
                  <td className="px-3 py-2">
                    <Input
                      className="h-8 text-xs"
                      value={item.receiptRef}
                      placeholder="Vault / bill ref"
                      onChange={(e) =>
                        onChange({
                          ...state,
                          closureChecklist: state.closureChecklist.map((row) =>
                            row.key === item.key ? { ...row, receiptRef: e.target.value } : row,
                          ),
                        })
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* 4. Handover Inspection, Key Return & Address Forwarding */}
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div>
            <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <KeyRound className="h-4 w-4 text-primary" />
              <span>4. Handover Inspection, Key Return &amp; Address Forwarding</span>
            </h4>
            <p className="text-xs text-muted-foreground">
              Store timestamped room photos in Assets or Vault and link references here (never duplicated raw).
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <a href="/personal/vault-health/vault" className="text-primary hover:underline">
              Open Vault
            </a>
            <a href="/personal/home-things/assets-items" className="text-primary hover:underline">
              Open Assets
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <Label htmlFor="hand-date">Handover Inspection Date</Label>
            <Input
              id="hand-date"
              type="date"
              value={state.handoverInspection.inspectionDate ?? ''}
              onChange={(e) =>
                onChange({
                  ...state,
                  handoverInspection: {
                    ...state.handoverInspection,
                    inspectionDate: e.target.value || null,
                  },
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="hand-keys-count">Sets of Keys Returned</Label>
            <Input
              id="hand-keys-count"
              type="number"
              min={0}
              value={state.handoverInspection.keysReturnedCount}
              onChange={(e) =>
                onChange({
                  ...state,
                  handoverInspection: {
                    ...state.handoverInspection,
                    keysReturnedCount: Math.max(0, Number(e.target.value) || 0),
                  },
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="hand-keys-ref">Signed Key Receipt Ref (Vault)</Label>
            <Input
              id="hand-keys-ref"
              value={state.handoverInspection.keysReceiptRef}
              onChange={(e) =>
                onChange({
                  ...state,
                  handoverInspection: {
                    ...state.handoverInspection,
                    keysReceiptRef: e.target.value,
                  },
                })
              }
              placeholder="e.g., vault:key-handover-receipt"
            />
          </div>
          <div>
            <Label htmlFor="hand-forwarding">Address Forwarding / Mail Redirect</Label>
            <Input
              id="hand-forwarding"
              value={state.handoverInspection.addressForwardingNote}
              onChange={(e) =>
                onChange({
                  ...state,
                  handoverInspection: {
                    ...state.handoverInspection,
                    addressForwardingNote: e.target.value,
                  },
                })
              }
              placeholder="India Post / security gate / Amazon"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-6 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={state.handoverInspection.keysReturned}
              onChange={(e) =>
                onChange({
                  ...state,
                  handoverInspection: {
                    ...state.handoverInspection,
                    keysReturned: e.target.checked,
                  },
                })
              }
            />
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>All keys, access cards &amp; parking stickers returned</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={state.handoverInspection.addressForwardingSet}
              onChange={(e) =>
                onChange({
                  ...state,
                  handoverInspection: {
                    ...state.handoverInspection,
                    addressForwardingSet: e.target.checked,
                  },
                })
              }
            />
            <span>Mail / parcel forwarding &amp; gate notification set</span>
          </label>
        </div>

        {/* Timestamped Handover Photos (Vault / Assets refs) */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
            <Camera className="h-3.5 w-3.5 text-muted-foreground" />
            <span>Timestamped Handover Inspection Photo Refs ({state.handoverInspection.photos.length})</span>
          </div>
          {state.handoverInspection.photos.length > 0 && (
            <div className="divide-y divide-border rounded-lg border border-border">
              {state.handoverInspection.photos.map((ph) => (
                <div key={ph.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <span className="font-medium text-foreground">{ph.label}</span>
                    <span className="mx-2 text-muted-foreground">·</span>
                    <span className="font-mono text-muted-foreground">{ph.vaultOrAssetRef}</span>
                    {ph.capturedAt && (
                      <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                        ({ph.capturedAt})
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() =>
                      onChange({
                        ...state,
                        handoverInspection: {
                          ...state.handoverInspection,
                          photos: state.handoverInspection.photos.filter((x) => x.id !== ph.id),
                        },
                      })
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={newPhotoLabel}
              onChange={(e) => setNewPhotoLabel(e.target.value)}
              placeholder="Room / wall / meter photo label"
              className="flex-1 min-w-[180px]"
            />
            <Input
              value={newPhotoRef}
              onChange={(e) => setNewPhotoRef(e.target.value)}
              placeholder="Vault or Asset ref (e.g., vault:handover-living)"
              className="flex-1 min-w-[200px]"
            />
            <Button variant="outline" size="sm" onClick={addHandoverPhoto}>
              <Plus className="h-3.5 w-3.5" />
              <span>Link Photo Ref</span>
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
};
