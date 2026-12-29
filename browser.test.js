'use strict';
// Echter Chrome statt jsdom: prüft, was harness.js nur nachbildet
// (Canvas, Bild-Dekodierung, pdf.js mit Worker, CSP, Service Worker, Downloads).
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { chromium } = require('playwright-core');
const JSZip = require('./lib/jszip.min.js');
const { PDFDocument } = require('./lib/pdf-lib.min.js');

const executablePath = [process.env.CHROME_PATH, '/opt/pw-browsers/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe']
  .find(p => p && fs.existsSync(p));
// Lokal ohne Chrome überspringen. In der CI schlägt der Start fehl, damit die Tests nicht unbemerkt ausfallen.
const opts = { skip: !executablePath && !process.env.CI && 'Chrome nicht gefunden (CHROME_PATH setzen)', timeout: 60000 };

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ttf': 'font/ttf', '.wasm': 'application/wasm' };
let server, foreign, foreignHits = 0, base, browser, context, page, problems, requests;

before(async () => {
  if (opts.skip) return;
  server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(__dirname, name === '/' ? 'index.html' : name);
    if (!file.startsWith(__dirname + path.sep) || !fs.existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  foreign = http.createServer((req, res) => { foreignHits++; res.end(); });
  await new Promise(r => foreign.listen(0, '127.0.0.1', r));
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' });
});
after(async () => {
  await browser?.close();
  server?.closeAllConnections();
  server?.close();
  foreign?.closeAllConnections();
  foreign?.close();
});
beforeEach(async () => {
  if (opts.skip) return;
  context = await browser.newContext({ acceptDownloads: true });
  page = await context.newPage();
  problems = []; requests = [];
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', m => { if (m.type() === 'error') problems.push(m.text()); });
  context.on('request', r => requests.push(r.url()));
  await page.goto(base);
  await page.waitForFunction(() => window.pdfjsLib);
});
afterEach(() => context?.close());

// Wählt die Datei wie ein Nutzer aus und wartet, bis Format und Vorschau da sind
async function pick(name, content) {
  await page.setInputFiles('#fileInput', { name, mimeType: '', buffer: Buffer.from(content) });
  await page.waitForFunction(n => document.getElementById('fileInfo').textContent.includes(n)
    && !document.getElementById('previewBox').textContent.includes('Vorschau wird geladen'), name);
}
async function build(target) {
  return Buffer.from(await page.evaluate(async t => {
    const bytes = new Uint8Array(await (await buildOutputBlob(t)).arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }, target), 'base64');
}
const convert = async (name, content, target) => { await pick(name, content); return build(target); };

// Bild 40x20: linke Hälfte rot, rechte Hälfte durchsichtig
const picture = async (type = 'image/png') => Buffer.from(await page.evaluate(t => {
  const c = document.createElement('canvas'); c.width = 40; c.height = 20;
  const x = c.getContext('2d'); x.fillStyle = '#f00'; x.fillRect(0, 0, 20, 20);
  return c.toDataURL(t).split(',')[1];
}, type), 'base64');
// Dekodiert ein Bild mit dem Browser und liest Farbwerte an den angegebenen Punkten (Anteil von Breite/Höhe)
const decode = (bytes, type, points = [[0.25, 0.5], [0.75, 0.5]]) => page.evaluate(async ([b64, type, points]) => {
  const img = new Image();
  img.src = `data:${type};base64,${b64}`;
  await img.decode();
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0);
  return { w: c.width, h: c.height, px: points.map(([a, b]) => [...x.getImageData(Math.floor(a * c.width), Math.floor(b * c.height), 1, 1).data]) };
}, [bytes.toString('base64'), type, points]);
const near = (a, b, msg) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= 12), `${msg}: ${a} statt ${b}`);
const RED = [255, 0, 0, 255], WHITE = [255, 255, 255, 255];

