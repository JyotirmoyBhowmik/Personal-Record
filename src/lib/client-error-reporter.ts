import { apiFetch } from './csrf-client';

export interface ClientErrorInput {
  name?: string;
  message?: string;
  stack?: string;
  route?: string;
  source?: 'window.error' | 'unhandledrejection' | 'react.error_boundary' | 'manual';
  componentStack?: string;
}

export interface SanitisedClientErrorPayload {
  name: string;
  message: string;
  stackFrames: string[];
  route: string;
  source: 'window.error' | 'unhandledrejection' | 'react.error_boundary' | 'manual';
}

export const DEFAULT_ERROR_SAMPLE_RATE = 0.25;

const seenFingerprints = new Map<string, number>();
const DEDUP_WINDOW_MS = 60_000;
let installed = false;

export function sanitizeRoutePath(rawRoute?: string): string {
  if (!rawRoute) return '/';
  try {
    const u = new URL(rawRoute, 'https://local.invalid');
    return u.pathname.slice(0, 140) || '/';
  } catch {
    return rawRoute.split('?')[0].split('#')[0].slice(0, 140) || '/';
  }
}

/**
 * Strips emails, tokens, passwords, phone numbers, IPs, URL query strings,
 * and quoted literal values so no user field data is ever transmitted.
 */
export function sanitizeErrorText(raw: string, maxLen = 220): string {
  if (!raw) return 'Unknown error';
  return raw
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[email]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[jwt]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer [redacted]')
    .replace(/\b(?:sk|pk|ghp|AIza|xoxb|re)_[A-Za-z0-9_-]{6,}\b/g, '[secret]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[ip]')
    .replace(/\+?\d[\d\s()-]{7,}\d/g, '[phone]')
    .replace(/(password|passphrase|secret|token|pin|code|pan|aadhaar)\s*[:=]\s*\S+/gi, '$1=[redacted]')
    .replace(/\?[^\s)]+/g, '?[query]')
    .replace(/["'`][^"'`\n]{3,}["'`]/g, '"[value]"')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function extractSafeStackFrames(stack?: string): string[] {
  if (!stack) return [];
  const lines = stack
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('at '))
    .slice(0, 5);
  return lines.map((line) =>
    sanitizeErrorText(
      line.replace(/https?:\/\/[^/\s:]+(?::\d+)?/gi, ''),
      160,
    ),
  );
}

export function sanitizeClientErrorPayload(input: ClientErrorInput): SanitisedClientErrorPayload {
  const name = sanitizeErrorText(String(input.name || 'Error'), 60);
  const message = sanitizeErrorText(String(input.message || 'Unhandled client exception'), 220);
  const route = sanitizeRoutePath(input.route);
  const stackFrames = extractSafeStackFrames(input.stack);
  const source = input.source ?? 'manual';

  return {
    name,
    message,
    stackFrames,
    route,
    source,
  };
}

export function shouldSampleClientError(
  sampleRate = DEFAULT_ERROR_SAMPLE_RATE,
  randomFn: () => number = Math.random,
): boolean {
  if (sampleRate >= 1) return true;
  if (sampleRate <= 0) return false;
  return randomFn() < sampleRate;
}

export async function reportClientError(
  error: unknown,
  opts?: {
    source?: ClientErrorInput['source'];
    route?: string;
    sampleRate?: number;
  },
): Promise<{ sent: boolean; payload: SanitisedClientErrorPayload }> {
  const errObj =
    error instanceof Error
      ? { name: error.name, message: error.message, stack: error.stack }
      : typeof error === 'object' && error !== null
        ? {
            name: String((error as { name?: unknown }).name ?? 'Error'),
            message: String((error as { message?: unknown }).message ?? 'Client error'),
            stack: typeof (error as { stack?: unknown }).stack === 'string'
              ? ((error as { stack: string }).stack)
              : undefined,
          }
        : { name: 'Error', message: String(error ?? 'Client error') };

  const route =
    opts?.route ??
    (typeof window !== 'undefined' ? window.location.pathname : '/');

  const payload = sanitizeClientErrorPayload({
    ...errObj,
    route,
    source: opts?.source ?? 'manual',
  });

  // Never flood audit_log on repeated identical errors within 60s
  const fingerprint = `${payload.source}:${payload.name}:${payload.message}:${payload.route}`;
  const now = Date.now();
  const prev = seenFingerprints.get(fingerprint);
  if (prev && now - prev < DEDUP_WINDOW_MS) {
    return { sent: false, payload };
  }

  // Always sample critical ErrorBoundary failures at 1.0 unless caller specifies lower, otherwise 25% sampling
  const effectiveSampleRate =
    opts?.sampleRate ?? (payload.source === 'react.error_boundary' ? 1 : DEFAULT_ERROR_SAMPLE_RATE);

  if (!shouldSampleClientError(effectiveSampleRate)) {
    return { sent: false, payload };
  }

  seenFingerprints.set(fingerprint, now);
  if (seenFingerprints.size > 100) {
    const oldestKey = seenFingerprints.keys().next().value;
    if (oldestKey) seenFingerprints.delete(oldestKey);
  }

  if (typeof fetch === 'undefined') {
    return { sent: false, payload };
  }

  try {
    const res = await apiFetch('/api/telemetry/client-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return { sent: res.ok, payload };
  } catch {
    return { sent: false, payload };
  }
}

export function installClientErrorReporter(): () => void {
  if (typeof window === 'undefined' || installed) {
    return () => {};
  }
  installed = true;

  const onError = (event: ErrorEvent) => {
    void reportClientError(event.error ?? event.message, {
      source: 'window.error',
      route: window.location.pathname,
    });
  };

  const onRejection = (event: PromiseRejectionEvent) => {
    void reportClientError(event.reason, {
      source: 'unhandledrejection',
      route: window.location.pathname,
    });
  };

  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);

  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    installed = false;
  };
}
