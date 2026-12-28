// Lets the page open without a signal. Always prefers the network, so updates
// show up straight away. Live status (ntfy.sh) is never cached.
const CACHE = 'break-buddy-1';
const FILES = ['./', 'style.css', 'app.js', 'state.js', 'fonts/inter-tight.woff2', 'icon.png', 'icons/192.png', 'manifest.webmanifest'];
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)));
});
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const r = await fetch(e.request, {signal: AbortSignal.timeout?.(5000)});
      if (r.ok) e.waitUntil(cache.put(e.request, r.clone()));
      return r;
    } catch (err) {
      const hit = await cache.match(e.request, {ignoreSearch: true}) || (e.request.mode === 'navigate' && await cache.match('./'));
      if (hit) return hit;
      throw err;
    }
  })());
});
