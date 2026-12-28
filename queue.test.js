'use strict';
// Warteschlange: mehrere Dateien auf einmal konvertieren, komprimieren und ausgeben
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('./lib/jszip.min.js');
const { load } = require('./harness');
let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());

const status = () => h.el('status').textContent;
const shown = id => h.el(id).style.display !== 'none';
const rows = () => [...h.doc.querySelectorAll('.queue-item')].map(r => r.textContent);
const states = () => h.plain(h.get('queue.map(i => i.state)'));
const click = async id => {
  h.el(id).click();
  for (let i = 0; i < 300 && (h.el('resultBox').inert || !i); i++) await h.tick(10);
};
const options = () => [...h.el('targetFormat').options].map(o => o.textContent);
const zipOf = async () => JSZip.loadAsync(await h.bytes(h.st.created.at(-1).b), { checkCRC32: true });

test('Mehrere Dateien: Liste, gemeinsame Formate, Übersprungenes und Fehler stoppen nichts', async () => {
  await h.queue([await h.sample('txt'), await h.sample('png'), h.file('{kaputt', 'x.json'), h.file('x', 'tabelle.xlsx')], 'html');
  assert.deepEqual(states(), ['done', 'skipped', 'error', 'skipped']);
  assert.match(rows()[0], /a\.txt.*TXT.*Fertig/);
  assert.match(rows()[1], /Übersprungen: dieses Ziel gibt es/);
  assert.match(h.el('fileInfo').textContent, /^4 Dateien .* 1 fertig · 2 übersprungen · 1 mit Fehler$/);
  assert.match(h.el('resultTitle').textContent, /^1 von 4 Dateien fertig/);
  assert.match(options().find(o => /^HTML/.test(o)), /2 von 4 Dateien/);
  assert.equal(h.st.clicks.length, 0, 'kein Download ohne Klick');
  assert.ok(shown('zipBtn') && shown('folderBtn') && !shown('directDownloadLink') && !shown('cancelBtn'));
});
test('Schon im Zielformat: wird übersprungen', async () => {
  await h.queue([await h.sample('png'), await h.sample('jpg')], 'jpg');
  assert.match(rows()[1], /ist schon JPG/);
});
test('Alle als ZIP: gleiche Namen werden nummeriert, Umlaute bleiben, Inhalte stimmen', async () => {
  await h.queue([h.file('eins', 'Grüße.txt'), h.file('# zwei', 'grüße.md'), h.file('drei', 'c.txt')], 'html');
  await click('zipBtn');
  assert.equal(h.st.clicks[0].download, 'konvertiert.zip');
  const zip = await zipOf();
  assert.deepEqual(Object.keys(zip.files), ['Grüße.html', 'grüße (2).html', 'c.html']);
  assert.match(await zip.file('c.html').async('string'), /drei/);
  assert.match(status(), /Download gestartet: konvertiert\.zip/);
});
test('Ziel ZIP: packt die Originale gemeinsam und komprimiert sie', async () => {
  await h.queue([h.file('a'.repeat(5000), 'a.txt'), h.file('b', 'b.txt')], 'zip');
  await click('zipBtn');
  assert.equal(h.st.clicks[0].download, 'dateien.zip');
  assert.ok(h.st.created.at(-1).b.size < 1000);
  const zip = await zipOf();
  assert.equal(await zip.file('a.txt').async('string'), 'a'.repeat(5000));
  assert.equal(await zip.file('b.txt').async('string'), 'b');
});
test('ZIP über 4 GB: klare Meldung statt kaputter Datei', async () => {
  const huge = { name: 'a.mp4', size: 5e9 };
  await assert.rejects(h.win.buildZip([huge], false, () => {}), /höchstens 4 GB/);
  await assert.rejects(h.win.buildZip(Array(70000).fill(huge), false, () => {}), /höchstens 4 GB/);
});
test('Komprimieren: Ziel zählt für alle zusammen, Ergebnis nennt die Ersparnis', async () => {
  h.st.weight = 1; h.st.image = { w: 100, h: 100 };
  const big = async (kind, name) => h.file(Buffer.concat([await h.bytes(await h.sample(kind)), Buffer.alloc(20000)]), name);
  await h.queue([await big('jpg', 'a.jpg'), await big('png', 'b.png')], 'compress');
  h.el('compressRange').dispatchEvent(new h.win.Event('input'));
  assert.match(h.el('compressGoal').textContent, /^Ziel: etwa 19,\d KB statt 39,\d KB$/);
  assert.deepEqual(states(), ['done', 'done']);
  assert.deepEqual(h.plain(h.get('queue.map(i => i.name)')), ['a_komprimiert.jpg', 'b_komprimiert.webp']);
  assert.match(rows()[0], /% kleiner/);
  assert.match(h.el('resultTitle').textContent, /statt/);
  assert.ok(options().includes('Komprimieren'));
  assert.equal(h.el('convertBtn').textContent, 'Alle komprimieren');
});
test('Weitere Datei hinzufügen: die einzelne Datei kommt mit in die Liste', async () => {
  await h.run(h.file('eins', 'a.txt'), 'html');
  assert.ok(shown('addBtn'));
  await h.win.handleFiles([h.file('zwei', 'b.txt')], true);
  assert.equal(rows().length, 2);
  assert.ok(!shown('addBtn') && !shown('resultBox'));
  await h.win.handleFiles([h.file('drei', 'c.txt')]);
  assert.equal(rows().length, 3);
});
test('Nochmal starten: Fertiges bleibt bei gleichen Einstellungen, sonst läuft alles neu', async () => {
  await h.queue([h.file('eins', 'a.txt'), h.file('zwei', 'b.txt')], 'html');
  const first = h.get('queue[0].blob');
  await h.win.handleFiles([h.file('drei', 'c.txt')]);
  assert.equal(h.el('targetFormat').value, 'html');
  await h.win.runConversion(false);
  assert.equal(h.get('queue[0].blob'), first);
  assert.deepEqual(states(), ['done', 'done', 'done']);
  h.el('targetFormat').value = 'md';
  await h.win.runConversion(false);
  assert.notEqual(h.get('queue[0].blob'), first);
});
test('Während des Laufs: hinzufügen, entfernen, abbrechen und fortsetzen', async () => {
  await h.win.handleFiles([h.file('1', 'a.txt'), h.file('2', 'b.txt'), h.file('3', 'c.txt')]);
  h.el('targetFormat').value = 'html';
  const real = h.win.buildOutputBlob;
  let during;
  h.win.buildOutputBlob = async (...a) => { const f = during; during = null; await f?.(); return real(...a); };
  during = async () => {
    assert.ok(h.el('convertBtn').disabled && h.el('targetFormat').disabled && shown('cancelBtn') && !shown('clearBtn'));
    await h.win.runConversion(false); // läuft schon, kein zweiter Start
    await h.win.handleFiles([h.file('4', 'd.txt')]);
    assert.ok(h.el('convertBtn').disabled);
    h.doc.querySelectorAll('.queue-item')[1].querySelector('.secondary').click();
    h.el('cancelBtn').click();
  };
  await h.win.runConversion(false);
  assert.deepEqual(states(), ['done', 'waiting', 'waiting']);
  assert.match(status(), /^Abgebrochen/);
  assert.ok(shown('resultBox'));
  await h.win.runConversion(false);
  assert.deepEqual(states(), ['done', 'done', 'done']);
  assert.match(status(), /^Fertig/);
});
test('Einzeldatei läuft noch, dann kommen weitere dazu: kein doppeltes Ergebnis', async () => {
  await h.pick(h.file('eins', 'a.txt'));
  h.el('targetFormat').value = 'html';
  const run = h.win.runConversion(false);
  await h.win.handleFiles([h.file('zwei', 'b.txt')], true);
  await run;
  assert.equal(h.st.clicks.length, 0);
  assert.equal(shown('resultBox'), false);
  await h.win.runConversion(false);
  assert.equal(h.el('convertBtn').disabled, false);
});
test('Liste leeren oder letzte Datei entfernen: zurück zum Anfang', async () => {
  await h.queue([h.file('1', 'a.txt'), h.file('2', 'b.txt')], 'html');
  h.el('clearBtn').click();
  assert.equal(rows().length, 0);
  assert.ok(h.el('convertBtn').disabled && h.el('targetFormat').disabled && !shown('resultBox'));
  await h.win.handleFiles([h.file('1', 'a.txt'), h.file('2', 'b.txt')]);
  for (let i = 0; i < 2; i++) h.doc.querySelector('.queue-item .secondary').click();
  assert.equal(h.get('queueMode'), false);
  await h.run(h.file('3', 'c.txt'), 'html');
  assert.equal(status(), 'Konvertiert: c.html');
  assert.ok(shown('directDownloadLink') && !shown('zipBtn'));
});
test('Antippen zeigt die Vorschau, vorher das Original und danach das Ergebnis', async () => {
  await h.win.handleFiles([h.file('Original', 'a.txt'), h.file('2', 'b.txt')]);
  h.doc.querySelector('.queue-open').click(); await h.tick();
  assert.match(h.el('previewBox').textContent, /Vorher: a\.txt.*Original/);
  h.el('targetFormat').value = 'md';
  await h.win.runConversion(false);
  h.doc.querySelector('.queue-open').click(); await h.tick();
  assert.match(h.el('previewBox').textContent, /Nachher: a\.md/);
});
test('Nichts klappt: kein Ergebnis, Hinweis auf die Liste', async () => {
  await h.queue([h.file('{', 'a.json'), h.file('{', 'b.json')], 'html');
  assert.equal(shown('resultBox'), false);
  assert.match(status(), /Keine Datei konnte/);
});
test('In Ordner speichern (Browser): überschreibt nichts, meldet Abbruch und Teilerfolg', async () => {
  const written = [];
  let fail = false;
  const dir = { async *keys() { yield 'A.html'; }, getFileHandle: async name => ({ createWritable: async () => {
    if (fail && written.length) throw new Error('voll');
    return { write: async () => { written.push(name); }, close: async () => {} };
  } }) };
  h.win.showDirectoryPicker = async () => dir;
  await h.queue([h.file('1', 'a.txt'), h.file('2', 'b.txt')], 'html');
  assert.equal(h.el('folderBtn').textContent, 'Alle einzeln in Ordner speichern');
  await click('folderBtn');
  assert.deepEqual(written, ['a (2).html', 'b.html']);
  assert.equal(status(), '2 Dateien im Ordner gespeichert.');
  written.length = 0; fail = true;
  await click('folderBtn');
  assert.equal(status(), 'Fehler: 1 von 2 Dateien gespeichert, dann: voll');
  h.win.showDirectoryPicker = async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); };
  await click('folderBtn');
  assert.equal(status(), 'Speichern abgebrochen.');
});
test('Ohne Ordnerauswahl: einzelne Downloads', async () => {
  await h.queue([h.file('1', 'a.txt'), h.file('2', 'b.txt')], 'html');
  assert.equal(h.el('folderBtn').textContent, 'Alle einzeln herunterladen');
  await click('folderBtn');
  assert.deepEqual(h.st.clicks.map(c => c.download), ['a.html', 'b.html']);
});
test('Teilen im Browser: alle Dateien auf einmal', async () => {
  const shared = [];
  h.nav('canShare', () => true);
  h.nav('share', async d => { shared.push(d.files.map(f => f.name)); });
  await h.queue([h.file('1', 'a.txt'), h.file('2', 'b.txt')], 'html');
  await click('shareBtn');
  assert.deepEqual(h.plain(shared), [['a.html', 'b.html']]);
});
test('Browser: Bildschirm bleibt während des Laufs an', async () => {
  const log = [];
  h.nav('wakeLock', { request: async t => { log.push(t); return { release: () => log.push('frei') }; } });
  await h.queue([h.file('1', 'a.txt'), h.file('2', 'b.txt')], 'html');
  assert.deepEqual(log, ['screen', 'frei']);
});

