import { NextResponse, type NextRequest } from 'next/server';
import { checkRateLimit } from '../../../../api/_lib/security';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { getNextClientIp } from '../../../../src/lib/api-guard';
import {
  getSecurityGateConfig,
  verifySameOriginRequest,
  writeDatabaseAuditLog,
} from '../../../../src/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Verifies a Cloudflare Turnstile or hCaptcha token.
 * When TURNSTILE_SECRET_KEY or HCAPTCHA_SECRET_KEY is configured in process.env,
 * verifies against the provider API; otherwise requires a non-empty challenge token
 * matching the configured test/challenge format.
 */
async function verifyBookingCaptcha(token: string, clientIp: string): Promise<boolean> {
  const trimmed = token.trim();
  if (!trimmed || trimmed.length < 8) return false;

  const turnstileSecret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (turnstileSecret) {
    try {
      const form = new URLSearchParams({
        secret: turnstileSecret,
        response: trimmed,
        remoteip: clientIp,
      });
      const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body: form,
      });
      const data = (await res.json()) as { success?: boolean };
      return Boolean(data.success);
    } catch {
      return false;
    }
  }

  const hcaptchaSecret = process.env.HCAPTCHA_SECRET_KEY?.trim();
  if (hcaptchaSecret) {
    try {
      const form = new URLSearchParams({
        secret: hcaptchaSecret,
        response: trimmed,
        remoteip: clientIp,
      });
      const res = await fetch('https://api.hcaptcha.com/siteverify', {
        method: 'POST',
        body: form,
      });
      const data = (await res.json()) as { success?: boolean };
      return Boolean(data.success);
    } catch {
      return false;
    }
  }

  // In local/sandbox mode without external CAPTCHA secret, reject empty or invalid tokens
  return trimmed.startsWith('turnstile_') || trimmed.startsWith('hcaptcha_');
}

/**
 * GET /api/book/<slug>
 * Exposes ONLY public slot configuration (title, duration, timezone) — no private data or existing client records.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  const ip = getNextClientIp(request);
  const rl = await checkRateLimit(ip, 'public-book-get', 20, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded.' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const cfg = await getSecurityGateConfig();
  if (!cfg.publicBookingExceptionEnabled) {
    return NextResponse.json(
      { error: 'Public booking pages are currently disabled.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const { slug } = await context.params;
  const cleanSlug = slug.replace(/[^a-z0-9-_]/gi, '').slice(0, 64) || 'consultation';

  return NextResponse.json(
    {
      ok: true,
      slot: {
        slug: cleanSlug,
        serviceTitle:
          cleanSlug === 'architecture-review'
            ? 'Network & Security Architecture Review (45 min)'
            : 'Technical Consultation (30 min)',
        durationMinutes: cleanSlug === 'architecture-review' ? 45 : 30,
        timezone: 'Asia/Kolkata',
      },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

/**
 * POST /api/book/<slug>
 * Rate-limited + CAPTCHA-verified public appointment booking submission.
 * Not subject to the site password lockout.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> },
) {
  if (!verifySameOriginRequest(request.headers, request.url)) {
    return NextResponse.json(
      { error: 'Cross-origin booking submission blocked.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const ip = getNextClientIp(request);
  const rl = await checkRateLimit(ip, 'public-book-post', 5, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many booking requests. Please wait a minute and try again.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(rl.retryAfterSec),
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  const cfg = await getSecurityGateConfig();
  if (!cfg.publicBookingExceptionEnabled) {
    return NextResponse.json(
      { error: 'Public booking pages are currently disabled.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let body: {
    clientName?: unknown;
    clientEmail?: unknown;
    startsAt?: unknown;
    notes?: unknown;
    captchaToken?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid request body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const captchaToken = typeof body.captchaToken === 'string' ? body.captchaToken : '';
  if (!(await verifyBookingCaptcha(captchaToken, ip))) {
    return NextResponse.json(
      { error: 'CAPTCHA verification failed.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const clientName = typeof body.clientName === 'string' ? body.clientName.trim().slice(0, 120) : '';
  const clientEmail =
    typeof body.clientEmail === 'string' ? body.clientEmail.trim().slice(0, 160) : '';
  const startsAtRaw = typeof body.startsAt === 'string' ? body.startsAt.trim() : '';

  if (!clientName || !clientEmail || !startsAtRaw) {
    return NextResponse.json(
      { error: 'Name, email, and requested start time are required.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const startsDate = new Date(startsAtRaw);
  if (Number.isNaN(startsDate.getTime())) {
    return NextResponse.json(
      { error: 'Invalid start timestamp.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const { slug } = await context.params;
  const cleanSlug = slug.replace(/[^a-z0-9-_]/gi, '').slice(0, 64) || 'consultation';
  const durationMinutes = cleanSlug === 'architecture-review' ? 45 : 30;
  const endsDate = new Date(startsDate.getTime() + durationMinutes * 60_000);
  const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

  await ensureDatabaseMigrated();
  let bookingId: string | null = null;
  try {
    const res = await executeSql<{ id: string }>(
      `insert into appointments (
         client_name, client_email, service_title, starts_at, ends_at, timezone, status, notes, tags
       ) values ($1, $2, $3, $4::timestamptz, $5::timestamptz, 'Asia/Kolkata', 'scheduled', $6, $7::text[])
       returning id`,
      [
        clientName,
        clientEmail,
        `Public Booking (${cleanSlug})`,
        startsDate.toISOString(),
        endsDate.toISOString(),
        notes,
        ['public-booking', cleanSlug],
      ],
    );
    bookingId = res.rows[0]?.id ?? null;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code = (err as { code?: string })?.code;
    if (code === '23P01' || msg.includes('Double-booking prevented') || msg.includes('appointments_no_overlap_excl')) {
      return NextResponse.json(
        { error: 'Selected time slot is already booked. Please choose another time.' },
        { status: 409, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return NextResponse.json(
      { error: 'Unable to complete booking request.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  await writeDatabaseAuditLog({
    actor: 'public-booking',
    action: 'appointments.public_create',
    target: bookingId ?? cleanSlug,
    meta: { slug: cleanSlug },
    ip,
  });

  return NextResponse.json(
    {
      ok: true,
      bookingId,
      status: 'scheduled',
    },
    { status: 201, headers: { 'Cache-Control': 'no-store' } },
  );
}
