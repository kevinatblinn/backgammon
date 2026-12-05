// sw.js — offline support.
// App files: network first (so updates show up right away), falling back to the
// cache when offline. Engine files (about 5 MB): cache first, since they rarely change.
const APP = 'bg-app-v13';
const ENGINE = 'bg-engine-v2'; // bump when engine/ is rebuilt

const APP_FILES = [
  './', 'index.html', 'css/style.css', 'manifest.webmanifest',
  'js/main.js', 'js/bg.js', 'js/engine.js', 'js/board.js', 'js/input.js',
  'js/ui.js', 'js/replay.js', 'js/review.js', 'js/explain.js', 'js/sage.js', 'js/engines.js', 'js/watch.js', 'js/trainer.js', 'js/analyze.js', 'js/play.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-180.png',
];
const ENGINE_FILES = ['engine/engine-worker.js', 'engine/gnubg.js', 'engine/gnubg.wasm', 'engine/gnubg.data'];

self.addEventListener('install', e => {
  e.waitUntil(Promise.all([
    caches.open(APP).then(c => c.addAll(APP_FILES)),
    caches.open(ENGINE).then(c => c.addAll(ENGINE_FILES)),
  ]).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== APP && k !== ENGINE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const isEngine = /\/engine\//.test(new URL(req.url).pathname);
  if (isEngine) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(ENGINE).then(c => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  e.respondWith(fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(APP).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || caches.match('index.html'))));
});
