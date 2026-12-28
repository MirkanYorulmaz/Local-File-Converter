'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { load, PNG } = require('./harness');
let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());

// Die Vorschau läuft neben der Konvertierung her, deshalb hier auf ihr Ende warten
async function settled(id) {
  for (let i = 0; i < 200; i++) {
    if (!/wird geladen/.test(h.el(id).textContent)) return h.el(id);
    await h.tick(10);
  }
  throw new Error('Vorschau wird nicht fertig');
}
const before = async f => { await h.pick(f); return settled('previewBox'); };
const after = async (f, target) => { await h.run(f, target); return settled('resultPreview'); };
const button = box => box.querySelector('button');

test('Vorher: jedes Quellformat bekommt eine Vorschau', async () => {
  for (const src of Object.keys(h.plain(h.get('TARGET_MAP')))) {
    const box = await before(await h.sample(src));
    assert.match(box.textContent, /^Vorher/, src);
    assert.ok(button(box), `${src}: ${box.textContent}`);
  }
});
test('Nachher: jedes Zielformat bekommt eine Vorschau', async () => {
  const map = h.plain(h.get('TARGET_MAP')), done = new Set();
  for (const [src, targets] of Object.entries(map)) for (const t of targets) {
    if (done.has(t) || src.match(/^(mp4|mov|webm|mkv)$/)) continue; // siehe tabs.test.js
    done.add(t);
    const box = await after(await h.sample(src), t);
    assert.match(box.textContent, /^Nachher/, t);
    assert.ok(button(box), `${src} → ${t}: ${box.textContent}`);
  }
});
test('Unbekanntes Format: keine Vorschau', async () => {
  assert.equal((await before(h.file('x', 'a.xyz'))).children.length, 0);
});
test('Neue Datei entfernt die Vorschau des alten Ergebnisses', async () => {
  await after(await h.sample('txt'), 'md');
  await before(await h.sample('csv'));
  assert.equal(h.el('resultPreview').children.length, 0);
});
test('Eine überholte Vorschau erscheint nicht mehr', async () => {
  const slow = h.win.showPreview(h.el('previewBox'), 'Vorher', h.file('alt', 'a.txt'), 'txt');
  const fresh = h.win.showPreview(h.el('previewBox'), 'Vorher', h.file('neu', 'b.txt'), 'txt');
  await Promise.all([slow, fresh]);
  assert.equal(h.el('previewBox').querySelectorAll('pre').length, 1);
  assert.equal(h.el('previewBox').querySelector('pre').textContent, 'neu');
});

