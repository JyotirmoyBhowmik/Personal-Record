'use client';

import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';

interface LoginClientProps {
  needsFirstRunSetup: boolean;
  nextPath: string;
}

export function LoginClient({ needsFirstRunSetup, nextPath }: LoginClientProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (needsFirstRunSetup) {
      if (password.length < 8) {
        setError('Please choose a password with at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    } else if (!password) {
      setError('Please enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = needsFirstRunSetup ? '/api/auth/setup' : '/api/auth/login';
      const payload = needsFirstRunSetup
        ? { password, confirmPassword }
        : { password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'fetch',
        },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });

      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error || 'Authentication failed. Please try again.');
        setSubmitting(false);
        return;
      }

      window.location.assign(nextPath || '/');
    } catch {
      setError('Could not reach the server. Please check your connection and try again.');
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen bg-background text-foreground flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 sm:p-8 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            {needsFirstRunSetup ? (
              <KeyRound className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Lock className="h-5 w-5" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight text-foreground">
              personal.jyotirmoyb.com
            </h1>
            <p className="text-xs text-muted-foreground">
              {needsFirstRunSetup
                ? 'First-run password setup'
                : 'Private hub — sign in to continue'}
            </p>
          </div>
        </div>

        <p className="mt-4 text-sm text-muted-foreground leading-relaxed">
          {needsFirstRunSetup
            ? 'Set an initial access password to lock this hub. For Vercel deployments, you can also generate SITE_PASSWORD_HASH locally via npm run hash-password and add it to your project environment variables.'
            : 'Enter your site or admin password to unlock all personal and architecture modules.'}
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          <div className="space-y-1.5">
            <label htmlFor="gate-password" className="block text-sm font-medium text-foreground">
              {needsFirstRunSetup ? 'Create password' : 'Password'}
            </label>
            <div className="relative">
              <input
                id="gate-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={needsFirstRunSetup ? 'new-password' : 'current-password'}
                autoFocus
                required
                minLength={needsFirstRunSetup ? 8 : 1}
                maxLength={256}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={needsFirstRunSetup ? 'Minimum 8 characters' : 'Enter password'}
                className="flex h-11 w-full rounded-md border border-input bg-background px-3 pr-11 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:text-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {needsFirstRunSetup && (
            <div className="space-y-1.5">
              <label
                htmlFor="gate-confirm-password"
                className="block text-sm font-medium text-foreground"
              >
                Confirm password
              </label>
              <input
                id="gate-confirm-password"
                name="confirmPassword"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={8}
                maxLength={256}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="flex h-11 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            {submitting
              ? needsFirstRunSetup
                ? 'Saving password...'
                : 'Verifying...'
              : needsFirstRunSetup
                ? 'Save Password & Enter Hub'
                : 'Unlock Hub'}
          </button>
        </form>

        <div className="mt-6 border-t border-border pt-4 flex items-center justify-between text-xs text-muted-foreground">
          <span>Server-verified HttpOnly session</span>
          <span>Offline-first PWA</span>
        </div>
      </div>
    </main>
  );
}
