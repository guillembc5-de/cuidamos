// Service worker: deja la app disponible sin conexión.
const CACHE = 'cuidamos-v8';
const FILES = ['./', './index.html', './manifest.webmanifest', './icon.svg', './sync.js', './config.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

// Archivos de la app: primero la red (para recibir versiones nuevas) y, sin conexión, la copia guardada.
// Lo de otros dominios (Supabase) va directo a la red.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(list =>
    list.length ? list[0].focus() : self.clients.openWindow('./')));
});

// Avisos que manda el servidor (Edge Function «avisos») aunque la app esté cerrada.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Cuidamos', {
    body: d.body || '', tag: d.tag, icon: 'icon.svg', badge: 'icon.svg', renotify: true, data: { url: d.url || './' } }));
});
