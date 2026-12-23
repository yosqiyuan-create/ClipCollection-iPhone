const VERSION = '1.0.1';
const SHELL = `clip-shell-${VERSION}`;
const FILES = ['./', 'style.css', 'app.js', 'core.js', 'store.js', 'sources.js', 'translate.js', 'player.js', 'speech.js', 'mic.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'vendor/vimeo-player.js'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))));
// 消すのは古い画面の部品だけ。保存した検索・切り替え・音声認識の部品には触らない。
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('clip-shell-') && k !== SHELL) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('message', (e) => { if (e.data === 'activate') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/api/') || u.pathname.endsWith('/version.json')) return;
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const hit = await cache.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(e.request);
    if (res.ok && u.pathname.includes('/vendor/')) await cache.put(e.request, res.clone());
    return res;
  })());
});
