'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertOctagon, Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react';

export interface LockClientProps {
  needsFirstRunSetup: boolean;
  nextPath: string;
  isSubnetLocked?: boolean;
  scope?: 'site' | 'admin';
  siteName?: string;
  dbUnavailable?: boolean;
}

export function LockClient({
  needsFirstRunSetup,
  nextPath,
  isSubnetLocked = false,
  scope = 'site',
  siteName = 'Personal Hub',
  dbUnavailable = false,
}: LockClientProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lockedState, setLockedState] = useState(isSubnetLocked);
  const [error, setError] = useState<string | null>(
    isSubnetLocked
      ? 'Access from this network subnet is temporarily locked due to repeated failed attempts.'
      : null,
  );
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!lockedState) {
      inputRef.current?.focus();
    }
  }, [lockedState]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setPassword('');
      setConfirmPassword('');
      setError(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockedState || submitting) return;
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
        : { password, scope };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'fetch',
        },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        locked?: boolean;
        error?: string;
      };

      if (res.status === 423 || res.status === 403 || data.locked) {
        setLockedState(true);
        setError(
          data.error ||
            'Access from this network subnet is temporarily locked due to repeated failed attempts.',
        );
        setSubmitting(false);
        return;
      }

      if (!res.ok || !data.ok) {
        setError(data.error || 'Invalid credentials.');
        setSubmitting(false);
        return;
      }

      // Notify service worker that session is now authenticated so static assets may be cached
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.controller?.postMessage({ type: 'SESSION_AUTHENTICATED' });
      }

      window.location.assign(nextPath || '/');
    } catch {
      setError('Could not reach the server. Please check your connection and try again.');
      setSubmitting(false);
    }
  };

  return (
    <main
      aria-labelledby="lock-screen-heading"
      className="min-h-dvh bg-background text-foreground flex items-center justify-center px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]"
    >
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 sm:p-8 shadow-sm">
        <div className="flex items-center gap-3.5">
          <div
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-lg ${
              lockedState
                ? 'bg-destructive/15 text-destructive'
                : 'bg-primary/10 text-primary'
            }`}
          >
            {lockedState ? (
              <AlertOctagon className="h-6 w-6" aria-hidden="true" />
            ) : needsFirstRunSetup ? (
              <KeyRound className="h-6 w-6" aria-hidden="true" />
            ) : (
              <Lock className="h-6 w-6" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <h1
              id="lock-screen-heading"
              className="text-lg font-bold tracking-tight text-foreground"
            >
              {siteName}
            </h1>
            {dbUnavailable && (
              <p className="mt-1 text-xs font-semibold text-destructive" role="alert">
                Database unavailable or DATABASE_URL missing. Authentication &amp; writes are disabled.
              </p>
            )}
            <p className="text-xs font-medium text-muted-foreground">
              {lockedState
                ? 'Network Subnet Locked'
                : needsFirstRunSetup
                  ? 'First-run password setup'
                  : scope === 'admin'
                    ? 'Admin area — enter admin password'
                    : 'Private hub — sign in to continue'}
            </p>
          </div>
        </div>

        <p className="mt-4 text-sm text-muted-foreground leading-relaxed">
          {lockedState
            ? 'Too many failed password attempts were recorded from this network range (/24 IPv4 or /64 IPv6). Access will unlock automatically when the lockout window expires, or you can run the emergency unlock command.'
            : needsFirstRunSetup
              ? 'Set an initial access password to lock this hub, or configure SITE_PASSWORD_HASH and ADMIN_PASSWORD_HASH in Vercel using npm run hash-password.'
              : scope === 'admin'
                ? 'Enter your ADMIN_PASSWORD_HASH credential to unlock the administration and security console.'
                : 'Enter your site or admin password to unlock all personal and architecture modules.'}
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          <div className="space-y-2">
            <label
              htmlFor="lock-password"
              className="block text-sm font-semibold text-foreground"
            >
              {needsFirstRunSetup ? 'Create password' : 'Password'}
            </label>
            <div className="relative">
              <input
                ref={inputRef}
                id="lock-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={needsFirstRunSetup ? 'new-password' : 'current-password'}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                disabled={lockedState || submitting}
                minLength={needsFirstRunSetup ? 8 : 1}
                maxLength={256}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  lockedState
                    ? 'Subnet locked'
                    : needsFirstRunSetup
                      ? 'Minimum 8 characters'
                      : 'Enter password'
                }
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'lock-error-message' : undefined}
                className="flex h-12 w-full rounded-lg border border-input bg-background px-3.5 pr-12 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
              />
              <button
                type="button"
                disabled={lockedState}
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:text-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                {showPassword ? (
                  <EyeOff className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Eye className="h-5 w-5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {needsFirstRunSetup && !lockedState && (
            <div className="space-y-2">
              <label
                htmlFor="lock-confirm-password"
                className="block text-sm font-semibold text-foreground"
              >
                Confirm password
              </label>
              <input
                id="lock-confirm-password"
                name="confirmPassword"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                required
                disabled={submitting}
                minLength={8}
                maxLength={256}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Re-enter password"
                className="flex h-12 w-full rounded-lg border border-input bg-background px-3.5 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          )}

          {error && (
            <div
              id="lock-error-message"
              role="alert"
              aria-live="assertive"
              className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-3 text-sm font-medium text-destructive"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || lockedState}
            className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            <span>
              {lockedState
                ? 'Subnet Locked'
                : submitting
                  ? needsFirstRunSetup
                    ? 'Saving password...'
                    : 'Verifying...'
                  : needsFirstRunSetup
                    ? 'Save Password & Enter Hub'
                    : 'Unlock Hub'}
            </span>
          </button>
        </form>

        <div className="mt-6 border-t border-border pt-4 flex items-center justify-between text-xs text-muted-foreground">
          <span>__Host-session · SameSite=Strict</span>
          <span>Subnet Guard (/24 · /64)</span>
        </div>
      </div>
    </main>
  );
}
