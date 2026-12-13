import React, { useState } from 'react';
import { Download, Lock, Printer, ShieldCheck, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, Label } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import { formatINR } from '../../../lib/utils';

interface RelocationBinderModalProps {
  open: boolean;
  planId: string;
  planTitle: string;
  onClose: () => void;
}

interface PrintBinderPayload {
  generatedAt: string;
  disclaimer: string;
  plan: {
    id: string;
    title: string;
    status: string;
    origin: string;
    destination: string;
  };
  timeline: Record<string, string | null>;
  contacts: Array<{ role: string; name: string; company: string; phone: string; email: string }>;
  checklists: {
    tasks: Array<{
      phase: number;
      title: string;
      status: string;
      owner: string;
      dueDate: string | null;
      riskLevel: string;
      blockedReason: string | null;
    }>;
    handover: Array<{ title: string; receiver: string; status: string; due_date: string | null }>;
    accessRequests: Array<{ system_name: string; category: string; status: string; sla_due_date: string | null }>;
  };
  fnfStatement: {
    status: string;
    lastWorkingDay: string | null;
    fnfReceivedOn: string | null;
    gratuityReceivedOn: string | null;
    clocks: {
      clockADue: string;
      clockAStatus: string;
      clockBDue: string;
      clockBStatus: string;
    } | null;
    items: Array<{
      component: string;
      direction: string;
      expectedAmount: number;
      actualAmount: number;
      status: string;
    }>;
  };
  agreements: Array<{
    source: string;
    title: string;
    category: string;
    expiryDate: string | null;
    status: string;
    vaultRefId: string;
  }>;
  addressUpdateStatus: {
    total: number;
    verified: number;
    entries: Array<{
      entity: string;
      category: string;
      status: string;
      dueDate: string | null;
      updatedOn: string | null;
      referenceLast4: string;
    }>;
  };
  budgetSummary: {
    budgetTotal: number;
    contingencyPct: number;
    totalEstimate: number;
    projectedTotalWithContingency: number;
    totalActual: number;
    reimbursablePending: number;
    moneyNeededBeforeFirstSalary: number;
  };
}

