import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '../ui/primitives';

/**
 * Registers the PWA service worker (/sw.js) in prompt mode and shows an accessible
 * update banner whenever a fresh deployment is waiting to activate.
 */
export const PwaUpdatePrompt: React.FC = () => {
  const [needRefresh, setNeedRefresh] = useState(false);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);
  const refreshingRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    let isMounted = true;
    const onControllerChange = () => {
      if (refreshingRef.current) return;
      refreshingRef.current = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((registration) => {
        if (!isMounted) return;
        if (registration.waiting) {
          waitingWorkerRef.current = registration.waiting;
          setNeedRefresh(true);
        }

        // Verify active session before permitting service worker asset caching
        void fetch('/api/auth/session', { headers: { 'X-Requested-With': 'fetch' } })
          .then(async (res) => {
            const activeWorker =
              registration.active ?? navigator.serviceWorker.controller;
            if (!activeWorker) return;
            if (res.status === 401) {
              activeWorker.postMessage({ type: 'LOGOUT_PURGE' });
              return;
            }
            const data = (await res.json().catch(() => ({}))) as { authenticated?: boolean };
            if (data.authenticated) {
              activeWorker.postMessage({ type: 'SESSION_AUTHENTICATED' });
            } else {
              activeWorker.postMessage({ type: 'LOGOUT_PURGE' });
            }
          })
          .catch(() => undefined);

        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed') {
              if (navigator.serviceWorker.controller) {
                waitingWorkerRef.current = registration.waiting ?? installing;
                if (isMounted) setNeedRefresh(true);
              } else {
                toast.success('App ready for offline use.');
              }
            }
          });
        });
      })
      .catch(() => {
        // When unauthenticated, /sw.js returns 401 as intended
      });

    return () => {
      isMounted = false;
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    };
  }, []);

  const applyUpdate = useCallback(() => {
    const waiting = waitingWorkerRef.current;
    if (waiting) {
      waiting.postMessage({ type: 'SKIP_WAITING' });
    } else {
      window.location.reload();
    }
  }, []);

  if (!needRefresh) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="no-print fixed bottom-16 lg:bottom-4 right-4 z-50 w-[calc(100vw-2rem)] max-w-sm rounded-lg border border-border bg-card p-3.5 shadow-lg"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">Update available</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            A newer version of Personal Record is ready. Reload to apply the latest improvements.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setNeedRefresh(false)}
          aria-label="Dismiss update notification"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className="mt-3 flex items-center justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => setNeedRefresh(false)}>
          Later
        </Button>
        <Button size="sm" onClick={applyUpdate}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Reload &amp; Update
        </Button>
      </div>
    </div>
  );
};
