// ログインラボ Service Worker（オフライン対応）
const PREFIX = 'loginlab-'; // 同じドメインにある別アプリのキャッシュには触らない
const CACHE = 'loginlab-v2';
const ASSETS = [
  './',
  './index.html',
  './presenter.html',
  './css/style.css',
  './css/lecture.css',
  './js/app.js',
  './js/lecture-script.js',
  './js/lecture.js',
  './js/presenter.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// ネットワーク優先。正常に取れたときだけキャッシュを更新し、失敗時は保存済みのものを使う
async function respond(e) {
  const cache = await caches.open(CACHE);
  const saved = () => cache.match(e.request, { ignoreSearch: true });
  let res;
  try {
    res = await fetch(e.request);
  } catch (err) {
    const hit = await saved();
    if (hit) return hit;
    if (e.request.mode === 'navigate') {
      const page = await cache.match('./index.html');
      if (page) return page;
    }
    return Response.error();
  }
  if (res.ok) {
    e.waitUntil(cache.put(e.request, res.clone()).catch(() => {}));
    return res;
  }
  return (await saved()) || res;
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(respond(e));
});
