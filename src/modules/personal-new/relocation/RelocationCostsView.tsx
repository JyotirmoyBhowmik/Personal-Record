import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Download, Plus, Trash2, Wallet } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { Button, Card, Input, Label, Select } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import {
  BUDGET_CATEGORIES,
  buildBudgetCsv,
  computeRelocationBudgetAndCashFlow,
  normalizeBudgetCategory,
  type BudgetCashFlowSummary,
} from '../../../lib/relocation-budget-engine';
import {
  detectUnmaskedIndianId,
  type RelocationClaimStatus,
  type RelocationWhoPays,
} from '../../../lib/relocation-engine';
import { downloadTextFile, formatINR } from '../../../lib/utils';
import {
  CLAIM_STATUS_LABELS,
  type RelocationCostDto,
  type RelocationCostSummaryDto,
  type RelocationPlanDto,
} from './types';

interface RelocationCostsViewProps {
  planId: string;
  plan?: RelocationPlanDto | null;
  costs: RelocationCostDto[];
  summary: RelocationCostSummaryDto;
  budgetCashFlow?: BudgetCashFlowSummary | null;
  onRefresh: () => Promise<void>;
}

export const RelocationCostsView: React.FC<RelocationCostsViewProps> = ({
  planId,
  plan,
  costs,
  summary,
  budgetCashFlow: serverBudgetCashFlow,
  onRefresh,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [category, setCategory] = useState<string>(BUDGET_CATEGORIES[0].key);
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

  const [contingencyInput, setContingencyInput] = useState(
    String(plan?.contingency_pct ?? serverBudgetCashFlow?.contingencyPct ?? 10),
  );
  const [savingContingency, setSavingContingency] = useState(false);

  useEffect(() => {
    setContingencyInput(
      String(plan?.contingency_pct ?? serverBudgetCashFlow?.contingencyPct ?? 10),
    );
  }, [plan?.contingency_pct, serverBudgetCashFlow?.contingencyPct]);

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  // Use server snapshot (includes Net Worth liquid assets + Housing deposit/rent) when available,
  // or compute locally with live contingency percentage preview.
  const computed = useMemo<BudgetCashFlowSummary>(() => {
    const pct = Math.min(Math.max(Number(contingencyInput) || 0, 0), 50);
    if (serverBudgetCashFlow && pct === serverBudgetCashFlow.contingencyPct) {
      return serverBudgetCashFlow;
    }
    return computeRelocationBudgetAndCashFlow({
      costs,
      budgetTotal: summary.budgetTotal,
      contingencyPct: pct,
      moveOutDate: plan?.move_out_date ?? null,
      moveInDate: plan?.move_in_date ?? null,
      joiningDate: plan?.joining_date ?? null,
      liquidAssetsInr: serverBudgetCashFlow?.liquidAssetsInr ?? null,
      todayIso,
    });
  }, [
    contingencyInput,
    costs,
    plan?.joining_date,
    plan?.move_in_date,
    plan?.move_out_date,
    serverBudgetCashFlow,
    summary.budgetTotal,
    todayIso,
  ]);

  const piiError = detectUnmaskedIndianId(`${notes} ${receiptRef}`);

  const handleSaveContingency = async () => {
    const pct = Math.min(Math.max(Number(contingencyInput) || 0, 0), 50);
    setSavingContingency(true);
    try {
      const res = await apiFetch('/api/relocation', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'plan',
          id: planId,
          contingency_pct: pct,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not update contingency %.');
        return;
      }
      toast.success(`Saved contingency reserve (${pct}%).`);
      await onRefresh();
    } catch {
      toast.error('Network error saving contingency %.');
    } finally {
      setSavingContingency(false);
    }
  };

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

  const handleExportCsv = () => {
    const csv = buildBudgetCsv(plan?.title || 'Relocation Plan', costs, computed);
    const slug = (plan?.title || 'relocation').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32);
    downloadTextFile(`${slug}-budget-${todayIso}.csv`, csv, 'text/csv;charset=utf-8');
    toast.success('Exported formula-safe budget CSV.');
  };

  const budgetPct =
    summary.budgetTotal > 0
      ? Math.min(100, Math.round((computed.totalActual / summary.budgetTotal) * 100))
      : 0;
  const overBudget = summary.budgetTotal > 0 && computed.totalActual > summary.budgetTotal;

  const catLabel = (raw: string) => {
    const key = normalizeBudgetCategory(raw);
    return BUDGET_CATEGORIES.find((c) => c.key === key)?.label ?? raw;
  };

  return (
    <div className="space-y-5">
      {/* Liquidity warning banner if money needed before first salary exceeds liquid assets */}
      {computed.exceedsLiquidAssets && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs"
        >
          <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold text-red-700 dark:text-red-300">
              Cash-flow shortfall warning: Money needed before first salary exceeds liquid assets by{' '}
              <span className="font-mono tabular-nums">{formatINR(computed.liquidityShortfallInr)}</span>
            </p>
            <p className="text-muted-foreground">
              Upfront cash required before {computed.firstSalaryCutoffDate ?? 'first salary'} is{' '}
              <strong className="text-foreground font-mono tabular-nums">
                {formatINR(computed.moneyNeededBeforeFirstSalary)}
              </strong>{' '}
              against{' '}
              <strong className="text-foreground font-mono tabular-nums">
                {formatINR(computed.liquidAssetsInr ?? 0)}
              </strong>{' '}
              recorded in{' '}
              <Link to="/personal/money/net-worth" className="underline text-primary">
                Net Worth
              </Link>
              . Consider negotiating relocation advance, lower security deposit, or staged moving costs.
            </p>
          </div>
        </div>
      )}

      {/* Overdue reimbursement claims alert */}
      {computed.overdueClaimsCount > 0 && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs">
          <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <p className="text-foreground">
            <strong>{computed.overdueClaimsCount} reimbursement claim(s)</strong> past deadline totalling{' '}
            <span className="font-mono tabular-nums font-semibold">
              {formatINR(computed.overdueClaimsAmount)}
            </span>
            . Submit bills to HR immediately.
          </p>
        </div>
      )}

      {/* KPI summary */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Budget + Contingency</div>
          <div className="text-lg font-bold text-foreground font-mono tabular-nums mt-1">
            {formatINR(computed.projectedTotalWithContingency)}
          </div>
          <div className="text-[11px] text-muted-foreground font-mono tabular-nums mt-1">
            Est {formatINR(computed.totalEstimate)} + {computed.contingencyPct}% ({formatINR(computed.contingencyEstimate)})
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Actual Spend</div>
          <div
            className={`text-lg font-bold font-mono tabular-nums mt-1 ${
              overBudget ? 'text-red-600 dark:text-red-400' : 'text-foreground'
            }`}
          >
            {formatINR(computed.totalActual)}
          </div>
          <div className="text-[11px] text-muted-foreground font-mono tabular-nums mt-1">
            {summary.budgetTotal > 0
              ? `${budgetPct}% of ${formatINR(summary.budgetTotal)} cap`
              : 'No budget cap set'}
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Self vs Employer / Shared</div>
          <div className="text-lg font-bold text-foreground font-mono tabular-nums mt-1">
            {formatINR(computed.selfActual)}
          </div>
          <div className="text-[11px] text-muted-foreground font-mono tabular-nums mt-1">
            Employer: {formatINR(computed.employerActual)} · Shared: {formatINR(computed.sharedActual)}
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Reimbursements</div>
          <div className="text-lg font-bold text-foreground font-mono tabular-nums mt-1">
            {formatINR(computed.reimbursablePending)}
          </div>
          <div className="text-[11px] text-muted-foreground font-mono tabular-nums mt-1">
            Pending · Received: {formatINR(computed.reimbursedTotal)}
          </div>
        </Card>

        <Card
          className={`p-4 ${
            computed.exceedsLiquidAssets ? 'border-red-500/50 bg-red-500/5' : ''
          }`}
        >
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Wallet className="h-3.5 w-3.5 shrink-0" />
            <span>Cash Before 1st Salary</span>
          </div>
          <div
            className={`text-lg font-bold font-mono tabular-nums mt-1 ${
              computed.exceedsLiquidAssets ? 'text-red-600 dark:text-red-400' : 'text-foreground'
            }`}
          >
            {formatINR(computed.moneyNeededBeforeFirstSalary)}
          </div>
          <div className="text-[11px] text-muted-foreground font-mono tabular-nums mt-1">
            {computed.liquidAssetsInr !== null
              ? `Liquid: ${formatINR(computed.liquidAssetsInr)}`
              : 'Add liquid assets in Net Worth'}
          </div>
        </Card>
      </div>

      {/* Contingency % control + CSV Export + Add Cost button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Label htmlFor="reloc-contingency-pct" className="mb-0 text-xs text-muted-foreground">
            Contingency Reserve (%):
          </Label>
          <Input
            id="reloc-contingency-pct"
            type="number"
            min={0}
            max={50}
            step={1}
            value={contingencyInput}
            onChange={(e) => setContingencyInput(e.target.value)}
            className="h-8 w-20 font-mono tabular-nums text-xs"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={savingContingency}
            onClick={() => void handleSaveContingency()}
          >
            {savingContingency ? 'Saving...' : 'Save %'}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={handleExportCsv}>
            <Download className="h-3.5 w-3.5" />
            <span>Export Budget CSV</span>
          </Button>
          <Button size="sm" onClick={() => setShowAdd((v) => !v)}>
            <Plus className="h-3.5 w-3.5" />
            <span>{showAdd ? 'Close Form' : 'Add Cost Item'}</span>
          </Button>
        </div>
      </div>

      {/* Add Cost Form */}
      {showAdd && (
        <Card className="p-4">
          <form onSubmit={(e) => void handleCreateCost(e)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label htmlFor="cost-cat">Category (9 canonical)</Label>
                <Select id="cost-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                  {BUDGET_CATEGORIES.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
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
                  <option value="shared">Shared (50/50 cash-flow split)</option>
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

      {/* Monthly Cash-Flow Timeline Chart & Table */}
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Monthly Cash-Flow Timeline
            </h3>
            <p className="text-xs text-muted-foreground">
              Tracks deposit out, rent/moving out, old-home deposit refund in, and employer reimbursements in (first salary cutoff: {computed.firstSalaryCutoffDate ?? 'Unset'}).
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-muted-foreground">
            {computed.monthlyTimeline.length} month(s) modeled
          </span>
        </div>

        {computed.monthlyTimeline.length === 0 ? (
          <p className="text-xs text-muted-foreground py-4 text-center">
            Add relocation costs or housing deposit details to project your monthly cash-flow curve.
          </p>
        ) : (
          <>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={computed.monthlyTimeline}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis
                    tick={{ fontSize: 11 }}
                    tickFormatter={(v) => `₹${Math.round(Number(v) / 1000)}k`}
                  />
                  <Tooltip formatter={(v) => formatINR(Number(v ?? 0))} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="depositOut" name="Deposit Out" stackId="out" fill="#ef4444" radius={[2, 2, 0, 0]} />
                  <Bar dataKey="rentAndMovingOut" name="Rent & Moving Out" stackId="out" fill="#f59e0b" radius={[2, 2, 0, 0]} />
                  <Bar dataKey="depositRefundIn" name="Deposit Refund In" stackId="in" fill="#10b981" radius={[2, 2, 0, 0]} />
                  <Bar dataKey="reimbursementIn" name="Reimbursement In" stackId="in" fill="#0ea5e9" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/30 text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Month</th>
                    <th className="px-3 py-2 font-medium text-right">Deposit Out</th>
                    <th className="px-3 py-2 font-medium text-right">Rent / Moving Out</th>
                    <th className="px-3 py-2 font-medium text-right">Refund In</th>
                    <th className="px-3 py-2 font-medium text-right">Reimb. In</th>
                    <th className="px-3 py-2 font-medium text-right">Net Flow</th>
                    <th className="px-3 py-2 font-medium text-right">Cumul. Cash Needed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border font-mono tabular-nums">
                  {computed.monthlyTimeline.map((pt) => (
                    <tr key={pt.month} className="hover:bg-muted/20">
                      <td className="px-3 py-2 font-sans font-medium text-foreground">{pt.label}</td>
                      <td className="px-3 py-2 text-right text-muted-foreground">{formatINR(pt.depositOut)}</td>
                      <td className="px-3 py-2 text-right text-muted-foreground">{formatINR(pt.rentAndMovingOut)}</td>
                      <td className="px-3 py-2 text-right text-emerald-600 dark:text-emerald-400">
                        {formatINR(pt.depositRefundIn)}
                      </td>
                      <td className="px-3 py-2 text-right text-sky-600 dark:text-sky-400">
                        {formatINR(pt.reimbursementIn)}
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-semibold ${
                          pt.netFlow >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {pt.netFlow >= 0 ? '+' : ''}
                        {formatINR(pt.netFlow)}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold text-foreground">
                        {formatINR(pt.cumulativeCashNeeded)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      {/* 9-Category Breakdown */}
      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-foreground">Category Breakdown (9 Categories + Contingency)</h3>
          <span className="text-xs font-mono tabular-nums text-muted-foreground">
            +{computed.contingencyPct}% Contingency = {formatINR(computed.contingencyEstimate)}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/30 text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Category</th>
                <th className="px-4 py-2 font-medium text-right">Items</th>
                <th className="px-4 py-2 font-medium text-right">Estimate</th>
                <th className="px-4 py-2 font-medium text-right">Actual</th>
                <th className="px-4 py-2 font-medium text-right">Pending Reimb.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {computed.categories.map((cat) => (
                <tr key={cat.key} className="hover:bg-muted/20">
                  <td className="px-4 py-2 font-medium text-foreground">{cat.label}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums text-muted-foreground">
                    {cat.itemCount}
                  </td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums text-muted-foreground">
                    {formatINR(cat.estimate)}
                  </td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums font-medium text-foreground">
                    {formatINR(cat.actual)}
                  </td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums text-muted-foreground">
                    {formatINR(cat.reimbursablePending)}
                  </td>
                </tr>
              ))}
              <tr className="bg-muted/20 font-medium">
                <td className="px-4 py-2 text-foreground">Contingency Reserve ({computed.contingencyPct}%)</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums text-muted-foreground">—</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums text-foreground">
                  {formatINR(computed.contingencyEstimate)}
                </td>
                <td className="px-4 py-2 text-right font-mono tabular-nums text-muted-foreground">—</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums text-muted-foreground">—</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      {/* Itemized Costs & Claims Ledger */}
      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-foreground">Itemized Cost &amp; Claim Ledger</h3>
          <span className="text-xs text-muted-foreground tabular-nums">{costs.length} entries</span>
        </div>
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
                {costs.map((c) => {
                  const isOverdueClaim =
                    c.reimbursable &&
                    c.claim_deadline &&
                    c.claim_deadline < todayIso &&
                    c.claim_status !== 'reimbursed' &&
                    c.claim_status !== 'rejected';
                  return (
                    <tr key={c.id} className="hover:bg-muted/20">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{c.item}</div>
                        <div className="text-muted-foreground">
                          {catLabel(c.category)}
                          {c.paid_on ? ` · Paid ${c.paid_on}` : ''}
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
                      <td
                        className={`px-4 py-3 font-mono tabular-nums ${
                          isOverdueClaim
                            ? 'text-red-600 dark:text-red-400 font-semibold'
                            : 'text-muted-foreground'
                        }`}
                      >
                        {c.claim_deadline ?? '—'}
                        {isOverdueClaim ? ' (Overdue)' : ''}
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
