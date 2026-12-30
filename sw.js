/* 몇시끝 — 오프라인 저장, 공유받기, 알림 버튼 */
const VERSION = 'v23';
const CACHE = 'mysi-' + VERSION;
/* 앱이 도는 데 꼭 있어야 하는 파일과, 하나쯤 늦게 받아도 되는 파일 */
const CORE = ['./', './index.html', './app.css', './core.js', './sync.js', './app.js', './manifest.webmanifest'];
const EXTRA = ['./fonts/suit.woff2', './fonts/digits.woff2', './fonts/roman.woff2', './fonts/gowun.woff2', './icons/icon-192.png', './icons/icon-512.png', './icons/badge.png'];
const late = new Set(EXTRA.map(f => new URL(f, self.location).pathname));
const fresh = f => new Request(f, { cache: 'reload' });

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(async c => { await c.addAll(CORE.map(fresh)); await Promise.allSettled(EXTRA.map(f => c.add(fresh(f)))); }));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('mysi-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', e => { if (e.data === 'update') self.skipWaiting(); });

/* 앱과 함께 쓰는 작은 저장소 */
function idb() {
  return new Promise((ok, no) => {
    const r = indexedDB.open('mysi', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
}
async function edit(key, fn) {
  const db = await idb();
  return new Promise((ok, no) => {
    const tx = db.transaction('kv', 'readwrite'), st = tx.objectStore('kv'), g = st.get(key);
    g.onsuccess = () => st.put(fn(g.result), key);
    tx.oncomplete = () => { db.close(); ok(); }; tx.onerror = () => no(tx.error);
  });
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (e.request.method === 'POST' && url.pathname.endsWith('/share')) {
    e.respondWith((async () => {
      try {
        const f = await e.request.formData();
        const text = [f.get('text'), f.get('url')].filter(Boolean).join('\n') || f.get('title') || '';
        await edit('share', () => String(text));
      } catch (err) { /* 빈 화면 대신 앱을 연다 */ }
      return Response.redirect('./?go=shared', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET') return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(e.request.mode === 'navigate' ? './index.html' : e.request, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(e.request);
    if (res.ok && late.has(url.pathname)) { try { await c.put(url.pathname, res.clone()); } catch (err) { /* 저장 공간이 없으면 그냥 보여 준다 */ } }
    return res;
  })());
});

self.addEventListener('notificationclick', e => {
  const n = e.notification, a = e.action, at = Date.now();
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (a === 'pause' || a === 'resume') {
      await edit('cmds', q => (q || []).concat({ type: a, at }));
      wins.forEach(w => w.postMessage('cmds'));
      const paused = a === 'pause';
      await self.registration.showNotification(n.title, {
        body: paused ? '잠깐 멈췄어요' : '다시 측정하고 있어요', tag: 'timer', silent: true, requireInteraction: true,
        icon: './icons/icon-192.png', badge: './icons/badge.png', timestamp: at,
        actions: [{ action: paused ? 'resume' : 'pause', title: paused ? '이어서' : '일시정지' }, { action: 'finish', title: '끝내기' }]
      });
      return;
    }
    if (n.tag !== 'timer') n.close();
    const go = a === 'finish' ? 'finish' : 'focus';
    if (wins[0]) { wins[0].postMessage(go); return wins[0].focus(); }
    return self.clients.openWindow('./?go=' + go);
  })());
});
