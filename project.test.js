'use strict';
// Projekt-Checks: Offline-Dateien, Manifest, Service Worker, Konvertierungsmatrix
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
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
    caches: { open: async () => cache, keys: async () => ['alt', 'local-file-converter-v5'], delete: async k => log.deleted.push(k), match: async () => 'AUS-CACHE' },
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
test('sw.js: jede in index.html eingebundene Datei ist offline verfügbar', async () => {
  const { L, log } = swEnv();
  let p; L.install({ waitUntil: x => { p = x; } });
  await p;
  const used = new Set([...html.matchAll(/["'](\.\/lib\/[^"']+)["']/g)].map(m => m[1]));
  assert.ok(used.size >= 8);
  for (const f of used) assert.ok(log.added.includes(f), f + ' fehlt in ASSETS');
});

function inTempDir(files, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lfc-'));
  try {
    for (const f of files) fs.cpSync(here(f), path.join(dir, f), { recursive: true });
    run(dir);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
test('make-www.js: die App enthält alle Dateien, die offline gebraucht werden', () => {
  const assets = [...sw.match(/const ASSETS = \[([\s\S]*?)\]/)[1].matchAll(/"\.\/([^"]+)"/g)].map(m => m[1]);
  assert.ok(assets.length > 10);
  const files = fs.readdirSync(__dirname).filter(f => /\.(js|json|html|svg|png)$/.test(f));
  inTempDir([...files, 'lib'], dir => {
    execFileSync(process.execPath, ['make-www.js'], { cwd: dir });
    for (const f of [...assets, 'sw.js']) assert.deepEqual(fs.readFileSync(path.join(dir, 'www', f)), fs.readFileSync(here(f)), f);
  });
});
test('Android-Code: landet im Paket der App und passt zu den Aufrufen in index.html', () => {
  const { appId } = JSON.parse(fs.readFileSync(here('capacitor.config.json'), 'utf8'));
  inTempDir(['android-src'], dir => {
    execFileSync(process.execPath, [path.join(dir, 'android-src/install.js')]);
    const target = path.join(dir, 'android/app/src/main/java', ...appId.split('.'));
    for (const f of ['MainActivity.java', 'SaveAsPlugin.java'])
      assert.ok(fs.readFileSync(path.join(target, f), 'utf8').startsWith(`package ${appId};`), f);
  });
  const java = fs.readFileSync(here('android-src/SaveAsPlugin.java'), 'utf8');
  const [, plugin, method, args] = html.match(/Plugins\.(SaveAs)\.(\w+)\(\{ ([^}]+) \}\)/);
  assert.ok(java.includes(`@CapacitorPlugin(name = "${plugin}")`));
  assert.ok(java.includes(`public void ${method}(PluginCall call)`));
  for (const a of args.split(', ')) assert.ok(java.includes(`call.getString("${a}"`), a);
  assert.ok(java.includes('answer.put("saved"'));
});

let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());

test('Jedes Zielformat hat Bezeichnung und MIME-Typ', () => {
  const map = h.plain(h.get('TARGET_MAP')), labels = h.get('FORMAT_LABELS'), mimes = h.get('MIME_TYPES');
  const ext = h.get('COMPRESS_EXT');
  for (const [src, targets] of Object.entries(map)) for (const t of targets) {
    if (t === 'compress') assert.ok(mimes[ext[src]] && labels[ext[src]], `${src} komprimieren: Label/MIME fehlt`);
    else assert.ok(labels[t] && mimes[t], `${src} → ${t}: Label/MIME fehlt`);
  }
});
test('Konvertierungsmatrix: jede angebotene Konvertierung liefert eine Datei', async () => {
  const map = h.plain(h.get('TARGET_MAP'));
  let n = 0;
  for (const [src, targets] of Object.entries(map)) for (const t of targets.filter(x => x !== 'compress')) { // siehe compress.test.js
    const b = await h.convert(await h.sample(src), t);
    assert.ok(b && b.size > 0, `${src} → ${t} liefert nichts`);
    n++;
  }
  assert.ok(n >= 60, 'erwartet ≥ 60 Konvertierungen, gefunden ' + n);
});
