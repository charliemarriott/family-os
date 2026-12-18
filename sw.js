// Family OS service worker: keeps a copy of the app on the phone so it opens
// instantly and still works with no signal. Bump VERSION when files change.
const VERSION = 'familyos-v3';
const FILES = [
  './app.html', './css/app.css',
  './js/app.js', './js/brain.js', './js/parser.js', './js/store.js', './js/ui.js', './js/auth.js', './js/ai.js', './js/config.js',
  './js/home.js', './js/backend/index.js', './js/backend/local.js',
  './manifest.webmanifest', './icons/favicon.svg', './icons/icon-192.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first, so updates show up straight away; the saved copy is the fallback.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('./app.html')))
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((list) => {
      const open = list.find((c) => 'focus' in c);
      return open ? open.focus() : self.clients.openWindow('./app.html#today');
    })
  );
});
