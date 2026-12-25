'use strict';
// Projekt-Checks: Offline-Dateien, Manifest, Service Worker, Konvertierungsmatrix
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { load } = require('./harness');
const here = p => path.join(__dirname, p);
const html = fs.readFileSync(here('index.html'), 'utf8');
const sw = fs.readFileSync(here('sw.js'), 'utf8');

test('index.html lädt nichts von externen Servern (100 % lokal/offline)', () => {
  assert.doesNotMatch(html, /<script[^>]+src="https?:/);
  assert.doesNotMatch(html, /<link[^>]+href="https?:/);
  for (const m of html.matchAll(/(?:src|href)="\.\/([^"#]+)"/g)) assert.ok(fs.existsSync(here(m[1])), m[1] + ' fehlt');
});
test('Content-Security-Policy erlaubt weder eval noch fremde Server', () => {
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-eval|https?:|\*/);
});
test('pdf.js ist nicht von GHSA-wgrm-67xf-hhpq betroffen (ab 4.2.67) und passt zum Worker', () => {
  const version = f => fs.readFileSync(here(f), 'utf8').match(/(?:const \w+|,\w+)=\"(\d+\.\d+\.\d+)\"/)[1];
  const v = version('lib/pdf.min.mjs'), [major, minor] = v.split('.').map(Number);
  assert.ok(major > 4 || (major === 4 && minor >= 2), v);
  assert.equal(version('lib/pdf.worker.min.mjs'), v);
});
test('Manifest ist gültig und alle Icons existieren', () => {
  const m = JSON.parse(fs.readFileSync(here('manifest.json'), 'utf8'));
  assert.equal(m.display, 'standalone');
  assert.ok(m.name && m.short_name && m.start_url && m.id && m.scope);
  assert.ok(m.icons.some(i => i.sizes === '192x192') && m.icons.some(i => i.sizes === '512x512'));
  assert.ok(m.icons.some(i => i.purpose === 'maskable'));
  for (const i of m.icons) assert.ok(fs.existsSync(here(i.src)), i.src);
  assert.ok(fs.existsSync(here(m.start_url)));
});

function swEnv(extra = {}) {
  const L = {}, log = { added: [], deleted: [], puts: [], skip: 0, claim: 0 };
  const cache = { addAll: async a => log.added.push(...a), put: async (r, res) => log.puts.push([r.url, res]) };
  const env = { URL, Promise, location: { origin: 'http://localhost' },
    self: { addEventListener: (t, f) => { L[t] = f; }, skipWaiting() { log.skip++; }, clients: { claim() { log.claim++; } } },
    caches: { open: async () => cache, keys: async () => ['alt', 'local-file-converter-v3'], delete: async k => log.deleted.push(k), match: async () => 'AUS-CACHE' },
    fetch: async () => ({ clone: () => 'kopie' }), ...extra };
  vm.runInNewContext(sw, env);
  return { L, log };
}
test('sw.js: alle zu cachenden Dateien existieren', () => {
  const { L, log } = swEnv();
  L.install({ waitUntil: p => p });
  return new Promise(r => setTimeout(r, 10)).then(() => {
    assert.ok(log.added.length > 10);
    for (const a of log.added) assert.ok(a === './' || fs.existsSync(here(a)), a);
    assert.ok(log.added.includes('./lib/DejaVuSans.ttf') && log.added.includes('./lib/pdf-lib.min.js'));
    assert.equal(log.skip, 1);
  });
});
test('sw.js: aktiviert, löscht alte Caches, ruft clients.claim', async () => {
  const { L, log } = swEnv();
  let p; L.activate({ waitUntil: x => { p = x; } });
  await p;
  assert.deepEqual(log.deleted, ['alt']);
  assert.equal(log.claim, 1);
});
test('sw.js: Netzwerk zuerst, offline aus dem Cache, Fremdes/POST ignoriert', async () => {
  const { L, log } = swEnv();
  const ask = req => { let out; L.fetch({ request: req, respondWith: p => { out = p; } }); return out; };
  assert.equal(ask({ method: 'POST', url: 'http://localhost/x' }), undefined);
  assert.equal(ask({ method: 'GET', url: 'https://cdn.example.com/x.js' }), undefined);
  const res = await ask({ method: 'GET', url: 'http://localhost/index.html' });
  assert.deepEqual(res, { clone: res.clone });
  await new Promise(r => setTimeout(r, 5));
  assert.equal(log.puts.length, 1);
  const off = swEnv({ fetch: async () => { throw new Error('offline'); } });
  let out; off.L.fetch({ request: { method: 'GET', url: 'http://localhost/index.html' }, respondWith: p => { out = p; } });
  assert.equal(await out, 'AUS-CACHE');
});

let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());

test('Jedes Zielformat hat Bezeichnung und MIME-Typ', () => {
  const map = h.plain(h.get('TARGET_MAP')), labels = h.get('FORMAT_LABELS'), mimes = h.get('MIME_TYPES');
  for (const [src, targets] of Object.entries(map)) for (const t of targets)
    assert.ok(labels[t] && mimes[t], `${src} → ${t}: Label/MIME fehlt`);
});
test('Konvertierungsmatrix: jede angebotene Konvertierung liefert eine Datei', async () => {
  const map = h.plain(h.get('TARGET_MAP'));
  let n = 0;
  for (const [src, targets] of Object.entries(map)) for (const t of targets) {
    const b = await h.convert(await h.sample(src), t);
    assert.ok(b && b.size > 0, `${src} → ${t} liefert nichts`);
    n++;
  }
  assert.ok(n >= 60, 'erwartet ≥ 60 Konvertierungen, gefunden ' + n);
});
