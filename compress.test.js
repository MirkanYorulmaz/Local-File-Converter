'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const JSZip = require('./lib/jszip.min.js');
const { PDFDocument, PDFName, PDFRawStream } = require('./lib/pdf-lib.min.js');
const { load, PNG, JPEG } = require('./harness');
let h;
beforeEach(async () => { h = await load(); h.st.weight = 0.1; h.st.image = { w: 300, h: 240 }; });
afterEach(() => h.finish());

const pad = (head, size) => Buffer.concat([Buffer.from(head), Buffer.alloc(size - head.length, 7)]);
const setRange = v => { h.el('compressRange').value = String(v); h.el('compressRange').dispatchEvent(new h.win.Event('input')); };
const compress = async (file, percent) => { setRange(percent); await h.run(file, 'compress'); return h.get('lastOutputBlob'); };
const status = () => h.el('status').textContent;

test('Regler zeigt Prozent und Zielgröße und erscheint nur beim Komprimieren', async () => {
  await h.pick(h.file(pad(JPEG, 10240), 'foto.jpg'));
  assert.equal(h.el('compressRow').style.display, 'none');
  h.el('targetFormat').value = 'compress';
  h.el('targetFormat').dispatchEvent(new h.win.Event('change'));
  assert.equal(h.el('compressRow').style.display, 'flex');
  assert.equal(h.el('qualityRow').style.display, 'none');
  assert.match(h.el('convertBtn').textContent, /^Komprimieren/);
  assert.deepEqual([h.el('compressRange').min, h.el('compressRange').max], ['0', '99']);
  setRange(75);
  assert.equal(h.el('compressVal').textContent, '75 %');
  assert.equal(h.el('compressGoal').textContent, 'Ziel: etwa 2,5 KB statt 10,0 KB');
  await h.pick(h.file('x', 'a.xyz'));
  assert.equal(h.el('compressRow').style.display, 'none');
});
test('Auswahl nennt das Format nach dem Komprimieren', async () => {
  const label = async kind => { await h.pick(await h.sample(kind)); return [...h.el('targetFormat').options].find(o => o.value === 'compress')?.textContent; };
  assert.equal(await label('jpg'), 'Komprimieren (bleibt JPG)');
  assert.equal(await label('png'), 'Komprimieren (als WEBP)');
  assert.equal(await label('mov'), 'Komprimieren (als MP4)');
  assert.equal(await label('txt'), undefined);
});

test('Bilder: Ergebnis passt ins Ziel, Format und Name stimmen', async () => {
  for (const [head, name, out, type] of [[JPEG, 'a.jpg', 'a_komprimiert.jpg', 'image/jpeg'], [PNG, 'b.png', 'b_komprimiert.webp', 'image/webp'],
    [Buffer.from('RIFF\0\0\0\0WEBP', 'latin1'), 'c.webp', 'c_komprimiert.webp', 'image/webp'],
    [Buffer.from('BM' + '\0'.repeat(12) + '\x28\0\0\0', 'latin1'), 'd.bmp', 'd_komprimiert.jpg', 'image/jpeg']]) {
    for (const percent of [0, 50, 90]) {
      const blob = await compress(h.file(pad(head, 8000), name), percent);
      assert.equal(h.st.clicks.at(-1).download, out, status());
      assert.equal(blob.type, type);
      assert.ok(blob.size <= 8000 * (1 - percent / 100), `${name} ${percent} %: ${blob.size}`);
      assert.ok(blob.size >= 8000 * (1 - percent / 100) * 0.6, `${name} ${percent} % ist unnötig klein: ${blob.size}`);
    }
  }
  assert.match(h.el('resultTitle').textContent, /^Fertig \(.+ statt 7,8 KB, 9\d % kleiner\)$/);
  assert.equal(status(), 'Komprimiert: d_komprimiert.jpg');
});
test('Bild: Geht es nicht klein genug, steht das im Status. Größer als vorher ist ein Fehler', async () => {
  const blob = await compress(h.file(pad(JPEG, 8000), 'a.jpg'), 99);
  assert.ok(blob.size > 80);
  assert.match(status(), /Kleiner ging es nicht/);
  h.st.image = { w: 64, h: 64 };
  await compress(h.file(pad(JPEG, 100), 'a.jpg'), 0);
  assert.match(status(), /^Fehler: Mit dieser Einstellung wird die Datei nicht kleiner/);
});
test('Bild: Fehler des Browsers werden gemeldet', async () => {
  h.st.canvasMode = 'null';
  await compress(h.file(pad(JPEG, 8000), 'a.jpg'), 50);
  assert.match(status(), /zu groß für dieses Gerät/);
  h.st.canvasMode = 'wrongType';
  await compress(h.file(pad(PNG, 8000), 'a.png'), 50);
  assert.match(status(), /WEBP wird von diesem Gerät nicht unterstützt/);
});

