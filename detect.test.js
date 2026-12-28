'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { load, PNG, JPEG } = require('./harness');
let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());
const det = f => h.win.detectFormat(f);

test('Magic Bytes: PNG, JPG, PDF, GIF, WEBP, BMP', async () => {
  assert.equal(await det(h.file(PNG, 'x.bin')), 'png');
  assert.equal(await det(h.file(JPEG, 'x.bin')), 'jpg');
  assert.equal(await det(h.file('%PDF-1.7', 'x.bin')), 'pdf');
  assert.equal(await det(h.file('GIF89a', 'x.bin')), 'gif');
  assert.equal(await det(await h.sample('webp')), 'webp');
  assert.equal(await det(await h.sample('bmp')), 'bmp');
});
test('Magic Bytes: Videos, aber weder HEIC-Bilder noch Tondateien', async () => {
  for (const k of ['mp4', 'mov', 'webm', 'mkv']) assert.equal(await det(await h.sample(k)), k);
  assert.equal(await det(h.file('\0\0\0\x18ftypheic', 'a.heic')), 'heic');
  assert.equal(await det(h.file('\0\0\0\x18ftypM4A ', 'a.m4a')), 'm4a');
});
test('Magic Bytes haben Vorrang vor der Endung', async () => {
  assert.equal(await det(h.file(PNG, 'foto.jpg')), 'png');
});
test('Regression: Text, der mit "BM" beginnt, ist kein BMP', async () => {
  assert.equal(await det(h.file('BMW 320 Preisliste', 'liste.txt')), 'txt');
});
test('RIFF ohne WEBP-Kennung ist kein WEBP', async () => {
  assert.equal(await det(h.file('RIFF....WAVE', 'ton.wav')), 'wav');
});
test('DOCX nur mit ZIP-Kennung und Endung', async () => {
  const zip = Buffer.from([0x50, 0x4b, 3, 4, 0, 0]);
  assert.equal(await det(h.file(zip, 'a.docx')), 'docx');
  assert.equal(await det(h.file(zip, 'a.xlsx')), 'xlsx');
});
test('Endungs-Aliase und Großschreibung', async () => {
  assert.equal(await det(h.file('x', 'a.jpeg')), 'jpg');
  assert.equal(await det(h.file('x', 'a.jpe')), 'jpg');
  assert.equal(await det(h.file('x', 'a.markdown')), 'md');
  assert.equal(await det(h.file('x', 'a.htm')), 'html');
  assert.equal(await det(h.file('{}', 'DATA.JSON')), 'json');
});
test('Ohne Endung: MIME-Typ als Rückfall, sonst "unbekannt"', async () => {
  assert.equal(await det(h.file('a;b', 'download', 'text/csv')), 'csv');
  assert.equal(await det(h.file('<svg/>', 'bild', 'image/svg+xml')), 'svg');
  assert.equal(await det(h.file('x', 'README')), 'unbekannt');
  assert.equal(await det(h.file('x', 'README', 'application/x-foo')), 'unbekannt');
});

