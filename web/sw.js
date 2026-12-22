// Service worker: la app funciona sin conexión y abre rápido con mala señal (en el gimnasio es lo normal).
// Red primero para tener siempre la versión nueva; si no hay red o tarda demasiado, lo último que se bajó.
const CACHE = "rutinas-web-v2";
const SLOW_OPEN_MS = 2_500;   // al abrir: si la página no llegó en este tiempo, esta apertura usa solo lo guardado
const SLOW_FILE_MS = 8_000;
// Se decide una vez por apertura y vale para todos sus archivos: mezclar archivos nuevos con guardados de otra versión rompería la app
let useSaved = false;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  const keep = event.data?.keep;
  if (!Array.isArray(keep)) return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(keep.map(async (url) => { if (!(await cache.match(url))) await cache.add(url).catch(() => {}); }));
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.includes("/api/")) return;   // los datos sincronizados nunca salen de la caché
  const opening = req.mode === "navigate";
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = (await cache.match(req)) ?? (opening ? await cache.match("./") : undefined);
    if (!opening && useSaved && saved) return saved;
    const net = fetch(req);
    const late = new Promise((resolve) => { if (saved) setTimeout(resolve, opening ? SLOW_OPEN_MS : SLOW_FILE_MS, null); });
    const res = await Promise.race([net.catch(() => null), late]);
    if (opening) useSaved = !res;
    if (!res) return saved ?? Response.error();
    if (res.ok) event.waitUntil(cache.put(req, res.clone()));
    return res;
  })());
});
