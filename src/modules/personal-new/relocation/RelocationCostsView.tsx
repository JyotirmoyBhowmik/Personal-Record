import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, Label, Select } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import {
  detectUnmaskedIndianId,
  type RelocationClaimStatus,
  type RelocationWhoPays,
} from '../../../lib/relocation-engine';
import { formatINR } from '../../../lib/utils';
import {
  CLAIM_STATUS_LABELS,
  COST_CATEGORIES,
  type RelocationCostDto,
  type RelocationCostSummaryDto,
} from './types';

interface RelocationCostsViewProps {
  planId: string;
  costs: RelocationCostDto[];
  summary: RelocationCostSummaryDto;
  onRefresh: () => Promise<void>;
}

export const RelocationCostsView: React.FC<RelocationCostsViewProps> = ({
  planId,
  costs,
  summary,
  onRefresh,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [category, setCategory] = useState<string>(COST_CATEGORIES[0]);
  const [item, setItem] = useState('');
  const [estimate, setEstimate] = useState('');
  const [actual, setActual] = useState('');
  const [paidOn, setPaidOn] = useState('');
  const [whoPays, setWhoPays] = useState<RelocationWhoPays>('self');
  const [reimbursable, setReimbursable] = useState(false);
  const [claimStatus, setClaimStatus] = useState<RelocationClaimStatus>('not_applicable');
  const [claimDeadline, setClaimDeadline] = useState('');
  const [receiptRef, setReceiptRef] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const piiError = detectUnmaskedIndianId(`${notes} ${receiptRef}`);

  const handleCreateCost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item.trim()) {
      toast.error('Enter an item description.');
      return;
    }
    if (piiError) {
      toast.error(piiError);
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch('/api/relocation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_cost',
          planId,
          category,
          item: item.trim(),
          estimate: Number(estimate) || 0,
          actual: Number(actual) || 0,
          paid_on: paidOn || null,
          who_pays: whoPays,
          reimbursable,
          claim_status: reimbursable
            ? claimStatus === 'not_applicable'
              ? 'draft'
              : claimStatus
            : 'not_applicable',
          claim_deadline: claimDeadline || null,
          receipt_ref: receiptRef.trim(),
          notes: notes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not add cost item.');
        return;
      }
      toast.success('Added relocation cost item.');
      setItem('');
      setEstimate('');
      setActual('');
      setPaidOn('');
      setReceiptRef('');
      setNotes('');
      setShowAdd(false);
      await onRefresh();
    } catch {
      toast.error('Network error adding cost item.');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateClaimStatus = async (cost: RelocationCostDto, nextStatus: RelocationClaimStatus) => {
    try {
      const res = await apiFetch('/api/relocation', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'cost',
          id: cost.id,
          claim_status: nextStatus,
          reimbursed_on:
            nextStatus === 'reimbursed' ? new Date().toISOString().slice(0, 10) : cost.reimbursed_on,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not update claim status.');
        return;
      }
      await onRefresh();
    } catch {
      toast.error('Network error updating claim status.');
    }
  };

  const handleDeleteCost = async (costId: string) => {
    try {
      const res = await apiFetch('/api/relocation', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'cost', id: costId }),
      });
      if (!res.ok) {
        toast.error('Could not remove cost item.');
        return;
      }
      toast.success('Archived cost entry.');
      await onRefresh();
    } catch {
      toast.error('Network error removing cost item.');
    }
  };

  const budgetPct =
    summary.budgetTotal > 0 ? Math.min(100, Math.round((summary.totalActual / summary.budgetTotal) * 100)) : 0;
  const overBudget = summary.budgetTotal > 0 && summary.totalActual > summary.budgetTotal;

  return (
    <div className="space-y-5">
      {/* KPI summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Target Budget</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-1">
            {formatINR(summary.budgetTotal)}
          </div>
          <div className="text-xs text-muted-foreground tabular-nums mt-1">
            Est. items: {formatINR(summary.totalEstimate)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Actual Spend</div>
          <div
            className={`text-xl font-bold tabular-nums mt-1 ${
              overBudget ? 'text-red-600 dark:text-red-400' : 'text-foreground'
            }`}
          >
            {formatINR(summary.totalActual)}
          </div>
          <div className="text-xs text-muted-foreground tabular-nums mt-1">
            {summary.budgetTotal > 0 ? `${budgetPct}% of budget` : 'No budget cap set'}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Self vs Employer</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-1">
            {formatINR(summary.selfActual)}
          </div>
          <div className="text-xs text-muted-foreground tabular-nums mt-1">
            Employer / shared: {formatINR(summary.employerActual)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Reimbursements</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-1">
            {formatINR(summary.reimbursablePending)}
          </div>
          <div className="text-xs text-muted-foreground tabular-nums mt-1">
            Pending · Received: {formatINR(summary.reimbursedTotal)}
          </div>
        </Card>
      </div>

      {/* Add form toggle */}
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground">Relocation Cost &amp; Claim Ledger</h3>
        <Button size="sm" onClick={() => setShowAdd((v) => !v)}>
          <Plus className="h-3.5 w-3.5" />
          <span>{showAdd ? 'Close Form' : 'Add Cost Item'}</span>
        </Button>
      </div>

      {showAdd && (
        <Card className="p-4">
          <form onSubmit={(e) => void handleCreateCost(e)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label htmlFor="cost-cat">Category</Label>
                <Select id="cost-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                  {COST_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="cost-item">Item Description</Label>
                <Input
                  id="cost-item"
                  value={item}
                  onChange={(e) => setItem(e.target.value)}
                  placeholder="e.g., Intercity packers & movers (with transit insurance)"
                  required
                />
              </div>
              <div>
                <Label htmlFor="cost-est">Estimate (₹)</Label>
                <Input
                  id="cost-est"
                  type="number"
                  min={0}
                  value={estimate}
                  onChange={(e) => setEstimate(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="cost-actual">Actual Paid (₹)</Label>
                <Input
                  id="cost-actual"
                  type="number"
                  min={0}
                  value={actual}
                  onChange={(e) => setActual(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="cost-paid-on">Paid On</Label>
                <Input
                  id="cost-paid-on"
                  type="date"
                  value={paidOn}
                  onChange={(e) => setPaidOn(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="cost-who">Who Pays</Label>
                <Select
                  id="cost-who"
                  value={whoPays}
                  onChange={(e) => setWhoPays(e.target.value as RelocationWhoPays)}
                >
                  <option value="self">Self</option>
                  <option value="employer">Employer</option>
                  <option value="shared">Shared</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="cost-claim-status">Claim Status</Label>
                <Select
                  id="cost-claim-status"
                  value={claimStatus}
                  onChange={(e) => setClaimStatus(e.target.value as RelocationClaimStatus)}
                >
                  {(Object.keys(CLAIM_STATUS_LABELS) as RelocationClaimStatus[]).map((st) => (
                    <option key={st} value={st}>
                      {CLAIM_STATUS_LABELS[st]}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="cost-claim-deadline">Claim Deadline</Label>
                <Input
                  id="cost-claim-deadline"
                  type="date"
                  value={claimDeadline}
                  onChange={(e) => setClaimDeadline(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="cost-receipt">Vault Receipt Ref (no raw IDs)</Label>
                <Input
                  id="cost-receipt"
                  value={receiptRef}
                  onChange={(e) => setReceiptRef(e.target.value)}
                  placeholder="Vault: Movers GST Invoice"
                />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="cost-notes">Notes</Label>
                <Input
                  id="cost-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Invoice GST verified, eligible under employer policy..."
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={reimbursable}
                  onChange={(e) => setReimbursable(e.target.checked)}
                />
                <span>Eligible for employer reimbursement</span>
              </label>
              <div className="flex items-center gap-2">
                {piiError && (
                  <span className="text-xs text-red-600 dark:text-red-400">{piiError}</span>
                )}
                <Button type="submit" size="sm" disabled={saving || Boolean(piiError)}>
                  {saving ? 'Saving...' : 'Save Cost Item'}
                </Button>
              </div>
            </div>
          </form>
        </Card>
      )}

      {/* Costs table */}
      <Card className="overflow-hidden">
        {costs.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No relocation costs recorded yet. Add estimates for movers, travel, brokerage, or deposits to track budget vs actuals.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/30 text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Item</th>
                  <th className="px-4 py-2.5 font-medium">Payer</th>
                  <th className="px-4 py-2.5 font-medium text-right">Estimate</th>
                  <th className="px-4 py-2.5 font-medium text-right">Actual</th>
                  <th className="px-4 py-2.5 font-medium">Claim Status</th>
                  <th className="px-4 py-2.5 font-medium">Deadline</th>
                  <th className="px-4 py-2.5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {costs.map((c) => (
                  <tr key={c.id} className="hover:bg-muted/20">
                    <td className="px-4 py-3">
                      <div className="font-medium text-foreground">{c.item}</div>
                      <div className="text-muted-foreground">
                        {c.category}
                        {c.receipt_ref ? ` · ${c.receipt_ref}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 capitalize text-muted-foreground">
                      {c.who_pays}
                      {c.reimbursable ? ' (Reimb.)' : ''}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-muted-foreground">
                      {formatINR(c.estimate)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-foreground">
                      {formatINR(c.actual)}
                    </td>
                    <td className="px-4 py-3">
                      <Select
                        value={c.claim_status}
                        onChange={(e) =>
                          void handleUpdateClaimStatus(c, e.target.value as RelocationClaimStatus)
                        }
                        className="h-7 text-xs py-0"
                        aria-label={`Claim status for ${c.item}`}
                      >
                        {(Object.keys(CLAIM_STATUS_LABELS) as RelocationClaimStatus[]).map((st) => (
                          <option key={st} value={st}>
                            {CLAIM_STATUS_LABELS[st]}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-muted-foreground">
                      {c.claim_deadline ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDeleteCost(c.id)}
                        className="rounded p-1 text-muted-foreground hover:text-red-600"
                        aria-label={`Archive ${c.item}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
};
