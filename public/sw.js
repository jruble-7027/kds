// Minimal Service Worker for Catering Fulfillment KDS PWA Installability
// Strictly passes /api/* and SSE streams straight to the network so live sync is never cached or delayed.

const CACHE_NAME = 'catering-kds-shell-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/logout') return;

  // Network-first so app updates always appear immediately
  event.respondWith(
    fetch(req).catch(() => caches.match(req))
  );
});