test('Chrome: PNG → JPG/WEBP/BMP/ICO/SVG liefert echte Bilder mit richtigen Farben', opts, async () => {
  await pick('bild.png', await picture());
  for (const [t, type, right] of [['jpg', 'image/jpeg', WHITE], ['bmp', 'image/bmp', WHITE], ['webp', 'image/webp', [0, 0, 0, 0]], ['svg', 'image/svg+xml', [0, 0, 0, 0]]]) {
    const r = await decode(await build(t), type);
    assert.deepEqual([r.w, r.h], [40, 20], t);
    near(r.px[0], RED, t + ' links');
    if (right[3]) near(r.px[1], right, t + ' rechts'); else assert.equal(r.px[1][3], 0, t + ' muss durchsichtig bleiben');
  }
  const ico = await decode(await build('ico'), 'image/x-icon');
  assert.deepEqual([ico.w, ico.h], [64, 64]);
  near(ico.px[0], RED, 'ico');
});

test('Chrome: JPG, WEBP, BMP, GIF und SVG lassen sich nach PNG wandeln', opts, async () => {
  await pick('bild.png', await picture());
  const sources = { 'a.jpg': await build('jpg'), 'a.webp': await build('webp'), 'a.bmp': await build('bmp'),
    'a.gif': Buffer.from('R0lGODlhAQABAIAAAP8AAP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64'),
    'a.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#f00"/></svg>' };
  for (const [name, content] of Object.entries(sources)) {
    const r = await decode(await convert(name, content, 'png'), 'image/png');
    assert.equal(r.w, name === 'a.gif' ? 1 : 40, name);
    near(r.px[0], RED, name);
  }
});

test('Chrome: Handyfoto mit EXIF-Drehung bleibt aufrecht', opts, async () => {
  await pick('bild.png', await picture());
  const jpg = await build('jpg');
  // EXIF-Block mit Orientation = 6 (um 90° gedreht aufgenommen) hinter die JPEG-Startkennung setzen
  const exif = Buffer.from('ffe10022457869660000' + '4d4d002a00000008' + '0001' + '011200030000000100060000' + '00000000', 'hex');
  const photo = Buffer.concat([jpg.subarray(0, 2), exif, jpg.subarray(2)]);
  const r = await decode(await convert('foto.jpg', photo, 'png'), 'image/png', [[0.5, 0.25], [0.5, 0.75]]);
  assert.deepEqual([r.w, r.h], [20, 40]);
  near(r.px[0], RED, 'oben'); near(r.px[1], WHITE, 'unten');
});

test('Chrome: TXT → PDF → TXT behält Umlaute, Euro und Kyrillisch', opts, async () => {
  const pdf = await convert('a.txt', 'Grüße 5 € Привет\nZweite Zeile', 'pdf');
  const text = (await convert('a.pdf', pdf, 'txt')).toString('utf8');
  assert.match(text, /^--- Seite 1 ---/);
  assert.match(text, /Grüße 5 € Привет/);
  assert.match(text, /Zweite Zeile/);
});

test('Chrome: PDF → PNG/JPG zeichnet die Seiten wirklich, mehrere Seiten als ZIP', opts, async () => {
  await pick('bild.png', await picture());
  const one = await build('pdf');
  const r = await decode(await convert('foto.pdf', one, 'png'), 'image/png', [[0.25, 0.5], [0.75, 0.5], [0.01, 0.01]]);
  assert.deepEqual([r.w, r.h], [1684, 1190]); // A4 quer in doppelter Auflösung
  near(r.px[0], RED, 'Bild'); near(r.px[2], WHITE, 'Rand');

  const many = await convert('lang.txt', 'Zeile\n'.repeat(60), 'pdf');
  const zip = await JSZip.loadAsync(await convert('lang.pdf', many, 'jpg'));
  assert.deepEqual(Object.keys(zip.files), ['lang_001.jpg', 'lang_002.jpg']);
  for (const f of Object.values(zip.files)) assert.equal((await decode(await f.async('nodebuffer'), 'image/jpeg')).w, 1190);
});

