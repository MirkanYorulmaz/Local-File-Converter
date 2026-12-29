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
test('#64 CSP erlaubt nur das eigene Skript, der Hash ist aktuell (sonst: npm run csp)', () => {
  const { withHash } = require('./csp');
  assert.doesNotMatch(html.match(/script-src [^;]+/)[0], /unsafe-inline/);
  assert.equal(withHash(html), html);
  assert.equal(html.toLowerCase().split('<script>').length, 2); // genau ein eingebettetes Skript
  assert.ok(withHash(html.replace(/\r?\n/g, '\r\n')).includes(html.match(/sha256-[^']+/)[0])); // auch mit Windows-Zeilenenden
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
    caches: { open: async () => cache, keys: async () => ['fremdes-projekt', 'local-file-converter-v5', 'local-file-converter-v6'], delete: async k => log.deleted.push(k), match: async () => log.miss ? undefined : 'AUS-CACHE' },
    fetch: async () => ({ status: 200, clone: () => 'kopie' }), ...extra };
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
  assert.deepEqual(log.deleted, ['local-file-converter-v5']);
  assert.equal(log.claim, 1);
});
test('sw.js: Netzwerk zuerst, offline aus dem Cache, Fremdes/POST ignoriert', async () => {
  const { L, log } = swEnv();
  const ask = req => { let out; L.fetch({ request: req, waitUntil() {}, respondWith: p => { out = p; } }); return out; };
  assert.equal(ask({ method: 'POST', url: 'http://localhost/x' }), undefined);
  assert.equal(ask({ method: 'GET', url: 'https://cdn.example.com/x.js' }), undefined);
  const res = await ask({ method: 'GET', url: 'http://localhost/index.html' });
  assert.deepEqual(res, { status: 200, clone: res.clone });
  await new Promise(r => setTimeout(r, 5));
  assert.equal(log.puts.length, 1);
  const off = swEnv({ fetch: async () => { throw new Error('offline'); } });
  let out; off.L.fetch({ request: { method: 'GET', url: 'http://localhost/index.html' }, respondWith: p => { out = p; } });
  assert.equal(await out, 'AUS-CACHE');
});
test('#54 sw.js: Fehlerseiten landen nicht im Cache und ersetzen die App nicht', async () => {
  for (const status of [0, 206, 404, 503]) for (const cached of ['AUS-CACHE', undefined]) {
    const answer = { status, clone: () => 'kopie' }, { L, log } = swEnv({ fetch: async () => answer });
    if (!cached) log.miss = true;
    let out;
    L.fetch({ request: { method: 'GET', url: 'http://localhost/index.html' }, waitUntil() {}, respondWith: p => { out = p; } });
    assert.equal(await out, cached ?? answer, String(status));
    await new Promise(r => setTimeout(r));
    assert.equal(log.puts.length, 0, String(status));
  }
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
  const files = fs.readdirSync(here('android-src')).filter(f => f.endsWith('.java'));
  inTempDir(['android-src'], dir => {
    const main = path.join(dir, 'android/app/src/main'), manifest = path.join(main, 'AndroidManifest.xml');
    fs.mkdirSync(main, { recursive: true });
    fs.writeFileSync(manifest, '<manifest>\n    <application>\n    </application>\n</manifest>\n');
    for (let i = 0; i < 2; i++) execFileSync(process.execPath, [path.join(dir, 'android-src/install.js')]); // auch wiederholt nur ein Eintrag
    const xml = fs.readFileSync(manifest, 'utf8');
    assert.equal(xml.split('android:name=".WorkService"').length, 2);
    assert.match(xml, /foregroundServiceType="dataSync"/);
    for (const p of ['FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_DATA_SYNC', 'POST_NOTIFICATIONS', 'WAKE_LOCK'])
      assert.equal(xml.split(`"android.permission.${p}"`).length, 2, p);
    const target = path.join(dir, 'android/app/src/main/java', ...appId.split('.'));
    for (const f of files)
      assert.ok(fs.readFileSync(path.join(target, f), 'utf8').startsWith(`package ${appId};`), f);
  });
  const java = fs.readFileSync(here('android-src/SaveAsPlugin.java'), 'utf8');
  assert.ok(java.includes('@CapacitorPlugin(name = "SaveAs")'));
  const calls = [...html.matchAll(/SaveAs\.(\w+)\((?:\{ ([^}]+) \})?\)/g)];
  assert.deepEqual(calls.map(c => c[1]).sort(), ['pickFolder', 'save', 'saveToFolder']);
  for (const [, method, args = ''] of calls) {
    const body = java.split(`public void ${method}(PluginCall call)`)[1]?.split('@PluginMethod')[0];
    assert.ok(body, method);
    for (const a of args.split(', ').filter(Boolean)) assert.match(body, new RegExp(`call\\.get\\w+\\("${a.split(':')[0]}"`), a);
  }
  const background = fs.readFileSync(here('android-src/BackgroundPlugin.java'), 'utf8');
  assert.ok(background.includes('@CapacitorPlugin(name = "Background")'));
  for (const [, action] of html.matchAll(/background\("(\w+)"/g)) assert.ok(background.includes(`public void ${action}(PluginCall call)`), action);
  const activity = fs.readFileSync(here('android-src/MainActivity.java'), 'utf8');
  for (const c of ['SaveAsPlugin', 'BackgroundPlugin']) assert.ok(activity.includes(`registerPlugin(${c}.class)`), c);
  for (const [, key] of html.matchAll(/const \{ (folder|saved) \} = await/g)) assert.ok(java.includes(`answer.put("${key}"`), key);
});

let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());

test('Jedes Zielformat hat Bezeichnung und MIME-Typ', () => {
  const map = h.plain(h.get('TARGET_MAP')), labels = h.get('FORMAT_LABELS'), mimes = h.get('MIME_TYPES');
  const ext = h.get('COMPRESS_EXT');
  const known = (t, src) => assert.ok(labels[t] && mimes[t], `${src} → ${t}: Label/MIME fehlt`);
  for (const [src, targets] of Object.entries(map)) targets.forEach(t => known(t, src));
  for (const [src, t] of Object.entries(h.plain(ext))) known(t, src);
  for (const [src, targets] of Object.entries(h.plain(h.get('MERGE_MAP')))) targets.forEach(t => known(t, src));
});
test('Konvertierungsmatrix: jede angebotene Konvertierung liefert eine Datei', async () => {
  const map = h.plain(h.get('TARGET_MAP'));
  let n = 0;
  const videos = h.plain(h.get('VIDEO_FORMATS')); // siehe video.test.js
  for (const [src, targets] of Object.entries(map)) for (const t of videos.includes(src) ? [] : targets) {
    const b = await h.convert(await h.sample(src), t);
    assert.ok(b && b.size > 0, `${src} → ${t} liefert nichts`);
    n++;
  }
  assert.ok(n >= 45, 'erwartet ≥ 45 Konvertierungen, gefunden ' + n);
});
