import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Plus,
  UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  getActiveLends,
  getLendOverdueDays,
  isLendOverdue,
  toDateString,
} from '../engine';
import type {
  LendDirection,
  LendRecord,
  LendRecordDraft,
  PersonalThing,
} from '../types';

interface LendBorrowViewProps {
  things: PersonalThing[];
  lends: LendRecord[];
  onCreateLend: (draft: LendRecordDraft) => Promise<unknown>;
  onMarkReturned: (lendId: string, person: string) => Promise<void>;
  onArchiveLend: (lendId: string) => Promise<void>;
  onOpenThing: (thing: PersonalThing) => void;
}

export const LendBorrowView: React.FC<LendBorrowViewProps> = ({
  things,
  lends,
  onCreateLend,
  onMarkReturned,
  onArchiveLend,
  onOpenThing,
}) => {
  const [showForm, setShowForm] = useState(false);
  const [thingId, setThingId] = useState('');
  const [direction, setDirection] = useState<LendDirection>('lent-out');
  const [person, setPerson] = useState('');
  const [date, setDate] = useState(toDateString());
  const [expectedReturn, setExpectedReturn] = useState('');
  const [notes, setNotes] = useState('');

  const thingMap = useMemo(() => {
    const map = new Map<string, PersonalThing>();
    for (const t of things) map.set(t.id, t);
    return map;
  }, [things]);

  const activeThings = useMemo(
    () => things.filter((t) => !t.archived).sort((a, b) => a.name.localeCompare(b.name)),
    [things],
  );

  const activeLends = useMemo(() => getActiveLends(lends), [lends]);
  const returnedLends = useMemo(
    () =>
      lends
        .filter((l) => !l.archived && Boolean(l.returnedOn))
        .sort((a, b) => (b.returnedOn ?? '').localeCompare(a.returnedOn ?? '')),
    [lends],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!thingId || !person.trim()) return;
    try {
      await onCreateLend({
        thingId,
        direction,
        person: person.trim(),
        date,
        expectedReturn: expectedReturn || undefined,
        notes: notes.trim() || undefined,
      });
      setShowForm(false);
      setThingId('');
      setPerson('');
      setExpectedReturn('');
      setNotes('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not log lend record.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Lend &amp; Borrow Tracker
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track who has your belongings and anything you borrowed — overdue items surface on Home.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium inline-flex items-center gap-2"
        >
          <Plus className="w-4 h-4" />
          <span>Log lend / borrow</span>
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3.5"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Item *
              </label>
              <select
                required
                value={thingId}
                onChange={(e) => setThingId(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="">Select an item...</option>
                {activeThings.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.currentLocation})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Direction *
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDirection('lent-out')}
                  className={`min-h-[44px] rounded-xl border text-sm font-medium ${
                    direction === 'lent-out'
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Lent out
                </button>
                <button
                  type="button"
                  onClick={() => setDirection('borrowed')}
                  className={`min-h-[44px] rounded-xl border text-sm font-medium ${
                    direction === 'borrowed'
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Borrowed
                </button>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Person *
              </label>
              <input
                type="text"
                required
                value={person}
                onChange={(e) => setPerson(e.target.value)}
                placeholder="e.g. Rohan, Priya"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Date *
                </label>
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Expected return
                </label>
                <input
                  type="date"
                  value={expectedReturn}
                  onChange={(e) => setExpectedReturn(e.target.value)}
                  className="w-full min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
            </div>
          </div>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notes (e.g. includes charging case)"
            className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={activeThings.length === 0}
              className="min-h-[44px] px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-medium"
            >
              Save record
            </button>
          </div>
        </form>
      )}

      {/* Active Lends */}
      <section className="space-y-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Currently Out / Borrowed ({activeLends.length})
        </h3>
        {activeLends.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center">
            <UserCheck className="w-7 h-7 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              All clear — nothing is currently lent out or borrowed.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {activeLends.map((rec) => {
              const thing = thingMap.get(rec.thingId);
              const overdue = isLendOverdue(rec);
              const overdueDays = getLendOverdueDays(rec);
              return (
                <div
                  key={rec.id}
                  className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    overdue
                      ? 'border-rose-300 dark:border-rose-900/70 bg-rose-50/60 dark:bg-rose-950/20'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {thing ? (
                        <button
                          type="button"
                          onClick={() => onOpenThing(thing)}
                          className="text-sm font-semibold text-slate-900 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-400 text-left"
                        >
                          {thing.name}
                        </button>
                      ) : (
                        <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                          Removed item
                        </span>
                      )}
                      <span className="text-slate-400">·</span>
                      <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                        {rec.direction === 'lent-out' ? `Lent to ${rec.person}` : `Borrowed from ${rec.person}`}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                      <span>Date: {rec.date}</span>
                      {rec.expectedReturn && (
                        <>
                          <span>·</span>
                          <span>Expected: {rec.expectedReturn}</span>
                        </>
                      )}
                      {overdue && (
                        <span className="inline-flex items-center gap-1 font-semibold text-rose-600 dark:text-rose-400">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          {overdueDays} {overdueDays === 1 ? 'day' : 'days'} overdue
                        </span>
                      )}
                    </div>
                    {rec.notes && (
                      <p className="text-xs text-slate-600 dark:text-slate-300">{rec.notes}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onMarkReturned(rec.id, rec.person)}
                      className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Mark returned</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Returned History */}
      {returnedLends.length > 0 && (
        <section className="space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Returned History ({returnedLends.length})
          </h3>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
            {returnedLends.map((rec) => {
              const thing = thingMap.get(rec.thingId);
              return (
                <div key={rec.id} className="p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-800 dark:text-slate-200 truncate">
                      {thing?.name ?? 'Item'} ·{' '}
                      <span className="text-slate-500 dark:text-slate-400">
                        {rec.direction === 'lent-out' ? `Lent to ${rec.person}` : `Borrowed from ${rec.person}`}
                      </span>
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {rec.date} → Returned {rec.returnedOn}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onArchiveLend(rec.id)}
                    aria-label="Archive lend record"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600"
                  >
                    <Archive className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
