import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Lock,
  RefreshCw,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../../lib/csrf-client';
import type { DataQualityFixAction, DataQualityReport } from '../../lib/data-quality';
import { Button, Card } from '../ui/primitives';

export const DataQualityPanel: React.FC = () => {
  const [report, setReport] = useState<DataQualityReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [fixingKey, setFixingKey] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/data-quality');
      if (!res.ok) return;
      const data = (await res.json()) as { ok?: boolean; report?: DataQualityReport };
      if (data.ok && data.report) setReport(data.report);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const runFix = async (key: string, action: DataQualityFixAction, ids: string[], label: string) => {
    if (ids.length === 0) return;
    setFixingKey(key);
    try {
      const res = await apiFetch('/api/data-quality', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ids }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        affectedCount?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not apply fix.');
      }
      toast.success(`${label}: cleaned ${data.affectedCount ?? ids.length} item(s).`);
      await loadReport();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Fix failed.');
    } finally {
      setFixingKey(null);
    }
  };

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Sparkles className="h-5 w-5 text-primary" />
          <div>
            <h2 className="text-sm font-bold text-foreground">Data Quality &amp; Hygiene Report</h2>
            <p className="text-xs text-muted-foreground">
              Checks duplicate assets/clients/contacts, missing asset invoices or photos, expired docs, orphan links, and unreferenced attachments.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {report && (
            <span className="rounded-md border border-border bg-muted px-2.5 py-1 text-xs font-mono font-semibold text-foreground">
              Score: {report.healthScore}/100
            </span>
          )}
          <Button size="sm" variant="outline" disabled={loading} onClick={() => void loadReport()}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Rescan</span>
          </Button>
        </div>
      </div>

      {loading && !report ? (
        <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Running server-side data quality checks...</span>
        </div>
      ) : report ? (
        <div className="space-y-4">
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-xs">
            {[
              { label: 'Dup Assets', value: report.summary.duplicateAssets },
              { label: 'Dup Clients', value: report.summary.duplicateClients },
              { label: 'Dup Contacts', value: report.summary.duplicateContacts },
              { label: 'Missing Media', value: report.summary.assetsMissingMedia },
              { label: 'Expiring Docs', value: report.summary.expiringOrExpiredDocuments },
              { label: 'Orphan Links', value: report.summary.orphanLinks },
              { label: 'Orphan Files', value: report.summary.unreferencedAttachments },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-lg border border-border bg-muted/20 px-3 py-2"
              >
                <div className="text-[11px] text-muted-foreground">{item.label}</div>
                <div className="mt-0.5 text-base font-bold font-mono tabular-nums text-foreground">
                  {item.value}
                </div>
              </div>
            ))}
          </div>

          {report.summary.totalIssues === 0 ? (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>All data quality checks passed with zero duplicates, orphans, or expired documents.</span>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Safe 1-click fixes: Orphan links */}
              {report.orphanLinks.length > 0 && (
                <div className="rounded-lg border border-border p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      Orphan Links ({report.orphanLinks.length})
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={fixingKey === 'orphan_links'}
                      onClick={() =>
                        void runFix(
                          'orphan_links',
                          'delete_orphan_links',
                          report.orphanLinks.map((l) => l.id),
                          'Removed orphan links',
                        )
                      }
                    >
                      <Wrench className="h-3.5 w-3.5" />
                      <span>Remove All Orphan Links</span>
                    </Button>
                  </div>
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {report.orphanLinks.slice(0, 6).map((l) => (
                      <li key={l.id}>
                        <code>{l.fromModule}</code> → <code>{l.toModule}</code> · {l.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Safe 1-click fixes: Unreferenced attachments */}
              {report.unreferencedAttachments.length > 0 && (
                <div className="rounded-lg border border-border p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      Unreferenced Attachments ({report.unreferencedAttachments.length})
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={fixingKey === 'unreferenced_attachments'}
                      onClick={() =>
                        void runFix(
                          'unreferenced_attachments',
                          'archive_unreferenced_attachments',
                          report.unreferencedAttachments.map((a) => a.id),
                          'Archived unreferenced attachments',
                        )
                      }
                    >
                      <Wrench className="h-3.5 w-3.5" />
                      <span>Archive Unreferenced Files</span>
                    </Button>
                  </div>
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {report.unreferencedAttachments.slice(0, 6).map((a) => (
                      <li key={a.id}>
                        {a.fileName} ({a.moduleId}) — {a.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Duplicate Assets / Clients / Contacts */}
              {report.duplicateAssets.length > 0 && (
                <div className="rounded-lg border border-border p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      Duplicate Assets ({report.duplicateAssets.length} groups)
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={fixingKey === 'dup_assets'}
                      onClick={() =>
                        void runFix(
                          'dup_assets',
                          'archive_duplicate_assets',
                          report.duplicateAssets.flatMap((g) => g.duplicateIds),
                          'Archived duplicate assets',
                        )
                      }
                    >
                      <Wrench className="h-3.5 w-3.5" />
                      <span>Archive Duplicates (Keep Oldest)</span>
                    </Button>
                  </div>
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {report.duplicateAssets.slice(0, 5).map((g) => (
                      <li key={g.key}>
                        {g.label} — {g.count} active entries
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {report.duplicateClients.length > 0 && (
                <div className="rounded-lg border border-border p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      Duplicate Clients ({report.duplicateClients.length} groups)
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={fixingKey === 'dup_clients'}
                      onClick={() =>
                        void runFix(
                          'dup_clients',
                          'archive_duplicate_clients',
                          report.duplicateClients.flatMap((g) => g.duplicateIds),
                          'Archived duplicate clients',
                        )
                      }
                    >
                      <Wrench className="h-3.5 w-3.5" />
                      <span>Archive Duplicates (Keep Oldest)</span>
                    </Button>
                  </div>
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {report.duplicateClients.slice(0, 5).map((g) => (
                      <li key={g.key}>
                        {g.label} — {g.count} active entries
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {report.duplicateContacts.length > 0 && (
                <div className="rounded-lg border border-border p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      {!report.level2Unlocked && <Lock className="h-3.5 w-3.5 text-amber-500" />}
                      Duplicate Vault Contacts ({report.duplicateContacts.length} groups)
                    </span>
                    {report.level2Unlocked && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={fixingKey === 'dup_contacts'}
                        onClick={() =>
                          void runFix(
                            'dup_contacts',
                            'archive_duplicate_contacts',
                            report.duplicateContacts.flatMap((g) => g.duplicateIds),
                            'Archived duplicate contacts',
                          )
                        }
                      >
                        <Wrench className="h-3.5 w-3.5" />
                        <span>Archive Duplicates</span>
                      </Button>
                    )}
                  </div>
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {report.duplicateContacts.slice(0, 5).map((g) => (
                      <li key={g.key}>
                        {g.label} — {g.count} entries
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Missing Invoice / Photo on Assets */}
              {report.assetsMissingInvoiceOrPhoto.length > 0 && (
                <div className="rounded-lg border border-border p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      Assets Missing Invoice or Photo ({report.assetsMissingInvoiceOrPhoto.length})
                    </span>
                    <Link
                      to="/personal/home-things/assets-items"
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      Open Assets →
                    </Link>
                  </div>
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {report.assetsMissingInvoiceOrPhoto.slice(0, 6).map((a) => (
                      <li key={a.id}>
                        {a.name} ({a.category}) — missing{' '}
                        {[a.missingInvoice && 'invoice', a.missingPhoto && 'photo']
                          .filter(Boolean)
                          .join(' & ')}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Expired / Expiring Docs */}
              {report.expiringOrExpiredDocuments.length > 0 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>
                      Expired or Expiring Documents ({report.expiringOrExpiredDocuments.length})
                    </span>
                  </div>
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {report.expiringOrExpiredDocuments.slice(0, 6).map((d) => (
                      <li key={d.id}>
                        {d.title} — {d.expired ? 'Expired' : 'Expires'} {d.expiryDate}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}
    </Card>
  );
};