function imageDecoder(frameCount, extra = {}) {
  const log = { closed: 0 };
  h.win.ImageDecoder = class {
    constructor(o) { log.options = o; this.completed = Promise.resolve();
      this.tracks = { ready: extra.fail ? Promise.reject(new Error('defekt')) : Promise.resolve(), selectedTrack: { frameCount, repetitionCount: extra.loops ?? Infinity } }; }
    async decode() { return { image: { displayWidth: 100, displayHeight: 80, duration: extra.duration ?? 40000, close() {} } }; }
    close() { log.closed++; }
  };
  return log;
}
test('GIF: Animation bleibt erhalten und wird eine gültige WEBP-Animation', async () => {
  const log = imageDecoder(6);
  const blob = await compress(h.file(pad(Buffer.from('GIF89a'), 48000), 'a.gif'), 50), b = await h.bytes(blob);
  assert.equal(h.st.clicks.at(-1).download, 'a_komprimiert.webp', status());
  assert.ok(b.length <= 24000);
  assert.equal(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 16), 'RIFFWEBPVP8X');
  assert.equal(b.readUInt32LE(4), b.length - 8);
  const ids = [];
  let first;
  for (let o = 12; o < b.length; o += 8 + b.readUInt32LE(o + 4) + b.readUInt32LE(o + 4) % 2) { ids.push(b.toString('latin1', o, o + 4)); if (ids.length === 3) first = o; }
  assert.deepEqual(ids, ['VP8X', 'ANIM', ...Array(6).fill('ANMF')]);
  assert.equal(b.readUIntLE(first + 8 + 12, 3), 40); // Anzeigedauer in ms
  assert.equal(log.closed, 1);
});
test('GIF: begrenzte Wiederholungen, fehlende Dauer, sehr starke Komprimierung', async () => {
  imageDecoder(2, { loops: 1, duration: 0 });
  const b = await h.bytes(await compress(h.file(pad(Buffer.from('GIF89a'), 16000), 'a.gif'), 99));
  assert.equal(b.readUInt16LE(12 + 18 + 8 + 4), 2);
  assert.match(status(), /Kleiner ging es nicht/);
});
test('Einzelbild oder defekte Animation: normales Bild, ohne ImageDecoder mit Hinweis', async () => {
  const gif = () => h.file(pad(Buffer.from('GIF89a'), 8000), 'a.gif');
  let log = imageDecoder(1);
  assert.equal((await compress(gif(), 50)).type, 'image/webp');
  assert.equal(log.closed, 1);
  log = imageDecoder(5, { fail: true });
  assert.equal((await compress(gif(), 50)).type, 'image/webp');
  assert.equal(log.closed, 1);
  delete h.win.ImageDecoder;
  await compress(gif(), 50);
  assert.match(status(), /nur das erste Bild/);
});

