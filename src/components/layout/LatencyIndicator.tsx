import React, { useCallback, useEffect, useState } from 'react';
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

const TIER_TEXT_CLASSES: Record<Tier, string> = {
  good: 'text-emerald-700 dark:text-emerald-400',
  warn: 'text-amber-700 dark:text-amber-400',
  bad: 'text-rose-700 dark:text-rose-400',
};

const TIER_DOT_CLASSES: Record<Tier, string> = {
  good: 'bg-emerald-500',
  warn: 'bg-amber-500',
  bad: 'bg-rose-500',
};

/**
 * Compact top-right latency HUD displaying App→DB, App→Client network overhead,
 * and Client→DB end-to-end RTT, colored green/yellow/red against industry thresholds.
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

  if (!sample) {
    return (
      <span
        data-testid="latency-hud"
        className="hidden sm:inline-flex items-center rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums"
      >
        DB …
      </span>
    );
  }

  // Industry-standard latency thresholds:
  // App→DB: <=50ms green, <=150ms yellow, >150ms red
  // App→Client (network): <=100ms green, <=300ms yellow, >300ms red
  // Client→DB (end-to-end): <=150ms green, <=400ms yellow, >400ms red
  const dbTier = classifyLatency(sample.appToDbMs, 50, 150, sample.ok);
  const netTier = classifyLatency(sample.appToClientMs, 100, 300, sample.ok);
  const e2eTier = classifyLatency(sample.clientToDbMs, 150, 400, sample.ok);

  const tooltip = [
    `App → DB: ${sample.appToDbMs}ms (green ≤50ms, yellow ≤150ms, red >150ms)`,
    `App → Client: ${sample.appToClientMs}ms (green ≤100ms, yellow ≤300ms, red >300ms)`,
    `Client → DB: ${sample.clientToDbMs}ms (green ≤150ms, yellow ≤400ms, red >400ms)`,
    `Regions: App=${sample.appRegion}${sample.neonRegion ? ` · Neon=${sample.neonRegion}` : ''}`,
    sample.regionWarning ? `Warning: ${sample.regionWarning}` : null,
    'Click to re-measure latency',
  ]
    .filter(Boolean)
    .join('\n');

  return (
    <button
      type="button"
      data-testid="latency-hud"
      onClick={() => void probeLatency()}
      disabled={probing}
      title={tooltip}
      aria-label={`Latency: App to DB ${sample.appToDbMs}ms, App to Client ${sample.appToClientMs}ms, Client to DB ${sample.clientToDbMs}ms. Click to retest.`}
      className={cn(
        'hidden sm:inline-flex items-center gap-1.5 rounded border px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums transition-colors cursor-pointer shrink-0',
        sample.regionWarning
          ? 'border-amber-500/50 bg-amber-500/10 hover:bg-amber-500/15'
          : 'border-border bg-background/90 hover:bg-muted/60',
        probing && 'opacity-70',
      )}
    >
      <span className={cn('inline-flex items-center gap-1', TIER_TEXT_CLASSES[dbTier])}>
        <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', TIER_DOT_CLASSES[dbTier])} aria-hidden="true" />
        <span>A→DB {sample.appToDbMs}ms</span>
      </span>
      <span className="text-border hidden lg:inline" aria-hidden="true">
        ·
      </span>
      <span className={cn('hidden lg:inline-flex items-center gap-1', TIER_TEXT_CLASSES[netTier])}>
        <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', TIER_DOT_CLASSES[netTier])} aria-hidden="true" />
        <span>A→C {sample.appToClientMs}ms</span>
      </span>
      <span className="text-border hidden xl:inline" aria-hidden="true">
        ·
      </span>
      <span className={cn('hidden xl:inline-flex items-center gap-1', TIER_TEXT_CLASSES[e2eTier])}>
        <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', TIER_DOT_CLASSES[e2eTier])} aria-hidden="true" />
        <span>C→DB {sample.clientToDbMs}ms</span>
      </span>
    </button>
  );
};