test('Auswahl: Infoanzeige, Vorschau, Zielformate', async () => {
  const f = await h.pick(await h.sample('png'));
  assert.match(h.el('fileInfo').textContent, /bild\.png/);
  assert.match(h.el('fileInfo').textContent, /PNG/);
  assert.match(h.el('fileInfo').textContent, /32 Byte/);
  const img = h.el('previewBox').querySelector('img');
  assert.ok(img);
  img.onload();
  assert.equal(h.st.revoked.length, 1);
  const opts = [...h.el('targetFormat').options].map(o => o.value);
  assert.deepEqual(opts, h.plain(h.get('TARGET_MAP').png));
  assert.equal(h.el('targetFormat').disabled, false);
  assert.equal(h.get('currentFile'), f);
});
test('Auswahl: Dateinamen werden maskiert (XSS)', async () => {
  await h.pick(h.file('x', '<img src=x onerror=alert(1)>.txt'));
  assert.equal(h.el('fileInfo').querySelector('img'), null);
  assert.match(h.el('fileInfo').innerHTML, /&lt;img/);
});
test('Auswahl: große Datei zeigt MB, Textdatei keine Vorschau', async () => {
  await h.pick(h.file(Buffer.alloc(2 * 1024 * 1024), 'gross.txt'));
  assert.match(h.el('fileInfo').textContent, /2,00 MB/);
  assert.equal(h.el('previewBox').querySelector('img'), null);
});
test('Auswahl: unbekanntes Format sperrt die Buttons', async () => {
  await h.pick(h.file('x', 'tabelle.xlsx'));
  assert.equal(h.el('targetFormat').disabled, true);
  assert.equal(h.el('convertBtn').disabled, true);
  assert.equal(h.el('saveAsBtn').disabled, true);
  assert.equal(h.el('qualityRow').style.display, 'none');
  assert.match(h.el('targetFormat').innerHTML, /Keine Zielformate/);
});
test('Schnell nacheinander gewählt: Die zuletzt gewählte Datei gewinnt', async () => {
  const slow = h.file('# x', 'langsam.md'), slice = slow.slice.bind(slow);
  slow.slice = (...a) => ({ arrayBuffer: async () => { await h.tick(50); return slice(...a).arrayBuffer(); } });
  const first = h.win.handleSelectedFile(slow);
  await h.pick(h.file('{}', 'schnell.json'));
  await first;
  assert.equal(h.get('currentFile').name, 'schnell.json');
  assert.equal(h.get('detectedFormat'), 'json');
  assert.match(h.el('fileInfo').textContent, /schnell\.json/);
});
test('Ohne Datei passiert nichts', async () => {
  await h.win.handleSelectedFile(undefined);
  assert.equal(h.get('currentFile'), null);
});
test('Qualitätsregler nur bei JPG/WEBP, Anzeige aktualisiert sich', async () => {
  await h.pick(await h.sample('png'));
  const sel = h.el('targetFormat');
  sel.value = 'jpg'; sel.dispatchEvent(new h.win.Event('change'));
  assert.equal(h.el('qualityRow').style.display, 'flex');
  sel.value = 'png'.length ? 'webp' : ''; sel.dispatchEvent(new h.win.Event('change'));
  assert.equal(h.el('qualityRow').style.display, 'flex');
  sel.value = 'bmp'; sel.dispatchEvent(new h.win.Event('change'));
  assert.equal(h.el('qualityRow').style.display, 'none');
  const r = h.el('qualityRange'); r.value = '70'; r.dispatchEvent(new h.win.Event('input'));
  assert.equal(h.el('qualityVal').textContent, '70 %');
});
test('Datei-Eingabe (change) lädt die Datei', async () => {
  const input = h.el('fileInput');
  Object.defineProperty(input, 'files', { value: [h.file('abc', 'neu.txt')] });
  input.dispatchEvent(new h.win.Event('change'));
  await h.tick();
  assert.match(h.el('fileInfo').textContent, /neu\.txt/);
});
test('Drag & Drop: Hervorhebung und Datei übernehmen', async () => {
  const z = h.el('dropZone');
  z.dispatchEvent(new h.win.Event('dragover', { cancelable: true }));
  assert.ok(z.classList.contains('dragover'));
  z.dispatchEvent(new h.win.Event('dragleave'));
  assert.ok(!z.classList.contains('dragover'));
  const empty = new h.win.Event('drop', { cancelable: true }); empty.dataTransfer = { files: [] };
  z.dispatchEvent(empty);
  assert.equal(h.get('currentFile'), null);
  const ev = new h.win.Event('drop', { cancelable: true }); ev.dataTransfer = { files: [h.file('x', 'drop.txt')] };
  z.dispatchEvent(ev);
  await h.tick();
  assert.match(h.el('fileInfo').textContent, /drop\.txt/);
});
