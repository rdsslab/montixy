const CACHE = 'videoeditor-v3';
// '/' NO va en SHELL: es una página autenticada y cachearla cache-first servía el HTML
// (con el usuario incrustado) después de cerrar sesión. Las rutas autenticadas se sirven
// siempre por red (manejador de navegación más abajo); solo se precachean assets públicos.
const SHELL = ['/login', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Guarda una respuesta en la caché. El clone() DEBE hacerse de forma síncrona (antes de
// devolver `res` a la página): si se llama dentro del .then() de caches.open(), se ejecuta
// después de que el cliente ya haya leído el cuerpo y falla con
// "Failed to execute 'clone' on 'Response': Response body is already used".
function cacheResponse(req, res) {
  if (!res.ok) return;
  const copy = res.clone();
  caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Assets de la app: cache-first con revalidación en segundo plano (permite instalar offline)
  if (url.pathname.startsWith('/_app/') || SHELL.includes(url.pathname)) {
    e.respondWith(
      caches.match(req).then((cached) => {
        const network = fetch(req).then((res) => {
          cacheResponse(req, res);
          return res;
        }).catch(() => cached);
        return cached || network;
      })
    );
    return;
  }

  // Offline mínimo: lista de proyectos, detalle y presets
  if (url.pathname.startsWith('/api/projects') || url.pathname === '/api/presets') {
    e.respondWith(
      fetch(req).then((res) => {
        cacheResponse(req, res);
        return res;
      }).catch(() => caches.match(req))
    );
    return;
  }

  // Navegación: red primero, fallback a cache
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match(req) || caches.match('/')));
  }
});