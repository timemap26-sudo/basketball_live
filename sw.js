// Big model files never change under the same name: serve them from cache.
// Everything else asks the network first, so a new release shows up on the next visit.
const BIG = 'basketball-big-v1', APP = 'basketball-app-v1';
const SHELL = ['./', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon-192.png', 'vendor/fonts/big-shoulders-display-latin-900-normal.woff2',
  'js/main.js', 'js/source.js', 'js/session.js', 'js/draw.js', 'js/dunkscene.js', 'js/audio.js', 'js/recorder.js', 'js/store.js',
  'js/modes/arshoot.js', 'js/modes/dunk.js', 'js/modes/three.js', 'js/modes/firstperson.js', 'js/modes/one.js', 'js/modes/racks.js', 'js/modes/realhoop.js',
  'js/logic/geometry.js', 'js/logic/shot.js', 'js/logic/steady.js', 'js/logic/raise.js', 'js/logic/dunk.js', 'js/logic/hoop.js', 'js/logic/handle.js', 'js/logic/moves.js'];

self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(APP).then((c) => c.addAll(SHELL))); });
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('basketball-') && k !== BIG && k !== APP) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const big = /\/(models|vendor\/mediapipe)\//.test(url.pathname);
  e.respondWith((async () => {
    const cache = await caches.open(big ? BIG : APP);
    if (big) { const hit = await cache.match(e.request); if (hit) return hit; }
    try {
      const res = await fetch(e.request);
      if (res.status === 200) e.waitUntil(cache.put(e.request, res.clone()));
      return res;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
