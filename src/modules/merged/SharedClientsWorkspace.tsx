import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Check, GitMerge, RefreshCw, X } from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Badge, Button, Card } from '../../components/ui/primitives';
import { StructuredCollectionPanel } from '../shared/StructuredRecordModule';
import { apiFetch } from '../../lib/csrf-client';
import {
  buildMergedClientPayload,
  detectClientDuplicates,
  type SharedClientRecord,
} from './sharedClientsEngine';

interface MergeCandidateRow {
  id: string;
  primaryClientId: string;
  duplicateClientId: string;
  matchReason: string;
  confidence: number | string;
  status: 'pending' | 'merged' | 'dismissed';
}

const MergeReviewPanel: React.FC = () => {
  const [clients, setClients] = useState<SharedClientRecord[]>([]);
  const [candidates, setCandidates] = useState<MergeCandidateRow[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [cRes, mRes] = await Promise.all([
        apiFetch('/api/clients-projects?pageSize=250'),
        apiFetch('/api/client-merge-candidates?pageSize=100'),
      ]);
      if (cRes.ok) {
        const cj = await cRes.json();
        setClients(Array.isArray(cj.items) ? cj.items : Array.isArray(cj.data) ? cj.data : []);
      }
      if (mRes.ok) {
        const mj = await mRes.json();
        const rows: MergeCandidateRow[] = Array.isArray(mj.items) ? mj.items : Array.isArray(mj.data) ? mj.data : [];
        setCandidates(rows.filter((r) => r.status === 'pending'));
      }
    } catch {
      // Ignore initial load error
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const clientById = useMemo(() => {
    const map = new Map<string, SharedClientRecord>();
    for (const c of clients) map.set(c.id, c);
    return map;
  }, [clients]);

  // Combine persisted candidates + any live in-memory duplicate detections not yet queued
  const reviewItems = useMemo(() => {
    const live = detectClientDuplicates(clients);
    const seenPairs = new Set<string>();
    const out: Array<{
      key: string;
      candidateId?: string;
      primary: SharedClientRecord;
      duplicate: SharedClientRecord;
      matchReason: string;
      confidence: number;
    }> = [];

    for (const cand of candidates) {
      const p = clientById.get(cand.primaryClientId);
      const d = clientById.get(cand.duplicateClientId);
      if (!p || !d) continue;
      const pairKey = [p.id, d.id].sort().join('::');
      seenPairs.add(pairKey);
      out.push({
        key: cand.id,
        candidateId: cand.id,
        primary: p,
        duplicate: d,
        matchReason: cand.matchReason,
        confidence: Number(cand.confidence || 0.75),
      });
    }

    for (const prop of live) {
      const pairKey = [prop.primaryId, prop.duplicateId].sort().join('::');
      if (seenPairs.has(pairKey)) continue;
      const p = clientById.get(prop.primaryId);
      const d = clientById.get(prop.duplicateId);
      if (!p || !d) continue;
      seenPairs.add(pairKey);
      out.push({
        key: pairKey,
        primary: p,
        duplicate: d,
        matchReason: prop.matchReason,
        confidence: prop.confidence,
      });
    }

    return out;
  }, [candidates, clients, clientById]);

  const handleApproveMerge = async (item: (typeof reviewItems)[number]) => {
    setBusyId(item.key);
    try {
      const mergedPayload = buildMergedClientPayload(item.primary, item.duplicate);
      const patchRes = await apiFetch(`/api/clients-projects/${item.primary.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mergedPayload),
      });
      if (!patchRes.ok) throw new Error(`Failed to update primary client (HTTP ${patchRes.status})`);

      // Archive duplicate record
      await apiFetch(`/api/clients-projects/${item.duplicate.id}`, { method: 'DELETE' });

      if (item.candidateId) {
        await apiFetch(`/api/client-merge-candidates/${item.candidateId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'merged' }),
        });
      }

      toast.success(`Merged "${item.duplicate.clientName}" into "${item.primary.clientName}".`);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Merge failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDismiss = async (item: (typeof reviewItems)[number]) => {
    setBusyId(item.key);
    try {
      if (item.candidateId) {
        await apiFetch(`/api/client-merge-candidates/${item.candidateId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'dismissed' }),
        });
      } else {
        await apiFetch('/api/client-merge-candidates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            primaryClientId: item.primary.id,
            duplicateClientId: item.duplicate.id,
            matchReason: item.matchReason,
            confidence: item.confidence,
            status: 'dismissed',
          }),
        });
      }
      toast.success('Duplicate suggestion dismissed.');
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Dismiss failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitMerge className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold text-foreground">
            Ambiguous Duplicate Merge Review ({reviewItems.length} pending)
          </h3>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => void loadData()}>
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Re-scan Directory</span>
        </Button>
      </div>

      {reviewItems.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No ambiguous client or supplier duplicates found. Deterministic matches by GSTIN, email, and phone are merged automatically during migration.
        </p>
      ) : (
        <div className="space-y-3">
          {reviewItems.map((item) => (
            <div
              key={item.key}
              className="rounded-lg border border-border bg-muted/20 p-3 flex flex-col gap-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <Badge tone="warn">{item.matchReason.replace(/_/g, ' ')}</Badge>
                  <span className="text-muted-foreground">
                    Confidence: {Math.round(item.confidence * 100)}%
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void handleApproveMerge(item)}
                    disabled={busyId === item.key}
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Merge into Primary</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleDismiss(item)}
                    disabled={busyId === item.key}
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Keep Separate</span>
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="rounded border border-emerald-500/30 bg-emerald-500/5 p-2.5 space-y-0.5">
                  <div className="font-semibold text-foreground">
                    Primary: {item.primary.clientName} ({item.primary.clientRole || 'client'})
                  </div>
                  <div className="text-muted-foreground">
                    GSTIN: {item.primary.gstin || '—'} · Email: {item.primary.email || '—'} · Phone: {item.primary.phone || '—'}
                  </div>
                </div>
                <div className="rounded border border-amber-500/30 bg-amber-500/5 p-2.5 space-y-0.5">
                  <div className="font-semibold text-foreground">
                    Duplicate: {item.duplicate.clientName} ({item.duplicate.clientRole || 'client'})
                  </div>
                  <div className="text-muted-foreground">
                    GSTIN: {item.duplicate.gstin || '—'} · Email: {item.duplicate.email || '—'} · Phone: {item.duplicate.phone || '—'}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
};

export const SharedClientsWorkspace: React.FC = () => {
  const location = useLocation();
  const tab = new URLSearchParams(location.search).get('tab') || 'clients';

  return (
    <ModuleShell moduleId="clients-projects">
      {tab === 'projects' ? (
        <StructuredCollectionPanel
          apiSlug="business-projects"
          itemLabel="Project"
          primaryField="projectName"
          subtitleField="status"
          fields={[
            { key: 'projectName', label: 'Project Name', kind: 'text', required: true },
            { key: 'retainerOrBudget', label: 'Budget / Retainer (INR)', kind: 'number', defaultValue: 0 },
            { key: 'startDate', label: 'Start Date', kind: 'date' },
            { key: 'dueDate', label: 'Due Date', kind: 'date' },
            {
              key: 'status',
              label: 'Status',
              kind: 'select',
              defaultValue: 'in_progress',
              options: [
                { value: 'proposal', label: 'Proposal' },
                { value: 'in_progress', label: 'In Progress' },
                { value: 'on_hold', label: 'On Hold' },
                { value: 'completed', label: 'Completed' },
                { value: 'cancelled', label: 'Cancelled' },
              ],
            },
            { key: 'scopeSummary', label: 'Scope Summary', kind: 'textarea' },
          ]}
          metrics={[
            { label: 'Projects', compute: (rows) => String(rows.length) },
            {
              label: 'Total Retainer/Budget',
              compute: (rows) =>
                `₹${Math.round(rows.reduce((s, r) => s + Number(r.retainerOrBudget || 0), 0)).toLocaleString('en-IN')}`,
            },
          ]}
        />
      ) : tab === 'merge-review' ? (
        <MergeReviewPanel />
      ) : (
        <div className="space-y-6">
          <StructuredCollectionPanel
            apiSlug="clients-projects"
            itemLabel="Client / Supplier"
            primaryField="clientName"
            subtitleField="clientRole"
            fields={[
              { key: 'clientName', label: 'Name', kind: 'text', required: true },
              {
                key: 'clientRole',
                label: 'Directory Role',
                kind: 'select',
                defaultValue: 'client',
                options: [
                  { value: 'client', label: 'Client (Invoice / Booking)' },
                  { value: 'supplier', label: 'Supplier (Inventory)' },
                  { value: 'both', label: 'Both Client & Supplier' },
                ],
              },
              { key: 'company', label: 'Company', kind: 'text' },
              { key: 'email', label: 'Email', kind: 'text' },
              { key: 'phone', label: 'Phone', kind: 'text' },
              { key: 'gstin', label: 'GSTIN', kind: 'text' },
              { key: 'stateCode', label: 'GST State Code', kind: 'text', placeholder: '27' },
              { key: 'billingAddress', label: 'Billing Address', kind: 'textarea' },
              {
                key: 'status',
                label: 'Status',
                kind: 'select',
                defaultValue: 'active',
                options: [
                  { value: 'lead', label: 'Lead' },
                  { value: 'active', label: 'Active' },
                  { value: 'paused', label: 'Paused' },
                  { value: 'closed', label: 'Closed' },
                ],
              },
            ]}
            metrics={[
              { label: 'Total Contacts', compute: (rows) => String(rows.length) },
              {
                label: 'Clients',
                compute: (rows) =>
                  String(rows.filter((r) => r.clientRole === 'client' || r.clientRole === 'both' || !r.clientRole).length),
              },
              {
                label: 'Suppliers',
                compute: (rows) =>
                  String(rows.filter((r) => r.clientRole === 'supplier' || r.clientRole === 'both').length),
              },
            ]}
          />
          <MergeReviewPanel />
        </div>
      )}
    </ModuleShell>
  );
};

export default SharedClientsWorkspace;
