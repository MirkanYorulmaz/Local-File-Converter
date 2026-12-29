'use strict';
// Je Test ein behobener Fehler, die Nummer verweist auf das GitHub-Issue
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('./lib/jszip.min.js');
const { load } = require('./harness');
let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());
const text = async b => (await h.bytes(b)).toString('utf8');
const status = () => h.el('status').textContent;
test('#42 SVG-Pfade: ohne Leerzeichen geschriebene Zahlen bleiben beim Runden getrennt', () => {
  const numbers = d => d.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi).map(Number);
  for (const d of ['M1.999.5L99 99', 'M10 10L1.9996.5 90 90', 'M1.99996.5l99.123456 3', 'M.12345.6789-.00001.5L9 99', 'M1-.00001 99.99999-.5'])
    for (const steps of [100000, 10000, 3000, 100]) {
      const before = numbers(d), after = numbers(h.win.roundPath(d, steps));
      assert.equal(after.length, before.length, `${d} mit ${steps}`);
      after.forEach((n, i) => assert.ok(Math.abs(n - before[i]) <= 100 / steps, `${d} mit ${steps}: ${before[i]} → ${n}`));
    }
});
test('#43 PDF → Bild: nicht erzeugbare Seite ist ein Fehler statt einer leeren Datei', async () => {
  h.st.pdfPages = [[{ str: 'a' }], [{ str: 'b' }]];
  h.st.canvasMode = 'null';
  await h.run(await h.sample('pdf'), 'png');
  assert.equal(status(), 'Fehler: Bild zu groß für dieses Gerät.');
  assert.equal(h.st.clicks.length, 0);
});
test('#44 Text → DOCX: Steuerzeichen ergeben gültiges XML, Seitenvorschub wird ein Absatz', async () => {
  const b = await h.convert(h.file('eins\x0czwei\x00\x1b drei\ud83d vier😀', 'a.txt'), 'docx');
  const xml = await (await JSZip.loadAsync(await h.bytes(b))).file('word/document.xml').async('string');
  assert.equal(new h.win.DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror'), null);
  assert.deepEqual([...xml.matchAll(/<w:t [^>]*>([^<]*)/g)].map(m => m[1])[0], 'eins');
  assert.match(xml, /zwei drei.? vier😀/);
  assert.doesNotMatch(h.win.escapeXml('a\x00\x0b\ud83db'), /[^ab]/);
});
test('#46 Text → PDF: lange Zeichenketten sind schnell umbrochen und bleiben vollständig', async () => {
  const lines = [], proto = h.win.PDFLib.PDFPage.prototype, draw = proto.drawText;
  proto.drawText = function (t, o) { lines.push(t); assert.ok(o.font.widthOfTextAtSize(t, o.size) <= 495, 'Zeile zu breit'); return draw.call(this, t, o); };
  const long = 'a1B2'.repeat(2500), smile = '😀'.repeat(300), start = Date.now();
  await h.convert(h.file(`${long}\nkurz ${smile}`, 'a.txt'), 'pdf');
  assert.ok(Date.now() - start < 15000, `${Date.now() - start} ms`); // vorher viele Minuten
  assert.equal(lines.join('').replace(/ /g, ''), `${long}kurz${smile}`);
  for (const l of lines) assert.ok(l.isWellFormed(), 'Emoji zerteilt');
});
test('#47 UTF-16 mit BOM wird in beiden Byte-Reihenfolgen erkannt', async () => {
  const le = Buffer.from('\ufeffGröße;Wert\n1;2', 'utf16le'), be = Buffer.from(le).swap16();
  for (const bytes of [le, be]) assert.equal(await text(await h.convert(h.file(bytes, 'a.csv'), 'txt')), 'Größe\tWert\n1\t2');
  assert.equal(await h.get('readText')(h.file(le.subarray(0, 7), 'a.txt'), true), 'Gr'); // Ausschnitt endet mitten im Zeichen
  for (const short of ['', 'x']) assert.equal(await h.get('readText')(h.file(short, 'a.txt')), short);
});
test('#48 HTML/MD → TXT: Tabellenzellen sind durch Tabulatoren getrennt', async () => {
  const html = '<table><tr><th>Name</th><th>Alter</th></tr><tr><td>Max</td><td>30</td></tr></table>';
  assert.equal(await text(await h.convert(h.file(html, 'a.html'), 'txt')), 'Name\tAlter\nMax\t30');
  assert.match(await text(await h.convert(h.file('|a|b|\n|-|-|\n|1|2|', 'a.md'), 'txt')), /a\t\s*b[\s\S]*1\t\s*2/);
});
test('#49 PDF → TXT fügt zwischen Textstücken keine Leerzeichen ein', async () => {
  h.st.pdfPages = [[{ str: 'Rech' }, { str: 'nung' }, { str: ' ' }, { str: 'Nr. 5', hasEOL: true }, { str: 'Zeile zwei' }]];
  assert.equal(await text(await h.convert(await h.sample('pdf'), 'txt')), '--- Seite 1 ---\nRechnung Nr. 5\nZeile zwei');
});
test('#51 Text → PDF nennt Zeichen, die der Schrift fehlen, auch beim Zusammenschneiden', async () => {
  await h.run(h.file('Hallo 你好 äß€ Привет', 'a.txt'), 'pdf');
  assert.match(status(), /Diese Zeichen fehlen in der Schrift und damit im PDF: 你 好$/);
  await h.run(h.file('Hallo äß€\tПривет\n', 'b.txt'), 'pdf');
  assert.doesNotMatch(status(), /fehlen/);
  await h.run(h.file('一二三四五六七八九十百', 'c.txt'), 'pdf');
  assert.match(status(), /九 十 …$/);
  await h.win.switchMode('merge');
  await h.win.handleFiles([h.file('gut', 'd.txt')]);
  h.el('targetFormat').value = 'pdf';
  await h.win.runConversion(false);
  assert.match(status(), /fehlen in der Schrift.*\(c\.txt\)\./);
});
test('#52 Dateiwechsel während PDF → Bild: die zweite Konvertierung behält ihre Endung', async () => {
  h.st.pdfPages = Array.from({ length: 4 }, () => [{ str: 'x' }]);
  await h.pick(await h.sample('pdf'));
  h.el('targetFormat').value = 'png';
  const first = h.win.runConversion(false);
  await h.pick(await h.sample('png'));
  h.el('targetFormat').value = 'webp';
  const second = h.win.runConversion(false);
  await first;
  assert.equal(h.el('convertBtn').disabled, true); // die zweite läuft noch
  await second;
  assert.equal(h.get('lastOutputName'), 'bild.webp');
  assert.equal(h.get('lastOutputBlob').type, 'image/webp');
  assert.equal(h.el('convertBtn').disabled, false);
  assert.equal(h.st.clicks.length, 1);
});
test('#53 Unlesbare Dateien und Ordner blockieren die übrige Auswahl nicht', async () => {
  const folder = () => { const f = h.file('', 'ordner'); f.slice = () => ({ arrayBuffer: async () => { throw new Error('NotFoundError'); } }); return f; };
  await h.win.handleFiles([folder()]);
  assert.match(status(), /Nicht lesbar.*ordner/);
  assert.equal(h.el('convertBtn').disabled, true);
  await h.win.handleFiles([folder(), folder()]);
  assert.match(status(), /Nicht lesbar/);
  assert.equal(h.get('queueMode'), false);
  await h.pick(await h.sample('txt'));
  await h.win.handleFiles([await h.sample('md'), folder()], true);
  assert.deepEqual(h.plain(h.get('queue.map(i => i.file.name)')), ['a.txt', 'a.md']);
  assert.match(status(), /Nicht lesbar.*ordner/);
  assert.equal(h.el('convertBtn').disabled, false);
});
test('#55 PDFs werden nach dem Lesen freigegeben, auch nach einem Fehler', async () => {
  const f = await h.sample('pdf');
  await h.pick(f);
  await h.tick();
  for (const [target, mode] of [['txt', 'ok'], ['png', 'ok'], ['png', 'null']]) {
    h.st.pdfDestroyed = 0; h.st.canvasMode = mode;
    await h.win.buildOutputBlob(target, f, 'pdf').catch(() => {});
    assert.equal(h.st.pdfDestroyed, 1, `${target} ${mode}`);
  }
});
test('#56 Neben dem Feld abgelegte Dateien werden übernommen statt vom Browser geöffnet', async () => {
  const fire = (type, dataTransfer, target = h.doc.querySelector('h1')) => {
    const e = new h.win.Event(type, { bubbles: true, cancelable: true });
    e.dataTransfer = dataTransfer; target.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const files = [await h.sample('txt')], types = ['Files'];
  assert.equal(fire('dragover', { types }), true);
  assert.equal(fire('dragover', { types: ['text/plain'] }), false);
  assert.equal(fire('drop', { types, files }), true);
  await h.tick();
  assert.equal(h.get('currentFile').name, 'a.txt');
  h.el('dropZone').inert = true; // gesperrt, solange zusammengeschnitten wird
  assert.equal(fire('drop', { types, files: [await h.sample('md')] }), true);
  h.el('dropZone').inert = false;
  fire('drop', { types, files: [await h.sample('csv')] }, h.el('dropZone')); // im Feld nur einmal
  await h.tick();
  assert.equal(h.get('currentFile').name, 'a.csv');
  assert.equal(h.get('queueMode'), false);
});
test('#57 ICO behält das Seitenverhältnis und zentriert das Bild', async () => {
  h.st.image = { w: 400, h: 100 };
  await h.convert(await h.sample('png'), 'ico');
  assert.deepEqual(h.plain(h.st.ctxs.at(-1).draws[0].slice(1)), [0, 24, 64, 16]);
});
test('#58 CSV beginnt mit einem BOM, damit Excel Umlaute richtig zeigt', async () => {
  const csv = await h.convert(h.file('[{"Größe":1}]', 'a.json'), 'csv');
  assert.equal(await text(csv), '\ufeffGröße\r\n1');
  await h.win.handleFiles([h.file('ä\n1', 'a.csv'), h.file(await h.bytes(csv), 'b.csv')]);
  await h.win.switchMode('merge');
  h.el('targetFormat').value = 'csv';
  await h.win.runConversion(false);
  assert.equal(await text(h.get('lastOutputBlob')), '\ufeffä;Größe\r\n1;\r\n;1'); // genau eines, nicht mitten im Text
});
test('#59 SVG → TXT erkennt ältere Zeichensätze', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>Größe</text></svg>';
  for (const encoding of ['latin1', 'utf8']) assert.equal(await text(await h.convert(h.file(Buffer.from(svg, encoding), 'a.svg'), 'txt')), svg);
});
test('#60 Endungen wie .constructor gelten als unbekanntes Format', async () => {
  for (const ext of ['constructor', '__proto__']) {
    await h.pick(h.file('x', `a.${ext}`));
    assert.equal(h.get('detectedFormat'), ext);
    assert.equal(h.el('convertBtn').disabled, true);
  }
  await h.win.handleFiles([h.file('x', 'b.constructor'), await h.sample('txt')], true);
  assert.equal(h.get('queue').length, 3);
  assert.equal(h.el('convertBtn').disabled, false);
});
test('#61 Zu große Bilder melden in jedem Zielformat denselben verständlichen Fehler', async () => {
  h.st.canvasMode = 'null';
  h.win.HTMLCanvasElement.prototype.toDataURL = () => 'data:,';
  const canvas = h.win.HTMLCanvasElement.prototype, getContext = canvas.getContext;
  canvas.getContext = function () { return Object.assign(getContext.call(this), { getImageData() { throw new Error('Out of memory'); } }); };
  for (const t of ['jpg', 'webp', 'pdf', 'docx', 'ico', 'bmp', 'svg'])
    await assert.rejects(h.convert(await h.sample('png'), t), { message: 'Bild zu groß für dieses Gerät.' }, t);
});
test('#62 HTML → MD übernimmt keine Skripte, Stile und javascript:-Links', async () => {
  const html = '<h1>T</h1><script>alert(1)</script><style>p{color:red}</style><p><a href="javascript:alert(2)">böse</a> <a href="https://example.com/a">gut</a> <b>fett</b></p><pre><code>&lt;script&gt;x&lt;/script&gt;</code></pre>';
  const md = await text(await h.convert(h.file(html, 'a.html'), 'md'));
  assert.doesNotMatch(md, /alert|javascript|color/);
  assert.match(md, /^# T\n\nböse \[gut\]\(https:\/\/example\.com\/a\) \*\*fett\*\*/);
  assert.match(md, /<script>x<\/script>/); // Beispielcode im Text bleibt
});
test('#63 Hinweis, wenn das Ergebnis beim Öffnen Inhalte aus dem Internet lädt', async () => {
  const note = /aus dem Internet/;
  for (const md of ['![x](https://example.com/x.png)', '<img srcset="a.png 1x, //example.com/b.png 2x">', '<p style="background:url(https://example.com/x)">y</p>']) {
    await h.run(h.file(md, 'a.md'), 'html');
    assert.match(status(), note, md);
  }
  for (const md of ['[Link](https://example.com)', '`<img src="https://example.com/x.png">`', '![x](data:image/png;base64,AAAA)']) {
    await h.run(h.file(md, 'b.md'), 'html');
    assert.doesNotMatch(status(), note, md);
  }
  const svg = inner => h.file(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><!--${'x'.repeat(500)}-->${inner}</svg>`, 'a.svg');
  for (const [inner, expected] of [['<image href="https://example.com/t.png"/>', true], ['<style>@import "https://example.com/x.css";</style><path d="M0 0"/>', true], ['<path d="M0 0"/>', false]]) {
    await h.run(svg(inner), 'compress');
    assert.equal(note.test(status()), expected, inner);
  }
});
test('#65 DOCX-Vorschau bricht bei riesigem Inhalt ab, normale Dokumente bleiben sichtbar', async () => {
  const zip = new JSZip();
  zip.file('word/document.xml', Buffer.alloc(120 * 1024 * 1024, 32));
  const bomb = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  assert.ok(bomb.length < 1024 * 1024);
  let parsed = 0;
  const convert = h.win.mammoth.convertToHtml;
  h.win.mammoth.convertToHtml = (...a) => { parsed++; return convert(...a); };
  const settled = async () => { for (let i = 0; i < 1000 && /wird geladen/.test(h.el('previewBox').textContent); i++) await h.tick(10); };
  await h.pick(h.file(bomb, 'bombe.docx')); await settled();
  assert.match(h.el('previewBox').textContent, /Keine Vorschau möglich/);
  assert.equal(parsed, 0);
  await h.pick(await h.sample('docx')); await settled();
  assert.equal(parsed, 1);
  assert.ok(h.el('previewBox').querySelector('iframe'));
  const big = h.file('x', 'a.docx'); Object.defineProperty(big, 'size', { value: 60 * 1024 * 1024 });
  assert.equal(await h.win.unzipsTo(big, 1), true);
});