test('Chrome: defekte Dateien melden einen Fehler, danach geht es normal weiter', opts, async () => {
  for (const [name, content, target] of [['kaputt.pdf', '%PDF-1.4 kaputt', 'txt'], ['kaputt.jpg', Buffer.from([0xff, 0xd8, 0xff, 0]), 'png'],
    ['kaputt.docx', Buffer.from('PK\x03\x04kaputt', 'latin1'), 'txt']]) {
    await pick(name, content);
    await page.selectOption('#targetFormat', target);
    await page.click('#convertBtn');
    await page.waitForFunction(() => /^Fehler: ./.test(document.getElementById('status').textContent));
    assert.doesNotMatch(await page.textContent('#status'), /\[object/, name);
    assert.equal(await page.isVisible('#resultBox'), false, name);
    assert.equal(await page.isEnabled('#convertBtn'), true, name);
  }
  assert.match((await convert('ok.txt', 'geht', 'html')).toString(), /geht/);
});

test('Chrome: Bedienung von der Auswahl bis zum Download, „Zurück“ schließt die Großansicht', opts, async () => {
  await pick('Mein Bericht.final.md', '# Titel');
  await page.selectOption('#targetFormat', 'html');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#convertBtn')]);
  assert.equal(download.suggestedFilename(), 'Mein Bericht.final.html');
  assert.match(fs.readFileSync(await download.path(), 'utf8'), /<h1[^>]*>Titel<\/h1>/);

  await page.click('#resultPreview button');
  assert.equal(await page.isVisible('#previewDialog'), true);
  await page.goBack();
  await page.waitForSelector('#previewDialog', { state: 'hidden' });
  assert.equal(await page.textContent('#status'), 'Konvertiert: Mein Bericht.final.html'); // App-Zustand bleibt erhalten
  assert.deepEqual(problems, []);
});

test('Chrome: präparierte Dateien führen weder in der Vorschau noch im Ergebnis Code aus', opts, async () => {
  // Eigener „fremder“ Server: Chrome meldet auch Aufrufe, die die CSP sperrt. Entscheidend ist, was wirklich ankommt.
  const spy = `http://127.0.0.1:${foreign.address().port}/x.png`;
  const evil = '# Hallo\n\n<img src=x onerror="top.hacked=1"><script>top.hacked=1</script><svg onload="top.hacked=1"></svg>'
    + '<a href="java&#10;script:top.hacked=1">Link</a><iframe srcdoc="<script>top.hacked=1</script>"></iframe><img src="' + spy + '">';
  await pick('boese.html', evil);
  // „load“ kommt erst, wenn alle Bilder der Vorschau geladen oder gesperrt sind
  const frame = await (await page.waitForSelector('#previewBox iframe')).contentFrame();
  await frame.waitForSelector('text=Hallo');
  await frame.waitForLoadState('load');
  const html = (await convert('boese.md', evil, 'html')).toString();
  assert.match(html, /Hallo/);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.equal(foreignHits, 0);

  // Ergebnis ohne die schützende CSP öffnen: Schon das Bereinigen allein muss reichen
  const result = await context.newPage();
  await result.route('**/*', r => r.abort());
  await result.setContent(html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, ''));
  await result.click('a');
  assert.equal(await result.evaluate(() => window.hacked), undefined);
});

// ---------- Komprimieren ----------
// Bild mit vielen Details, damit es sich nicht von selbst klein speichern lässt. Oben links ist es rot.
const detailed = async (type = 'image/png', alpha = false) => Buffer.from(await page.evaluate(([t, alpha]) => {
  const c = document.createElement('canvas'); c.width = 600; c.height = 400;
  const x = c.getContext('2d');
  for (let i = 0; i < 4000; i++) { x.fillStyle = `hsl(${i * 37 % 360} 80% 50%)`; x.fillRect(i * 7919 % 600, i * 104729 % 400, 9, 9); }
  x.fillStyle = '#f00'; x.fillRect(0, 0, 200, 200);
  if (alpha) x.clearRect(400, 200, 200, 200);
  return c.toDataURL(t, 0.98).split(',')[1];
}, [type, alpha]), 'base64');
const compress = async (name, content, percent) => {
  await pick(name, content);
  await page.evaluate(p => { compressRange.value = p; }, percent);
  return build('compress');
};
const isNearTarget = (out, content, percent) => assert.ok(out.length <= content.length * (1 - percent / 100) * 1.05, `${out.length} von ${content.length} bei ${percent} %`);

