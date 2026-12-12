import React, { useCallback, useEffect, useState } from 'react';
import { Activity, ArrowRight, Database, Globe, RefreshCw, Server } from 'lucide-react';
import { apiFetch } from '../../lib/csrf-client';
import { cn } from '../../lib/utils';

interface LatencySample {
  appToDbMs: number;
  appToClientMs: number;
  clientToDbMs: number;
  appRegion: string;
  neonRegion: string | null;
  regionWarning: string | null;
  ok: boolean;
  measuredAt: number;
}

type Tier = 'good' | 'warn' | 'bad';

function classifyLatency(ms: number, warnAt: number, badAt: number, ok: boolean): Tier {
  if (!ok) return 'bad';
  if (ms > badAt) return 'bad';
  if (ms > warnAt) return 'warn';
  return 'good';
}

function worstTier(tiers: Tier[]): Tier {
  if (tiers.includes('bad')) return 'bad';
  if (tiers.includes('warn')) return 'warn';
  return 'good';
}

const TIER_TEXT_CLASSES: Record<Tier, string> = {
  good: 'text-emerald-600 dark:text-emerald-400',
  warn: 'text-amber-600 dark:text-amber-400',
  bad: 'text-rose-600 dark:text-rose-400',
};

const TIER_DOT_CLASSES: Record<Tier, string> = {
  good: 'bg-emerald-500',
  warn: 'bg-amber-500',
  bad: 'bg-rose-500',
};

const TIER_BADGE_CLASSES: Record<Tier, string> = {
  good: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  warn: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  bad: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
};

const TIER_LABEL: Record<Tier, string> = {
  good: 'Healthy',
  warn: 'Elevated',
  bad: 'High',
};

/**
 * Compact top-right latency icon button with a green/yellow/red status dot.
 * Hovering (or focusing) displays the full Client ↔ App ↔ Database path and
 * App→DB, App→Client, and Client→DB latency breakdown. Clicking re-measures.
 */
