import React, { useMemo, useState } from 'react';
import {
  Archive,
  Backpack,
  FileText,
  Grid,
  List,
  Lock,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import {
  computeWarrantyStatus,
  filterPersonalThings,
  formatInr,
} from '../engine';
import {
  PERSONAL_THING_STATUSES,
  type PersonalThing,
  type PersonalThingAttachment,
  type PersonalThingStatus,
} from '../types';
import { AttachmentThumb } from './AttachmentThumb';

interface ThingsCatalogViewProps {
  things: PersonalThing[];
  attachmentMap: Map<string, PersonalThingAttachment>;
  categories: string[];
  knownLocations: string[];
  onSelectThing: (thing: PersonalThing) => void;
  onQuickAdd: () => void;
  onRestoreThing: (thing: PersonalThing) => void;
}

function statusTextTone(status: PersonalThingStatus): string {
  switch (status) {
    case 'In use':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'Lent out':
    case 'Borrowed':
      return 'text-amber-700 dark:text-amber-400';
    case 'Lost':
      return 'text-rose-700 dark:text-rose-400';
    case 'Stored':
      return 'text-slate-600 dark:text-slate-400';
    default:
      return 'text-slate-500 dark:text-slate-400';
  }
}

export const ThingsCatalogView: React.FC<ThingsCatalogViewProps> = ({
  things,
  attachmentMap,
  categories,
  knownLocations,
  onSelectThing,
  onQuickAdd,
  onRestoreThing,
}) => {
  const [viewMode, setViewMode] = useState<'gallery' | 'list'>('gallery');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('ALL');
  const [status, setStatus] = useState<PersonalThingStatus | 'ALL'>('ALL');
  const [location, setLocation] = useState('ALL');
  const [carryOnly, setCarryOnly] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const filtered = useMemo(
    () =>
      filterPersonalThings(things, {
        query,
        category,
        status,
        location,
        carryOnly,
        includeArchived: showArchived,
      }),
    [things, query, category, status, location, carryOnly, showArchived],
  );

  const hasFilters =
    query.trim() !== '' ||
    category !== 'ALL' ||
    status !== 'ALL' ||
    location !== 'ALL' ||
    carryOnly ||
    showArchived;

  const resetFilters = () => {
    setQuery('');
    setCategory('ALL');
    setStatus('ALL');
    setLocation('ALL');
    setCarryOnly(false);
    setShowArchived(false);
  };

  return (
    <div className="space-y-4">
      {/* Filter Toolbar */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by name, brand, model, tag, or note..."
              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCarryOnly((v) => !v)}
              className={`min-h-[44px] px-3.5 rounded-xl border text-sm font-medium inline-flex items-center gap-2 transition-colors ${
                carryOnly
                  ? 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Backpack className="w-4 h-4" />
              <span>Everyday carry</span>
            </button>

            <div
              role="group"
              aria-label="View layout"
              className="inline-flex rounded-xl border border-slate-300 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950"
            >
              <button
                type="button"
                onClick={() => setViewMode('gallery')}
                aria-label="Gallery view"
                aria-pressed={viewMode === 'gallery'}
                className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg transition-colors ${
                  viewMode === 'gallery'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Grid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-label="List view"
                aria-pressed={viewMode === 'list'}
                className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg transition-colors ${
                  viewMode === 'list'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <List className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
          <select
            aria-label="Filter by category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-800 dark:text-slate-200"
          >
            <option value="ALL">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => setStatus(e.target.value as PersonalThingStatus | 'ALL')}
            className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-800 dark:text-slate-200"
          >
            <option value="ALL">All statuses</option>
            {PERSONAL_THING_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by location"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-800 dark:text-slate-200"
          >
            <option value="ALL">All locations</option>
            {knownLocations.map((loc) => (
              <option key={loc} value={loc}>
                {loc}
              </option>
            ))}
          </select>

          <label className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="w-4 h-4 rounded accent-indigo-600"
            />
            <span>Show archived</span>
          </label>
        </div>

        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>
            Showing <strong className="text-slate-800 dark:text-slate-200">{filtered.length}</strong>{' '}
            {filtered.length === 1 ? 'item' : 'items'}
          </span>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
            >
              Reset filters
            </button>
          )}
        </div>
      </div>

      {/* Empty State */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
            <Backpack className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              {things.length === 0
                ? 'Track your personal belongings'
                : 'No items match these filters'}
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {things.length === 0
                ? 'Log your gadgets, documents, bags, tools, valuables, warranties, and where each item lives so you can find anything in seconds.'
                : 'Try adjusting your search, location, or category filter.'}
            </p>
          </div>
          <div className="pt-1 flex items-center justify-center gap-2">
            {hasFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Clear filters
              </button>
            ) : (
              <button
                type="button"
                onClick={onQuickAdd}
                className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium inline-flex items-center gap-2"
              >
                <Plus className="w-4 h-4" />
                <span>Add your first item</span>
              </button>
            )}
          </div>
        </div>
      ) : viewMode === 'gallery' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((thing) => {
            const cover = thing.photoIds[0] ? attachmentMap.get(thing.photoIds[0]) : undefined;
            const warranty = computeWarrantyStatus(thing.warrantyExpiry);
            return (
              <div
                key={thing.id}
                className={`group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col transition-colors hover:border-indigo-300 dark:hover:border-indigo-700 ${
                  thing.archived ? 'opacity-65' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectThing(thing)}
                  className="text-left flex-1 flex flex-col"
                >
                  <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-slate-100 dark:border-slate-800">
                    <AttachmentThumb
                      attachment={cover}
                      alt={thing.name}
                      fallbackLabel={thing.category}
                    />
                    {thing.carryItem && (
                      <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-slate-900/80 text-white text-[11px] font-medium tracking-wide">
                        EDC
                      </span>
                    )}
                    {thing.photoIds.length > 1 && (
                      <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-slate-900/75 text-white text-[11px] font-medium">
                        +{thing.photoIds.length - 1}
                      </span>
                    )}
                  </div>

                  <div className="p-4 flex-1 flex flex-col gap-2">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-white leading-snug line-clamp-1">
                        {thing.name}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {[thing.brand, thing.model, thing.category].filter(Boolean).join(' · ')}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 text-sm font-medium text-indigo-700 dark:text-indigo-300">
                      <MapPin className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{thing.currentLocation}</span>
                    </div>

                    <div className="mt-auto pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 text-xs">
                      <span className={`font-medium ${statusTextTone(thing.status)}`}>
                        {thing.status}
                        {thing.archived ? ' (Archived)' : ''}
                      </span>

                      <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                        {thing.serialSensitive && (
                          <span title="Encrypted serial number" className="inline-flex items-center">
                            <Lock className="w-3.5 h-3.5 text-indigo-500" />
                          </span>
                        )}
                        {thing.invoiceAttachmentId && (
                          <span title="Invoice attached" className="inline-flex items-center">
                            <FileText className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          </span>
                        )}
                        {warranty.state === 'expiring' && (
                          <span
                            title={`Warranty expires in ${warranty.daysRemaining}d`}
                            className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400 font-medium"
                          >
                            <ShieldAlert className="w-3.5 h-3.5" />
                            <span>{warranty.daysRemaining}d</span>
                          </span>
                        )}
                        {typeof thing.purchasePrice === 'number' && thing.purchasePrice > 0 && (
                          <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                            {formatInr(thing.purchasePrice)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </button>

                {thing.archived && (
                  <div className="px-4 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between">
                    <span className="text-xs text-slate-500 inline-flex items-center gap-1">
                      <Archive className="w-3.5 h-3.5" /> Archived
                    </span>
                    <button
                      type="button"
                      onClick={() => onRestoreThing(thing)}
                      className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Restore
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {filtered.map((thing) => {
            const cover = thing.photoIds[0] ? attachmentMap.get(thing.photoIds[0]) : undefined;
            const warranty = computeWarrantyStatus(thing.warrantyExpiry);
            return (
              <div
                key={thing.id}
                className={`flex items-center gap-3 p-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${
                  thing.archived ? 'opacity-65' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectThing(thing)}
                  className="flex items-center gap-3.5 flex-1 min-w-0 text-left"
                >
                  <div className="w-14 h-14 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0">
                    <AttachmentThumb attachment={cover} alt={thing.name} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {thing.name}
                      </p>
                      {thing.carryItem && (
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400 shrink-0">
                          EDC
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1 font-medium text-indigo-700 dark:text-indigo-300">
                        <MapPin className="w-3 h-3" />
                        {thing.currentLocation}
                      </span>
                      <span>·</span>
                      <span>{thing.category}</span>
                      <span>·</span>
                      <span className={`font-medium ${statusTextTone(thing.status)}`}>
                        {thing.status}
                      </span>
                      {warranty.state === 'expiring' && (
                        <>
                          <span>·</span>
                          <span className="text-amber-600 dark:text-amber-400 font-medium">
                            Warranty {warranty.daysRemaining}d
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="text-right shrink-0 hidden sm:block">
                    {typeof thing.purchasePrice === 'number' && thing.purchasePrice > 0 && (
                      <p className="text-sm font-mono font-medium text-slate-800 dark:text-slate-200">
                        {formatInr(thing.purchasePrice)}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-400">
                      {thing.invoiceAttachmentId ? 'Invoice attached' : 'No invoice'}
                    </p>
                  </div>
                </button>
                {thing.archived && (
                  <button
                    type="button"
                    onClick={() => onRestoreThing(thing)}
                    className="min-h-[40px] px-3 rounded-lg text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 shrink-0"
                  >
                    Restore
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
