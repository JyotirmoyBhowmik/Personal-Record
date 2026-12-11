/* Personal-Record Hardened PWA Service Worker (Requirement 5)
 * - Never precaches or caches authenticated HTML, JSON, or attachments before login.
 * - Caches static app assets only after a valid session is confirmed (`SESSION_AUTHENTICATED`).
 * - Purges all caches on logout (`LOGOUT_PURGE` / `PURGE_AUTH_CACHE`) and automatically on any HTTP 401 response.
 */
const CACHE_NAME = 'pr-static-auth-v3';
const ALLOWED_STATIC_ASSETS = [
  '/manifest.webmanifest',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
];

let isSessionAuthenticated = false;

async function purgeAllCaches() {
  isSessionAuthenticated = false;
  try {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  } catch {
    // Ignore cache deletion errors
  }
}

self.addEventListener('install', () => {
  // Never precache anything before login; activate immediately
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (type === 'SESSION_AUTHENTICATED') {
    isSessionAuthenticated = true;
    event.waitUntil(
      caches
        .open(CACHE_NAME)
        .then((cache) => cache.addAll(ALLOWED_STATIC_ASSETS))
        .catch(() => undefined),
    );
    return;
  }
  if (type === 'LOGOUT_PURGE' || type === 'PURGE_AUTH_CACHE') {
    event.waitUntil(purgeAllCaches());
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache HTML navigations, lock/login pages, API JSON, or private attachments.
  // Watch API responses so any HTTP 401 immediately purges all caches.
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request).then((response) => {
        if (response.status === 401) {
          void purgeAllCaches();
        }
        return response;
      }),
    );
    return;
  }

  if (
    request.mode === 'navigate' ||
    url.pathname === '/lock' ||
    url.pathname === '/login' ||
    url.pathname.startsWith('/book/') ||
    url.pathname.startsWith('/_next/')
  ) {
    return;
  }

  // Only serve/populate static asset cache AFTER a valid session is active
  if (!isSessionAuthenticated || !ALLOWED_STATIC_ASSETS.includes(url.pathname)) {
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.status === 401) {
          void purgeAllCaches();
          return response;
        }
        if (response.ok && isSessionAuthenticated) {
          const copy = response.clone();
          void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    }),
  );
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = { title: 'Personal Record', body: 'You have a new reminder.', url: '/' };
  try {
    const parsed = event.data.json();
    if (parsed && typeof parsed === 'object') {
      payload = {
        title: typeof parsed.title === 'string' ? parsed.title : payload.title,
        body: typeof parsed.body === 'string' ? parsed.body : payload.body,
        url: typeof parsed.url === 'string' && parsed.url.startsWith('/') ? parsed.url : '/',
      };
    }
  } catch {
    const text = event.data.text();
    if (text) payload.body = text;
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      data: { url: payload.url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    event.notification &&
    event.notification.data &&
    typeof event.notification.data.url === 'string' &&
    event.notification.data.url.startsWith('/')
      ? event.notification.data.url
      : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
      for (const client of clientsList) {
        if ('focus' in client) {
          if ('navigate' in client && typeof client.navigate === 'function') {
            void client.navigate(targetUrl);
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});

