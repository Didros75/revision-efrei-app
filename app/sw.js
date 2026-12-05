/* Hors connexion : garde une copie de l'appli et de tout ce qui a été ouvert. Version : __VERSION__ */
var CACHE = 'revisions-__VERSION__';
var BASE = ['./', 'index.html', 'app.js', 'style.css', 'data.js', 'manifest.webmanifest', 'icone.png', 'icon-192.png', 'apple-touch-icon.png',
  'vendor/marked.min.js', 'vendor/katex/katex.min.js', 'vendor/katex/katex.min.css', 'vendor/mermaid.min.js',
  'vendor/pdf.min.js', 'vendor/pdf.worker.min.js', 'vendor/mammoth.browser.min.js'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(BASE.map(function (u) {
      return fetch(u, { cache: 'reload' }).then(function (r) { if (r.ok) return c.put(u, r); }).catch(function () {});
    }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// En ligne : on prend la version fraîche et on la garde ; hors ligne : la copie gardée.
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  // Même site : on revalide toujours (réponse 304 rapide si rien n'a changé), pour voir tout de suite les mises à jour.
  var memeSite = new URL(e.request.url).origin === self.location.origin;
  e.respondWith(
    fetch(memeSite ? new Request(e.request, { cache: 'no-cache' }) : e.request).then(function (r) {
      if (r.ok || r.type === 'opaque') { var copie = r.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, copie); }); }
      return r;
    }).catch(function () {
      return caches.match(e.request, { ignoreSearch: true }).then(function (r) {
        return r || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error());
      });
    })
  );
});
