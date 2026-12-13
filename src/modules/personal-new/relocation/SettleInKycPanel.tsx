import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, Label, Select } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import {
  KYC_CATEGORY_LABELS,
  KYC_STATUS_LABELS,
  type AutoKycTaskPreview,
  type KycCategory,
  type KycStatus,
} from '../../../lib/relocation-settle-in-engine';
import { MODULE_CANONICAL_HREF, type KycEntryDto } from './settleJoiningTypes';

interface Props {
  planId: string;
  entries: KycEntryDto[];
  autoTaskPreviews: AutoKycTaskPreview[];
  onRefresh: () => Promise<void>;
  onParentRefresh?: () => Promise<void>;
}

const STATUS_TEXT_CLASS: Record<KycStatus, string> = {
  not_started: 'text-muted-foreground',
  in_progress: 'text-amber-600 dark:text-amber-400',
  submitted: 'text-blue-600 dark:text-blue-400',
  verified: 'text-emerald-600 dark:text-emerald-400',
  not_applicable: 'text-muted-foreground line-through',
};

export const SettleInKycPanel: React.FC<Props> = ({
  planId,
  entries,
  autoTaskPreviews,
  onRefresh,
  onParentRefresh,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [showAddForm, setShowAddForm] = useState(false);
  const [showPreviewModal, setShowPreviewModal] = useState(false);

  // Add entry form
  const [newName, setNewName] = useState('');
  const [newCat, setNewCat] = useState<KycCategory>('identity');
  const [newHow, setNewHow] = useState('');
  const [newProof, setNewProof] = useState('');
  const [newTime, setNewTime] = useState('');
  const [newDue, setNewDue] = useState('');
  const [newRef, setNewRef] = useState('');
  const [savingNew, setSavingNew] = useState(false);

  // Auto-task preview selection
  const newPreviews = useMemo(
    () => autoTaskPreviews.filter((p) => !p.alreadyExists),
    [autoTaskPreviews],
  );
  const [selectedAutoKeys, setSelectedAutoKeys] = useState<string[]>([]);
  const [autoDueDate, setAutoDueDate] = useState('');
  const [committingAuto, setCommittingAuto] = useState(false);

  const openPreviewModal = () => {
    setSelectedAutoKeys(newPreviews.map((p) => p.autoSourceKey));
    setShowPreviewModal(true);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
      if (statusFilter !== 'all' && e.status !== statusFilter) return false;
      if (q) {
        const hay = `${e.entity_name} ${e.how_to_update} ${e.proof_needed} ${e.notes} ${e.reference_last4}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [entries, search, categoryFilter, statusFilter]);

  const counts = useMemo(() => {
    const applicable = entries.filter((e) => e.status !== 'not_applicable');
    const verified = applicable.filter((e) => e.status === 'verified').length;
    const submitted = applicable.filter((e) => e.status === 'submitted').length;
    const inProgress = applicable.filter((e) => e.status === 'in_progress').length;
    return {
      total: entries.length,
      applicable: applicable.length,
      verified,
      submitted,
      inProgress,
      pct: applicable.length === 0 ? 0 : Math.round((verified / applicable.length) * 100),
    };
  }, [entries]);

  const handlePatchEntry = async (id: string, patch: Record<string, unknown>) => {
    try {
      const res = await apiFetch('/api/relocation/settle-in', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'kyc_entry', id, ...patch }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not update KYC entry.');
        return;
      }
      await onRefresh();
    } catch {
      toast.error('Network error updating KYC entry.');
    }
  };

  const handleCreateEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setSavingNew(true);
    try {
      const res = await apiFetch('/api/relocation/settle-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_kyc_entry',
          planId,
          entity_name: newName.trim(),
          category: newCat,
          how_to_update: newHow.trim(),
          proof_needed: newProof.trim(),
          expected_time: newTime.trim(),
          due_date: newDue || null,
          reference_last4: newRef.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not add KYC entry.');
        return;
      }
      toast.success('Added entry to Address & KYC register.');
      setNewName('');
      setNewHow('');
      setNewProof('');
      setNewTime('');
      setNewDue('');
      setNewRef('');
      setShowAddForm(false);
      await onRefresh();
    } catch {
      toast.error('Network error adding KYC entry.');
    } finally {
      setSavingNew(false);
    }
  };

  const handleArchiveEntry = async (id: string) => {
    try {
      const res = await apiFetch('/api/relocation/settle-in', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'kyc_entry', id }),
      });
      if (!res.ok) {
        toast.error('Could not archive entry.');
        return;
      }
      toast.success('Archived KYC entry.');
      await onRefresh();
    } catch {
      toast.error('Network error archiving KYC entry.');
    }
  };

  const handleCommitAutoTasks = async () => {
    if (selectedAutoKeys.length === 0) return;
    setCommittingAuto(true);
    try {
      const res = await apiFetch('/api/relocation/settle-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'commit_auto_tasks',
          planId,
          autoSourceKeys: selectedAutoKeys,
          due_date: autoDueDate || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not auto-create KYC tasks.');
        return;
      }
      toast.success(
        `Created ${data.createdCount} KYC task(s) in your Relocation Playbook${
          data.skippedCount > 0 ? ` (${data.skippedCount} already existed)` : ''
        }.`,
      );
      setShowPreviewModal(false);
      await onRefresh();
      if (onParentRefresh) await onParentRefresh();
    } catch {
      toast.error('Network error creating tasks.');
    } finally {
      setCommittingAuto(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-3.5">
          <div className="text-xs text-muted-foreground">KYC Register Progress</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-1">{counts.pct}%</div>
          <div className="text-xs text-muted-foreground tabular-nums mt-0.5">
            {counts.verified} of {counts.applicable} verified ({counts.total} total)
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-xs text-muted-foreground">In Progress / Submitted</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-1">
            {counts.inProgress + counts.submitted}
          </div>
          <div className="text-xs text-muted-foreground tabular-nums mt-0.5">
            {counts.submitted} submitted · {counts.inProgress} in progress
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-xs text-muted-foreground">App Records Ready for Auto-Tasks</div>
          <div className="text-xl font-bold text-foreground tabular-nums mt-1">
            {newPreviews.length}
          </div>
          <div className="text-xs text-muted-foreground tabular-nums mt-0.5">
            {autoTaskPreviews.length} total across policies, cards, vehicles, investments &amp; bills
          </div>
        </Card>
        <Card className="p-3.5 flex flex-col justify-between gap-2">
          <div className="text-xs text-muted-foreground">Auto-Create From Records</div>
          <Button size="sm" onClick={openPreviewModal}>
            <Sparkles className="h-3.5 w-3.5" />
            <span>Preview Auto-Tasks ({newPreviews.length})</span>
          </Button>
        </Card>
      </div>

      {/* Filter bar */}
      <Card className="p-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 justify-between">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="relative min-w-[220px] flex-1 max-w-sm">
              <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Aadhaar, banks, FASTag, LPG, tell people..."
                className="pl-8"
                aria-label="Search Address & KYC register"
              />
            </div>
            <Select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Filter KYC by category"
              className="w-48"
            >
              <option value="all">All Categories ({entries.length})</option>
              {(Object.keys(KYC_CATEGORY_LABELS) as KycCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {KYC_CATEGORY_LABELS[cat]}
                </option>
              ))}
            </Select>
            <Select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter KYC by status"
              className="w-40"
            >
              <option value="all">All Statuses</option>
              {(Object.keys(KYC_STATUS_LABELS) as KycStatus[]).map((st) => (
                <option key={st} value={st}>
                  {KYC_STATUS_LABELS[st]}
                </option>
              ))}
            </Select>
          </div>
          <Button variant="outline" size="sm" onClick={() => setShowAddForm((v) => !v)}>
            <Plus className="h-3.5 w-3.5" />
            <span>Add Entity</span>
          </Button>
        </div>
      </Card>

      {/* Add custom entity form */}
      {showAddForm && (
        <Card className="p-4">
          <form onSubmit={(e) => void handleCreateEntry(e)} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="sm:col-span-2">
                <Label htmlFor="kyc-new-name">Entity / Service Name</Label>
                <Input
                  id="kyc-new-name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g., PPF Account — SBI Branch"
                  required
                />
              </div>
              <div>
                <Label htmlFor="kyc-new-cat">Category</Label>
                <Select
                  id="kyc-new-cat"
                  value={newCat}
                  onChange={(e) => setNewCat(e.target.value as KycCategory)}
                >
                  {(Object.keys(KYC_CATEGORY_LABELS) as KycCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {KYC_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="kyc-new-ref">Ref (Last 4 digits only)</Label>
                <Input
                  id="kyc-new-ref"
                  value={newRef}
                  onChange={(e) => setNewRef(e.target.value)}
                  placeholder="e.g., 4821"
                />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="kyc-new-how">How to Update</Label>
                <Input
                  id="kyc-new-how"
                  value={newHow}
                  onChange={(e) => setNewHow(e.target.value)}
                  placeholder="Online portal, DigiLocker e-KYC, branch..."
                />
              </div>
              <div>
                <Label htmlFor="kyc-new-proof">Proof Needed</Label>
                <Input
                  id="kyc-new-proof"
                  value={newProof}
                  onChange={(e) => setNewProof(e.target.value)}
                  placeholder="Aadhaar / rent agreement"
                />
              </div>
              <div>
                <Label htmlFor="kyc-new-due">Target Due Date</Label>
                <Input
                  id="kyc-new-due"
                  type="date"
                  value={newDue}
                  onChange={(e) => setNewDue(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="kyc-new-time">Expected Time</Label>
                <Input
                  id="kyc-new-time"
                  value={newTime}
                  onChange={(e) => setNewTime(e.target.value)}
                  placeholder="e.g., 5–7 working days"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowAddForm(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={savingNew}>
                {savingNew ? 'Saving...' : 'Save Entity'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* High-density KYC register table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/30 text-muted-foreground">
                <th className="py-2.5 px-3 font-medium">Entity &amp; Category</th>
                <th className="py-2.5 px-3 font-medium">How to Update &amp; Proof Needed</th>
                <th className="py-2.5 px-3 font-medium whitespace-nowrap">Expected Time</th>
                <th className="py-2.5 px-3 font-medium whitespace-nowrap">Ref (Last 4)</th>
                <th className="py-2.5 px-3 font-medium whitespace-nowrap">Due Date</th>
                <th className="py-2.5 px-3 font-medium whitespace-nowrap">Status</th>
                <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Record</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-muted-foreground">
                    No Address &amp; KYC entries match your filter.
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => {
                  const linkHref = entry.linked_module
                    ? MODULE_CANONICAL_HREF[entry.linked_module]
                    : undefined;
                  return (
                    <tr key={entry.id} className="hover:bg-muted/20 align-top">
                      <td className="py-2.5 px-3 min-w-[190px]">
                        <div className={`font-medium ${STATUS_TEXT_CLASS[entry.status]}`}>
                          {entry.entity_name}
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          {KYC_CATEGORY_LABELS[entry.category]}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 min-w-[260px] max-w-md space-y-0.5">
                        <div className="text-foreground leading-relaxed">{entry.how_to_update || '—'}</div>
                        {entry.proof_needed && (
                          <div className="text-[11px] text-muted-foreground">
                            <strong>Proof:</strong> {entry.proof_needed}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-muted-foreground">
                        {entry.expected_time || '—'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <Input
                          defaultValue={entry.reference_last4}
                          onBlur={(e) => {
                            const val = e.target.value.trim();
                            if (val !== entry.reference_last4) {
                              void handlePatchEntry(entry.id, { reference_last4: val });
                            }
                          }}
                          placeholder="Last 4"
                          className="h-7 text-xs w-24 font-mono"
                          aria-label={`Last 4 reference for ${entry.entity_name}`}
                        />
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <Input
                          type="date"
                          defaultValue={entry.due_date ?? ''}
                          onBlur={(e) => {
                            const val = e.target.value || null;
                            if (val !== entry.due_date) {
                              void handlePatchEntry(entry.id, { due_date: val });
                            }
                          }}
                          className="h-7 text-xs w-36 font-mono tabular-nums"
                          aria-label={`Due date for ${entry.entity_name}`}
                        />
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <Select
                          value={entry.status}
                          onChange={(e) =>
                            void handlePatchEntry(entry.id, { status: e.target.value as KycStatus })
                          }
                          className="h-7 text-xs w-32"
                          aria-label={`Status for ${entry.entity_name}`}
                        >
                          {(Object.keys(KYC_STATUS_LABELS) as KycStatus[]).map((st) => (
                            <option key={st} value={st}>
                              {KYC_STATUS_LABELS[st]}
                            </option>
                          ))}
                        </Select>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {linkHref && (
                            <a
                              href={linkHref}
                              className="inline-flex items-center gap-1 text-primary hover:underline text-xs"
                              title={`Open ${entry.linked_module}`}
                            >
                              <span>{entry.linked_module}</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          {entry.entity_key.startsWith('custom_') && (
                            <button
                              type="button"
                              onClick={() => void handleArchiveEntry(entry.id)}
                              className="text-muted-foreground hover:text-destructive p-1"
                              title="Archive custom entry"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Auto-Create Tasks Preview Modal */}
      {showPreviewModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Preview Auto-Created KYC Tasks"
        >
          <Card className="w-full max-w-2xl max-h-[85vh] flex flex-col bg-card overflow-hidden">
            <div className="px-5 py-4 border-b border-border flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Preview Auto-Created Address &amp; KYC Tasks
                </h3>
                <p className="text-xs text-muted-foreground mt-1">
                  One Relocation Playbook task (Phase 7: Settling In) per active insurance policy, credit card, vehicle, investment account, and bill/subscription found in your records. Already-created tasks are skipped automatically.
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setShowPreviewModal(false)}>
                Close
              </Button>
            </div>

            <div className="px-5 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2 bg-muted/20 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={
                    newPreviews.length > 0 &&
                    newPreviews.every((p) => selectedAutoKeys.includes(p.autoSourceKey))
                  }
                  onChange={(e) =>
                    setSelectedAutoKeys(
                      e.target.checked ? newPreviews.map((p) => p.autoSourceKey) : [],
                    )
                  }
                />
                <span>
                  Select all new ({selectedAutoKeys.length} of {newPreviews.length} selected)
                </span>
              </label>
              <div className="flex items-center gap-2">
                <Label htmlFor="auto-kyc-due" className="text-xs mb-0">
                  Target due date:
                </Label>
                <Input
                  id="auto-kyc-due"
                  type="date"
                  value={autoDueDate}
                  onChange={(e) => setAutoDueDate(e.target.value)}
                  className="h-7 text-xs w-36 font-mono"
                />
              </div>
            </div>

            <div className="overflow-y-auto divide-y divide-border flex-1">
              {autoTaskPreviews.length === 0 ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  No active insurance policies, credit cards, vehicles, investment accounts, or bills/subscriptions were found in your database yet. Add records in those modules first, then return here to auto-generate tasks.
                </div>
              ) : (
                autoTaskPreviews.map((p) => {
                  const checked = selectedAutoKeys.includes(p.autoSourceKey);
                  return (
                    <label
                      key={p.autoSourceKey}
                      className={`flex items-start gap-3 px-5 py-3 text-xs ${
                        p.alreadyExists ? 'opacity-60 bg-muted/20' : 'hover:bg-muted/20 cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        disabled={p.alreadyExists}
                        checked={checked}
                        onChange={(e) =>
                          setSelectedAutoKeys((prev) =>
                            e.target.checked
                              ? [...prev, p.autoSourceKey]
                              : prev.filter((k) => k !== p.autoSourceKey),
                          )
                        }
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-foreground">{p.suggestedTitle}</div>
                        <div className="text-muted-foreground mt-0.5">
                          {p.sourceLabel} · {p.recordName}
                          {p.alreadyExists ? ' · Already in Playbook' : ''}
                        </div>
                      </div>
                    </label>
                  );
                })
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-border flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground tabular-nums">
                {selectedAutoKeys.length} task(s) will be created
              </span>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => setShowPreviewModal(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={selectedAutoKeys.length === 0 || committingAuto}
                  onClick={() => void handleCommitAutoTasks()}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{committingAuto ? 'Creating...' : 'Create Selected Tasks'}</span>
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};
