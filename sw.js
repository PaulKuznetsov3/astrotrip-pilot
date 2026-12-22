const files = ["/astrotrip-pilot/","/astrotrip-pilot/wish/","/astrotrip-pilot/sky/","/astrotrip-pilot/plans/","/astrotrip-pilot/places/","/astrotrip-pilot/night/","/astrotrip-pilot/eclipses/","/astrotrip-pilot/iss/","/astrotrip-pilot/assets/astronomy.js","/astrotrip-pilot/assets/earth-map.js","/astrotrip-pilot/assets/main.js","/astrotrip-pilot/assets/model.js","/astrotrip-pilot/assets/panorama.js","/astrotrip-pilot/assets/places.js","/astrotrip-pilot/assets/providers.js","/astrotrip-pilot/assets/site.css","/astrotrip-pilot/assets/sky-catalog.js","/astrotrip-pilot/assets/sky-view.js","/astrotrip-pilot/vendor/astronomy-engine.js","/astrotrip-pilot/vendor/iss/satellite.js"];
const cacheName = "astrotrip:/astrotrip-pilot:1797937415959";
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("astrotrip:/astrotrip-pilot:") && key !== cacheName).map(key => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener('fetch', event => {
 const url = new URL(event.request.url);
 if (event.request.method !== 'GET' || url.origin !== self.location.origin || !files.includes(url.pathname)) return;
 event.respondWith(fetch(event.request).catch(() => caches.open(cacheName).then(cache => cache.match(url.pathname))));
});
