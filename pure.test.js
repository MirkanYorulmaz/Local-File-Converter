'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());

test('escapeXml maskiert alle XML-Sonderzeichen', () => {
  assert.equal(h.win.escapeXml(`<a href="x">&'</a>`), '&lt;a href=&quot;x&quot;&gt;&amp;&apos;&lt;/a&gt;');
});
test('escapeHtml maskiert HTML (XSS)', () => {
  assert.equal(h.win.escapeHtml(`<img src=x onerror="a">&'`), '&lt;img src=x onerror=&quot;a&quot;&gt;&amp;&#39;');
});
test('parseCsv: Semikolon, Komma, Tab', () => {
  assert.deepEqual(h.plain(h.win.parseCsv('a;b\n1;2')), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(h.plain(h.win.parseCsv('a,b\n1,2')), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(h.plain(h.win.parseCsv('a\tb\n1\t2')), [['a', 'b'], ['1', '2']]);
});
test('parseCsv: Anführungszeichen, CRLF, leere Zeilen, leere Eingabe', () => {
  assert.deepEqual(h.plain(h.win.parseCsv('a,b\r\n"x,1","y ""q"""\r\n')), [['a', 'b'], ['x,1', 'y "q"']]);
  assert.deepEqual(h.plain(h.win.parseCsv('a;b\n\n1;2')), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(h.plain(h.win.parseCsv('a;b\r1;2')), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(h.plain(h.win.parseCsv('')), []);
});
test('toCsv: Quoting von Trennzeichen und Anführungszeichen', () => {
  assert.equal(h.get('toCsv')([['a', 'b;c'], ['x"y', 1]]), 'a;"b;c"\r\n"x""y";1');
});
test('htmlToText entfernt Skripte und trennt Blöcke', () => {
  assert.equal(h.get('htmlToText')('<h1>T</h1><p>a</p><script>x()</script><p>b</p>'), 'T\na\nb');
});
test('htmlToMd maskiert Backslashes in Linkziel und Linktitel', () => {
  const md = h.get('htmlToMd')('<p><a href="a\\" title="C:\\">x</a></p>');
  assert.equal(md, '[x](a\\\\ "C:\\\\")');
  assert.match(h.win.marked.parse(md), /title="C:\\"/);
});
test('htmlToMd erzeugt Markdown', () => {
  assert.equal(h.get('htmlToMd')('<h1>Titel</h1><p>Text <strong>fett</strong></p>'), '# Titel\n\nText **fett**');
});
test('wrapHtml liefert vollständiges Dokument mit UTF-8', () => {
  const r = h.get('wrapHtml')('<p>x</p>');
  assert.match(r, /^<!DOCTYPE html>/);
  assert.match(r, /<meta charset="utf-8">/);
  assert.match(r, /<body><p>x<\/p><\/body>/);
});
test('readText: UTF-8, Windows-1252-Fallback, BOM', async () => {
  const rt = h.get('readText');
  assert.equal(await rt(h.file('Grüße', 'a.txt')), 'Grüße');
  assert.equal(await rt(h.file(Buffer.from([0x47, 0xfc, 0x72]), 'a.txt')), 'Gür');
  assert.equal(await rt(h.file(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('ab')]), 'a.txt')), 'ab');
});
test('Dateigröße in Byte, KB und MB', () => {
  assert.equal(h.win.formatSize(0), '0 Byte');
  assert.equal(h.win.formatSize(42), '42 Byte');
  assert.equal(h.win.formatSize(1536), '1,5 KB');
  assert.equal(h.win.formatSize(2.5 * 1024 * 1024), '2,50 MB');
});