test('Chrome: Bilder komprimieren trifft das Ziel, Farben und Transparenz bleiben', opts, async () => {
  for (const [name, type, out] of [['a.jpg', 'image/jpeg', 'image/jpeg'], ['a.webp', 'image/webp', 'image/webp'], ['a.png', 'image/png', 'image/webp']]) {
    const src = await detailed(type, type !== 'image/jpeg');
    for (const percent of [40, 80]) {
      const small = await compress(name, src, percent);
      isNearTarget(small, src, percent);
      const r = await decode(small, out, [[0.15, 0.2], [0.85, 0.75]]);
      near(r.px[0], RED, name);
      if (type !== 'image/jpeg') assert.equal(r.px[1][3], 0, name + ' muss durchsichtig bleiben');
    }
  }
});

test('Chrome: komprimiertes SVG sieht gleich aus und führt auch direkt geöffnet keinen Code aus', opts, async () => {
  const src = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="40" height="20" onload="window.hacked=1">'
    + '<script>window.hacked=1</script><!-- ' + 'x'.repeat(200) + ' --><defs><linearGradient id="v"><stop stop-color="#f00"/></linearGradient><rect id="r" width="20" height="20" style="fill:url(#v)"/></defs>'
    + '<use xlink:href="#r"/><image href="x" onerror="window.hacked=1"/><animate attributeName="x" onbegin="window.hacked=1" dur="1s"/></svg>';
  const small = await compress('a.svg', src, 50);
  const r = await decode(small, 'image/svg+xml');
  assert.deepEqual([r.w, r.h], [40, 20]);
  near(r.px[0], RED, 'links'); assert.equal(r.px[1][3], 0);
  // Ohne Bereinigung würde der Code hier laufen, das zeigt der Vergleich mit dem Original
  for (const [svg, hacked] of [[src, 1], [small.toString(), undefined]]) {
    const own = await browser.newContext({ serviceWorkers: 'block' }), direct = await own.newPage();
    await direct.route('**/direkt.svg', q => q.fulfill({ contentType: 'image/svg+xml', body: svg }));
    await direct.goto(base + 'direkt.svg');
    await direct.waitForTimeout(300);
    assert.equal(await direct.evaluate(() => window.hacked), hacked);
    await own.close();
  }
});

test('Chrome: animiertes GIF wird eine kleinere, abspielbare WEBP-Animation', opts, async () => {
  const src = fs.readFileSync(path.join(__dirname, 'test-files/animation.gif'));
  const small = await compress('a.gif', src, 50);
  isNearTarget(small, src, 50);
  const info = await page.evaluate(async b64 => {
    const d = new ImageDecoder({ type: 'image/webp', data: Uint8Array.from(atob(b64), c => c.charCodeAt(0)) });
    await d.completed; await d.tracks.ready;
    const { image } = await d.decode({ frameIndex: 4 });
    return { frames: d.tracks.selectedTrack.frameCount, loop: d.tracks.selectedTrack.repetitionCount === Infinity, ms: image.duration / 1000 };
  }, small.toString('base64'));
  assert.deepEqual(info, { frames: 5, loop: true, ms: 200 });
});

