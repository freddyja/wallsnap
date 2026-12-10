/* WallSnap service worker. Bump VERSION on every deploy (match js/version.js and version.json). */
const VERSION = '0.2.1';
const CACHE_PREFIX = 'wallsnap-';
// CACHE_REV: bump when files change without an app version bump, so installed/offline users get the new precache.
const CACHE_REV = 'r1';
const CACHE = CACHE_PREFIX + 'v' + VERSION + '-' + CACHE_REV;

const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './version.json',
  './js/app.js',
  './js/math.js',
  './js/plan.js',
  './js/storage.js',
  './js/updater.js',
  './js/install.js',
  './js/version.js',
  './js/share.js',
  './js/camera.js',
  './fonts/inter-var.woff2',
  './fonts/space-grotesk-var.woff2',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // version.json: always network first so update checks see the real latest version.
  if (url.pathname.endsWith('/version.json')) {
    event.respondWith(fetch(req, { cache: 'no-store' }).catch(() => caches.match(req, { ignoreSearch: true })));
    return;
  }
  // Pages and app code: network first, fall back to cache (offline).
  const isCode = req.mode === 'navigate' || /\.(html|js|css|webmanifest)$/.test(url.pathname);
  if (isCode) {
    event.respondWith((async () => {
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        if (res && res.ok) {
          const cache = await caches.open(CACHE);
          cache.put(req.mode === 'navigate' ? './index.html' : req, res.clone());
        }
        return res;
      } catch {
        const cached = await caches.match(req, { ignoreSearch: true });
        return cached || caches.match('./index.html');
      }
    })());
    return;
  }
  // Fonts and icons: cache first.
  event.respondWith(caches.match(req).then((c) => c || fetch(req)));
});
