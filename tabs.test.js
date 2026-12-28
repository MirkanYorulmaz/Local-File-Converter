'use strict';
// Reiter: Konvertierung, Komprimierung und Zusammenschneiden, dazu das Umwandeln von Videos
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument } = require('./lib/pdf-lib.min.js');
const { load } = require('./harness');
let h;
beforeEach(async () => { h = await load(); });
afterEach(() => h.finish());

const status = () => h.el('status').textContent;
const shown = id => h.el(id).style.display !== 'none';
const options = () => [...h.el('targetFormat').options].map(o => o.value);
const names = () => h.plain(h.get('queue.map(i => i.file.name)'));
const states = () => h.plain(h.get('queue.map(i => i.state)'));
const button = (row, label) => [...h.doc.querySelectorAll('.queue-item')[row].querySelectorAll('button')].find(b => b.textContent === label);
const open = async id => { h.el(id).click(); await h.tick(); };
const merge = async (files, target) => {
  await h.win.switchMode('merge');
  await h.win.handleFiles(files);
  h.el('targetFormat').value = target;
  await h.win.runConversion(false);
  return h.get('mergeResult')?.blob;
};
const pdf = async (pages, name, edit = () => {}) => {
  const doc = await PDFDocument.create();
  for (const width of pages) doc.addPage([width, 500]);
  edit(doc);
  return h.file(await doc.save(), name);
};
const widths = async blob => (await PDFDocument.load(await h.bytes(blob))).getPages().map(p => Math.round(p.getWidth()));

test('Jeder Reiter zeigt nur seine eigenen Ziele, die Datei bleibt', async () => {
  await h.pick(await h.sample('mp4'));
  assert.deepEqual(options(), ['mov', 'webm', 'mkv', 'm4a', 'wav']);
  await open('tabCompress');
  assert.deepEqual(options(), ['compress']);
  assert.equal(h.el('tabCompress').getAttribute('aria-selected'), 'true');
  assert.equal(h.el('tabConvert').getAttribute('aria-selected'), 'false');
  assert.match(h.el('convertBtn').textContent, /^Komprimieren/);
  assert.match(h.el('fileInfo').textContent, /film\.mp4/);
  await h.pick(await h.sample('txt'));
  assert.deepEqual(options(), ['zip']);
  await open('tabConvert');
  assert.deepEqual(options(), h.plain(h.get('TARGET_MAP').txt));
  await open('tabConvert'); // schon offen, nichts passiert
  assert.match(h.el('convertBtn').textContent, /^Konvertieren/);
});
test('Reiter lassen sich ohne Datei wechseln', async () => {
  for (const id of ['tabCompress', 'tabMerge', 'tabConvert']) {
    await open(id);
    assert.match(h.el('targetFormat').textContent, /Zuerst Datei laden/);
    assert.ok(h.el('convertBtn').disabled);
  }
});
test('Eine einzelne Datei lässt sich in jedem Reiter wieder entfernen', async () => {
  for (const id of ['tabConvert', 'tabCompress', 'tabMerge']) {
    await open(id);
    await h.win.handleFiles([await h.sample('txt')]);
    assert.ok(shown('clearBtn'), id);
    h.el('clearBtn').click();
    assert.equal(h.el('fileInfo').textContent, 'Noch keine Datei geladen.');
    assert.ok(h.el('convertBtn').disabled && !shown('clearBtn') && !shown('addBtn'), id);
    assert.equal(h.get('currentFile'), null);
  }
});
test('Datei während der Konvertierung entfernt: Ergebnis erscheint nicht mehr', async () => {
  await h.pick(await h.sample('txt'));
  const run = h.win.runConversion(false);
  assert.ok(h.el('tabMerge').disabled, 'kein Wechsel mitten in der Arbeit');
  h.el('clearBtn').click();
  await run;
  assert.equal(h.st.clicks.length, 0);
  assert.ok(!shown('resultBox') && h.el('convertBtn').disabled && !h.el('tabMerge').disabled);
});
test('Einzelne Datei: jeder Reiter merkt sich Ergebnis und Ziel', async () => {
  await h.run(await h.sample('txt'), 'md');
  await open('tabCompress');
  assert.ok(!shown('resultBox'));
  await h.win.runConversion(false);
  assert.equal(h.el('directDownloadLink').download, 'a.zip');
  await open('tabConvert');
  assert.ok(shown('resultBox'));
  assert.equal(h.el('directDownloadLink').download, 'a.md');
  assert.equal(h.el('targetFormat').value, 'md');
  await open('tabMerge');
  assert.ok(!shown('resultBox'));
  await open('tabConvert');
  assert.equal(h.get('queueMode'), false);
  assert.equal(h.el('directDownloadLink').download, 'a.md');
});
test('Mehrere Dateien: Ergebnisse der Reiter kommen sich nicht in die Quere', async () => {
  await h.queue([h.file('1', 'a.txt'), h.file('2', 'b.txt')], 'html');
  await open('tabMerge');
  assert.deepEqual(states(), ['waiting', 'waiting']);
  h.el('targetFormat').value = 'txt';
  await h.win.runConversion(false);
  assert.ok(shown('directDownloadLink') && !shown('zipBtn') && !shown('folderBtn'));
  await open('tabConvert');
  assert.deepEqual(states(), ['done', 'done']);
  assert.ok(shown('zipBtn') && !shown('directDownloadLink'));
  assert.match(h.el('resultTitle').textContent, /^2 von 2/);
  await open('tabMerge');
  assert.equal(h.el('directDownloadLink').download, 'a_zusammen.txt');
  await open('tabConvert');
  button(0, '✕').click();
  await open('tabMerge');
  assert.ok(!shown('resultBox'), 'Liste geändert, altes Ergebnis passt nicht mehr');
});