test('Chrome: PDF und DOCX komprimieren verkleinert die Bilder, Text bleibt lesbar', opts, async () => {
  const png = await detailed('image/png', true), jpg = await detailed('image/jpeg');
  const { PDFDocument } = require('./lib/pdf-lib.min.js');
  const doc = await PDFDocument.create(), p = doc.addPage([600, 800]);
  p.drawText('Rechnung 123', { x: 20, y: 20 });
  p.drawImage(await doc.embedJpg(jpg), { x: 0, y: 400, width: 600, height: 400 });
  p.drawImage(await doc.embedPng(png), { x: 0, y: 40, width: 540, height: 360 });
  const src = Buffer.from(await doc.save()), small = await compress('a.pdf', src, 80);
  isNearTarget(small, src, 80);
  assert.match((await convert('klein.pdf', small, 'txt')).toString(), /Rechnung 123/);
  const r = await decode(await convert('klein.pdf', small, 'png'), 'image/png', [[0.15, 0.1], [0.12, 0.6], [0.8, 0.9]]);
  near(r.px[0], RED, 'JPG'); near(r.px[1], RED, 'PNG'); near(r.px[2], WHITE, 'durchsichtige Stelle');

  const docx = await convert('b.jpg', jpg, 'docx'), smallDocx = await compress('b.docx', docx, 80);
  isNearTarget(smallDocx, docx, 80);
  const html = (await convert('b.docx', smallDocx, 'html')).toString();
  near((await decode(Buffer.from(html.match(/data:image\/jpeg;base64,([^"]+)/)[1], 'base64'), 'image/jpeg', [[0.15, 0.2]])).px[0], RED, 'DOCX');
});

// Zwei Sekunden Video mit Ton im Browser erzeugen, links oben ist es rot
const film = async () => Buffer.from(await page.evaluate(async () => {
    const M = await loadMediabunny();
    const c = document.createElement('canvas'); c.width = 640; c.height = 360;
    const x = c.getContext('2d'), out = new M.Output({ format: new M.Mp4OutputFormat(), target: new M.BufferTarget() });
    const video = new M.CanvasSource(c, { codec: 'avc', quality: new M.Quality({ bitrate: 4e6 }) });
    const audio = new M.AudioBufferSource({ codec: 'opus', quality: new M.Quality({ bitrate: 128000 }) });
    out.addVideoTrack(video); out.addAudioTrack(audio);
    await out.start();
    const sound = new AudioBuffer({ length: 96000, sampleRate: 48000, numberOfChannels: 1 }), wave = sound.getChannelData(0);
    for (let i = 0; i < wave.length; i++) wave[i] = Math.sin(i / 17) / 3;
    await audio.add(sound);
    for (let f = 0; f < 60; f++) {
      for (let i = 0; i < 400; i++) { x.fillStyle = `hsl(${(i * 37 + f * 9) % 360} 80% 50%)`; x.fillRect((i * 7919 + f * 5) % 640, i * 104729 % 360, 40, 40); }
      x.fillStyle = '#f00'; x.fillRect(0, 0, 200, 200);
      await video.add(f / 30, 1 / 30);
    }
    await out.finalize();
    return toBase64(new Uint8Array(out.target.buffer));
  }), 'base64');

test('Chrome: Video mit Ton komprimieren, Vorschau spielt ab', opts, async () => {
  const src = await film();
  const small = await compress('film.mp4', src, 70);
  assert.ok(small.length <= src.length * 0.45, `${small.length} von ${src.length}`); // Kodierer treffen kurze Videos nur ungefähr
  const info = await page.evaluate(async b64 => {
    const M = await loadMediabunny(), blob = new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type: 'video/mp4' });
    const input = new M.Input({ source: new M.BlobSource(blob), formats: M.ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack(), sound = await input.getPrimaryAudioTrack();
    await showPreview(resultPreview, 'Nachher', blob, 'mp4');
    resultBox.style.display = 'block';
    const v = resultPreview.querySelector('video');
    v.muted = true;
    v.currentTime = 1;
    await new Promise((ok, no) => { v.onseeked = ok; v.addEventListener('error', () => no(new Error('Vorschau spielt nicht'))); });
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
    const x = c.getContext('2d'); x.drawImage(v, 0, 0);
    return { codec: await track.getCodec(), sound: !!sound, seconds: Math.round(await input.computeDuration()), ratio: (c.width / c.height).toFixed(1),
      px: [...x.getImageData(c.width * 0.1, c.height * 0.2, 1, 1).data] };
  }, small.toString('base64'));
  assert.deepEqual({ ...info, px: 0 }, { codec: 'avc', sound: true, seconds: 2, ratio: '1.8', px: 0 });
  assert.ok(info.px[0] > 200 && info.px[1] < 50 && info.px[2] < 50, `Farbe ${info.px}`);
  assert.deepEqual(problems, []);
});

test('Chrome: Video in andere Formate umwandeln und nur den Ton speichern', opts, async () => {
  const src = await film();
  await pick('film.mp4', src);
  for (const [target, format, video] of [['mov', 'QuickTime', 'avc'], ['mkv', 'Matroska', 'avc'], ['webm', 'WebM', /^vp|av1/], ['m4a', 'MP4', null], ['wav', 'WAVE', null]]) {
    const out = await build(target);
    const info = await page.evaluate(async b64 => {
      const M = await loadMediabunny();
      const input = new M.Input({ source: new M.BlobSource(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))])), formats: M.ALL_FORMATS });
      const track = await input.getPrimaryVideoTrack();
      return { format: (await input.getFormat()).name, video: track && await track.getCodec(), sound: !!await input.getPrimaryAudioTrack(), seconds: Math.round(await input.computeDuration()) };
    }, out.toString('base64'));
    assert.match(info.format, new RegExp(format, 'i'), target);
    if (video) assert.match(info.video, new RegExp(video)); else assert.equal(info.video, null, target);
    assert.deepEqual([info.sound, info.seconds], [true, 2], target);
  }
  assert.deepEqual(problems, []);
});

test('Chrome: Reiter „Zusammenschneiden“ macht aus Bildern und PDFs eine Datei', opts, async () => {
  const png = await picture();
  await pick('bild.png', png);
  const pdf = await build('pdf');
  await page.click('#tabMerge');
  await page.waitForSelector('.queue-item');
  await page.setInputFiles('#fileInput', [{ name: 'zwei.pdf', mimeType: '', buffer: pdf }, { name: 'drei.png', mimeType: '', buffer: png }]);
  await page.waitForFunction(() => document.querySelectorAll('.queue-item').length === 3);
  const run = async (target, name) => {
    await page.selectOption('#targetFormat', target);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#convertBtn')]);
    assert.equal(download.suggestedFilename(), name);
    return fs.readFileSync(await download.path());
  };
  const merged = await run('pdf', 'bild_zusammen.pdf');
  const { PDFDocument } = require('./lib/pdf-lib.min.js');
  assert.equal((await PDFDocument.load(merged)).getPageCount(), 3);
  // Die übernommene PDF-Seite muss ihren Inhalt behalten
  const px = await page.evaluate(async b64 => {
    const pdf = await openPdf(new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))])), p = await pdf.getPage(2), viewport = p.getViewport({ scale: 1 });
    const c = document.createElement('canvas'); c.width = viewport.width; c.height = viewport.height;
    await p.render({ canvasContext: c.getContext('2d'), viewport }).promise;
    return [...c.getContext('2d').getImageData(c.width / 4, c.height / 2, 1, 1).data];
  }, merged.toString('base64'));
  near(px, RED, 'Seite 2');

  await page.click('[aria-label="zwei.pdf entfernen"]');
  const r = await decode(await run('png', 'bild_zusammen.png'), 'image/png', [[0.25, 0.25], [0.25, 0.75], [0.75, 0.75]]);
  assert.deepEqual([r.w, r.h], [40, 40]);
  near(r.px[0], RED, 'oben'); near(r.px[1], RED, 'unten'); assert.equal(r.px[2][3], 0);
  assert.deepEqual(problems, []);
});