export const LatencyIndicator: React.FC = () => {
  const [sample, setSample] = useState<LatencySample | null>(null);
  const [probing, setProbing] = useState(false);

  const probeLatency = useCallback(async () => {
    setProbing(true);
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const res = await apiFetch('/api/health', { cache: 'no-store' });
      const totalMs = Math.max(
        1,
        Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0),
      );
      if (!res.ok) {
        setSample((prev) => ({
          appToDbMs: prev?.appToDbMs ?? totalMs,
          appToClientMs: totalMs,
          clientToDbMs: totalMs,
          appRegion: prev?.appRegion ?? 'unknown',
          neonRegion: prev?.neonRegion ?? null,
          regionWarning: prev?.regionWarning ?? 'Health probe failed',
          ok: false,
          measuredAt: Date.now(),
        }));
        return;
      }
      const data = (await res.json()) as {
        dbConnected?: boolean;
        dbLatencyMs?: number;
        appRegion?: string;
        neonRegion?: string | null;
        regionWarning?: string | null;
      };
      const appToDbMs = Math.max(1, Math.round(Number(data.dbLatencyMs ?? 1)));
      const appToClientMs = Math.max(0, totalMs - appToDbMs);
      setSample({
        appToDbMs,
        appToClientMs,
        clientToDbMs: totalMs,
        appRegion: data.appRegion || 'local',
        neonRegion: data.neonRegion ?? null,
        regionWarning: data.regionWarning ?? null,
        ok: data.dbConnected !== false,
        measuredAt: Date.now(),
      });
    } catch {
      setSample((prev) => ({
        appToDbMs: prev?.appToDbMs ?? 0,
        appToClientMs: 0,
        clientToDbMs: 0,
        appRegion: prev?.appRegion ?? 'offline',
        neonRegion: prev?.neonRegion ?? null,
        regionWarning: 'Network unreachable',
        ok: false,
        measuredAt: Date.now(),
      }));
    } finally {
      setProbing(false);
    }
  }, []);

  useEffect(() => {
    void probeLatency();
    const timer = setInterval(() => {
      void probeLatency();
    }, 60_000);
    return () => clearInterval(timer);
  }, [probeLatency]);

  // Industry-standard latency thresholds:
  // App→DB: <=50ms green, <=150ms yellow, >150ms red
  // App→Client (network): <=100ms green, <=300ms yellow, >300ms red
  // Client→DB (end-to-end): <=150ms green, <=400ms yellow, >400ms red
  const dbTier: Tier = sample ? classifyLatency(sample.appToDbMs, 50, 150, sample.ok) : 'good';
  const netTier: Tier = sample ? classifyLatency(sample.appToClientMs, 100, 300, sample.ok) : 'good';
  const e2eTier: Tier = sample ? classifyLatency(sample.clientToDbMs, 150, 400, sample.ok) : 'good';
  const overallTier: Tier = sample ? worstTier([dbTier, netTier, e2eTier]) : 'good';

  return (
    <div className="relative group" data-testid="latency-hud">
      <button
        type="button"
        onClick={() => void probeLatency()}
        disabled={probing}
        aria-label={
          sample
            ? `Connection latency: App to DB ${sample.appToDbMs}ms, App to Client ${sample.appToClientMs}ms, Client to DB ${sample.clientToDbMs}ms. Click to re-measure.`
            : 'Measuring connection latency. Click to re-measure.'
        }
        className={cn(
          'relative inline-flex h-10 w-10 sm:h-9 sm:w-9 items-center justify-center rounded-md border bg-background transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          sample?.regionWarning
            ? 'border-amber-500/50 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10'
            : 'border-border text-muted-foreground hover:bg-muted/60 hover:text-foreground',
          probing && 'opacity-70',
        )}
      >
        <Activity
          className={cn(
            'h-4 w-4 transition-colors',
            sample && TIER_TEXT_CLASSES[overallTier],
            probing && 'animate-pulse',
          )}
          aria-hidden="true"
        />
        <span
          className={cn(
            'absolute top-1.5 right-1.5 h-2 w-2 rounded-full ring-2 ring-background',
            sample ? TIER_DOT_CLASSES[overallTier] : 'bg-muted-foreground/50 animate-pulse',
          )}
          aria-hidden="true"
        />
      </button>

      {/* Hover / Focus Full-Path Latency Popover */}
      <div
        role="tooltip"
        className="pointer-events-none opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-all duration-150 absolute right-0 top-full mt-2 z-50 w-76 rounded-lg border border-border bg-card p-3 shadow-xl text-left"
      >
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-border">
          <div className="flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span className="text-xs font-semibold text-foreground">Connection Latency</span>
          </div>
          {sample ? (
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium',
                TIER_BADGE_CLASSES[overallTier],
              )}
            >
              <span className={cn('h-1.5 w-1.5 rounded-full', TIER_DOT_CLASSES[overallTier])} />
              {TIER_LABEL[overallTier]}
            </span>
          ) : (
            <span className="text-[10px] text-muted-foreground font-mono">Measuring…</span>
          )}
        </div>

        {/* Full Request Path */}
        <div className="mt-2.5 rounded-md border border-border/70 bg-muted/40 px-2.5 py-2">
          <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1.5">
            Full Request Path
          </div>
          <div className="flex items-center justify-between gap-1 text-[11px] font-mono">
            <span className="inline-flex items-center gap-1 text-foreground">
              <Globe className="h-3 w-3 text-muted-foreground shrink-0" aria-hidden="true" />
              <span>Client</span>
            </span>
            <ArrowRight className="h-3 w-3 text-muted-foreground shrink-0" aria-hidden="true" />
            <span className="inline-flex items-center gap-1 text-foreground truncate">
              <Server className="h-3 w-3 text-muted-foreground shrink-0" aria-hidden="true" />
              <span className="truncate">{sample?.appRegion || 'app'}</span>
            </span>
            <ArrowRight className="h-3 w-3 text-muted-foreground shrink-0" aria-hidden="true" />
            <span className="inline-flex items-center gap-1 text-foreground truncate">
              <Database className="h-3 w-3 text-muted-foreground shrink-0" aria-hidden="true" />
              <span className="truncate">{sample?.neonRegion || 'PostgreSQL'}</span>
            </span>
          </div>
        </div>

        {/* Three Latency Breakdowns */}
        <div className="mt-2.5 space-y-1.5 text-xs font-mono tabular-nums">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground flex items-center gap-1.5">
              <span className={cn('h-2 w-2 rounded-full shrink-0', TIER_DOT_CLASSES[dbTier])} />
              <span>A→DB</span>
              <span className="font-sans text-[10px] text-muted-foreground/80">(App → DB)</span>
            </span>
            <span className={cn('font-semibold', TIER_TEXT_CLASSES[dbTier])}>
              {sample ? `${sample.appToDbMs}ms` : '…'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground flex items-center gap-1.5">
              <span className={cn('h-2 w-2 rounded-full shrink-0', TIER_DOT_CLASSES[netTier])} />
              <span>A→C</span>
              <span className="font-sans text-[10px] text-muted-foreground/80">(App → Client)</span>
            </span>
            <span className={cn('font-semibold', TIER_TEXT_CLASSES[netTier])}>
              {sample ? `${sample.appToClientMs}ms` : '…'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground flex items-center gap-1.5">
              <span className={cn('h-2 w-2 rounded-full shrink-0', TIER_DOT_CLASSES[e2eTier])} />
              <span>C→DB</span>
              <span className="font-sans text-[10px] text-muted-foreground/80">(Client → DB)</span>
            </span>
            <span className={cn('font-semibold', TIER_TEXT_CLASSES[e2eTier])}>
              {sample ? `${sample.clientToDbMs}ms` : '…'}
            </span>
          </div>
        </div>

        {sample?.regionWarning && (
          <div className="mt-2 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-700 dark:text-amber-300">
            {sample.regionWarning}
          </div>
        )}

        <div className="mt-2.5 pt-2 border-t border-border flex items-center justify-between text-[10px] text-muted-foreground">
          <span>Green/Yellow/Red: industry thresholds</span>
          <span className="inline-flex items-center gap-1 font-medium text-foreground">
            <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
            Click to retest
          </span>
        </div>
      </div>
    </div>
  );
};
