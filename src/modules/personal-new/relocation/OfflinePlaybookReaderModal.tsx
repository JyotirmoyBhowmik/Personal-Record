import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, Search, ShieldCheck, WifiOff, X } from 'lucide-react';
import { Button, Card, Input, Select } from '../../../components/ui/primitives';
import {
  RELOCATION_PHASES,
  type RelocationTemplateRecord,
} from '../../../lib/relocation-engine';
import {
  RELOCATION_GLOSSARY_TERMS,
  type RelocationGlossaryTerm,
} from '../../../lib/relocation-glossary';

/**
 * Storage key for NON-SENSITIVE generic India relocation playbook templates & glossary ONLY.
 * Strictly excludes all personal plans, cities, dates, tasks, costs, notes, or Level-2 records.
 */
export const OFFLINE_PLAYBOOK_STORAGE_KEY = 'pr_relocation_playbook_reference_v1';

export interface GenericOfflineTemplateEntry {
  key: string;
  phase: number;
  title: string;
  why: string;
  how_steps: string[];
  docs_needed: string[];
  mistakes: string[];
  skip_consequence: string;
  ask_hr_script: string;
  official_link: string | null;
  link_verified: boolean;
  est_time: string;
  est_cost_range: string;
  risk_level: string;
  source: string;
  version: number;
  last_verified: string;
}

export interface GenericOfflinePlaybookCache {
  schemaVersion: 1;
  cachedAt: string;
  templates: GenericOfflineTemplateEntry[];
  glossary: readonly RelocationGlossaryTerm[];
}

export function saveGenericPlaybookOfflineCache(
  templates: readonly RelocationTemplateRecord[],
): boolean {
  if (typeof window === 'undefined' || !templates.length) return false;
  try {
    // Allowlist strictly generic non-sensitive reference fields only
    const sanitized: GenericOfflineTemplateEntry[] = templates.map((t) => ({
      key: String(t.key),
      phase: Number(t.phase),
      title: String(t.title),
      why: String(t.why),
      how_steps: Array.isArray(t.how_steps) ? t.how_steps.map(String) : [],
      docs_needed: Array.isArray(t.docs_needed) ? t.docs_needed.map(String) : [],
      mistakes: Array.isArray(t.mistakes) ? t.mistakes.map(String) : [],
      skip_consequence: String(t.skip_consequence),
      ask_hr_script: String(t.ask_hr_script),
      official_link: t.link_verified && t.official_link ? String(t.official_link) : null,
      link_verified: Boolean(t.link_verified),
      est_time: String(t.est_time),
      est_cost_range: String(t.est_cost_range),
      risk_level: String(t.risk_level),
      source: String(t.source),
      version: Number(t.version || 1),
      last_verified: String(t.last_verified || ''),
    }));
    const payload: GenericOfflinePlaybookCache = {
      schemaVersion: 1,
      cachedAt: new Date().toISOString(),
      templates: sanitized,
      glossary: RELOCATION_GLOSSARY_TERMS,
    };
    window.localStorage.setItem(OFFLINE_PLAYBOOK_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function loadGenericPlaybookOfflineCache(): GenericOfflinePlaybookCache | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(OFFLINE_PLAYBOOK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GenericOfflinePlaybookCache>;
    if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.templates)) return null;
    return {
      schemaVersion: 1,
      cachedAt: String(parsed.cachedAt ?? ''),
      templates: parsed.templates,
      glossary: Array.isArray(parsed.glossary) && parsed.glossary.length > 0
        ? parsed.glossary
        : RELOCATION_GLOSSARY_TERMS,
    };
  } catch {
    return null;
  }
}

interface OfflinePlaybookReaderModalProps {
  open: boolean;
  isOffline: boolean;
  onClose: () => void;
}