test('Chrome: startet und konvertiert komplett offline, ohne fremde Server', opts, async () => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => window.pdfjsLib);
  const pdf = await convert('a.txt', 'Offline geht', 'pdf');          // braucht pdf-lib, fontkit, Schrift
  assert.match((await convert('a.pdf', pdf, 'txt')).toString(), /Offline geht/); // braucht pdf.js samt Worker
  const docx = await convert('a.txt', 'Wort', 'docx');
  assert.match((await convert('a.docx', docx, 'md')).toString(), /Wort/);        // braucht JSZip, mammoth, turndown
  assert.deepEqual(requests.filter(u => /^https?:/.test(u) && !u.startsWith(base)), []);
  assert.deepEqual(problems, []);
});

test('Chrome: WEBP-Ersatz für Safari liefert echte Bilder, auch offline', opts, async () => {
  const png = await picture();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.addInitScript(() => { // wie Safari: PNG statt WEBP
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (cb, type, q) { return toBlob.call(this, cb, type === 'image/webp' ? 'image/png' : type, q); };
  });
  await page.reload();
  await page.waitForFunction(() => window.pdfjsLib);
  const webp = await convert('bild.png', png, 'webp');
  assert.equal(webp.toString('latin1', 8, 12), 'WEBP');
  const r = await decode(webp, 'image/webp');
  assert.deepEqual([r.w, r.h], [40, 20]);
  near(r.px[0], RED, 'links');
  assert.equal(r.px[1][3], 0, 'rechts muss durchsichtig bleiben');
  assert.deepEqual(problems, []);
});

