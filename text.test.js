'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('./lib/jszip.min.js');
const { PDFDocument } = require('./lib/pdf-lib.min.js');
const { load } = require('./harness');
let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());

const text = async b => (await h.bytes(b)).toString('utf8').replace(/^\uFEFF/, ''); // BOM: siehe regression.test.js
const zipText = async (b, name) => (await JSZip.loadAsync(await h.bytes(b))).file(name).async('string');
const conv = async (kind, target, content) => {
  const f = content === undefined ? await h.sample(kind) : h.file(content, 'x.' + kind);
  return h.convert(f, target);
};

test('MD → HTML rendert Markdown (volles Dokument mit UTF-8)', async () => {
  const r = await text(await conv('md', 'html'));
  assert.match(r, /<h1[^>]*>Titel<\/h1>/);
  assert.match(r, /<strong>fett<\/strong>/);
  assert.match(r, /<meta charset="utf-8">/);
});
test('MD → HTML entfernt Skripte, behält Formatierung, Links und Bilder', async () => {
  const r = await text(await conv('md', 'html', ['# Titel', '**fett** [gut](https://example.com) [böse](javascript:alert(1))',
    '<script>alert(1)</script>', '<img src="bild.png" onerror="alert(1)">', '<a href=" java&#10;script:alert(1)">x</a>',
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>', '<svg><a xlink:href="javascript:alert(1)"><text>y</text></a></svg>'].join('\n\n')));
  assert.doesNotMatch(r, /<script|<iframe|onerror|javascript:|alert/i);
  assert.match(r, /<strong>fett<\/strong>/);
  assert.match(r, /<a href="https:\/\/example\.com">gut<\/a>/);
  assert.match(r, /<img src="bild\.png">/);
  assert.match(r, /Content-Security-Policy" content="script-src 'none'/);
});
test('DOCX → HTML entfernt javascript:-Links', async () => {
  const zip = await JSZip.loadAsync(await h.bytes(await h.win.textToDocxBlob('Link')));
  const ns = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  zip.file('word/document.xml', (await zip.file('word/document.xml').async('string'))
    .replace('<w:document', '<w:document ' + ns).replace('<w:r>', '<w:hyperlink r:id="r1"><w:r>').replace('</w:r>', '</w:r></w:hyperlink>'));
  zip.file('word/_rels/document.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="javascript:alert(1)" TargetMode="External"/></Relationships>');
  const r = await text(await conv('docx', 'html', await zip.generateAsync({ type: 'nodebuffer' })));
  assert.match(r, /<a>Link<\/a>/);
  assert.doesNotMatch(r, /javascript:/);
});
test('MD → TXT entfernt Markdown-Zeichen', async () => {
  const r = await text(await conv('md', 'txt'));
  assert.match(r, /Titel/);
  assert.doesNotMatch(r, /[#*]/);
});
test('HTML → TXT/MD entfernt bzw. wandelt Tags', async () => {
  assert.doesNotMatch(await text(await conv('html', 'txt')), /</);
  assert.match(await text(await conv('html', 'md')), /^# Titel/);
});
test('TXT → MD / HTML', async () => {
  assert.equal(await text(await conv('txt', 'md')), 'Hallo Welt\nZeile 2');
  assert.match(await text(await conv('txt', 'html')), /<pre>Hallo Welt\nZeile 2<\/pre>/);
});
test('TXT/MD/HTML → DOCX ist ein gültiges Word-Paket mit Text', async () => {
  for (const k of ['txt', 'md', 'html']) {
    const doc = await zipText(await conv(k, 'docx'), 'word/document.xml');
    assert.match(doc, /<w:t xml:space="preserve">/);
    assert.match(doc, /Titel|Hallo Welt/);
  }
});
test('DOCX-Text wird maskiert (XML-Sonderzeichen)', async () => {
  const doc = await zipText(await h.win.textToDocxBlob('a < b & "c"'), 'word/document.xml');
  assert.match(doc, /a &lt; b &amp; &quot;c&quot;/);
});
test('TXT → PDF: gültiges PDF, bricht lange Texte um, Unicode ohne Fehler', async () => {
  const one = await PDFDocument.load(await h.bytes(await conv('txt', 'pdf', 'Grüße „Welt“ – 5 € Привет')));
  assert.equal(one.getPageCount(), 1);
  const many = await PDFDocument.load(await h.bytes(await conv('txt', 'pdf', 'Zeile\n'.repeat(120))));
  assert.ok(many.getPageCount() >= 2);
  const word = await PDFDocument.load(await h.bytes(await conv('txt', 'pdf', 'x'.repeat(600) + ' kurz\t\u0001Tab')));
  assert.ok(word.getPageCount() >= 1);
  const empty = await PDFDocument.load(await h.bytes(await conv('txt', 'pdf', '')));
  assert.equal(empty.getPageCount(), 1);
});
test('MD → PDF', async () => {
  const b = await h.bytes(await conv('md', 'pdf'));
  assert.equal(b.subarray(0, 5).toString(), '%PDF-');
});
test('CSV → JSON / HTML / TXT', async () => {
  const j = JSON.parse(await text(await conv('csv', 'json', 'name;alter\nAnna;30\nBen')));
  assert.deepEqual(j, [{ name: 'Anna', alter: '30' }, { name: 'Ben', alter: '' }]);
  const t = await text(await conv('csv', 'html', 'a;b\n<x>;2'));
  assert.match(t, /<th>a<\/th>/);
  assert.match(t, /<td>&lt;x&gt;<\/td>/);
  assert.equal(await text(await conv('csv', 'txt', 'a;b\n1;2')), 'a\tb\n1\t2');
});
test('JSON → CSV (Union der Schlüssel, verschachtelt, null)', async () => {
  const r = await text(await conv('json', 'csv', '[{"a":1,"b":{"x":2}},{"a":3,"c":"t;x"},{"a":null}]'));
  assert.equal(r, 'a;b;c\r\n1;"{""x"":2}";\r\n3;;"t;x"\r\n;;');
  assert.equal(await text(await conv('json', 'csv', '{"a":1}')), 'a\r\n1');
});
test('JSON → CSV entschärft Formeln, lässt Zahlen aber unverändert', async () => {
  const csv = async v => (await text(await conv('json', 'csv', JSON.stringify([{ a: v }])))).slice(3);
  for (const f of ['=1+1', '+A1', '-A1', '@SUM(A1)', '\t=1']) assert.equal(await csv(f), "'" + f);
  assert.equal(await csv('=A1&"x"'), `"'=A1&""x"""`);
  assert.equal(await csv('x\r=1'), '"x\r=1"');
  for (const n of [-5, -1.5, -1e-7, '+49', 'a=b']) assert.equal(await csv(n), String(n));
  assert.equal(await csv('-3,5'), '"-3,5"');
  assert.equal(await text(await conv('json', 'csv', '{"=x":1}')), "'=x\r\n1");
});
test('JSON → CSV verliert keine einfachen Werte, null oder fremde Schlüssel', async () => {
  const csv = async v => text(await conv('json', 'csv', v));
  assert.equal(await csv('[1,"x",null,true]'), 'Wert\r\n1\r\nx\r\n\r\ntrue');
  assert.equal(await csv('[{"a":1},null,5]'), 'a;Wert\r\n1;\r\n;\r\n;5');
  assert.equal(await csv('"abc"'), 'Wert\r\nabc');
  assert.equal(await csv('null'), 'Wert\r\n');
  assert.equal(await csv('[[1,2],[3,4]]'), '0;1\r\n1;2\r\n3;4');
  assert.equal(await csv('[{"constructor":1},{"b":2}]'), 'constructor;b\r\n1;\r\n;2');
});
test('JSON: lange IDs und Nachkommastellen werden nicht gerundet', async () => {
  const src = '[{"id":12345678901234567890,"preis":1.50,"tief":{"id":98765432109876543210}},12345678901234567891]';
  assert.equal(await text(await conv('json', 'csv', src)),
    'id;preis;tief;Wert\r\n12345678901234567890;1.50;"{""id"":98765432109876543210}";\r\n;;;12345678901234567891');
  assert.match(await text(await conv('json', 'txt', src)), /"id": 12345678901234567890,\n\s+"preis": 1\.50/);
});
test('CSV → JSON behält doppelte, namenlose und überzählige Spalten', async () => {
  const json = async v => JSON.parse(await text(await conv('csv', 'json', v)));
  assert.deepEqual(await json('a;a;a_2;a\n1;2;3;4'), [{ a: '1', a_3: '2', a_2: '3', a_4: '4' }]);
  assert.deepEqual(await json('a;;b\n1;2;3;4'), [{ a: '1', 'Spalte 2': '2', b: '3', 'Spalte 4': '4' }]);
  assert.deepEqual(await json('Spalte 2;\n1;2'), [{ 'Spalte 2': '1', 'Spalte 2_2': '2' }]);
  assert.deepEqual(await json('a;b;\n1;2;\n3'), [{ a: '1', b: '2' }, { a: '3', b: '' }]);
  assert.deepEqual(await json(''), []);
});
test('CSV: Zollzeichen im Feld und Trennzeichen in Anführungszeichen verschieben nichts', async () => {
  const json = async v => JSON.parse(await text(await conv('csv', 'json', v)));
  assert.deepEqual(await json('Artikel;Preis\nMonitor 27";200\nKabel;5'), [{ Artikel: 'Monitor 27"', Preis: '200' }, { Artikel: 'Kabel', Preis: '5' }]);
  assert.deepEqual(await json('"x,y,z";b\n1;2'), [{ 'x,y,z': '1', b: '2' }]);
  assert.deepEqual(await json('a; "b;c"\n1;2'), [{ a: '1', ' b;c': '2' }]);
});
test('JSON → TXT / HTML (formatiert); ungültiges JSON wirft', async () => {
  assert.equal(await text(await conv('json', 'txt', '{"a":1}')), '{\n  "a": 1\n}');
  assert.match(await text(await conv('json', 'html', '{"a":1}')), /<pre>/);
  await assert.rejects(conv('json', 'txt', '{kaputt'), /JSON|Unexpected|Expected/);
});
test('ZIP: Originaldatei wird verpackt', async () => {
  const b = await h.convert(await h.sample('txt'), 'zip');
  assert.equal(await zipText(b, 'a.txt'), 'Hallo Welt\nZeile 2');
});
test('DOCX → TXT / HTML / MD (Round-Trip mit mammoth)', async () => {
  const f = await h.sample('docx');
  assert.match(await text(await h.convert(f, 'txt')), /Überschrift/);
  const html = await text(await h.convert(f, 'html'));
  assert.match(html, /<p>Überschrift<\/p>/);
  assert.match(html, /<meta charset="utf-8">/);
  assert.match(await text(await h.convert(f, 'md')), /Überschrift/);
});
test('Nicht unterstützte Kombination wirft verständlichen Fehler', async () => {
  await h.pick(h.file('x', 'tabelle.xlsx'));
  await assert.rejects(h.win.buildOutputBlob('pdf'), /Konvertierung xlsx -> pdf wird nicht unterstützt/);
});
