'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());

function native(opts = {}) {
  const n = h.st.native = { writes: [], shares: [] };
  h.win.Capacitor = { isNativePlatform: () => opts.web ? false : true, Plugins: {
    Filesystem: { writeFile: async o => { n.writes.push(o); return { uri: 'file:///cache/' + o.path }; } },
    Share: { share: async o => {
      if (opts.cancel) throw new Error('Share canceled');
      if (opts.fail) throw new Error('kaputt');
      n.shares.push(o);
    } } } };
}

test('Android: Konvertieren schreibt in den Cache und öffnet das Teilen-Menü', async () => {
  native();
  await h.run(await h.sample('txt'), 'html');
  const n = h.st.native;
  assert.equal(n.writes[0].path, 'a.html');
  assert.equal(n.writes[0].directory, 'CACHE');
  assert.match(Buffer.from(n.writes[0].data, 'base64').toString(), /<pre>Hallo Welt/);
  assert.equal(n.shares[0].url, 'file:///cache/a.html');
  assert.equal(h.st.clicks.length, 0);
  assert.match(h.el('status').textContent, /^Fertig: a\.html/);
  assert.equal(h.el('shareBtn').style.display, 'block');
});
test('Android: große Dateien werden vollständig (in Blöcken) kodiert', async () => {
  native();
  const big = Buffer.alloc(100000, 'ab');
  await h.run(h.file(big, 'gross.txt'), 'md');
  assert.deepEqual(Buffer.from(h.st.native.writes[0].data, 'base64'), big);
});
test('Android: Abbrechen im Teilen-Menü ist kein Fehler', async () => {
  native({ cancel: true });
  await h.run(await h.sample('txt'), 'md');
  assert.match(h.el('status').textContent, /^Fertig/);
});
test('Android: echter Plugin-Fehler erscheint in der Statuszeile', async () => {
  native({ fail: true });
  await h.run(await h.sample('txt'), 'md');
  assert.equal(h.el('status').textContent, 'Fehler: kaputt');
});
test('Android: „Speichern unter“ und „Teilen“ nutzen das Teilen-Menü', async () => {
  native();
  await h.run(await h.sample('txt'), 'md', true);       // kein showSaveFilePicker im WebView
  assert.equal(h.st.native.shares.length, 1);
  h.el('resultSaveAsBtn').click(); await h.tick();
  assert.equal(h.st.native.shares.length, 2);
  h.el('shareBtn').click(); await h.tick();
  assert.equal(h.st.native.shares.length, 3);
  assert.equal(h.st.clicks.length, 0);
});
test('Capacitor im Web (nicht nativ): normaler Download', async () => {
  native({ web: true });
  await h.run(await h.sample('txt'), 'md');
  assert.equal(h.st.clicks.length, 1);
  assert.equal(h.st.native.writes.length, 0);
});