test('Chrome: Warteschlange mit mehreren Dateien und ZIP', opts, async () => {
  const png = await picture();
  await page.setInputFiles('#fileInput', [
    { name: 'eins.png', mimeType: '', buffer: png }, { name: 'zwei.png', mimeType: '', buffer: png },
    { name: 'text.txt', mimeType: '', buffer: Buffer.from('Hallo') }]);
  await page.waitForFunction(() => document.querySelectorAll('.queue-item').length === 3);
  await page.selectOption('#targetFormat', 'jpg');
  await page.click('#convertBtn');
  await page.waitForSelector('#zipBtn');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#zipBtn')]);
  assert.equal(download.suggestedFilename(), 'konvertiert.zip');
  const zip = await JSZip.loadAsync(fs.readFileSync(await download.path()), { checkCRC32: true });
  assert.deepEqual(Object.keys(zip.files), ['eins.jpg', 'zwei.jpg']);
  near((await decode(await zip.file('zwei.jpg').async('nodebuffer'), 'image/jpeg')).px[0], RED, 'jpg');
  assert.match(await page.textContent('#queueList'), /text\.txt.*Übersprungen/);
  assert.deepEqual(problems, []);
});

test('Chrome: PDF → Bild läuft weiter, wenn die App nicht sichtbar ist', opts, async () => {
  const pdf = await convert('a.txt', 'Hallo Hintergrund', 'pdf');
  await page.addInitScript(() => {
    window.requestAnimationFrame = () => 0; // ein unsichtbarer Tab bekommt keine Frames
    Object.defineProperty(document, 'hidden', { get: () => true });
  });
  await page.reload();
  await page.waitForFunction(() => window.pdfjsLib);
  await page.setInputFiles('#fileInput', ['a.pdf', 'b.pdf'].map(name => ({ name, mimeType: '', buffer: pdf })));
  await page.waitForFunction(() => document.querySelectorAll('.queue-item').length === 2);
  await page.selectOption('#targetFormat', 'png');
  await page.click('#convertBtn');
  await page.waitForFunction(() => /2 von 2 Dateien fertig/.test(document.getElementById('resultTitle').textContent));
  assert.deepEqual(problems, []);
});

