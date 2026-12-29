'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());

const handle = (st, name = 'out.html') => ({ name,
  createWritable: async () => ({ write: async b => st.written.push(b), close: async () => { st.closed = (st.closed || 0) + 1; } }) });

test('Konvertieren startet Download und zeigt Ergebnis', async () => {
  await h.run(await h.sample('txt'), 'html');
  assert.equal(h.st.clicks.length, 1);
  assert.equal(h.st.clicks[0].download, 'a.html');
  assert.equal(h.el('resultBox').style.display, 'block');
  assert.equal(h.el('directDownloadLink').textContent, 'Download: a.html');
  assert.match(h.el('resultTitle').textContent, /^Fertig \(\d/);
  assert.equal(h.el('status').textContent, 'Konvertiert: a.html');
  assert.equal(h.el('convertBtn').disabled, false);
});
test('Ohne Datei passiert beim Konvertieren nichts', async () => {
  await h.win.runConversion(false);
  assert.equal(h.el('status').textContent, '');
  assert.equal(h.st.clicks.length, 0);
});
test('Fehler beim Konvertieren erscheint in der Statuszeile, Buttons bleiben bedienbar', async () => {
  h.st.canvasMode = 'null';
  await h.run(await h.sample('png'), 'jpg');
  assert.match(h.el('status').textContent, /^Fehler: Bild zu groß/);
  assert.equal(h.el('convertBtn').disabled, false);
  assert.equal(h.get('lastOutputBlob'), null);
});
test('Zweite Konvertierung gibt die alte Blob-URL frei', async () => {
  const f = await h.sample('txt');
  await h.run(f, 'html'); await h.run(f, 'md');
  assert.ok(h.st.revoked.length >= 1);
  assert.equal(h.st.revoked[0], 'blob:mock/1');
});
test('Teilen-Button nur, wenn der Browser Dateien teilen kann', async () => {
  await h.run(await h.sample('txt'), 'md');
  assert.equal(h.el('shareBtn').style.display, 'none');
  h.nav('canShare', () => true);
  await h.run(await h.sample('txt'), 'md');
  assert.equal(h.el('shareBtn').style.display, 'block');
});
test('Teilen: übergibt die Datei; Abbruch/Fehler wird geschluckt; ohne Ergebnis no-op', async () => {
  h.el('shareBtn').click(); await h.tick();
  const shared = [];
  h.nav('canShare', () => true);
  h.nav('share', async d => { shared.push(d); });
  await h.run(await h.sample('txt'), 'md');
  h.el('shareBtn').click(); await h.tick();
  assert.equal(shared.length, 1);
  assert.equal(shared[0].files[0].name, 'a.md');
  assert.equal(shared[0].title, 'a.md');
  h.nav('share', async () => { throw new Error('abgebrochen'); });
  h.el('shareBtn').click(); await h.tick();
});
test('#45 Speichern unter: Dialog erst NACH der Konvertierung, Datei wird geschrieben', async () => {
  h.st.written = [];
  const order = [], file = await h.sample('txt'), read = file.arrayBuffer.bind(file);
  file.arrayBuffer = () => { order.push('gelesen'); return read(); };
  h.win.showSaveFilePicker = async o => { order.push('dialog'); h.st.opts = o; return handle(h.st); };
  await h.run(file, 'html', true);
  assert.equal(order.indexOf('dialog'), order.length - 1); // auch die Vorschau liest die Datei
  assert.equal(order[0], 'gelesen');
  assert.equal(h.st.opts.suggestedName, 'a.html');
  assert.deepEqual(h.plain(h.st.opts.types[0].accept), { 'text/html': ['.html'] });
  assert.equal(h.st.written.length, 1);
  assert.equal(h.st.closed, 1);
  assert.equal(h.st.clicks.length, 0);
  assert.match(h.el('status').textContent, /gespeichert: out\.html/);
});
test('#45 Speichern unter: schlägt die Konvertierung fehl, öffnet sich kein Dialog', async () => {
  let called = false;
  h.win.showSaveFilePicker = async () => { called = true; return handle(h.st); };
  await h.run(h.file('{kaputt', 'a.json'), 'csv', true);
  assert.equal(called, false);
  assert.match(h.el('status').textContent, /^Fehler: /);
});
test('#45 Speichern unter: nach langer Konvertierung verweist der Hinweis auf den Knopf am Ergebnis', async () => {
  let called = false;
  h.win.showSaveFilePicker = async () => { called = true; return handle(h.st); };
  h.nav('userActivation', { isActive: false });
  await h.run(await h.sample('txt'), 'html', true);
  assert.equal(called, false);
  assert.match(h.el('status').textContent, /Wähle jetzt unten den Speicherort/);
  assert.equal(h.el('resultSaveAsBtn').style.display, 'block');
});
test('Speichern unter: nach Abbruch im Dialog bleibt das Ergebnis verfügbar', async () => {
  h.win.showSaveFilePicker = async () => { const e = new Error('x'); e.name = 'AbortError'; throw e; };
  await h.run(await h.sample('txt'), 'html', true);
  assert.equal(h.el('status').textContent, 'Speichern abgebrochen.');
  assert.equal(h.el('resultBox').style.display, 'block');
  assert.equal(h.st.clicks.length, 0);
});
test('Speichern unter: anderer Dialogfehler → Download-Fallback', async () => {
  h.win.showSaveFilePicker = async () => { throw new Error('SecurityError'); };
  await h.run(await h.sample('txt'), 'html', true);
  assert.equal(h.st.clicks.length, 1);
  assert.match(h.el('status').textContent, /Download gestartet/);
});
test('Speichern unter ohne Dialog-Unterstützung → Download-Hinweis', async () => {
  await h.run(await h.sample('txt'), 'html', true);
  assert.equal(h.st.clicks.length, 1);
  assert.match(h.el('status').textContent, /Ordnerwahl hier nicht verfügbar/);
});
test('Speichern unter: PDF → Bild schlägt bei mehreren Seiten ein ZIP vor', async () => {
  h.st.written = [];
  h.win.showSaveFilePicker = async o => { h.st.opts = o; return handle(h.st); };
  h.st.pdfPages = [[{ str: 'a' }], [{ str: 'b' }]];
  await h.run(await h.sample('pdf'), 'png', true);
  assert.equal(h.st.opts.suggestedName, 'doc.zip');
  assert.equal(h.st.written.length, 1);
  assert.equal(h.st.clicks.length, 0);
});
test('Ergebnis „Speichern unter“: Erfolg, Abbruch, Fehler, ohne Dialog', async () => {
  h.el('resultSaveAsBtn').click(); await h.tick();           // noch kein Ergebnis → no-op
  await h.run(await h.sample('txt'), 'md');
  h.st.written = [];
  h.win.showSaveFilePicker = async o => { h.st.opts = o; return handle(h.st, 'x.md'); };
  h.el('resultSaveAsBtn').click(); await h.tick();
  assert.equal(h.st.written.length, 1);
  assert.equal(h.st.opts.suggestedName, 'a.md');
  assert.match(h.el('status').textContent, /Erfolgreich im gewählten Ordner gespeichert: x\.md/);
  h.win.showSaveFilePicker = async () => { const e = new Error('x'); e.name = 'AbortError'; throw e; };
  h.el('resultSaveAsBtn').click(); await h.tick();
  assert.equal(h.el('status').textContent, 'Speichern abgebrochen.');
  h.win.showSaveFilePicker = async () => { throw new Error('blockiert'); };
  const before = h.st.clicks.length;
  h.el('resultSaveAsBtn').click(); await h.tick();
  assert.equal(h.st.clicks.length, before + 1);
  assert.match(h.el('status').textContent, /blockiert/);
  delete h.win.showSaveFilePicker;
  h.el('resultSaveAsBtn').click(); await h.tick();
  assert.equal(h.st.clicks.length, before + 2);
});
test('Service Worker wird beim Laden registriert (Fehler egal)', async () => {
  const a = await load({ sw: true });
  a.win.dispatchEvent(new a.win.Event('load'));
  await a.tick();
  assert.ok(a.st.swRegs.includes('./sw.js'));
  a.finish();
  const b = await load({ sw: true, swFail: true });
  b.win.dispatchEvent(new b.win.Event('load'));
  await b.tick();
  assert.ok(b.st.swRegs.length >= 1);
  b.finish();
});
