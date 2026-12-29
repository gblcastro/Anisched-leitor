const CACHE_NAME = 'anisched-leitor-v4';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './agenda.css',
  './app.js',
  './theme-web.js',
  './i18n-web.js',
  './icon.png',
  './icon-48.png',
  './icon-maskable.png'
];

self.addEventListener('install', event => {
  self.skipWaiting(); // a versão nova assume sem esperar fechar as abas
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        console.log('Opened cache');
        // We use addAll and catch errors because some paths might not exist locally
        return cache.addAll(ASSETS_TO_CACHE).catch(e => console.warn('Cache addAll warning:', e));
      })
  );
});

// Rede primeiro, para o site publicado aparecer sempre atualizado; o cache só serve sem conexão
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request)
      .then(response => {
        if (response.ok) {
          const copia = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, copia));
        }
        return response;
      })
      .catch(async () => (await caches.match(request, { ignoreSearch: true })) || Response.error())
  );
});

self.addEventListener('activate', event => {
  const cacheWhitelist = [CACHE_NAME];
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.map(cacheName => {
          if (cacheWhitelist.indexOf(cacheName) === -1) {
            return caches.delete(cacheName);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});