export const OfflinePlaybookReaderModal: React.FC<OfflinePlaybookReaderModalProps> = ({
  open,
  isOffline,
  onClose,
}) => {
  const [cache, setCache] = useState<GenericOfflinePlaybookCache | null>(null);
  const [section, setSection] = useState<'playbook' | 'glossary'>('playbook');
  const [phaseFilter, setPhaseFilter] = useState('all');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    setCache(loadGenericPlaybookOfflineCache());
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  const filteredTemplates = useMemo(() => {
    if (!cache) return [];
    const q = query.trim().toLowerCase();
    return cache.templates.filter((t) => {
      if (phaseFilter !== 'all' && String(t.phase) !== phaseFilter) return false;
      if (!q) return true;
      return `${t.title} ${t.why} ${t.skip_consequence} ${t.how_steps.join(' ')}`
        .toLowerCase()
        .includes(q);
    });
  }, [cache, phaseFilter, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Offline Relocation Reference Reader"
      onClick={onClose}
    >
      <Card
        className="w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden bg-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {isOffline ? (
                <WifiOff className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
              ) : (
                <BookOpen className="h-4 w-4 text-primary shrink-0" />
              )}
              <h2 className="text-base font-semibold text-foreground">
                Offline Reference Playbook ({cache?.templates.length ?? 0} generic tasks)
              </h2>
            </div>
            <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>
                Only generic India checklists &amp; glossary are stored in this browser. Your personal plan, dates, and costs are never cached locally.
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
            aria-label="Close offline reader"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-border px-5 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant={section === 'playbook' ? 'default' : 'outline'}
              onClick={() => setSection('playbook')}
            >
              Generic Playbook ({cache?.templates.length ?? 0})
            </Button>
            <Button
              size="sm"
              variant={section === 'glossary' ? 'default' : 'outline'}
              onClick={() => setSection('glossary')}
            >
              Glossary ({cache?.glossary.length ?? RELOCATION_GLOSSARY_TERMS.length})
            </Button>
          </div>
          {cache?.cachedAt && (
            <span className="text-xs text-muted-foreground font-mono tabular-nums">
              Cached {cache.cachedAt.slice(0, 10)}
            </span>
          )}
        </div>

        {section === 'playbook' ? (
          <>
            <div className="px-5 py-3 border-b border-border grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="sm:col-span-2 relative">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search generic guidance steps..."
                  className="pl-8"
                  aria-label="Search offline playbook"
                />
              </div>
              <Select
                value={phaseFilter}
                onChange={(e) => setPhaseFilter(e.target.value)}
                aria-label="Filter offline playbook by phase"
              >
                <option value="all">All Phases (0–8)</option>
                {RELOCATION_PHASES.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.id}. {p.shortTitle}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-border px-5">
              {!cache || filteredTemplates.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  {!cache
                    ? 'Open Relocation once while online to cache the generic reference playbook.'
                    : 'No generic tasks match your filter.'}
                </p>
              ) : (
                filteredTemplates.map((t) => (
                  <div key={t.key} className="py-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-foreground">
                        P{t.phase} · {t.title}
                      </h3>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {t.est_time} · {t.est_cost_range}
                      </span>
                    </div>
                    <p className="text-sm text-muted-foreground leading-relaxed">{t.why}</p>
                    {t.how_steps.length > 0 && (
                      <ol className="list-decimal pl-5 space-y-1 text-xs text-foreground">
                        {t.how_steps.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ol>
                    )}
                    {t.skip_consequence && (
                      <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-500/10 rounded px-2.5 py-1.5">
                        <strong>If skipped:</strong> {t.skip_consequence}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 overflow-y-auto divide-y divide-border px-5">
            {(cache?.glossary ?? RELOCATION_GLOSSARY_TERMS).map((item) => (
              <div key={item.id} className="py-4 space-y-1">
                <div className="text-sm font-semibold text-foreground">
                  {item.term} — <span className="font-normal text-muted-foreground">{item.fullName}</span>
                </div>
                <p className="text-sm text-foreground leading-relaxed">{item.plainMeaning}</p>
                <p className="text-xs text-muted-foreground">
                  <strong className="text-foreground">Why it matters:</strong> {item.whyItMatters}
                </p>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
};
