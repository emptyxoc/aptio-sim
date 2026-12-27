/*
 * Service worker of aptio-sim. The build replaces the two placeholders below with a version
 * (hash over all files) and the complete list of files of the build.
 *
 * It serves the app's own files from the cache and nothing else. Firmware files never pass
 * through here: they are read with the file API and stay in memory.
 */
const VERSION = '__APTIO_VERSION__';
const FILES = ['__APTIO_FILES__'];
const PREFIX = 'aptio-sim-app-';
const CACHE = PREFIX + VERSION;

const scopeUrl = (path) => new URL(path, self.registration.scope).href;

self.addEventListener('install', (event) => {
  // addAll is atomic: either the complete app is cached, or this worker is not installed.
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(FILES.map((f) => new Request(scopeUrl(f), { cache: 'reload' }))))
      // An update waits until all tabs are closed: an open page still needs the files of its own version.
      .then(() => (self.registration.active ? undefined : self.skipWaiting())),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data !== 'aptio-status' || !event.ports[0]) return;
  const port = event.ports[0];
  caches.open(CACHE)
    .then((cache) => cache.keys())
    .then((keys) => port.postMessage({ version: VERSION, cached: keys.length, expected: FILES.length }));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(answer(request, url));
});

async function answer(request, url) {
  const cache = await caches.open(CACHE);
  const key = request.mode === 'navigate' ? scopeUrl('index.html') : url.origin + url.pathname;
  const hit = await cache.match(key);
  return hit || fetch(request);
}
