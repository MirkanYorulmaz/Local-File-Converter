'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('./lib/jszip.min.js');
const { load } = require('./harness');
let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());
const text = async b => (await h.bytes(b)).toString('utf8');

test('PDF → TXT behält Seitenmarken und Zeilenumbrüche', async () => {
  h.st.pdfPages = [[{ str: 'Hallo', hasEOL: true }, { str: 'Welt' }], [{ str: 'Seite zwei' }]];
  const t = await text(await h.convert(await h.sample('pdf'), 'txt'));
  assert.match(t, /^--- Seite 1 ---\nHallo\n Welt/);
  assert.match(t, /--- Seite 2 ---\nSeite zwei$/);
});
test('PDFs werden ohne eval geöffnet', async () => {
  for (const t of ['txt', 'png']) {
    h.st.pdfOptions = null;
    await h.convert(await h.sample('pdf'), t);
    assert.equal(h.st.pdfOptions.isEvalSupported, false);
  }
});
test('PDF → MD / HTML / DOCX', async () => {
  const f = await h.sample('pdf');
  assert.match(await text(await h.convert(f, 'md')), /Hallo Welt/);
  const html = await text(await h.convert(f, 'html'));
  assert.match(html, /<pre>[\s\S]*Hallo Welt/);
  assert.match(html, /<meta charset="utf-8">/);
  const z = await JSZip.loadAsync(await h.bytes(await h.convert(f, 'docx')));
  assert.match(await z.file('word/document.xml').async('string'), /Hallo Welt/);
});
test('Gescanntes PDF ohne Text: klare Fehlermeldung mit Hinweis', async () => {
  h.st.pdfPages = [[]];
  await assert.rejects(h.convert(await h.sample('pdf'), 'txt'), /Kein Text gefunden.*PDF → PNG\/JPG/);
});
test('PDF → PNG: eine Seite = ein Bild (2× Auflösung, weißer Grund)', async () => {
  await h.run(await h.sample('pdf'), 'png');
  assert.equal(h.el('directDownloadLink').download, 'doc.png');
  assert.deepEqual(h.st.toBlobCalls[0], { mime: 'image/png', q: 0.92, w: 100, h: 140 });
  assert.deepEqual(h.st.ctxs[0].fills[0], ['style', '#fff']);
});
test('PDF → JPG: mehrere Seiten als ZIP (Endung wird .zip)', async () => {
  h.st.pdfPages = [[{ str: 'a' }], [{ str: 'b' }]];
  await h.run(await h.sample('pdf'), 'jpg');
  assert.equal(h.el('directDownloadLink').download, 'doc.zip');
  assert.equal(h.st.toBlobCalls[0].mime, 'image/jpeg');
  const z = await JSZip.loadAsync(await h.bytes(h.get('lastOutputBlob')));
  assert.deepEqual(Object.keys(z.files).sort(), ['doc_001.jpg', 'doc_002.jpg']);
  assert.match(h.el('status').textContent, /Konvertiert: doc\.zip/);
});
