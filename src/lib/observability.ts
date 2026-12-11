export interface DbTimingSample {
  operation: string;
  durationMs: number;
  ok: boolean;
  timestamp: string;
}

export interface DbObservabilitySnapshot {
  sampleCount: number;
  errorCount: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  avgMs: number;
  slowThresholdMs: number;
  slowQueryCount: number;
  recentSlowQueries: DbTimingSample[];
}

const MAX_TIMING_SAMPLES = 500;
const MAX_SLOW_QUERIES = 25;
const SLOW_QUERY_THRESHOLD_MS = 250;

const timingSamples: DbTimingSample[] = [];
const slowQueries: DbTimingSample[] = [];

/**
 * Extracts a safe SQL operation label (verb + primary table) without any values or literals.
 */
export function extractSafeSqlOperation(sqlText: string): string {
  const cleaned = sqlText.replace(/\s+/g, ' ').trim();
  const verbMatch = cleaned.match(/^(select|insert|update|delete|with|create|alter)\b/i);
  const verb = verbMatch ? verbMatch[1].toUpperCase() : 'QUERY';
  const tableMatch =
    cleaned.match(/\b(?:from|into|update|table(?:\s+if\s+(?:not\s+)?exists)?)\s+([a-z_][a-z0-9_]*)/i);
  const table = tableMatch ? tableMatch[1].toLowerCase() : '';
  return table ? `${verb} ${table}` : verb;
}

export function recordDbQueryLatency(entry: {
  durationMs: number;
  sqlText: string;
  ok: boolean;
}): void {
  const durationMs = Math.max(0, Math.round(entry.durationMs * 100) / 100);
  const sample: DbTimingSample = {
    operation: extractSafeSqlOperation(entry.sqlText),
    durationMs,
    ok: entry.ok,
    timestamp: new Date().toISOString(),
  };

  timingSamples.push(sample);
  if (timingSamples.length > MAX_TIMING_SAMPLES) {
    timingSamples.shift();
  }

  if (durationMs >= SLOW_QUERY_THRESHOLD_MS) {
    slowQueries.push(sample);
    if (slowQueries.length > MAX_SLOW_QUERIES) {
      slowQueries.shift();
    }
  }
}

function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1),
  );
  return Math.round(sortedAsc[idx] * 100) / 100;
}

export function getDbObservabilitySnapshot(): DbObservabilitySnapshot {
  if (timingSamples.length === 0) {
    return {
      sampleCount: 0,
      errorCount: 0,
      p50Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      maxMs: 0,
      avgMs: 0,
      slowThresholdMs: SLOW_QUERY_THRESHOLD_MS,
      slowQueryCount: slowQueries.length,
      recentSlowQueries: [...slowQueries].reverse(),
    };
  }

  const durations = timingSamples.map((s) => s.durationMs).sort((a, b) => a - b);
  const sum = durations.reduce((acc, v) => acc + v, 0);
  const errorCount = timingSamples.filter((s) => !s.ok).length;

  return {
    sampleCount: timingSamples.length,
    errorCount,
    p50Ms: percentile(durations, 50),
    p95Ms: percentile(durations, 95),
    p99Ms: percentile(durations, 99),
    maxMs: durations[durations.length - 1] ?? 0,
    avgMs: Math.round((sum / durations.length) * 100) / 100,
    slowThresholdMs: SLOW_QUERY_THRESHOLD_MS,
    slowQueryCount: slowQueries.length,
    recentSlowQueries: [...slowQueries].reverse(),
  };
}

export function resetObservabilityMetricsForTests(): void {
  timingSamples.length = 0;
  slowQueries.length = 0;
}
