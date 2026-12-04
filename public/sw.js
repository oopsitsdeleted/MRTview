const STATIC_CACHE = 'mrtview-static-v3';
const TILE_CACHE = 'mrtview-tiles-v3';
const MAX_TILE_ENTRIES = 400;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) =>
        cache
          .addAll(['./', './index.html', './tester.html', './manifest.json', './icon.svg'])
          .catch(() => {})
      )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== STATIC_CACHE && k !== TILE_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

async function trimTileCache() {
  const cache = await caches.open(TILE_CACHE);
  const keys = await cache.keys();
  if (keys.length > MAX_TILE_ENTRIES) {
    const deleteCount = keys.length - MAX_TILE_ENTRIES;
    await Promise.all(keys.slice(0, deleteCount).map((req) => cache.delete(req)));
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const isMapTile =
    url.hostname.includes('onemap.gov.sg') ||
    url.hostname.includes('tiles.openfreemap.org') ||
    url.hostname.includes('services.arcgisonline.com');

  if (isMapTile) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response && response.ok) {
              cache.put(request, response.clone()).then(() => trimTileCache());
            }
            return response;
          })
          .catch(() => cached);

        return cached || networkPromise;
      })
    );
  }
});
