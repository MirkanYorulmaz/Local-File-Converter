'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('./lib/jszip.min.js');
const { PDFDocument } = require('./lib/pdf-lib.min.js');
const { load, PNG } = require('./harness');
let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());
const conv = async (kind, target) => h.convert(await h.sample(kind), target);

test('PNG → JPG: weißer Hintergrund, Qualität aus dem Regler', async () => {
  h.el('qualityRange').value = '50';
  const b = await conv('png', 'jpg');
  assert.equal(b.type, 'image/jpeg');
  assert.deepEqual(h.st.ctxs[0].fills[0], ['style', '#fff']);
  assert.equal(h.st.toBlobCalls.at(-1).q, 0.5);
});
test('PNG → WEBP / PNG: transparent (kein Hintergrund)', async () => {
  assert.equal((await conv('png', 'webp')).type, 'image/webp');
  assert.equal(h.st.ctxs[0].fills.length, 0);
  assert.equal((await conv('jpg', 'png')).type, 'image/png');
});
test('Fehler: Browser kann Format nicht kodieren / Bild zu groß', async () => {
  h.st.canvasMode = 'wrongType';
  await assert.rejects(conv('png', 'webp'), /WEBP wird von diesem Gerät nicht unterstützt/);
  h.st.canvasMode = 'null';
  await assert.rejects(conv('png', 'jpg'), /zu groß/);
});
test('Bild kann nicht geladen werden → Fehlermeldung in der Statuszeile', async () => {
  h.st.imageFail = true;
  await h.run(await h.sample('png'), 'jpg');
  assert.match(h.el('status').textContent, /^Fehler: Bild kann nicht gelesen werden/);
});
test('Bild ohne Maße fällt auf 512×512 zurück', async () => {
  h.st.image = { w: 0, h: 0 };
  assert.match(await (await conv('png', 'svg')).text(), /viewBox="0 0 512 512"/);
});
test('PNG → BMP: gültiger 24-Bit-Header, BGR-Reihenfolge, Zeilen-Padding', async () => {
  h.st.image = { w: 3, h: 2 };
  const b = await h.bytes(await conv('png', 'bmp'));
  assert.equal(b.subarray(0, 2).toString(), 'BM');
  assert.equal(b.readUInt32LE(2), 78);          // 54 + 2 Zeilen à 12 Byte
  assert.equal(b.readUInt32LE(10), 54);
  assert.equal(b.readInt32LE(18), 3);
  assert.equal(b.readInt32LE(22), 2);
  assert.equal(b.readUInt16LE(28), 24);
  assert.deepEqual([...b.subarray(54, 57)], [30, 20, 10]);   // B, G, R
  assert.deepEqual([...b.subarray(63, 66)], [0, 0, 0]);       // Padding
  assert.deepEqual(h.st.ctxs[0].fills[0], ['style', '#fff']);
});
test('BMP ohne Padding bei Breite 4', async () => {
  h.st.image = { w: 4, h: 1 };
  assert.equal((await h.bytes(await conv('png', 'bmp'))).length, 54 + 12);
});
test('PNG → ICO: ICONDIR-Header mit eingebettetem 64×64-PNG', async () => {
  const b = await h.bytes(await conv('png', 'ico'));
  assert.equal(b.readUInt16LE(2), 1);
  assert.equal(b.readUInt16LE(4), 1);
  assert.equal(b[6], 64); assert.equal(b[7], 64);
  assert.equal(b.readUInt32LE(14), PNG.length);
  assert.equal(b.readUInt32LE(18), 22);
  assert.equal(b.length, 22 + PNG.length);
  assert.deepEqual(h.st.toBlobCalls.at(-1), { mime: 'image/png', q: undefined, w: 64, h: 64 });
});
test('PNG → SVG: eingebettetes Bild mit viewBox', async () => {
  const s = await (await conv('png', 'svg')).text();
  assert.match(s, /viewBox="0 0 4 3"/);
  assert.match(s, /href="data:image\/png;base64,AAAA"/);
});
test('SVG → TXT liefert den Quelltext', async () => {
  assert.match(await (await conv('svg', 'txt')).text(), /^<svg /);
});
test('Bild → PDF: eine Seite, Querformat/Hochformat je nach Bild', async () => {
  h.st.image = { w: 4000, h: 3000 };
  const a = await PDFDocument.load(await h.bytes(await conv('png', 'pdf')));
  assert.equal(a.getPageCount(), 1);
  assert.deepEqual(a.getPage(0).getSize(), { width: 842, height: 595 });
  h.st.image = { w: 3000, h: 4000 };
  const b = await PDFDocument.load(await h.bytes(await conv('jpg', 'pdf')));
  assert.deepEqual(b.getPage(0).getSize(), { width: 595, height: 842 });
});
test('Bild → DOCX: Bild eingebettet, Breite/Höhe begrenzt', async () => {
  h.st.image = { w: 3000, h: 2000 };
  const z = await JSZip.loadAsync(await h.bytes(await conv('png', 'docx')));
  assert.ok(z.file('word/media/image1.png'));
  const xml = await z.file('word/document.xml').async('string');
  assert.match(xml, /<wp:extent cx="5334000" cy="3556000"\/>/);
  assert.equal(h.st.toBlobCalls.at(-1).w, 1200);
  h.st.image = { w: 100, h: 4000 };
  const xml2 = await (await JSZip.loadAsync(await h.bytes(await conv('png', 'docx')))).file('word/document.xml').async('string');
  assert.ok(Number(xml2.match(/cy="(\d+)"/)[1]) <= 800 * 9525);
});
test('Alle Bildquellen lassen sich nach PNG wandeln', async () => {
  for (const k of ['png', 'jpg', 'gif', 'webp', 'bmp', 'svg']) assert.equal((await conv(k, 'png')).type, 'image/png');
});
