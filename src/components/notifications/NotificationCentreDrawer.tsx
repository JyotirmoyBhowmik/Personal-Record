import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Bell,
  BellRing,
  Check,
  CheckCheck,
  Clock,
  Lock,
  RefreshCw,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { apiFetch } from '../../lib/csrf-client';
import type { InAppNotificationItem } from '../../lib/notifications-centre-shared';
import { Button } from '../ui/primitives';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

export const NotificationCentreButton: React.FC = () => {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<InAppNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [snoozedCount, setSnoozedCount] = useState(0);
  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [loading, setLoading] = useState(false);
  const drawerRef = useRef<HTMLDivElement>(null);

  useDialogFocus({
    open,
    containerRef: drawerRef,
    onClose: () => setOpen(false),
  });

  const loadNotifications = useCallback(async (sync = false) => {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/notifications${sync ? '?sync=1' : ''}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        ok?: boolean;
        items?: InAppNotificationItem[];
        unreadCount?: number;
        snoozedCount?: number;
        vapidPublicKey?: string | null;
      };
      if (!data.ok) return;
      setItems(Array.isArray(data.items) ? data.items : []);
      setUnreadCount(data.unreadCount ?? 0);
      setSnoozedCount(data.snoozedCount ?? 0);
      setVapidPublicKey(data.vapidPublicKey ?? null);
    } catch {
      // Ignore offline errors quietly
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadNotifications(true);
    const onOpen = () => {
      setOpen(true);
      void loadNotifications(true);
    };
    window.addEventListener('pr:open-notification-centre', onOpen);
    return () => window.removeEventListener('pr:open-notification-centre', onOpen);
  }, [loadNotifications]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    void navigator.serviceWorker.ready
      .then((reg) => reg.pushManager?.getSubscription())
      .then((sub) => setPushSubscribed(Boolean(sub)))
      .catch(() => {});
  }, [open]);

  const handleMarkRead = async (id: string) => {
    const res = await apiFetch('/api/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mark_read', id }),
    });
    if (res.ok) {
      setItems((prev) => prev.filter((item) => item.id !== id));
      setUnreadCount((c) => Math.max(0, c - 1));
    }
  };

  const handleMarkAllRead = async () => {
    const res = await apiFetch('/api/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mark_all_read' }),
    });
    if (res.ok) {
      setItems([]);
      setUnreadCount(0);
      toast.success('All notifications marked read.');
    }
  };

  const handleSnooze = async (id: string, hours: number) => {
    const res = await apiFetch('/api/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'snooze', id, hours }),
    });
    if (res.ok) {
      setItems((prev) => prev.filter((item) => item.id !== id));
      setUnreadCount((c) => Math.max(0, c - 1));
      setSnoozedCount((c) => c + 1);
      toast.success(`Snoozed for ${hours >= 24 ? `${Math.round(hours / 24)}d` : `${hours}h`}.`);
    }
  };

  const handleToggleWebPush = async () => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      toast.error('Web Push is not supported in this browser.');
      return;
    }
    try {
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      if (existing) {
        await apiFetch('/api/notifications', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'unsubscribe_push', endpoint: existing.endpoint }),
        });
        await existing.unsubscribe();
        setPushSubscribed(false);
        toast.success('Browser Web Push disabled.');
        return;
      }

      if (!vapidPublicKey) {
        toast.error('Web Push VAPID keys are not configured on the server.');
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        toast.error('Notification permission was not granted.');
        return;
      }

      const appServerKey = urlBase64ToUint8Array(vapidPublicKey);
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey.buffer as ArrayBuffer,
      });
      const json = sub.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error('Browser did not return valid push keys.');
      }

      const res = await apiFetch('/api/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'subscribe_push',
          endpoint: json.endpoint,
          p256dh: json.keys.p256dh,
          auth: json.keys.auth,
        }),
      });
      if (!res.ok) throw new Error('Could not register push subscription.');
      setPushSubscribed(true);
      toast.success('Browser Web Push enabled.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Web Push setup failed.');
    }
  };

  return (
    <>
      <div className="relative group">
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            void loadNotifications(true);
          }}
          className="relative inline-flex h-10 w-10 sm:h-9 sm:w-9 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Notifications (${unreadCount} unread)`}
        >
          <Bell className="h-4 w-4" aria-hidden="true" />
          {unreadCount > 0 && (
            <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold font-mono text-primary-foreground">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>
        <div
          role="tooltip"
          className="pointer-events-none opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-all duration-150 absolute right-0 top-full mt-2 z-50 whitespace-nowrap rounded-md border border-border bg-popover px-2.5 py-1.5 text-[11px] font-medium text-popover-foreground shadow-lg"
        >
          {unreadCount > 0
            ? `Notifications (${unreadCount} unread) — click to open`
            : 'Notification Centre — click to view alerts'}
        </div>
      </div>

      {open && (
        <div
          className="no-print fixed inset-0 z-50 flex justify-end bg-black/50"
          role="dialog"
          aria-modal="true"
          aria-label="Notification Centre"
          onClick={() => setOpen(false)}
        >
          <div
            ref={drawerRef}
            className="flex h-full w-full max-w-md flex-col border-l border-border bg-card shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border px-4 py-3.5">
              <div className="flex items-center gap-2">
                <BellRing className="h-4 w-4 text-primary" />
                <h2 className="text-sm font-semibold text-foreground">
                  Notification Centre ({unreadCount})
                </h2>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void loadNotifications(true)}
                  className="inline-flex h-11 w-11 sm:h-8 sm:w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                  aria-label="Refresh notifications"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="inline-flex h-11 w-11 sm:h-8 sm:w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                  aria-label="Close notifications"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Action bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-4 py-2 text-xs">
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={items.length === 0}
                  onClick={() => void handleMarkAllRead()}
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  <span>Mark all read</span>
                </Button>
                {vapidPublicKey && (
                  <Button size="sm" variant="outline" onClick={() => void handleToggleWebPush()}>
                    <Bell className="h-3.5 w-3.5" />
                    <span>{pushSubscribed ? 'Disable Push' : 'Enable Push'}</span>
                  </Button>
                )}
              </div>
              {snoozedCount > 0 && (
                <span className="text-[11px] text-muted-foreground">{snoozedCount} snoozed</span>
              )}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-border">
              {items.length === 0 ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  You&apos;re all caught up. Configure daily/weekly digests, quiet hours, and per-module rules in{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      navigate('/admin/email');
                    }}
                    className="font-medium text-primary hover:underline"
                  >
                    Admin → Email &amp; Alerts
                  </button>
                  .
                </div>
              ) : (
                items.map((item) => (
                  <div key={item.id} className="p-3.5 space-y-2 hover:bg-muted/20">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          navigate(item.deepLink || '/');
                        }}
                        className="text-left min-w-0 flex-1"
                      >
                        <div className="flex items-center gap-1.5">
                          {item.sensitive ? (
                            <Lock className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                          ) : item.severity === 'critical' ? (
                            <AlertTriangle className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                          ) : null}
                          <span className="text-xs font-semibold text-foreground truncate">
                            {item.title}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-muted-foreground">{item.body}</p>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleMarkRead(item.id)}
                        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground shrink-0"
                        title="Mark read"
                        aria-label="Mark notification read"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="text-muted-foreground inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        Snooze:
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleSnooze(item.id, 24)}
                        className="rounded border border-border px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        +1d
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSnooze(item.id, 72)}
                        className="rounded border border-border px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        +3d
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSnooze(item.id, 168)}
                        className="rounded border border-border px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        +7d
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
