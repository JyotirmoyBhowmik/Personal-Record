import React from 'react';
import {
  CalendarPlus,
  CheckCircle2,
  FileText,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  generateWarrantyIcs,
  type WarrantyBuckets,
  type WarrantyEntry,
} from '../engine';
import type { PersonalThing } from '../types';

interface WarrantyViewProps {
  buckets: WarrantyBuckets;
  onOpenThing: (thing: PersonalThing) => void;
}

function downloadIcs(things: PersonalThing[], filename: string) {
  const ics = generateWarrantyIcs(things);
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const WarrantyRow: React.FC<{
  entry: WarrantyEntry;
  onOpenThing: (thing: PersonalThing) => void;
}> = ({ entry, onOpenThing }) => {
  const { thing, state, daysRemaining, hasInvoice } = entry;

  return (
    <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <button
          type="button"
          onClick={() => onOpenThing(thing)}
          className="text-sm font-semibold text-slate-900 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-400 text-left"
        >
          {thing.name}
        </button>
        <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
          <span>Expires: {thing.warrantyExpiry}</span>
          <span>·</span>
          {state === 'expiring' && (
            <span className="font-semibold text-amber-600 dark:text-amber-400">
              {daysRemaining === 0 ? 'Expires today' : `${daysRemaining} days remaining`}
            </span>
          )}
          {state === 'expired' && (
            <span className="font-semibold text-rose-600 dark:text-rose-400">
              Expired {Math.abs(daysRemaining ?? 0)} days ago
            </span>
          )}
          {state === 'active' && (
            <span className="font-medium text-emerald-700 dark:text-emerald-400">
              {daysRemaining} days left
            </span>
          )}
          <span>·</span>
          <span
            className={`inline-flex items-center gap-1 ${
              hasInvoice
                ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            {hasInvoice ? 'Invoice attached' : 'No invoice attached'}
          </span>
        </div>
      </div>

      <button
        type="button"
        onClick={() => {
          const slug = thing.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'item';
          downloadIcs([thing], `${slug}-warranty.ics`);
          toast.success(`Exported .ics reminder for "${thing.name}"`);
        }}
        className="min-h-[42px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 shrink-0"
      >
        <CalendarPlus className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
        <span>Add to calendar</span>
      </button>
    </div>
  );
};

export const WarrantyView: React.FC<WarrantyViewProps> = ({ buckets, onOpenThing }) => {
  const allCovered = [...buckets.expiringSoon, ...buckets.active];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Warranty Tracker
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Expiring within 60 days, expired warranties, invoice status, and RFC 5545 .ics calendar reminders.
          </p>
        </div>

        {allCovered.length > 0 && (
          <button
            type="button"
            onClick={() => {
              downloadIcs(
                allCovered.map((e) => e.thing),
                'personal-things-warranties.ics',
              );
              toast.success(`Exported ${allCovered.length} warranty reminders (.ics)`);
            }}
            className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium inline-flex items-center gap-2"
          >
            <CalendarPlus className="w-4 h-4" />
            <span>Export all active (.ics)</span>
          </button>
        )}
      </div>

      {/* Expiring Within 60 Days */}
      <section className="space-y-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400 inline-flex items-center gap-1.5">
          <ShieldAlert className="w-4 h-4" />
          <span>Expiring within 60 days ({buckets.expiringSoon.length})</span>
        </h3>
        {buckets.expiringSoon.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 text-sm text-slate-500 dark:text-slate-400 flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
            <span>No warranties expiring in the next 60 days.</span>
          </div>
        ) : (
          <div className="rounded-2xl border border-amber-300/80 dark:border-amber-900/60 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
            {buckets.expiringSoon.map((entry) => (
              <WarrantyRow key={entry.thing.id} entry={entry} onOpenThing={onOpenThing} />
            ))}
          </div>
        )}
      </section>

      {/* Active Coverage (> 60 days) */}
      <section className="space-y-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4" />
          <span>Active coverage ({buckets.active.length})</span>
        </h3>
        {buckets.active.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Add a warranty expiry date on any item to track it here.
          </p>
        ) : (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
            {buckets.active.map((entry) => (
              <WarrantyRow key={entry.thing.id} entry={entry} onOpenThing={onOpenThing} />
            ))}
          </div>
        )}
      </section>

      {/* Expired Warranties */}
      {buckets.expired.length > 0 && (
        <section className="space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-400 inline-flex items-center gap-1.5">
            <ShieldOff className="w-4 h-4" />
            <span>Expired warranties ({buckets.expired.length})</span>
          </h3>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 opacity-85">
            {buckets.expired.map((entry) => (
              <WarrantyRow key={entry.thing.id} entry={entry} onOpenThing={onOpenThing} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
