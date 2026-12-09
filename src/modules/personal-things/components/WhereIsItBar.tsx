import React, { useMemo, useState } from 'react';
import { ArrowRight, MapPin, Search, UserCheck, X } from 'lucide-react';
import { searchWhereIsIt } from '../engine';
import type { LendRecord, PersonalThing } from '../types';

interface WhereIsItBarProps {
  things: PersonalThing[];
  lends: LendRecord[];
  onSelectThing: (thing: PersonalThing) => void;
}

export const WhereIsItBar: React.FC<WhereIsItBarProps> = ({
  things,
  lends,
  onSelectThing,
}) => {
  const [query, setQuery] = useState('');

  const results = useMemo(
    () => searchWhereIsIt(things, lends, query, 8),
    [things, lends, query],
  );

  const hasQuery = query.trim().length > 0;

  return (
    <section
      aria-label="Where is it quick search"
      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="shrink-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
            Where is it?
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Instant location lookup across your belongings
          </p>
        </div>

        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type an item (e.g. passport, USB-C hub, spare key, multimeter)..."
            aria-label="Where is it search"
            className="w-full min-h-[44px] pl-10 pr-10 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          {hasQuery && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear Where is it search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {hasQuery && (
        <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800">
          {results.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 py-2">
              No belongings matched &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {results.map(({ thing, location, activeLend }) => (
                <li key={thing.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectThing(thing);
                      setQuery('');
                    }}
                    className="w-full min-h-[56px] py-2.5 px-2 -mx-2 rounded-xl flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      {/* Location shown FIRST and prominently */}
                      <div className="flex items-center gap-1.5 text-base font-semibold text-indigo-700 dark:text-indigo-300">
                        <MapPin className="w-4 h-4 shrink-0" />
                        <span className="truncate">{location}</span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-slate-700 dark:text-slate-200">
                        <span className="font-medium truncate">{thing.name}</span>
                        <span className="text-slate-400">·</span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {[thing.brand, thing.category, thing.status].filter(Boolean).join(' · ')}
                        </span>
                      </div>
                      {activeLend && (
                        <div className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                          <UserCheck className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {activeLend.direction === 'lent-out'
                              ? `Currently lent to ${activeLend.person}`
                              : `Borrowed from ${activeLend.person}`}
                            {activeLend.expectedReturn
                              ? ` · due ${activeLend.expectedReturn}`
                              : ''}
                          </span>
                        </div>
                      )}
                    </div>
                    <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
};
