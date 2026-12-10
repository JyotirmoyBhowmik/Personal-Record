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
