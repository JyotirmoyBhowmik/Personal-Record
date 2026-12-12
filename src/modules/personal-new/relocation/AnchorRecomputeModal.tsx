import React, { useEffect, useState } from 'react';
import { ArrowRight, CalendarClock, Check, RefreshCw, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, Label, Select, Textarea } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import {
  ANCHOR_DATE_LABELS,
  INDIAN_STATES_AND_UTS,
  RELOCATION_PHASE_MAP,
  detectUnmaskedIndianId,
  type AnchorDateKey,
  type RecomputeDiffResult,
  type RelocationAnchors,
} from '../../../lib/relocation-engine';
import type { RelocationPlanDto } from './types';

interface AnchorRecomputeModalProps {
  open: boolean;
  plan: RelocationPlanDto;
  onClose: () => void;
  onApplied: () => void;
}

const ANCHOR_KEYS: AnchorDateKey[] = [
  'decision_on',
  'notice_given_on',
  'last_working_day',
  'relieving_date',
  'move_out_date',
  'move_in_date',
  'joining_date',
];

export const AnchorRecomputeModal: React.FC<AnchorRecomputeModalProps> = ({
  open,
  plan,
  onClose,
  onApplied,
}) => {
  const [title, setTitle] = useState(plan.title);
  const [originCity, setOriginCity] = useState(plan.origin_city);
  const [originState, setOriginState] = useState(plan.origin_state);
  const [destCity, setDestCity] = useState(plan.dest_city);
  const [destState, setDestState] = useState(plan.dest_state);
  const [budgetTotal, setBudgetTotal] = useState(String(plan.budget_total ?? 0));
  const [notes, setNotes] = useState(plan.notes ?? '');
  const [anchors, setAnchors] = useState<RelocationAnchors>({
    decision_on: plan.decision_on,
    notice_given_on: plan.notice_given_on,
    last_working_day: plan.last_working_day,
    relieving_date: plan.relieving_date,
    move_out_date: plan.move_out_date,
    move_in_date: plan.move_in_date,
    joining_date: plan.joining_date,
  });

  const [previewDiff, setPreviewDiff] = useState<RecomputeDiffResult | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(plan.title);
    setOriginCity(plan.origin_city);
    setOriginState(plan.origin_state);
    setDestCity(plan.dest_city);
    setDestState(plan.dest_state);
    setBudgetTotal(String(plan.budget_total ?? 0));
    setNotes(plan.notes ?? '');
    setAnchors({
      decision_on: plan.decision_on,
      notice_given_on: plan.notice_given_on,
      last_working_day: plan.last_working_day,
      relieving_date: plan.relieving_date,
      move_out_date: plan.move_out_date,
      move_in_date: plan.move_in_date,
      joining_date: plan.joining_date,
    });
    setPreviewDiff(null);
  }, [open, plan]);

  if (!open) return null;

  const piiError = detectUnmaskedIndianId(notes);

  const handlePreview = async () => {
    if (piiError) {
      toast.error(piiError);
      return;
    }
    setLoadingPreview(true);
    try {
      const res = await apiFetch('/api/relocation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'recompute_preview',
          planId: plan.id,
          anchors,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not compute date diff.');
        return;
      }
      setPreviewDiff(data.diff as RecomputeDiffResult);
    } catch {
      toast.error('Network error previewing anchor recompute.');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleApply = async () => {
    if (piiError) {
      toast.error(piiError);
      return;
    }
    setApplying(true);
    try {
      const res = await apiFetch('/api/relocation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'recompute_apply',
          planId: plan.id,
          title: title.trim() || plan.title,
          origin_city: originCity.trim(),
          origin_state: originState,
          dest_city: destCity.trim(),
          dest_state: destState,
          budget_total: Number(budgetTotal) || 0,
          notes: notes.trim(),
          anchors,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not save anchor updates.');
        return;
      }
      toast.success(
        `Saved plan and updated ${Number(data.appliedCount ?? 0)} not-yet-started task date(s).`,
      );
      onApplied();
    } catch {
      toast.error('Network error applying anchor recompute.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Edit Plan and Anchor Dates"
    >
      <Card className="w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden bg-card">
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <div className="flex items-center gap-2.5">
            <CalendarClock className="h-5 w-5 text-primary" />
            <div>
              <h2 className="text-base font-semibold text-foreground">
                Edit Plan &amp; Recompute Anchor Dates
              </h2>
              <p className="text-xs text-muted-foreground">
                Changing an anchor date previews a before-and-after diff for To-Do tasks only. Started tasks remain untouched.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Plan metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="edit-plan-title">Plan Title</Label>
              <Input
                id="edit-plan-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="edit-plan-budget">Target Budget (₹ INR)</Label>
              <Input
                id="edit-plan-budget"
                type="number"
                min={0}
                value={budgetTotal}
                onChange={(e) => setBudgetTotal(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="edit-origin-city">Origin City</Label>
              <Input
                id="edit-origin-city"
                value={originCity}
                onChange={(e) => setOriginCity(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="edit-origin-state">Origin State / UT</Label>
              <Select
                id="edit-origin-state"
                value={originState}
                onChange={(e) => setOriginState(e.target.value)}
              >
                <option value="">Select state or UT...</option>
                {INDIAN_STATES_AND_UTS.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="edit-dest-city">Destination City</Label>
              <Input
                id="edit-dest-city"
                value={destCity}
                onChange={(e) => setDestCity(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="edit-dest-state">Destination State / UT</Label>
              <Select
                id="edit-dest-state"
                value={destState}
                onChange={(e) => setDestState(e.target.value)}
              >
                <option value="">Select state or UT...</option>
                {INDIAN_STATES_AND_UTS.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {/* 7 Anchor Dates */}
          <div className="border-t border-border pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">Anchor Dates</h3>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handlePreview()}
                disabled={loadingPreview}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingPreview ? 'animate-spin' : ''}`} />
                <span>{loadingPreview ? 'Computing diff...' : 'Preview Date Diff'}</span>
              </Button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {ANCHOR_KEYS.map((key) => (
                <div key={key}>
                  <Label htmlFor={`edit-anchor-${key}`}>{ANCHOR_DATE_LABELS[key]}</Label>
                  <Input
                    id={`edit-anchor-${key}`}
                    type="date"
                    value={anchors[key] ?? ''}
                    onChange={(e) => {
                      setAnchors((prev) => ({
                        ...prev,
                        [key]: e.target.value ? e.target.value : null,
                      }));
                      setPreviewDiff(null);
                    }}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Notes */}
          <div>
            <Label htmlFor="edit-plan-notes">Notes (last-4 digits only for any ID reference)</Label>
            <Textarea
              id="edit-plan-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            {piiError && (
              <p className="text-xs text-red-600 dark:text-red-400 mt-1">{piiError}</p>
            )}
          </div>

          {/* Before-and-after diff table */}
          {previewDiff && (
            <div className="rounded-lg border border-border overflow-hidden">
              <div className="bg-muted/40 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-border">
                <span className="text-xs font-semibold text-foreground">
                  Before-and-After Recompute Preview
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {previewDiff.changes.length} To-Do task(s) will change ·{' '}
                  {previewDiff.skippedStartedCount} started task(s) protected ·{' '}
                  {previewDiff.unchangedCount} unchanged
                </span>
              </div>
              {previewDiff.changes.length === 0 ? (
                <p className="p-4 text-xs text-muted-foreground">
                  No To-Do task due dates change with these anchors. You can still save plan details.
                </p>
              ) : (
                <div className="max-h-56 overflow-y-auto divide-y divide-border">
                  {previewDiff.changes.map((c) => (
                    <div
                      key={c.taskId}
                      className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-foreground truncate">{c.title}</div>
                        <div className="text-muted-foreground">
                          Phase {c.phase} ({RELOCATION_PHASE_MAP[c.phase]?.shortTitle}) ·{' '}
                          {c.dueAnchor ? ANCHOR_DATE_LABELS[c.dueAnchor as AnchorDateKey] : 'Manual'}{' '}
                          ({c.dueOffsetDays >= 0 ? `+${c.dueOffsetDays}` : c.dueOffsetDays}d)
                        </div>
                      </div>
                      <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                        <span className="text-muted-foreground">
                          {c.previousDueDate ?? 'Undated'}
                        </span>
                        <ArrowRight className="h-3 w-3 text-muted-foreground" />
                        <span className="font-semibold text-primary">
                          {c.nextDueDate ?? 'Undated'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border px-6 py-4 bg-muted/20">
          <Button variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <div className="flex items-center gap-2">
            {!previewDiff && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handlePreview()}
                disabled={loadingPreview}
              >
                Preview Diff First
              </Button>
            )}
            <Button
              size="sm"
              onClick={() => void handleApply()}
              disabled={applying || Boolean(piiError)}
            >
              <Check className="h-3.5 w-3.5" />
              <span>
                {applying
                  ? 'Applying...'
                  : previewDiff
                    ? `Confirm & Apply (${previewDiff.changes.length} date changes)`
                    : 'Save Plan & Recompute'}
              </span>
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
};
