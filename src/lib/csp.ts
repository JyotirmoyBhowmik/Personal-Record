/**
 * Per-request Content Security Policy (CSP) nonce generator and header builder.
 * Removes `'unsafe-inline'` from `script-src` while preserving runtime styling.
 */

export function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function buildCspHeader(
  nonce: string,
  options?: { isVercel?: boolean },
): string {
  const isVercel = Boolean(options?.isVercel);
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' https://va.vercel-scripts.com https://challenges.cloudflare.com https://js.hcaptcha.com`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "connect-src 'self' https://vitals.vercel-insights.com https://va.vercel-scripts.com https://challenges.cloudflare.com https://api.hcaptcha.com",
    "frame-src https://challenges.cloudflare.com https://newassets.hcaptcha.com",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    ...(isVercel ? ["frame-ancestors 'none'", 'upgrade-insecure-requests'] : []),
  ].join('; ');
}
