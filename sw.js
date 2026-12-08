const CACHE_NAME = 'wasl-pro-gh-v1';
const ASSETS = [
    './',
    './index.html',
    './static/manifest.json',
    './static/css/variables.css',
    './static/css/layout.css',
    './static/css/animations.css',
    './static/js/i18n.js',
    './static/js/sound.js',
    './static/js/state.js',
    './static/js/firebase_config.js',
    './static/js/backend_engine.js',
    './static/js/api.js',
    './static/js/cache.js',
    './static/js/bg_engine.js',
    './static/js/main.js',
    './static/sounds/msg_sent.wav',
    './static/sounds/msg_recv.wav',
    './static/sounds/notify.wav',
    './static/sounds/call_ring.wav'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
    );
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
        )
    );
    self.clients.claim();
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;

    event.respondWith(
        caches.match(req).then((cached) => {
            const networkFetch = fetch(req).then((res) => {
                if (res && res.status === 200) {
                    const copy = res.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
                }
                return res;
            }).catch(() => cached);
            return cached || networkFetch;
        })
    );
});
