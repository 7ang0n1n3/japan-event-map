/* Service worker: caches the app shell so the map opens with no network.
 * Live API calls always go to the network; event data persists in localStorage. */
const PREFIX = 'jem-shell-' + self.registration.scope + '-';
const CACHE = PREFIX + '1.0.2';
const SHELL = ['./', 'index.html', 'css/style.css', 'js/map.js', 'js/sources.js', 'js/app.js',
  'data/japan-geo.js', 'data/world-geo.js', 'data/region.js', 'data/tsunami-areas.js', 'data/events.js', 'manifest.webmanifest', 'icons/icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // APIs: network only
  if (!url.href.startsWith(self.registration.scope)) return;
  // Snapshot data: network first (so a fresh ingest is picked up), cache fallback.
  if (url.href === new URL('data/events.js', self.registration.scope).href) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      let response;
      try {
        response = await fetch(e.request);
      } catch (error) {
        const saved = await cache.match(e.request);
        if (saved) return saved;
        throw error;
      }
      if (!response.ok) return (await cache.match(e.request)) || response;
      await cache.put(e.request, response.clone()).catch(() => {});
      return response;
    })());
    return;
  }
  // The shell is versioned. Leave unrelated requests to the browser.
  if (SHELL.some((path) => new URL(path, self.registration.scope).href === url.href)) {
    e.respondWith(caches.open(CACHE).then(async (cache) =>
      (await cache.match(e.request)) || fetch(e.request)));
  }
});