export const RelocationBinderModal: React.FC<RelocationBinderModalProps> = ({
  open,
  planId,
  planTitle,
  onClose,
}) => {
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [exportingZip, setExportingZip] = useState(false);
  const [loadingPrint, setLoadingPrint] = useState(false);
  const [printData, setPrintData] = useState<PrintBinderPayload | null>(null);

  if (!open) return null;

  const passphraseValid = passphrase.trim().length >= 10 && passphrase === confirmPassphrase;

  const handleDownloadEncryptedZip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passphrase.trim().length < 10) {
      toast.error('Passphrase must be at least 10 characters.');
      return;
    }
    if (passphrase !== confirmPassphrase) {
      toast.error('Passphrases do not match.');
      return;
    }
    setExportingZip(true);
    try {
      const res = await apiFetch('/api/relocation/binder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planId,
          format: 'encrypted_zip',
          passphrase,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        toast.error(err.error?.message || 'Could not export encrypted binder.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const slug = planTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || 'relocation';
      a.href = url;
      a.download = `${slug}-encrypted-binder.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setPassphrase('');
      setConfirmPassphrase('');
      toast.success('Encrypted Relocation Binder ZIP downloaded and logged to Audit Log.');
    } catch {
      toast.error('Network error exporting encrypted binder.');
    } finally {
      setExportingZip(false);
    }
  };

  const handleLoadPrintView = async () => {
    setLoadingPrint(true);
    try {
      const res = await apiFetch('/api/relocation/binder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planId,
          format: 'print_snapshot',
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        binder?: PrintBinderPayload;
        error?: { message?: string };
      };
      if (!res.ok || !data.ok || !data.binder) {
        toast.error(data.error?.message || 'Could not load printable binder.');
        return;
      }
      setPrintData(data.binder);
      toast.success('Printable Relocation Binder ready (export audit-logged).');
    } catch {
      toast.error('Network error loading print view.');
    } finally {
      setLoadingPrint(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs overflow-y-auto print:static print:inset-auto print:bg-white print:p-0"
      role="dialog"
      aria-modal="true"
      aria-label="Export Relocation Binder"
    >
      <Card className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-card p-6 space-y-5 print:max-h-none print:max-w-none print:border-0 print:shadow-none print:p-0">
        {/* Header (hidden when printing) */}
        <div className="flex items-start justify-between gap-3 border-b border-border pb-3 print:hidden">
          <div>
            <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
              <Lock className="h-4 w-4 text-primary" />
              <span>Relocation Binder Export &amp; Print View</span>
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Includes timeline, contacts, checklists, F&amp;F statement, Vault agreement refs, KYC address-update status (last-4 only), and budget summary.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Close binder export modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Controls (hidden when printing) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 print:hidden">
          <form
            onSubmit={(e) => void handleDownloadEncryptedZip(e)}
            className="rounded-lg border border-border p-4 space-y-3"
          >
            <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <span>Passphrase-Encrypted ZIP (AES-256-GCM)</span>
            </div>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Encrypted with PBKDF2-SHA256 (310,000 iterations) + AES-256-GCM. Your passphrase is used once at export time and is <strong>never stored or logged</strong>.
            </p>
            <div>
              <Label htmlFor="binder-passphrase">Export Passphrase (min 10 chars)</Label>
              <Input
                id="binder-passphrase"
                type="password"
                autoComplete="new-password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Enter strong export passphrase..."
              />
            </div>
            <div>
              <Label htmlFor="binder-passphrase-confirm">Confirm Passphrase</Label>
              <Input
                id="binder-passphrase-confirm"
                type="password"
                autoComplete="new-password"
                value={confirmPassphrase}
                onChange={(e) => setConfirmPassphrase(e.target.value)}
                placeholder="Re-enter passphrase..."
              />
            </div>
            <Button type="submit" size="sm" disabled={!passphraseValid || exportingZip} className="w-full">
              <Download className="h-3.5 w-3.5" />
              <span>{exportingZip ? 'Encrypting ZIP...' : 'Download Encrypted Binder ZIP'}</span>
            </Button>
          </form>

          <div className="rounded-lg border border-border p-4 flex flex-col justify-between gap-3">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <Printer className="h-4 w-4 text-primary" />
                <span>Print / Save as PDF View</span>
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Generates a clean printable relocation dossier inside this screen (no popups, safe text rendering). Every export is recorded in the Audit Log.
              </p>
            </div>
            <div className="space-y-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full"
                disabled={loadingPrint}
                onClick={() => void handleLoadPrintView()}
              >
                <Printer className="h-3.5 w-3.5" />
                <span>{loadingPrint ? 'Building Print View...' : 'Load Printable Binder Preview'}</span>
              </Button>
              {printData && (
                <Button
                  type="button"
                  size="sm"
                  className="w-full"
                  onClick={() => window.print()}
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Print / Save as PDF</span>
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Printable Binder Preview (renders cleanly on screen and @media print) */}
        {printData && (
          <div className="space-y-5 border-t border-border pt-4 text-xs text-foreground print:border-0 print:pt-0">
            <div className="border-b border-border pb-3">
              <h3 className="text-base font-bold">{printData.plan.title} — Relocation Binder</h3>
              <p className="text-muted-foreground mt-0.5">
                {printData.plan.origin} → {printData.plan.destination} · Generated {printData.generatedAt.slice(0, 10)}
              </p>
              <p className="text-[11px] text-muted-foreground mt-1">{printData.disclaimer}</p>
            </div>

            {/* 1. Timeline */}
            <section className="space-y-1.5">
              <h4 className="font-semibold uppercase tracking-wide text-[11px] text-muted-foreground">
                1. Key Timeline Anchors
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums">
                {Object.entries(printData.timeline).map(([k, v]) => (
                  <div key={k} className="rounded border border-border p-2">
                    <div className="text-[10px] font-sans text-muted-foreground">{k.replace(/_/g, ' ')}</div>
                    <div className="font-semibold">{v ?? 'Not set'}</div>
                  </div>
                ))}
              </div>
            </section>

            {/* 2. Budget Summary */}
            <section className="space-y-1.5">
              <h4 className="font-semibold uppercase tracking-wide text-[11px] text-muted-foreground">
                2. Budget &amp; Cash-Flow Summary
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums">
                <div className="rounded border border-border p-2">
                  <div className="text-[10px] font-sans text-muted-foreground">Budget Cap</div>
                  <div className="font-semibold">{formatINR(printData.budgetSummary.budgetTotal)}</div>
                </div>
                <div className="rounded border border-border p-2">
                  <div className="text-[10px] font-sans text-muted-foreground">
                    Projected (+{printData.budgetSummary.contingencyPct}%)
                  </div>
                  <div className="font-semibold">
                    {formatINR(printData.budgetSummary.projectedTotalWithContingency)}
                  </div>
                </div>
                <div className="rounded border border-border p-2">
                  <div className="text-[10px] font-sans text-muted-foreground">Actual Paid</div>
                  <div className="font-semibold">{formatINR(printData.budgetSummary.totalActual)}</div>
                </div>
                <div className="rounded border border-border p-2">
                  <div className="text-[10px] font-sans text-muted-foreground">Cash Before 1st Salary</div>
                  <div className="font-semibold">
                    {formatINR(printData.budgetSummary.moneyNeededBeforeFirstSalary)}
                  </div>
                </div>
              </div>
            </section>

            {/* 3. F&F Statement */}
            <section className="space-y-1.5">
              <h4 className="font-semibold uppercase tracking-wide text-[11px] text-muted-foreground">
                3. Full &amp; Final Settlement Statement
              </h4>
              <p>
                Status: <strong className="capitalize">{printData.fnfStatement.status.replace(/_/g, ' ')}</strong> · LWD:{' '}
                <span className="font-mono">{printData.fnfStatement.lastWorkingDay ?? 'Unset'}</span>
                {printData.fnfStatement.clocks && (
                  <>
                    {' '}· Wage Clock Due: <span className="font-mono">{printData.fnfStatement.clocks.clockADue}</span> ·
                    Gratuity Clock Due: <span className="font-mono">{printData.fnfStatement.clocks.clockBDue}</span>
                  </>
                )}
              </p>
              {printData.fnfStatement.items.length > 0 && (
                <table className="w-full text-left border border-border">
                  <thead className="bg-muted/30">
                    <tr>
                      <th className="p-1.5">Component</th>
                      <th className="p-1.5">Type</th>
                      <th className="p-1.5 text-right">Expected</th>
                      <th className="p-1.5 text-right">Actual</th>
                      <th className="p-1.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border font-mono tabular-nums">
                    {printData.fnfStatement.items.map((item, idx) => (
                      <tr key={idx}>
                        <td className="p-1.5 font-sans">{item.component}</td>
                        <td className="p-1.5 font-sans capitalize">{item.direction}</td>
                        <td className="p-1.5 text-right">{formatINR(item.expectedAmount)}</td>
                        <td className="p-1.5 text-right">{formatINR(item.actualAmount)}</td>
                        <td className="p-1.5 font-sans capitalize">{item.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            {/* 4. Contacts */}
            <section className="space-y-1.5">
              <h4 className="font-semibold uppercase tracking-wide text-[11px] text-muted-foreground">
                4. Key Contacts ({printData.contacts.length})
              </h4>
              {printData.contacts.length === 0 ? (
                <p className="text-muted-foreground">No contacts linked yet.</p>
              ) : (
                <ul className="divide-y divide-border border border-border rounded">
                  {printData.contacts.slice(0, 20).map((c, idx) => (
                    <li key={idx} className="px-2.5 py-1.5 flex justify-between gap-2">
                      <span>
                        <strong>{c.name}</strong> ({c.role}) {c.company ? `· ${c.company}` : ''}
                      </span>
                      <span className="font-mono text-muted-foreground">{c.phone || c.email || '—'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 5. Agreements List (Vault references only) */}
            <section className="space-y-1.5">
              <h4 className="font-semibold uppercase tracking-wide text-[11px] text-muted-foreground">
                5. Agreements &amp; Vault Document References ({printData.agreements.length})
              </h4>
              {printData.agreements.length === 0 ? (
                <p className="text-muted-foreground">No agreements recorded in Vault yet.</p>
              ) : (
                <ul className="divide-y divide-border border border-border rounded">
                  {printData.agreements.slice(0, 20).map((ag, idx) => (
                    <li key={idx} className="px-2.5 py-1.5 flex justify-between gap-2">
                      <span>
                        <strong>{ag.title}</strong> ({ag.source} · {ag.category})
                      </span>
                      <span className="font-mono text-muted-foreground">
                        {ag.expiryDate ? `Exp ${ag.expiryDate}` : ag.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 6. Address & KYC Update Status (last-4 only) */}
            <section className="space-y-1.5">
              <h4 className="font-semibold uppercase tracking-wide text-[11px] text-muted-foreground">
                6. Address &amp; KYC Update Status ({printData.addressUpdateStatus.verified}/{printData.addressUpdateStatus.total} verified)
              </h4>
              {printData.addressUpdateStatus.entries.length === 0 ? (
                <p className="text-muted-foreground">No KYC address entries seeded yet.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {printData.addressUpdateStatus.entries.slice(0, 30).map((k, idx) => (
                    <div key={idx} className="flex justify-between gap-2 border border-border rounded px-2 py-1">
                      <span className="truncate">
                        {k.entity} {k.referenceLast4 ? `(${k.referenceLast4})` : ''}
                      </span>
                      <span className="font-mono capitalize text-muted-foreground shrink-0">{k.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 7. Checklists Summary */}
            <section className="space-y-1.5">
              <h4 className="font-semibold uppercase tracking-wide text-[11px] text-muted-foreground">
                7. Playbook Checklists ({printData.checklists.tasks.length} tasks)
              </h4>
              <ul className="divide-y divide-border border border-border rounded">
                {printData.checklists.tasks.slice(0, 30).map((t, idx) => (
                  <li key={idx} className="px-2.5 py-1 flex justify-between gap-2">
                    <span className="truncate">
                      P{t.phase} · {t.title}
                    </span>
                    <span className="font-mono text-muted-foreground shrink-0">
                      {t.status} · {t.dueDate ?? 'Undated'}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </Card>
    </div>
  );
};