// PDF mit frei wählbaren Bild-Einträgen
async function pdf(images, edit = () => {}) {
  const doc = await PDFDocument.create(), refs = [];
  doc.addPage().drawText('Hallo');
  for (const { bytes, ...dict } of images) refs.push(doc.context.register(PDFRawStream.of(doc.context.obj({ Type: 'XObject', Subtype: 'Image', Width: 100, Height: 80, BitsPerComponent: 8, ...dict }), bytes)));
  edit(doc, refs);
  return h.file(await doc.save(), 'a.pdf');
}
const noise = n => { let s = 1; return Uint8Array.from({ length: n }, () => (s = s * 48271 % 2147483647) & 255); };
const jpg = (extra = {}) => ({ bytes: pad(JPEG, 9000), Filter: 'DCTDecode', ColorSpace: 'DeviceRGB', ...extra });
const imagesOf = async blob => {
  const doc = await PDFDocument.load(await h.bytes(blob));
  return doc.context.enumerateIndirectObjects().map(o => o[1]).filter(o => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'))
    .map(o => ({ size: o.contents.length, get: k => String(o.dict.get(PDFName.of(k))) }));
};
test('PDF: JPG- und Pixelbilder werden kleiner, Seiten und Text bleiben', async () => {
  const rgb = noise(24000), rows = Buffer.concat(Array.from({ length: 80 }, (_, y) => Buffer.concat([Buffer.from([y % 5]), rgb.subarray(y * 300, y * 300 + 300)])));
  const file = await pdf([jpg(), { bytes: zlib.deflateSync(rgb), Filter: 'FlateDecode', ColorSpace: 'DeviceRGB' },
    { bytes: zlib.deflateSync(rows), Filter: ['FlateDecode'], ColorSpace: 'DeviceRGB', DecodeParms: [{ Predictor: 15, Colors: 3, Columns: 100 }] },
    { bytes: zlib.deflateSync(noise(8000)), Filter: 'FlateDecode', ColorSpace: 'DeviceGray', DecodeParms: { Predictor: 1 } }]);
  const blob = await compress(file, 80);
  assert.equal(h.st.clicks.at(-1).download, 'a_komprimiert.pdf', status());
  assert.ok(blob.size <= file.size * 0.21, `${blob.size} von ${file.size}`);
  const images = await imagesOf(blob);
  assert.equal(images.length, 4);
  for (const i of images) { assert.equal(i.get('Filter'), '/DCTDecode'); assert.equal(i.get('ColorSpace'), '/DeviceRGB'); assert.equal(i.get('DecodeParms'), 'undefined'); }
});
test('PDF: Zeilenfilter werden richtig aufgelöst', () => {
  const undo = h.win.undoPngFilter;
  // Zwei Zeilen mit je 2 Graupunkten: 10 20 / 30 40, jede Filterart in der zweiten Zeile
  for (const [type, a, b] of [[0, 30, 40], [1, 30, 10], [2, 20, 20], [3, 25, 15], [4, 20, 10]])
    assert.deepEqual([...undo(new Uint8Array([0, 10, 20, type, a, b]), 2, 2, 1)], [10, 20, 30, 40], `Filter ${type}`);
  assert.equal(undo(new Uint8Array(3), 2, 2, 1), null);
});
test('PDF: Masken, CMYK, defekte und besondere Bilder bleiben unverändert', async () => {
  const special = [jpg({ ColorSpace: 'DeviceCMYK' }), jpg({ ImageMask: true }), jpg({ Decode: [1, 0] }), jpg({ Mask: [0, 5] }), jpg({ BitsPerComponent: 1 }),
    jpg({ DecodeParms: { ColorTransform: 0 } }), jpg({ Filter: 'JPXDecode' }), { ...jpg(), ColorSpace: ['Indexed', 'DeviceRGB', 1] },
    { bytes: zlib.deflateSync(noise(500)), Filter: 'FlateDecode', ColorSpace: 'DeviceRGB' },
    { bytes: zlib.deflateSync(noise(24000)), Filter: 'FlateDecode', ColorSpace: 'DeviceRGB', DecodeParms: { Predictor: 2 } }];
  const file = await pdf([...special, { bytes: pad(JPEG, 9000), Filter: 'DCTDecode', ColorSpace: 'DeviceGray' }, jpg()], (doc, refs) => {
    doc.context.lookup(refs.at(-1)).dict.set(PDFName.of('SMask'), refs.at(-2));
    const icc = doc.context.register(doc.context.stream(new Uint8Array(5000), { N: 3 })); // unkomprimiert gespeichert
    doc.context.lookup(refs.at(-1)).dict.set(PDFName.of('ColorSpace'), doc.context.obj([PDFName.of('ICCBased'), icc]));
  });
  const images = await imagesOf(await compress(file, 60));
  assert.deepEqual(images.slice(0, -2).map(i => i.size), special.map(s => s.bytes.length));
  assert.equal(images.at(-2).size, 9000);  // Maske
  assert.ok(images.at(-1).size < 9000);
  assert.deepEqual(h.plain(h.st.bitmaps[0]), { imageOrientation: 'none', colorSpaceConversion: 'none' });
  assert.match(status(), /Kleiner ging es nicht: Nur Bilder/);
});
test('PDF: ohne Bilder, defektes Bild, Signatur, geschützt, beschädigt', async () => {
  await compress(await pdf([]), 50);
  assert.match(status(), /^Fehler: Die Datei lässt sich nicht verkleinern/);

  h.st.imageFail = true;
  await compress(await pdf([jpg()]), 50);
  assert.match(status(), /^Fehler: Die Datei lässt sich nicht verkleinern/);
  h.st.imageFail = false;

  await compress(await pdf([jpg()], doc => doc.context.register(doc.context.obj({ Type: 'Sig', ByteRange: [0, 1] }))), 50);
  assert.match(status(), /digitale Signatur .* nicht mehr gültig/);

  const plain = Buffer.from(await (await PDFDocument.create()).save({ useObjectStreams: false })).toString('latin1');
  await compress(h.file(Buffer.from(plain.replace(/trailer\s*<</, '$& /Encrypt 1 0 R'), 'latin1'), 'x.pdf'), 50);
  assert.match(status(), /geschützt/);
  await compress(h.file('%PDF-1.4 kaputt', 'x.pdf'), 50);
  assert.match(status(), /^Fehler: Das PDF kann nicht gelesen werden/);
});

async function docx(media, types = '<Types xmlns="x"><Default Extension="png" ContentType="image/png"/></Types>') {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', types);
  zip.file('word/document.xml', '<w:document>Text</w:document>');
  zip.file('word/_rels/document.xml.rels', Object.keys(media).map(n => `<Relationship Target="media/${n}"/>`).join(''));
  for (const [n, b] of Object.entries(media)) zip.file('word/media/' + n, b);
  return h.file(Buffer.concat([await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } })]), 'a.docx');
}
test('DOCX: Bilder werden kleiner, PNG wird JPG mit passenden Verweisen', async () => {
  const big = head => Buffer.concat([Buffer.from(head), noise(20000)]);
  const blob = await compress(await docx({ 'a.png': big(PNG), 'b.jpeg': big(JPEG) }), 80);
  assert.equal(h.st.clicks.at(-1).download, 'a_komprimiert.docx', status());
  const z = await JSZip.loadAsync(await h.bytes(blob)), read = n => z.file(n).async('string');
  assert.deepEqual(Object.keys(z.files).filter(n => /media\/./.test(n)).sort(), ['word/media/a.png.jpg', 'word/media/b.jpeg']);
  assert.equal(await read('word/_rels/document.xml.rels'), '<Relationship Target="media/a.png.jpg"/><Relationship Target="media/b.jpeg"/>');
  assert.match(await read('[Content_Types].xml'), /Extension="jpg" ContentType="image\/jpeg"/);
  assert.equal(await read('word/document.xml'), '<w:document>Text</w:document>');
  assert.ok((await z.file('word/media/b.jpeg').async('nodebuffer')).length < 5000);
});
test('DOCX: durchsichtige und einzeln festgelegte PNGs und schon kleine Bilder bleiben', async () => {
  const big = Buffer.concat([Buffer.from(PNG), noise(20000)]);
  h.st.transparent = true;
  await compress(await docx({ 'a.png': big }), 50);
  assert.match(status(), /nicht verkleinern/);
  h.st.transparent = false;
  await compress(await docx({ 'a.png': big }, '<Types><Override PartName="/word/media/a.png"/></Types>'), 50);
  assert.match(status(), /nicht verkleinern/);
  await compress(await docx({ 'a.png': noise(100), 'b.jpg': noise(100) }), 99);
  assert.match(status(), /nicht verkleinern/);
});