test('Android: Dienst läuft mit, Ordner, ZIP und Teilen nutzen die App-Plugins', async () => {
  const log = [], cache = new Set();
  let folder = 'content://ordner';
  h.win.Capacitor = { isNativePlatform: () => true, Plugins: {
    Filesystem: { rmdir: async () => { cache.clear(); }, writeFile: async o => { cache.add(o.path); return { uri: 'file:///' + o.path }; }, appendFile: async () => {} },
    Share: { share: async o => { log.push(['share', h.plain(o.files), cache.size]); } },
    Background: Object.fromEntries(['start', 'update', 'stop'].map(k => [k, async o => { log.push([k, o.text]); }])),
    SaveAs: { save: async o => { log.push(['save', o.filename, o.mimeType]); return { saved: true }; },
      pickFolder: async () => ({ folder }), saveToFolder: async o => { log.push(['folder', o.folder, o.source, o.filename, o.mimeType]); } } } };
  await h.win.handleFiles([h.file('1', 'a.txt'), h.file('2', 'b.txt')]);
  h.el('targetFormat').value = 'html';
  Object.defineProperty(h.doc, 'hidden', { configurable: true, value: true });
  await h.win.runConversion(false);
  assert.deepEqual(log, [['start', '2 Dateien'], ['update', 'Datei 1 von 2'], ['update', 'Datei 2 von 2'],
    ['stop', '2 von 2 Dateien fertig. Tippen zum Speichern.']]);
  log.length = 0;
  await click('folderBtn');
  assert.deepEqual(log, [['folder', 'content://ordner', 'file:///export/a.html', 'a.html', 'text/html'],
    ['folder', 'content://ordner', 'file:///export/b.html', 'b.html', 'text/html']]);
  assert.equal(cache.size, 0);
  log.length = 0; folder = undefined;
  await click('folderBtn');
  assert.equal(status(), 'Speichern abgebrochen.');
  await click('zipBtn');
  await click('shareBtn');
  assert.deepEqual(log, [['save', 'konvertiert.zip', 'application/zip'], ['share', ['file:///export/a.html', 'file:///export/b.html'], 2]]);
});
test('Android: Dienst auch bei einem einzelnen Video, Meldung nur bei Erfolg', async () => {
  const log = [];
  h.win.Capacitor = { isNativePlatform: () => true, Plugins: { Filesystem: { rmdir: async () => {} },
    Background: { start: async o => { log.push(['start', o.text]); }, stop: async o => { log.push(['stop', o.text]); } } } };
  Object.defineProperty(h.doc, 'hidden', { configurable: true, value: true });
  h.win.buildOutputBlob = async () => { throw new Error('defekt'); };
  await h.run(await h.sample('mp4'), 'compress');
  h.win.buildOutputBlob = async () => new h.win.Blob(['x'], { type: 'video/mp4' });
  await h.win.runConversion(false);
  assert.deepEqual(log, [['start', 'film.mp4'], ['stop', undefined], ['start', 'film.mp4'], ['stop', 'film.mp4. Tippen zum Speichern.']]);
});
test('Abbrechen mitten in einem Video: es wartet wieder, Hinweise stehen in der Liste', async () => {
  let cancel = true;
  h.win.buildOutputBlob = async () => {
    if (cancel) { h.el('cancelBtn').click(); throw new Error('Abgebrochen.'); }
    h.get('resultNote = "Kleiner ging es nicht."');
    return new h.win.Blob(['x']);
  };
  await h.queue([await h.sample('mp4'), await h.sample('mov')], 'compress');
  assert.deepEqual(states(), ['waiting', 'waiting']);
  cancel = false;
  await h.win.runConversion(false);
  assert.match(rows()[0], /99 % kleiner\. Kleiner ging es nicht\./);
});
test('Während des Laufs alles entfernt: zurück zum Anfang', async () => {
  h.win.buildOutputBlob = async () => { h.get('queue.splice(0)'); return new h.win.Blob(['x']); };
  await h.queue([h.file('1', 'a.txt'), h.file('2', 'b.txt')], 'html');
  assert.equal(h.get('queueMode'), false);
});
test('Liste geleert, während Dateien noch geprüft werden: sie tauchen nicht wieder auf', async () => {
  const adding = h.win.handleFiles([h.file('1', 'a.txt'), h.file('2', 'b.txt')]);
  h.el('clearBtn').click();
  await adding;
  assert.equal(rows().length, 0);
});
test('Zeichnen läuft weiter, wenn die App mittendrin minimiert wird, und nie doppelt', async () => {
  let calls = 0;
  h.win.requestAnimationFrame(() => { calls++; });
  Object.defineProperty(h.doc, 'hidden', { configurable: true, value: true });
  h.doc.dispatchEvent(new h.win.Event('visibilitychange'));
  await h.tick(60);
  assert.equal(calls, 1);
});
