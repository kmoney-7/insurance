/* 보험 분석 PWA 서비스 워커: 앱 화면은 오프라인 캐시, 데이터는 항상 최신 우선 */
const CACHE = 'ins-app-v6';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/core.js', 'js/app.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'data/companies.json', 'data/terms.json', 'data/cases.json'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.includes('/api/')) return;
  const isData = url.pathname.includes('/data/');
  if (isData || req.mode === 'navigate') {
    // 네트워크 우선: 업데이트가 즉시 보이고, 오프라인이면 마지막 데이터 사용
    const key = isData ? url.origin + url.pathname : req;
    e.respondWith(fetch(req).then(r => { if (r.ok) { const cp = r.clone(); caches.open(CACHE).then(c => c.put(key, cp)); } return r; })
      .catch(() => caches.match(key, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
    return;
  }
  // 앱 파일: 캐시 먼저 보여주고 백그라운드 갱신
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(r => { if (r.ok) { const cp = r.clone(); caches.open(CACHE).then(c => c.put(req, cp)); } return r; }).catch(() => hit);
    return hit || net;
  }));
});
