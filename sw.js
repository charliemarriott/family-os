// Family OS service worker: keeps a copy of the app on the phone so it opens
// with no signal, and shows notifications. Bump VERSION when files change.
const VERSION = 'familyos-v24';
// The code that reads photos and PDFs: big, and hardly ever changes. It has a store
// of its own, so an update of the app doesn't download it again.
const READER = 'familyos-reader-1';
const FILES = [
  './app.html', './css/app.css',
  './js/app.js', './js/brain.js', './js/parser.js', './js/understand.js', './js/act.js', './js/say.js', './js/store.js', './js/ui.js', './js/auth.js', './js/ai.js', './js/home.js', './js/care.js', './js/firstday.js', './js/paste.js', './js/ahead.js', './js/lifts.js', './js/routines.js', './js/gifts.js', './js/muse.js', './js/reader.js', './js/quick.js',
  './js/shared/recur.js', './js/shared/ics.js', './js/shared/clash.js', './js/shared/ahead.js', './js/shared/weather.js', './js/shared/lifts.js', './js/shared/routines.js', './js/shared/chase.js', './js/shared/aisles.js', './js/shared/words.js', './js/shared/reflow.js', './js/shared/usuals.js',
  './js/backend/index.js', './js/backend/local.js', './js/backend/online.js', './js/backend/sync.js', './js/backend/rows.js',
  './manifest.webmanifest', './icons/favicon.svg', './icons/icon-192.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== READER).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first, so updates show up straight away. The saved copy is used with
// no signal, or if the network hasn't answered in four seconds.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  if (new URL(e.request.url).pathname.startsWith('/api/')) return; // family data has its own copy, in js/backend/online.js
  if (new URL(e.request.url).pathname.includes('/vendor/reader/')) {
    e.respondWith(caches.open(READER).then(async (c) => (await c.match(e.request)) || fetch(e.request).then((res) => { if (res.ok) e.waitUntil(c.put(e.request, res.clone())); return res; })));
    return;
  }
  const saved = () => caches.match(e.request, { ignoreSearch: true });
  const network = fetch(e.request).then((res) => {
    if (res.ok && res.type === 'basic') {
      const copy = res.clone();
      e.waitUntil(caches.open(VERSION).then((c) => c.put(new URL(e.request.url).pathname, copy)));
    }
    return res;
  });
  const slow = new Promise((resolve) => setTimeout(async () => { const s = await saved(); if (s) resolve(s); }, 4000));
  e.respondWith(Promise.race([network, slow]).catch(async () => (await saved())
    || (e.request.mode === 'navigate' && await caches.match('./app.html')) || Response.error()));
});

// iPhones insist that every push shows something, so there's always a fallback.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* use the fallback */ }
  e.waitUntil(self.registration.showNotification(d.title || 'Family OS', {
    body: d.body || 'Something new for you.', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: d.tag, data: { url: d.url || 'today' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const page = `./app.html#${/^[a-z&]+$/.test(e.notification.data?.url || '') ? e.notification.data.url : 'today'}`;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
      const open = list.find((c) => new URL(c.url).pathname.endsWith('/app.html') && !c.url.includes('demo'));
      if (!open) return self.clients.openWindow(page);
      await open.focus();
      return open.navigate(page).catch(() => {});
    })
  );
});