test('HTML: abgeschotteter Rahmen ohne Skripte, Weiterleitung und Links', async () => {
  const evil = '<head><meta http-equiv="refresh" content="0;url=https://x.example"><base href="https://x.example"><style>p{color:red}</style></head>'
    + '<script>alert(1)</script><iframe src="https://x.example"></iframe><p>Text</p><a href="https://x.example">Link</a>'
    + '<svg><a xlink:href="https://x.example"><text>S</text></a></svg>';
  const f = (await before(h.file(evil, 'a.html'))).querySelector('iframe');
  assert.equal(f.getAttribute('sandbox'), '');
  assert.doesNotMatch(f.srcdoc, /<script|<iframe|<meta|<base|x\.example/);
  assert.match(f.srcdoc, /p\{color:red\}/);
  assert.match(f.srcdoc, /<p>Text<\/p><a>Link<\/a>/);
});
test('DOCX: abgeschotteter Rahmen mit Hinweis zum Layout', async () => {
  const box = await before(await h.sample('docx'));
  assert.equal(box.querySelector('iframe').getAttribute('sandbox'), '');
  assert.match(box.querySelector('iframe').srcdoc, /Überschrift/);
  assert.match(box.textContent, /Layout kann in Word abweichen/);
});
test('Text und Tabellen werden nie als HTML eingefügt', async () => {
  const txt = await before(h.file('<img src=x onerror=alert(1)>', 'a.txt'));
  assert.equal(txt.querySelector('img'), null);
  assert.equal(txt.querySelector('pre').textContent, '<img src=x onerror=alert(1)>');
  const csv = await before(h.file('a;b\n<img src=x>;2', 'a.csv'));
  assert.equal(csv.querySelector('img'), null);
  assert.equal(csv.querySelector('td').textContent, '<img src=x>');
});
test('Großer Text: nur der Anfang, Umlaut an der Schnittstelle bleibt heil', async () => {
  const box = await before(h.file('a' + 'ä'.repeat(50000), 'a.txt'));
  assert.match(box.textContent, /Anfang der Datei/);
  assert.match(box.querySelector('pre').textContent, /^aä+$/);
});
test('Lange CSV: nur die ersten Zeilen', async () => {
  const box = await before(h.file(Array.from({ length: 80 }, (_, i) => `${i};x`).join('\n'), 'a.csv'));
  assert.equal(box.querySelectorAll('tr').length, 50);
  assert.match(box.textContent, /Erste 50 Zeilen/);
});
test('PDF: erste Seite auf weißem Grund, Seitenzahl, danach freigegeben', async () => {
  h.st.pdfPages = [[{ str: 'a' }], [{ str: 'b' }]];
  const box = await before(await h.sample('pdf'));
  assert.ok(box.querySelector('canvas').width <= 1200);
  assert.deepEqual(h.st.ctxs[0].fills[0], ['style', '#fff']);
  assert.match(box.textContent, /Seite 1 von 2/);
  assert.equal(h.st.pdfDestroyed, 1);
  assert.equal(h.st.pdfOptions.isEvalSupported, false);
});
test('PDF → Bilder als ZIP: Dateiliste und erste Seite', async () => {
  h.st.pdfPages = [[{ str: 'a' }], [{ str: 'b' }]];
  const box = await after(await h.sample('pdf'), 'png');
  assert.match(box.textContent, /2 Dateien/);
  assert.match(box.textContent, /doc_001\.png.*doc_002\.png/);
  assert.equal(box.querySelectorAll('img').length, 1);
});
test('ZIP: lange Listen werden gekürzt, zu große Archive übersprungen', async () => {
  const zip = new (h.get('JSZip'))();
  for (let i = 0; i < 60; i++) zip.file(`${i}.txt`, 'x');
  await h.win.showPreview(h.el('resultPreview'), 'Nachher', await zip.generateAsync({ type: 'blob' }), 'zip');
  assert.match(h.el('resultPreview').textContent, /und 10 weitere/);
  await h.win.showPreview(h.el('resultPreview'), 'Nachher', { size: 60 * 1024 * 1024 }, 'zip');
  assert.match(h.el('resultPreview').textContent, /Keine Vorschau möglich/);
});
test('Bild: Abmessungen nach dem Laden, Hinweis bei defektem Bild', async () => {
  const box = await before(h.file(PNG, 'a.png')), img = box.querySelector('img');
  Object.defineProperty(img, 'naturalWidth', { value: 4 });
  Object.defineProperty(img, 'naturalHeight', { value: 3 });
  img.onload();
  assert.match(box.textContent, /4 × 3 Pixel/);
  img.onerror();
  assert.match(box.textContent, /Keine Vorschau möglich/);
});
test('Fehlgeschlagene Vorschau stört die Konvertierung nicht', async () => {
  h.win.pdfjsLib.getDocument = () => ({ promise: Promise.reject(new Error('Passwort')) });
  const box = await before(await h.sample('pdf'));
  assert.match(box.textContent, /Keine Vorschau möglich/);
  assert.equal(button(box), null);
  assert.equal(h.el('convertBtn').disabled, false);
});

test('Großansicht: öffnen, zoomen, schließen per Knopf und per „Zurück“', async () => {
  const dlg = h.el('previewDialog'), large = h.el('previewLarge');
  // Fallback, falls jsdom den Dialog nicht unterstützt
  if (!dlg.showModal) {
    dlg.showModal = () => dlg.setAttribute('open', '');
    dlg.close = () => { dlg.removeAttribute('open'); dlg.dispatchEvent(new h.win.Event('close')); };
  }
  const box = await before(h.file(PNG, 'a.png')), img = box.querySelector('img');
  button(box).click();
  assert.equal(dlg.open, true);
  assert.equal(img.parentNode, large);
  assert.equal(h.win.history.state.preview, true);
  img.click();
  assert.ok(img.classList.contains('zoomed'));
  h.el('previewClose').click(); await h.tick(50);
  assert.equal(dlg.open, false);
  assert.equal(img.parentNode, box.querySelector('.preview-body'));
  assert.ok(!img.classList.contains('zoomed'));
  assert.equal(h.win.history.state, null);
  box.querySelector('.preview-body').click();
  assert.equal(dlg.open, true);
  h.win.history.back(); await h.tick(50);
  assert.equal(dlg.open, false);
  assert.equal(img.parentNode, box.querySelector('.preview-body'));
});