test('Zusammenschneiden: braucht zwei passende Dateien und erklärt, was fehlt', async () => {
  const hint = () => h.el('targetFormat').textContent;
  await open('tabMerge');
  await h.win.handleFiles([await h.sample('pdf')]);
  assert.match(hint(), /Noch eine Datei hinzufügen/);
  await h.win.runConversion(false); // ohne Ziel passiert nichts
  await h.win.handleFiles([h.file('x', 'tabelle.xlsx')]); // kommt dazu, statt zu ersetzen
  assert.deepEqual(names(), ['doc.pdf', 'tabelle.xlsx']);
  assert.match(hint(), /passen nicht zusammen/);
  h.el('clearBtn').click();
  await h.win.handleFiles([await h.sample('mp4'), await h.sample('mov')]);
  assert.match(hint(), /Für Videos noch nicht/);
  assert.ok(h.el('convertBtn').disabled);
});
test('PDF: Seiten aller Dateien in der gewählten Reihenfolge, Bilder und Texte dazu', async () => {
  await open('tabMerge');
  await h.win.handleFiles([await pdf([100, 110], 'a.pdf'), await pdf([200], 'b.pdf'), await h.sample('png'), await h.sample('docx'), await h.sample('mp4')]);
  assert.match(h.el('targetFormat').selectedOptions[0].textContent, /^PDF.*4 von 5 Dateien/);
  button(1, '↑').click();
  assert.deepEqual(names(), ['b.pdf', 'a.pdf', 'bild.png', 'a.docx', 'film.mp4']);
  assert.equal(h.doc.querySelector('.queue-item').textContent.includes('b.pdf'), true);
  assert.equal(h.doc.activeElement.textContent, '↑');
  button(0, '↑').click(); // schon ganz oben
  await h.win.runConversion(false);
  assert.deepEqual(await widths(h.get('mergeResult').blob), [200, 100, 110, 842, 595]);
  assert.deepEqual(states(), ['done', 'done', 'done', 'done', 'skipped']);
  assert.equal(h.st.clicks.at(-1).download, 'b_zusammen.pdf');
  assert.match(status(), /^Zusammengeschnitten: b_zusammen\.pdf\. Aus Word-.*nur der Text/);
  button(0, '↓').click();
  assert.deepEqual(names().slice(0, 2), ['a.pdf', 'b.pdf']);
  assert.ok(!shown('resultBox'), 'neue Reihenfolge, altes Ergebnis weg');
});
test('PDF: Formulare bekommen einen Hinweis, defekte und geschützte Dateien einen klaren Fehler', async () => {
  const form = await pdf([100], 'f.pdf', d => d.getForm().createTextField('x').addToPage(d.getPage(0)));
  await merge([form, await pdf([100], 'a.pdf')], 'pdf');
  assert.match(status(), /Formulare und digitale Signaturen/);
  h.el('clearBtn').click();
  const locked = await pdf([100], 'zu.pdf', d => { d.context.trailerInfo.Encrypt = d.context.obj({ Filter: 'Standard' }); });
  assert.equal(await merge([await pdf([100], 'a.pdf'), locked], 'pdf'), undefined);
  assert.equal(status(), 'Fehler bei zu.pdf: Das PDF ist geschützt und lässt sich nicht zusammenschneiden.');
  assert.deepEqual(states(), ['waiting', 'error']);
  assert.ok(!shown('resultBox') && !h.el('convertBtn').disabled);
  button(1, '✕').click();
  await merge([await pdf([120], 'b.pdf')], 'pdf');
  assert.deepEqual(await widths(h.get('mergeResult').blob), [100, 120]);
});
test('Bilder: gleich breit untereinander oder gleich hoch nebeneinander, große werden verkleinert', async () => {
  h.st.image = { w: 400, h: 300 };
  await merge([await h.sample('png'), await h.sample('jpg'), await h.sample('gif')], 'jpg');
  const last = () => h.st.toBlobCalls.at(-1);
  assert.deepEqual([last().mime, last().w, last().h, last().q], ['image/jpeg', 400, 900, 0.92]);
  assert.deepEqual(h.st.ctxs.at(-1).draws.map(d => d.slice(1)), [[0, 0, 400, 300], [0, 300, 400, 300], [0, 600, 400, 300]]);
  assert.equal(h.st.clicks.at(-1).download, 'bild_zusammen.jpg');

  h.el('targetFormat').value = 'png';
  h.el('targetFormat').dispatchEvent(new h.win.Event('change'));
  assert.ok(shown('directionRow') && !shown('qualityRow'));
  h.el('direction').value = 'right';
  await h.win.runConversion(false);
  assert.deepEqual([last().mime, last().w, last().h], ['image/png', 1200, 300]);
  assert.equal(h.st.ctxs.at(-1).fills.length, 0, 'PNG bleibt durchsichtig');

  h.st.image = { w: 8000, h: 6000 };
  await h.win.runConversion(false);
  assert.ok(last().w <= 16384 && last().w * last().h <= 50.1e6);
  assert.match(status(), /Bilder wurden verkleinert/);
  await open('tabConvert');
  assert.ok(!shown('directionRow'));
});
test('Texte: TXT, Markdown und Word mit Leerzeile dazwischen', async () => {
  const files = [h.file('# Eins', 'a.md'), h.file('**Zwei**', 'b.md')];
  assert.equal(await (await merge(files, 'md')).text(), '# Eins\n\n**Zwei**');
  assert.equal(h.get('mergeResult').name, 'a_zusammen.md');
  h.el('targetFormat').value = 'txt';
  await h.win.runConversion(false);
  assert.equal(await h.get('mergeResult').blob.text(), 'Eins\n\nZwei');
  h.el('targetFormat').value = 'docx';
  await h.win.runConversion(false);
  assert.equal(await (await h.convert(h.file(await h.bytes(h.get('mergeResult').blob), 'x.docx'), 'txt')).text(), 'Eins\n\n\n\nZwei\n\n');
});
test('Word-Dokument ohne Text: klare Meldung statt leerer Seite', async () => {
  const empty = h.file(await h.bytes(await h.win.textToDocxBlob('')), 'leer.docx');
  await merge([await h.sample('txt'), empty], 'pdf');
  assert.match(status(), /^Fehler bei leer\.docx: .*enthält keinen Text/);
});
test('Tabellen: Spalten werden nach Namen zugeordnet, Reihenfolge und Werte bleiben', async () => {
  const csv = await (await merge([h.file('Name;2024;2025\nAnna;+49 170 1;2', 'a.csv'), h.file('2025,Name,Ort\n3,Ben,Köln', 'b.csv'),
    h.file('[{"Name":"=1+1","2024":5}]', 'c.json')], 'csv')).text();
  assert.equal(csv, "Name;2024;2025;Ort\r\nAnna;+49 170 1;2;\r\nBen;;3;Köln\r\n'=1+1;5;;");
  h.el('targetFormat').value = 'json';
  await h.win.runConversion(false);
  assert.deepEqual(JSON.parse(await h.get('mergeResult').blob.text()),
    [{ Name: 'Anna', 2024: '+49 170 1', 2025: '2' }, { 2025: '3', Name: 'Ben', Ort: 'Köln' }, { Name: '=1+1', 2024: 5 }]);
  assert.deepEqual(h.plain(h.win.mergeRows([[['a', 'a'], [1, 2]], [['a', 'a', 'b'], [3, 4]], []])), [['a', 'a', 'b'], [1, 2, ''], [3, 4, '']]);
});
test('Zusammenschneiden: Abbrechen, währenddessen ist die Liste fest', async () => {
  await open('tabMerge');
  await h.win.handleFiles([h.file('1', 'a.txt'), h.file('2', 'b.txt')]);
  const real = h.win.buildOutputBlob;
  h.win.buildOutputBlob = async (...a) => {
    assert.ok(h.el('dropZone').inert && h.el('queueList').inert && h.el('tabConvert').disabled && shown('cancelBtn'));
    await h.win.handleFiles([h.file('3', 'c.txt')]);
    await h.win.runConversion(false);
    h.el('cancelBtn').click();
    return real(...a);
  };
  await h.win.runConversion(false);
  assert.equal(status(), 'Abgebrochen.');
  assert.deepEqual(names(), ['a.txt', 'b.txt']);
  assert.deepEqual(states(), ['waiting', 'waiting']);
  assert.ok(!h.el('dropZone').inert && !h.el('tabConvert').disabled && !shown('resultBox') && h.get('mergeResult') === null);
});
test('Android: Zusammenschneiden läuft im Dienst, das Ergebnis geht über Speichern und Teilen', async () => {
  const log = [];
  h.win.Capacitor = { isNativePlatform: () => true, Plugins: {
    Filesystem: { rmdir: async () => {}, writeFile: async o => ({ uri: 'file:///' + o.path }) },
    Background: Object.fromEntries(['start', 'update', 'stop'].map(k => [k, async o => { log.push([k, o.text]); }])),
    Share: { share: async o => { log.push(['share', o.url]); } },
    SaveAs: { save: async o => { log.push(['save', o.filename]); return { saved: true }; } } } };
  Object.defineProperty(h.doc, 'hidden', { configurable: true, value: true });
  await merge([h.file('1', 'a.txt'), h.file('2', 'b.txt')], 'txt');
  assert.deepEqual(log, [['start', '2 Dateien'], ['update', 'Datei 1 von 2'], ['update', 'Datei 2 von 2'], ['stop', 'a_zusammen.txt. Tippen zum Speichern.']]);
  assert.equal(h.st.clicks.length, 0);
  assert.equal(h.el('convertBtn').textContent, 'Zusammenschneiden');
  log.length = 0;
  await open('resultSaveAsBtn');
  await open('shareBtn');
  assert.deepEqual(log, [['save', 'a_zusammen.txt'], ['share', 'file:///export/a_zusammen.txt']]);
});

