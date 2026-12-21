/* 離線：App 本體（網頁、地圖程式庫）快取起來，沒有網路也能打開並搜尋已匯入的地點。地圖底圖磚塊只快取看過的（最多 400 張）。 */
const SHELL = 'places-shell-v34', TILES = 'places-tiles-v1';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png',
  'vendor/leaflet.js', 'vendor/leaflet.css', 'vendor/jszip.min.js', 'vendor/leaflet.markercluster.js', 'vendor/fuse.min.js', 'vendor/MarkerCluster.css', 'vendor/MarkerCluster.Default.css', 'vendor/images/marker-icon.png', 'vendor/images/marker-shadow.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => ![SHELL, TILES].includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if ((u.hostname.endsWith('openstreetmap.org') || u.hostname.endsWith('cartocdn.com'))) {
    e.respondWith(caches.open(TILES).then(async c => {
      const hit = await c.match(e.request); if (hit) return hit;
      try { const r = await fetch(e.request); c.put(e.request, r.clone()); c.keys().then(k => { if (k.length > 400) c.delete(k[0]); }); return r; } catch (err) { return new Response('', { status: 504 }); }
    }));
  } else if (u.origin === location.origin) {
    e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(SHELL).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));   // 有網路用最新的，沒網路用快取
  }
});