test('SVG: Kommentare und Leerraum weg, Pfade gerundet, Text unverändert', async () => {
  const d = 'M10.123456789 10.987654321L90.123456789,10.5555 50.123456789.987654321-1.55555555e1 60z';
  const arc = 'M1.123456789 1a5 5 0 01.5.5';
  const file = h.file(`<svg xmlns="http://www.w3.org/2000/svg"><!-- weg -->\n  <metadata>weg</metadata>\n  <path d="${d}"/><path d="${arc}"/><path d="M0 0"/>\n  <text>a <tspan>b</tspan> <tspan>c</tspan></text></svg>`, 'a.svg');
  const text = await (await compress(file, 90)).text();
  assert.equal(h.st.clicks.at(-1).download, 'a_komprimiert.svg');
  assert.doesNotMatch(text, /weg|\n/);
  assert.ok(text.includes('d="M10.12 10.99L90.12,10.56 50.12 0.99-15.56 60z"'), text);
  assert.ok(text.includes(arc) && text.includes('a <tspan>b</tspan> <tspan>c</tspan>'));
  assert.match(status(), /Kleiner ging es nicht/);
  await compress(h.file('kein Bild', 'b.svg'), 50);
  assert.match(status(), /Das SVG ist beschädigt/);
});
test('SVG: Warnung vor Skripten beim Komprimieren, deutlicher bei echten Funden', async () => {
  const pad = '<!-- ' + 'x'.repeat(200) + ' -->', svg = inner => h.file(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${pad}${inner}</svg>`, 'a.svg');
  const choose = async (file, target) => { await h.pick(file); h.el('targetFormat').value = target; h.el('targetFormat').dispatchEvent(new h.win.Event('change')); };
  const shown = id => h.el(id).style.display !== 'none';
  await choose(svg('<g/>'), 'compress');
  assert.ok(shown('compressRow') && shown('svgWarning'));
  assert.match(h.el('svgWarning').textContent, /können Skripte enthalten/);
  await choose(await h.sample('jpg'), 'compress');
  assert.ok(shown('compressRow') && !shown('svgWarning'));

  for (const [inner, gone] of [['<script>boese</script>', /boese|script/], ['<g onload="boese()"/>', /boese|onload/], ['<a xlink:href=" javascript:boese()"><g/></a>', /boese/],
    ['<foreignObject><p>boese</p></foreignObject>', /foreignObject/i]]) {
    const out = await (await compress(svg(inner), 0)).text();
    assert.doesNotMatch(out, gone, inner);
    assert.match(status(), /Komprimiert: .*Skripte oder eingebettetes HTML entfernt/, inner);
  }
  await compress(svg('<g id="on"/>'), 0);
  assert.equal(status(), 'Komprimiert: a_komprimiert.svg');
});
test('SVG: Bereinigen behält Verläufe, Verweise, Stile, Animationen und Kürzel aus dem DOCTYPE', async () => {
  const text = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/x.dtd" [ <!ENTITY farbe "#ff0000"> <!ENTITY ns "http://www.w3.org/2000/svg"> ]>
<svg xmlns="&ns;" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 9 9"><!-- ${'x'.repeat(300)} -->
<defs><linearGradient id="links" gradientUnits="userSpaceOnUse"><stop stop-color="&farbe;"/></linearGradient><g id="title"/></defs>
<style>.a{fill:url(#links)}</style><use xlink:href="#title"/><use href="https://x.example/a.svg#b"/><g class="a" style="mix-blend-mode:multiply"/>
<rect><animate attributeName="x" from="0" to="5" dur="1s"/><set attributeName="href" to="https://x.example"/></rect><text>A &amp; B&lt;</text></svg>`;
  const out = await (await compress(h.file(text, 'a.svg'), 0)).text();
  const doc = new h.win.DOMParser().parseFromString(out, 'image/svg+xml'), q = s => doc.querySelector(s);
  assert.equal(doc.querySelector('parsererror'), null, out);
  assert.equal(doc.documentElement.namespaceURI, 'http://www.w3.org/2000/svg');
  assert.equal(doc.documentElement.getAttribute('viewBox'), '0 0 9 9');
  assert.equal(q('linearGradient').id, 'links');
  assert.equal(q('stop').getAttribute('stop-color'), '#ff0000');
  assert.match(q('style').textContent, /url\(#links\)/);
  assert.equal(q('use').getAttributeNS('http://www.w3.org/1999/xlink', 'href'), '#title');
  assert.equal(doc.querySelectorAll('use')[1].attributes.length, 0);
  assert.equal(q('g.a').getAttribute('style'), 'mix-blend-mode:multiply');
  assert.deepEqual(['attributeName', 'from', 'to'].map(a => q('animate').getAttribute(a)), ['x', '0', '5']);
  assert.equal(q('set').hasAttribute('attributeName'), false);
  assert.equal(q('text').textContent, 'A & B<');
});
test('SVG: eingebettete Bilder werden komprimiert', async () => {
  const data = Buffer.from(noise(20000)).toString('base64');
  const file = h.file(`<svg xmlns="http://www.w3.org/2000/svg"><image width="9" height="9" href="data:image/png;base64,${data}"/><image width="9" height="9" href="data:image/jpeg;base64,${data}"/><image width="9" height="9" href="data:image/png;base64,AAAA"/></svg>`, 'a.svg');
  const text = await (await compress(file, 80)).text();
  assert.ok(text.length <= file.size * 0.21, `${text.length} von ${file.size}`);
  assert.match(text, /data:image\/webp;base64,/);
  assert.match(text, /data:image\/jpeg;base64,/);
  assert.match(text, /data:image\/png;base64,AAAA"/); // würde größer werden
});

// Nachbildung der Video-Bibliothek, der echte Ablauf steht in browser.test.js
function mediabunny(o = {}) {
  const v = h.st.video = { disposed: 0 };
  h.win.VideoEncoder = class {};
  class Target { }
  const M = {
    ALL_FORMATS: [], BlobSource: class {}, BufferTarget: Target, Mp4OutputFormat: class {}, Quality: class { constructor(q) { Object.assign(this, q); } },
    Output: class { constructor(x) { this.target = x.target; } },
    Input: class {
      canRead = async () => !o.unreadable;
      getPrimaryVideoTrack = async () => o.noVideo ? null : { getDisplayWidth: async () => 1920, getDisplayHeight: async () => 1080, computePacketStats: async () => ({ averagePacketRate: o.fps ?? 30 }) };
      getPrimaryAudioTrack = async () => o.silent ? null : { computePacketStats: async () => ({ averageBitrate: 160000 }), getNumberOfChannels: async () => 2, getSampleRate: async () => 48000 };
      computeDuration = async () => o.duration ?? 0.01;
      dispose() { v.disposed++; }
    },
    getFirstEncodableAudioCodec: async () => o.noAudioCodec ? null : 'aac',
    Conversion: { init: async x => (v.options = x, v.conversion = {
      isValid: true, discardedTracks: o.discarded ? [{}] : [], cancel() { v.stop?.(new Error('canceled')); },
      async execute() {
        this.onProgress(0.345);
        v.progress = status(); v.cancelShown = h.el('cancelBtn').style.display;
        if (o.hang) await new Promise((_, reject) => { v.stop = reject; });
        x.output.target.buffer = new ArrayBuffer(400);
      } }) }
  };
  h.win.Mediabunny = M;
  h.get('mediabunny = null');
  const append = h.win.Element.prototype.append.bind(h.doc.head);
  h.doc.head.append = s => { append(s); (v.scripts = v.scripts || []).push(s.src); setTimeout(() => o.loadFail ? s.onerror() : s.onload(), 0); };
  return v;
}
test('Video: jedes Format wird MP4, mit Fortschritt und Abbrechen-Knopf', async () => {
  const v = mediabunny();
  for (const kind of ['mp4', 'mov', 'webm', 'mkv']) {
    const blob = await compress(await h.sample(kind), 50);
    assert.equal(h.st.clicks.at(-1)?.download, 'film_komprimiert.mp4', status());
    assert.equal(blob.type, 'video/mp4');
  }
  assert.equal(v.scripts.length, 1); // nur einmal geladen
  assert.equal(v.progress, 'Video wird komprimiert: 34 % (Seite geöffnet lassen)');
  assert.equal(v.cancelShown, 'block');
  assert.equal(h.el('cancelBtn').style.display, 'none');
  assert.equal(v.disposed, 4);
  assert.equal(v.options.video.codec, 'avc');
  assert.ok(v.options.video.width < 1920);
  assert.equal(v.options.audio.codec, 'aac');
});
test('Video: Bitrate, Auflösung und Ton richten sich nach dem Ziel', () => {
  const src = { duration: 60, width: 1920, height: 1080, fps: 30, audioBitrate: 128000 }, plan = mb => h.plain(h.win.planVideo(src, mb * 1e6));
  const high = plan(60), mid = plan(10), low = plan(0.2);
  assert.deepEqual([high.width, high.height, high.audio], [1920, 1080, 128000]);
  assert.ok(mid.width < 1920 && mid.width > 800 && mid.width % 2 === 0 && mid.height % 2 === 0);
  for (const [p, mb] of [[high, 60], [mid, 10]]) assert.ok((p.audio + p.video) * 60 / 8 <= mb * 1e6);
  assert.deepEqual([low.width, low.audio, low.video], [240, 24000, 20000]);
});
test('Video: Ton wird übernommen, wenn er schon klein ist oder sich nicht umwandeln lässt', async () => {
  for (const o of [{ silent: true, fps: 0 }, { noAudioCodec: true }]) {
    const v = mediabunny({ ...o, duration: 0 });
    await compress(await h.sample('mp4'), 0);
    assert.deepEqual(h.plain(v.options.audio), {});
  }
});
test('Video: verständliche Fehler, nie stillschweigend ohne Ton', async () => {
  await compress(await h.sample('mp4'), 50);
  assert.match(status(), /kann keine Videos komprimieren/);
  for (const [o, msg] of [[{ loadFail: true }, /Video-Modul/], [{ unreadable: true }, /nicht gelesen/], [{ noVideo: true }, /kein Video/], [{ discarded: true }, /nicht verarbeiten/]]) {
    mediabunny(o);
    await compress(await h.sample('mp4'), 50);
    assert.match(status(), msg);
    assert.equal(h.el('cancelBtn').style.display, 'none');
  }
});
test('Video: Abbrechen per Knopf und durch Auswahl einer anderen Datei', async () => {
  const v = mediabunny({ hang: true });
  h.el('cancelBtn').click(); // ohne laufendes Video passiert nichts
  let done = compress(await h.sample('mp4'), 50);
  while (!v.stop) await h.tick(5);
  h.el('cancelBtn').click();
  await done;
  assert.equal(status(), 'Abgebrochen.');
  assert.equal(h.el('convertBtn').disabled, false);
  assert.equal(h.get('lastOutputBlob'), null);
  v.stop = null;
  done = compress(await h.sample('mp4'), 50);
  while (!v.stop) await h.tick(5);
  await h.pick(await h.sample('txt'));
  await done;
  assert.equal(h.get('lastOutputBlob'), null);
});
test('Video-Vorschau: Abmessungen, Fehlerhinweis, Freigabe der Adresse', async () => {
  await h.pick(await h.sample('mp4')); await h.tick();
  const video = h.el('previewBox').querySelector('video'), url = video.src;
  Object.defineProperty(video, 'videoWidth', { value: 64 });
  Object.defineProperty(video, 'videoHeight', { value: 48 });
  video.onloadedmetadata();
  assert.match(h.el('previewBox').textContent, /64 × 48 Pixel/);
  await h.pick(await h.sample('mp4')); await h.tick();
  assert.ok(h.st.revoked.includes(url));
  h.el('previewBox').querySelector('video').onerror();
  assert.match(h.el('previewBox').textContent, /Keine Vorschau möglich/);
});

test('ZIP komprimiert wirklich und verlustfrei', async () => {
  const text = 'Zeile mit Text\n'.repeat(2000), blob = await h.convert(h.file(text, 'a.txt'), 'zip');
  assert.ok(blob.size < text.length / 10);
  assert.equal(await (await JSZip.loadAsync(await h.bytes(blob))).file('a.txt').async('string'), text);
});
test('Speichern unter: Vorschlag trägt Namen und Typ der komprimierten Datei', async () => {
  let o;
  h.win.showSaveFilePicker = async x => { o = x; const e = new Error('x'); e.name = 'AbortError'; throw e; };
  await h.run(h.file(pad(PNG, 8000), 'bild.png'), 'compress', true);
  assert.equal(o.suggestedName, 'bild_komprimiert.webp');
  assert.deepEqual(h.plain(o.types[0].accept), { 'image/webp': ['.webp'] });
});
