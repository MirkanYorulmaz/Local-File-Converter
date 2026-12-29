const PREFIX = "local-file-converter-", CACHE = PREFIX + "v6";
const ASSETS = ["./", "./index.html", "./manifest.json", "./icon.svg", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png",
  "./lib/pdf-lib.min.js", "./lib/fontkit.umd.min.js", "./lib/pdf.min.mjs", "./lib/pdf.worker.min.mjs",
  "./lib/mammoth.browser.min.js", "./lib/jszip.min.js", "./lib/marked.min.js", "./lib/turndown.js", "./lib/purify.min.js", "./lib/mediabunny.min.js", "./lib/webp/worker.js", "./lib/webp/webp_enc_simd.js", "./lib/webp/webp_enc_simd.wasm", "./lib/DejaVuSans.ttf", "./lib/cmaps.zip"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)));
  self.skipWaiting();
});
self.addEventListener("activate", e => {
  // Auf GitHub Pages teilen sich alle Projekte eines Kontos den Speicher, deshalb nur eigene Caches löschen
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
// Netzwerk zuerst (Updates kommen an), offline aus dem Cache
self.addEventListener("fetch", e => {
  const r = e.request;
  if (r.method !== "GET" || new URL(r.url).origin !== location.origin) return;
  e.respondWith(fetch(r).then(async res => {
    // Fehlerseiten nicht speichern, sonst ersetzen sie offline die App
    if (res.status !== 200) return (await caches.match(r)) || res;
    const copy = res.clone();
    e.waitUntil(caches.open(CACHE).then(c => c.put(r, copy)).catch(() => {}));
    return res;
  }).catch(() => caches.match(r)));
});
