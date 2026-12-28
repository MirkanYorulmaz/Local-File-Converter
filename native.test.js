'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());

function native(opts = {}) {
  const n = h.st.native = { writes: [], shares: [], saves: [], cache: new Set() };
  h.win.Capacitor = { isNativePlatform: () => !opts.web, Plugins: {
    Filesystem: { rmdir: async o => {
      if (o.path !== 'export' || o.directory !== 'CACHE' || !o.recursive) throw new Error('falscher Ordner');
      if (!n.cache.size) throw new Error('Directory does not exist');
      n.cache.clear();
    }, writeFile: async o => { n.writes.push(o); n.cache.add(o.path); return { uri: 'file:///cache/' + o.path }; },
      appendFile: async o => { n.writes.push(o); } },
    Share: { share: async o => {
      if (opts.cancel) throw new Error('Share canceled');
      if (opts.fail) throw new Error('kaputt');
      n.shares.push(o);
    } },
    SaveAs: { save: async o => {
      if (opts.fail) throw new Error('kein Platz');
      n.saves.push(o);
      return { saved: !opts.cancel };
    } } } };
  // Wie in der echten WebView: vorhanden, bricht aber immer ab
  h.win.showSaveFilePicker = async () => { const e = new Error('x'); e.name = 'AbortError'; throw e; };
}
const click = async id => { h.el(id).click(); await h.tick(); };
const shown = id => h.el(id).style.display !== 'none';

test('Android: Konvertieren zeigt nur „Speicherort wählen“ und „Teilen“', async () => {
  native();
  await h.run(await h.sample('txt'), 'html');
  assert.equal(h.el('status').textContent, 'Fertig: a.html');
  assert.equal(h.el('convertBtn').textContent, 'Konvertieren');
  assert.equal(shown('resultSaveAsBtn'), true);
  assert.equal(shown('shareBtn'), true);
  assert.equal(shown('saveAsBtn'), false);
  assert.equal(shown('directDownloadLink'), false);
  assert.equal(h.st.clicks.length, 0);
});
test('Android: „Speicherort wählen“ nutzt den Android-Dialog statt showSaveFilePicker', async () => {
  native();
  await h.run(await h.sample('txt'), 'html', true);
  await click('resultSaveAsBtn');
  const n = h.st.native;
  assert.equal(n.writes[0].path, 'export/a.html');
  assert.equal(n.writes[0].directory, 'CACHE');
  assert.match(Buffer.from(n.writes[0].data, 'base64').toString(), /<pre>Hallo Welt/);
  assert.deepEqual(h.plain(n.saves), [{ source: 'file:///cache/export/a.html', filename: 'a.html', mimeType: 'text/html' }]);
  assert.equal(h.el('status').textContent, 'Gespeichert: a.html');
});
test('Android: Abbrechen im Speicherdialog', async () => {
  native({ cancel: true });
  await h.run(await h.sample('txt'), 'md');
  await click('resultSaveAsBtn');
  assert.equal(h.el('status').textContent, 'Speichern abgebrochen.');
});
test('Android: Fehler beim Speichern und Teilen stehen in der Statuszeile', async () => {
  native({ fail: true });
  await h.run(await h.sample('txt'), 'md');
  await click('resultSaveAsBtn');
  assert.equal(h.el('status').textContent, 'Fehler: kein Platz');
  await click('shareBtn');
  assert.equal(h.el('status').textContent, 'Fehler: kaputt');
});
test('Android: „Teilen“ öffnet das Teilen-Menü, Abbrechen ist kein Fehler', async () => {
  native();
  await h.run(await h.sample('txt'), 'md');
  await click('shareBtn');
  assert.equal(h.st.native.shares[0].url, 'file:///cache/export/a.md');
  native({ cancel: true });
  await click('shareBtn');
  assert.equal(h.el('status').textContent, 'Fertig: a.md');
});
test('Android: Zwischendatei ist nach dem Speichern weg, auch bei Abbruch und Fehler', async () => {
  for (const opts of [{}, { cancel: true }, { fail: true }]) {
    native(opts);
    await h.run(await h.sample('txt'), 'md');
    await click('resultSaveAsBtn');
    assert.equal(h.st.native.writes.length, 1);
    assert.equal(h.st.native.cache.size, 0);
  }
});
test('Android: geteilte Datei bleibt lesbar und verschwindet bei der nächsten Ausgabe', async () => {
  native();
  await h.run(await h.sample('txt'), 'md');
  await click('shareBtn');
  assert.deepEqual([...h.st.native.cache], ['export/a.md']);
  await h.run(await h.sample('txt'), 'html');
  await click('shareBtn');
  assert.deepEqual([...h.st.native.cache], ['export/a.html']);
});
test('Android: App-Start leert die Zwischendateien', async () => {
  const calls = [];
  const a = await load({ capacitor: { isNativePlatform: () => true, Plugins: { Filesystem: { rmdir: async o => { calls.push(o.path); } } } } });
  assert.deepEqual(calls, ['export']);
  a.finish();
});
test('Android: große Dateien werden vollständig (in Blöcken) kodiert', async () => {
  native();
  const big = Buffer.alloc(7 * 1024 * 1024, 'abc defg');
  await h.run(h.file(big, 'gross.txt'), 'md');
  h.el('shareBtn').click();
  for (let i = 0; i < 200 && !h.st.native.shares.length; i++) await h.tick();
  const { writes, shares } = h.st.native;
  assert.equal(writes.length, 3);
  assert.ok(writes.every(w => w.path === 'export/gross.md' && w.directory === 'CACHE'));
  assert.ok(Buffer.concat(writes.map(w => Buffer.from(w.data, 'base64'))).equals(big));
  assert.equal(shares[0].url, 'file:///cache/export/gross.md');
});
test('Capacitor im Web (nicht nativ): normaler Download', async () => {
  native({ web: true });
  await h.run(await h.sample('txt'), 'md');
  assert.equal(h.st.clicks.length, 1);
  assert.equal(h.st.native.writes.length, 0);
  assert.equal(shown('directDownloadLink'), true);
  assert.equal(shown('resultSaveAsBtn'), true);
});
test('Browser ohne Speicherdialog: keine Knöpfe zur Ordnerwahl', async () => {
  await h.run(await h.sample('txt'), 'md');
  assert.equal(shown('saveAsBtn'), false);
  assert.equal(shown('resultSaveAsBtn'), false);
});
