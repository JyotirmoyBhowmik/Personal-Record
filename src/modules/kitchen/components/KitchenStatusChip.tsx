import React from 'react';
import { cn } from '../../../lib/utils';
import type { KitchenStatus } from '../types';

const STATUS_STYLES: Record<KitchenStatus, string> = {
  Out: 'bg-red-600/12 text-red-700 dark:bg-red-500/20 dark:text-red-300 border-red-500/30',
  Expired: 'bg-rose-600/15 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300 border-rose-500/35',
  Expiring: 'bg-amber-500/15 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300 border-amber-500/35',
  Low: 'bg-orange-500/15 text-orange-800 dark:bg-orange-500/20 dark:text-orange-300 border-orange-500/35',
  OK: 'bg-emerald-600/12 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300 border-emerald-500/30',
};

export const KitchenStatusChip: React.FC<{
  status: KitchenStatus;
  label?: string;
  className?: string;
}> = ({ status, label, className }) => (
  <span
    className={cn(
      'inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold leading-tight whitespace-nowrap shrink-0',
      STATUS_STYLES[status],
      className,
    )}
  >
    {label ?? status}
  </span>
);
