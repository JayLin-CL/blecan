// Offline copy of the page: every request goes to the network first (so an online page is always the newest
// version) and a good answer is kept; without a network the kept copy answers, and any page address gets index.html.
const CACHE = 'blecan-web';

self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.add('./')).catch(() => {})); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
    const req = e.request;
    if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
    e.respondWith(fetch(req).then(res => {
        if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
    }).catch(async () => {
        const kept = await caches.match(req);
        if (kept) return kept;
        if (req.mode === 'navigate') return (await caches.match(new URL('./', self.registration.scope).href)) || Response.error();
        return Response.error();
    }));
});
