'use strict';
// iPhone, iPad und Mac: Speichern über das Teilen-Menü, Installationshinweis, WEBP-Ersatz.
// Der echte WEBP-Encoder läuft in browser.test.js.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const MAC_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());
const shown = id => h.el(id).style.display !== 'none';

function iphone() {
  const shared = [];
  h.nav('userAgent', IPHONE);
  h.nav('canShare', () => true);
  h.nav('share', async d => { shared.push(...d.files.map(f => f.name)); });
  return shared;
}

test('iPhone: nach dem Konvertieren kein Download, sondern „Sichern oder teilen“', async () => {
  const shared = iphone();
  await h.run(await h.sample('txt'), 'html');
  assert.equal(h.st.clicks.length, 0);
  assert.equal(h.el('status').textContent, 'Fertig: a.html');
  assert.equal(h.el('convertBtn').textContent, 'Konvertieren');
  assert.equal(h.el('shareBtn').textContent, 'Sichern oder teilen');
  assert.ok(!h.el('shareBtn').classList.contains('secondary'));
  assert.ok(shown('shareBtn') && shown('directDownloadLink'));
  h.el('shareBtn').click(); await h.tick();
  assert.deepEqual(shared, ['a.html']);
});
test('iPhone: als installierte App ohne Download-Link', async () => {
  iphone();
  h.nav('standalone', true);
  await h.run(await h.sample('txt'), 'html');
  assert.ok(shown('shareBtn') && !shown('directDownloadLink'));
});
test('iPhone: Warteschlange teilt das ZIP, bei abgelaufener Geste als Download', async () => {
  const shared = iphone();
  await h.queue([await h.sample('txt'), await h.sample('md')], 'html');
  assert.ok(shown('zipBtn') && !shown('folderBtn'));
  assert.equal(h.el('shareBtn').textContent, 'Alle sichern oder teilen');
  h.el('zipBtn').click(); await h.tick(100);
  assert.deepEqual(shared, ['konvertiert.zip']);
  assert.equal(h.st.clicks.length, 0);
  const fail = name => h.nav('share', async () => { throw Object.assign(new Error(name), { name }); });
  fail('AbortError');
  h.el('zipBtn').click(); await h.tick(100);
  assert.equal(h.el('status').textContent, 'Speichern abgebrochen.');
  assert.equal(h.st.clicks.length, 0);
  fail('NotAllowedError');
  h.el('zipBtn').click(); await h.tick(100);
  assert.equal(h.st.clicks[0].download, 'konvertiert.zip');
});
test('iPhone: Zusammenschneiden startet keinen Download', async () => {
  iphone();
  await h.win.handleFiles([await h.sample('txt'), await h.sample('txt')]);
  await h.win.switchMode('merge');
  h.el('targetFormat').value = 'txt';
  await h.win.runConversion(false);
  assert.match(h.el('status').textContent, /^Zusammengeschnitten/);
  assert.equal(h.st.clicks.length, 0);
});
test('Installationshinweis nur in Safari und nur, solange die App nicht installiert ist', () => {
  const hint = () => { h.win.showInstallHint(); return shown('installHint') ? h.el('installHint').textContent : ''; };
  assert.equal(hint(), '');
  h.nav('userAgent', IPHONE);
  assert.match(hint(), /Zum Home-Bildschirm/);
  h.nav('standalone', true);
  assert.equal(hint(), '');
  h.nav('standalone', false);
  h.nav('userAgent', MAC_CHROME);
  assert.equal(hint(), '');
  h.nav('userAgent', MAC);
  assert.match(hint(), /Zum Dock/);
  h.nav('platform', 'MacIntel'); h.nav('maxTouchPoints', 5); // iPad
  assert.match(hint(), /Zum Home-Bildschirm/);
});
test('WEBP-Ersatz: Worker liefert das Bild, Fehler werden gemeldet', async () => {
  h.st.canvasMode = 'wrongType'; // Safari liefert PNG statt WEBP
  const log = [];
  let answer = () => new h.win.Blob(['webp'], { type: 'image/webp' });
  h.win.MessageChannel = class { constructor() { this.port1 = { close() {} }; this.port2 = { postMessage: data => this.port1.onmessage({ data }) }; } };
  h.win.Worker = class {
    constructor(url) { log.push(url); }
    addEventListener(type, f) { this.fail = f; }
    postMessage(m, [, port]) { log.push(m.quality); const a = answer(); if (a === 'kaputt') this.fail(new Error(a)); else port.postMessage(a); }
    terminate() { log.push('beendet'); }
  };
  const run = async () => h.convert(await h.sample('png'), 'webp');
  assert.equal((await run()).type, 'image/webp');
  const calls = h.st.toBlobCalls.length;
  await run();
  assert.equal(h.st.toBlobCalls.length, calls); // zweites Mal gleich zum Worker
  assert.deepEqual(log, ['./lib/webp/worker.js', 92, 92]);
  answer = () => null;
  await assert.rejects(run(), /zu groß/);
  answer = () => 'kaputt';
  await assert.rejects(run(), /WEBP wird von diesem Gerät nicht unterstützt/);
  assert.equal(log.at(-1), 'beendet');
});