test('Chrome: lange Dateinamen und breite Tabellen machen die Seite am Handy nicht breiter', opts, async () => {
  const phone = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });
  try {
    page = await phone.newPage();
    await page.goto(base);
    await page.waitForFunction(() => window.pdfjsLib);
    const width = () => page.evaluate(() => document.documentElement.scrollWidth);
    const row = Array(20).fill('Spaltenname').join(',');
    for (const name of [`${'IMG_2026'.repeat(12)}.csv`, 'tabelle.csv']) {
      await pick(name, `${row}\n${row}`);
      assert.equal(await width(), 360, name);
      await page.click('#convertBtn');
      await page.waitForFunction(() => document.getElementById('resultBox').style.display === 'block');
      assert.equal(await width(), 360, `${name} nach dem Konvertieren`);
    }
  } finally {
    await phone.close();
  }
});
test('#43 Chrome: PDF → PNG verkleinert riesige Seiten, statt leere Bilder zu liefern', opts, async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 200]); doc.addPage([14400, 14400]);
  const zip = await JSZip.loadAsync(await convert('plan.pdf', Buffer.from(await doc.save()), 'png'));
  const large = await decode(await zip.file('plan_002.png').async('nodebuffer'), 'image/png');
  assert.ok(large.w > 5000 && large.w * large.h <= 50e6, `${large.w} × ${large.h}`);
  assert.equal((await decode(await zip.file('plan_001.png').async('nodebuffer'), 'image/png')).w, 400);
  assert.match(await page.evaluate(() => resultNote), /verkleinert/);
});
test('#49 Chrome: Text aus PDFs hat nur die sichtbaren Leerzeichen', opts, async () => {
  const doc = await PDFDocument.create(), font = await doc.embedFont('Helvetica'), p = doc.addPage(), size = 12, y = 500;
  const w = font.widthOfTextAtSize('Rech', size), all = font.widthOfTextAtSize('Rechnung ', size);
  p.drawText('Rech', { x: 50, y, size, font }); p.drawText('nung', { x: 50 + w, y, size, font });
  p.drawText('Nr. 5', { x: 50 + all, y, size, font }); p.drawText('Zeile zwei', { x: 50, y: 480, size, font });
  assert.equal((await convert('r.pdf', Buffer.from(await doc.save()), 'txt')).toString(), '--- Seite 1 ---\nRechnung Nr. 5\nZeile zwei');
});
test('#50 Chrome: Text aus asiatischen PDFs mit vordefinierter CMap', opts, async () => {
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    '<</Length 38>>stream\nBT /F1 20 Tf 20 100 Td <4F60597D> Tj ET\nendstream',
    '<</Type/Font/Subtype/Type0/BaseFont/STSong-Light/Encoding/UniGB-UCS2-H/DescendantFonts[6 0 R]>>',
    '<</Type/Font/Subtype/CIDFontType0/BaseFont/STSong-Light/CIDSystemInfo<</Registry(Adobe)/Ordering(GB1)/Supplement 2>>/FontDescriptor 7 0 R>>',
    '<</Type/FontDescriptor/FontName/STSong-Light/Flags 6/FontBBox[0 0 1000 1000]/ItalicAngle 0/Ascent 800/Descent -200/CapHeight 700/StemV 80>>'];
  const pdf = `%PDF-1.4\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('')}trailer<</Root 1 0 R/Size 8>>\n%%EOF`;
  assert.match((await convert('cn.pdf', pdf, 'txt')).toString(), /你好/);
  assert.match(await page.evaluate(() => new CMapReader().fetch({ name: 'gibt-es-nicht' }).catch(e => e.message)), /fehlt/);
});
test('#64 Chrome: eingeschleuste Skripte und Ereignisse laufen auf der Seite nicht', opts, async () => {
  const ran = await page.evaluate(async () => {
    const s = document.createElement('script'); s.textContent = 'window.eingeschleust = 1'; document.body.append(s);
    const d = document.createElement('div'); d.innerHTML = '<img src="data:," onerror="window.eingeschleust = 2">'; document.body.append(d);
    await new Promise(r => setTimeout(r, 200));
    return window.eingeschleust;
  });
  assert.equal(ran, undefined);
  assert.ok(problems.some(p => /Content Security Policy/.test(p)));
});
