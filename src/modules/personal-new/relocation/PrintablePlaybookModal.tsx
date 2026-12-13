import React, { useEffect } from 'react';
import { Printer, X } from 'lucide-react';
import { Button, Card } from '../../../components/ui/primitives';
import { RELOCATION_PHASES } from '../../../lib/relocation-engine';
import {
  OWNER_LABELS,
  STATUS_LABELS,
  type RelocationPlanDto,
  type RelocationTaskDto,
} from './types';

interface PrintablePlaybookModalProps {
  open: boolean;
  plan: RelocationPlanDto;
  tasks: RelocationTaskDto[];
  onClose: () => void;
}

/**
 * Clean declarative React printable playbook (uses window.print + @media print rules;
 * zero window.open, zero dangerouslySetInnerHTML).
 */
export const PrintablePlaybookModal: React.FC<PrintablePlaybookModalProps> = ({
  open,
  plan,
  tasks,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4 backdrop-blur-xs print:static print:inset-auto print:bg-white print:p-0"
      role="dialog"
      aria-modal="true"
      aria-label="Printable Relocation Playbook"
      onClick={onClose}
    >
      <Card
        className="w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden bg-card shadow-xl print:max-w-none print:max-h-none print:border-0 print:shadow-none print:bg-white print:text-black"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Action Bar (hidden when printing) */}
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5 print:hidden">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Printable Relocation Playbook
            </h2>
            <p className="text-xs text-muted-foreground">
              Formatted for A4 / Letter paper or Save as PDF via your browser print dialog.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => window.print()}>
              <Printer className="h-3.5 w-3.5" />
              <span>Print / Save PDF</span>
            </Button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Close printable playbook"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6 print:overflow-visible print:px-0 print:py-0">
          <header className="border-b border-border pb-4 space-y-1.5">
            <div className="text-xs uppercase tracking-wide text-muted-foreground print:text-neutral-600">
              Personal-Record · India Relocation Playbook
            </div>
            <h1 className="text-xl font-bold text-foreground print:text-black">{plan.title}</h1>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground print:text-neutral-700">
              <span>
                Route: {plan.origin_city || 'Origin'}
                {plan.origin_state ? `, ${plan.origin_state}` : ''} → {plan.dest_city || 'Destination'}
                {plan.dest_state ? `, ${plan.dest_state}` : ''}
              </span>
              {plan.last_working_day && <span className="font-mono">LWD: {plan.last_working_day}</span>}
              {plan.move_out_date && <span className="font-mono">Move-out: {plan.move_out_date}</span>}
              {plan.joining_date && <span className="font-mono">Joining: {plan.joining_date}</span>}
            </div>
            <p className="text-[11px] text-muted-foreground print:text-neutral-600 pt-1">
              Guidance only — not legal, tax, or immigration advice. Verify rules against official Indian government portals and written HR/landlord documents.
            </p>
          </header>

          {RELOCATION_PHASES.map((phase) => {
            const phaseTasks = tasks.filter((t) => t.phase === phase.id);
            if (phaseTasks.length === 0) return null;
            return (
              <section key={phase.id} className="space-y-3 break-inside-avoid-page">
                <div className="border-b border-border pb-1.5 flex items-baseline justify-between gap-2">
                  <h2 className="text-sm font-bold text-foreground print:text-black">
                    Phase {phase.id}: {phase.title}
                  </h2>
                  <span className="text-xs font-mono tabular-nums text-muted-foreground print:text-neutral-600">
                    {phaseTasks.filter((t) => t.status === 'done' || t.status === 'skipped').length}/
                    {phaseTasks.length} complete
                  </span>
                </div>
                <div className="space-y-3">
                  {phaseTasks.map((t) => (
                    <div
                      key={t.id}
                      className="rounded-lg border border-border p-3 space-y-1.5 break-inside-avoid print:border-neutral-300"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="text-sm font-semibold text-foreground print:text-black">
                          [{t.status === 'done' ? 'x' : ' '}] {t.title}
                        </div>
                        <div className="text-xs font-mono tabular-nums text-muted-foreground print:text-neutral-600">
                          {STATUS_LABELS[t.status]} · {OWNER_LABELS[t.owner]} · {t.due_date ?? 'Undated'}
                        </div>
                      </div>
                      {t.why && (
                        <p className="text-xs text-muted-foreground print:text-neutral-700">
                          <strong className="text-foreground print:text-black">Why:</strong> {t.why}
                        </p>
                      )}
                      {t.how_steps.length > 0 && (
                        <ol className="list-decimal pl-5 space-y-0.5 text-xs text-foreground print:text-black">
                          {t.how_steps.map((step, idx) => (
                            <li key={idx}>{step}</li>
                          ))}
                        </ol>
                      )}
                      {t.skip_consequence && (
                        <p className="text-xs text-muted-foreground print:text-neutral-700">
                          <strong className="text-foreground print:text-black">If skipped:</strong>{' '}
                          {t.skip_consequence}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </Card>
    </div>
  );
};
