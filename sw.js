/* 衣橱 PWA Service Worker —— 静态资源离线缓存（天气 API 不缓存，保持实时） */
const CACHE = 'wardrobe-v32';
const ASSETS = ['./', './index.html', './manifest.json', './icons/icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  // 天气/定位接口走实时网络，不读缓存
  if (/open-meteo\.com|bigdatacloud\.net/.test(url.hostname)) return;
  // 仅缓存同源资源
  if (url.origin !== location.origin) return;
  // 页面导航走 network-first：改版后立即生效，离线时回退缓存页
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      }).catch(() => caches.match('./index.html'))
    );
    return;
  }
  e.respondWith(
    caches.match(e.request).then(
      (hit) =>
        hit ||
        fetch(e.request).then((res) => {
          if (res.ok) { // 404/500 等失败响应绝不写入缓存，避免坏响应被 cache-first 永久持有
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
          }
          return res;
        }).catch(() => caches.match('./index.html'))
    )
  );
});
