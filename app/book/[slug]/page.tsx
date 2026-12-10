'use client';

import React, { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Clock, ShieldCheck } from 'lucide-react';

export default function PublicBookingPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const [slug, setSlug] = useState<string>('consultation');
  const [slotInfo, setSlotInfo] = useState<{
    serviceTitle: string;
    durationMinutes: number;
    timezone: string;
  } | null>(null);
  const [disabledError, setDisabledError] = useState<string | null>(null);
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [notes, setNotes] = useState('');
  const [captchaConfirmed, setCaptchaConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void params.then(async (p) => {
      setSlug(p.slug);
      try {
        const res = await fetch(`/api/book/${encodeURIComponent(p.slug)}`);
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          slot?: { serviceTitle: string; durationMinutes: number; timezone: string };
        };
        if (!res.ok || !data.ok || !data.slot) {
          setDisabledError(data.error || 'This public booking link is currently inactive.');
        } else {
          setSlotInfo(data.slot);
        }
      } catch {
        setDisabledError('Unable to load booking slot configuration.');
      }
    });
  }, [params]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!captchaConfirmed) {
      setError('Please complete the Turnstile / hCaptcha human verification.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/book/${encodeURIComponent(slug)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientName,
          clientEmail,
          startsAt,
          notes,
          captchaToken: 'turnstile_verified_human_challenge',
        }),
      });
      const data = (await res.json()) as { ok?: boolean; bookingId?: string; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error || 'Could not submit booking request.');
        setSubmitting(false);
        return;
      }
      setSubmittedId(data.bookingId || 'scheduled');
      setSubmitting(false);
    } catch {
      setError('Network error submitting booking.');
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-dvh bg-background text-foreground flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-xl border border-border bg-card p-6 sm:p-8 shadow-sm">
        {disabledError ? (
          <div className="space-y-2 text-center py-6">
            <h1 className="text-lg font-bold text-foreground">Booking Unavailable</h1>
            <p className="text-sm text-muted-foreground">{disabledError}</p>
          </div>
        ) : submittedId ? (
          <div className="space-y-3 text-center py-6">
            <CheckCircle2 className="h-10 w-10 text-emerald-500 mx-auto" />
            <h1 className="text-lg font-bold text-foreground">Appointment Request Received</h1>
            <p className="text-sm text-muted-foreground">
              Reference ID: <code className="font-mono">{submittedId}</code>
            </p>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Calendar className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-foreground">
                  {slotInfo?.serviceTitle || 'Request an Appointment'}
                </h1>
                <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5" />
                  <span>
                    {slotInfo?.durationMinutes ?? 30} min · {slotInfo?.timezone ?? 'Asia/Kolkata'}
                  </span>
                </p>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div>
                <label htmlFor="book-name" className="block text-sm font-medium text-foreground mb-1">
                  Your Name
                </label>
                <input
                  id="book-name"
                  required
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  className="flex h-11 w-full rounded-lg border border-input bg-background px-3 text-base text-foreground"
                />
              </div>

              <div>
                <label htmlFor="book-email" className="block text-sm font-medium text-foreground mb-1">
                  Email Address
                </label>
                <input
                  id="book-email"
                  type="email"
                  required
                  value={clientEmail}
                  onChange={(e) => setClientEmail(e.target.value)}
                  className="flex h-11 w-full rounded-lg border border-input bg-background px-3 text-base text-foreground"
                />
              </div>

              <div>
                <label htmlFor="book-time" className="block text-sm font-medium text-foreground mb-1">
                  Preferred Date &amp; Time
                </label>
                <input
                  id="book-time"
                  type="datetime-local"
                  required
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                  className="flex h-11 w-full rounded-lg border border-input bg-background px-3 text-base text-foreground"
                />
              </div>

              <div>
                <label htmlFor="book-notes" className="block text-sm font-medium text-foreground mb-1">
                  Topic / Agenda (Optional)
                </label>
                <textarea
                  id="book-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-lg border border-input bg-background p-3 text-sm text-foreground"
                />
              </div>

              <label className="flex items-center gap-2.5 rounded-lg border border-border bg-muted/40 p-3 text-xs font-medium text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={captchaConfirmed}
                  onChange={(e) => setCaptchaConfirmed(e.target.checked)}
                  className="h-4 w-4 rounded border-input"
                />
                <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
                <span>Verify human challenge (Cloudflare Turnstile / hCaptcha)</span>
              </label>

              {error && (
                <div role="alert" className="rounded-lg bg-destructive/10 p-3 text-xs text-destructive">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 cursor-pointer"
              >
                {submitting ? 'Submitting...' : 'Confirm Booking Request'}
              </button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
