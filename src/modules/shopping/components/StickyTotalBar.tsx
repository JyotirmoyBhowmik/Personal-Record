import React from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { formatInrAmount, type ListTotalsSummary } from '../engine';
import { Button } from '../../../components/ui/primitives';
import { cn } from '../../../lib/utils';

interface StickyTotalBarProps {
  totals: ListTotalsSummary;
  onCompleteTrip: () => void;
  disabled?: boolean;
}

/**
 * Compact sticky total bar anchored cleanly above the mobile bottom nav
 * (`bottom-14 lg:bottom-4`) so aggregate sticky height remains compact.
 */
export const StickyTotalBar: React.FC<StickyTotalBarProps> = ({
  totals,
  onCompleteTrip,
  disabled,
}) => {
  return (
    <div
      className={cn(
        'no-print sticky bottom-16 lg:bottom-3 z-20 rounded-lg border bg-card/95 backdrop-blur-md px-3.5 py-2.5 shadow-md',
        totals.isOverBudget ? 'border-red-500/60' : 'border-border',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <div>
            <span className="text-muted-foreground">Est. </span>
            <span className="font-mono font-semibold tabular-nums text-foreground">
              {formatInrAmount(totals.estimatedTotal)}
            </span>
          </div>

          <div>
            <span className="text-muted-foreground">In cart </span>
            <span className="font-mono font-semibold tabular-nums text-foreground">
              {formatInrAmount(totals.actualTotal)}
            </span>
          </div>

          {totals.budget !== null && (
            <div className="flex items-center gap-1">
              {totals.isOverBudget ? (
                <>
                  <AlertTriangle className="h-3.5 w-3.5 text-red-600 dark:text-red-400 shrink-0" aria-hidden="true" />
                  <span className="font-medium text-red-600 dark:text-red-400 font-mono tabular-nums">
                    Over budget by {formatInrAmount(totals.overBudgetBy)}
                  </span>
                </>
              ) : (
                <>
                  <span className="text-muted-foreground">Left </span>
                  <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatInrAmount(totals.remainingBudget ?? 0)}
                  </span>
                </>
              )}
            </div>
          )}

          <div className="text-muted-foreground font-mono tabular-nums hidden sm:block">
            {totals.checkedItems}/{totals.totalItems} bought
          </div>
        </div>

        <Button
          size="sm"
          onClick={onCompleteTrip}
          disabled={disabled || totals.totalItems === 0}
          className="h-9"
        >
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Complete Trip</span>
        </Button>
      </div>
    </div>
  );
};
