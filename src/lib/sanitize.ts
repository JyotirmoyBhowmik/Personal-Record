/**
 * Strict URL sanitizer for user-supplied external links.
 * Allows ONLY explicit `http:` and `https:` URLs to prevent
 * `javascript:`, `data:`, `vbscript:`, or other executable URI schemes.
 */
export function sanitizeExternalUrl(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  // Reject control characters or whitespace-smuggled schemes
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return undefined;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}