test('Video umwandeln: Format, Dateityp, Name und Fortschritt', async () => {
  const v = h.mediabunny();
  for (const [target, kind, type] of [['mov', 'Mov', 'video/quicktime'], ['webm', 'WebM', 'video/webm'], ['mkv', 'Mkv', 'video/x-matroska'],
    ['m4a', 'Mp4', 'audio/mp4'], ['wav', 'Wav', 'audio/wav']]) {
    await h.run(await h.sample('mp4'), target);
    assert.equal(v.format, kind);
    assert.equal(h.get('lastOutputBlob').type, type);
    assert.equal(h.st.clicks.at(-1).download, `film.${target}`, status());
    assert.equal(!!v.options.video?.discard, ['m4a', 'wav'].includes(target));
  }
  assert.match(v.progress, /^Ton wird gespeichert: 34 %/);
  await h.tick();
  const audio = h.el('resultPreview').querySelector('audio');
  assert.ok(audio.controls);
  await h.pick(await h.sample('txt'));
  assert.ok(h.st.revoked.includes(audio.src));
});
test('Video umwandeln: MP4 bekommt H.264 und AAC, Passendes bleibt unverändert', async () => {
  let v = h.mediabunny();
  await h.run(await h.sample('mov'), 'mp4');
  assert.ok(!v.options.video && !v.options.audio);
  v = h.mediabunny({ videoCodec: 'vp9', audioCodec: 'opus' });
  await h.run(await h.sample('webm'), 'mp4');
  assert.deepEqual(h.plain([v.options.video, v.options.audio]), [{ codec: 'avc' }, { codec: 'aac' }]);
  await h.run(await h.sample('webm'), 'm4a');
  assert.deepEqual(h.plain(v.options.audio), { codec: 'aac' });
  v = h.mediabunny({ audioCodec: 'opus', noAudioCodec: true });
  await h.run(await h.sample('webm'), 'mov');
  assert.ok(!v.options.audio);
  await h.run(await h.sample('webm'), 'm4a');
  assert.deepEqual(h.plain(v.options.audio), {});
});
test('Video umwandeln: verständliche Fehler', async () => {
  for (const [o, target, msg] of [[{ silent: true }, 'wav', /keinen Ton/], [{ noVideo: true }, 'webm', /kein Video/], [{ discarded: true }, 'mkv', /nicht verarbeiten/]]) {
    h.mediabunny(o);
    await h.run(await h.sample('mp4'), target);
    assert.match(status(), msg);
  }
});
