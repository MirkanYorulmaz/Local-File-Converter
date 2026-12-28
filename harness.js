'use strict';
// Lädt index.html in jsdom und ersetzt Browser-APIs, die jsdom nicht hat
// (Canvas, Image, Blob-URLs, pdf.js, Downloads, Teilen, Dateidialog).
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');
const { Blob: NodeBlob } = require('buffer');

const COV = !!process.env.COVERAGE;
const instrumenter = COV
  ? require('istanbul-lib-instrument').createInstrumenter({ esModules: false, compact: false })
  : null;

const read = p => fs.readFileSync(path.join(__dirname, p), 'utf8');
const cache = {};
const script = (name, code) => (cache[name] = cache[name] || new vm.Script(code, { filename: name }));

class TestFile extends NodeBlob {
  constructor(parts, name, opts = {}) { super(parts, opts); this.name = name; this.lastModified = Date.now(); }
}
// Minimales, gültiges JPEG (3x2, 3 Kanäle) – pdf-lib kann es einbetten.
const JPEG = new Uint8Array([0xff,0xd8,0xff,0xc0,0x00,0x11,0x08,0x00,0x02,0x00,0x03,0x03,1,0x11,0,2,0x11,0,3,0x11,0,0xff,0xd9]);
const jpegFor = (w, h) => { const j = new Uint8Array(JPEG); j[7] = h >> 8; j[8] = h & 255; j[9] = w >> 8; j[10] = w & 255; return j; };
// WEBP-Hülle mit einem VP8-Block, wie sie der Browser liefert
const webpFor = data => {
  const b = Buffer.alloc(20 + data.length + data.length % 2);
  b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(b.length - 8, 4); b.write('WEBPVP8 ', 8, 'latin1'); b.writeUInt32LE(data.length, 16);
  return b;
};
const PNG = new Uint8Array([137,80,78,71,13,10,26,10,...new Array(24).fill(0)]);
const LIBS = ['pdf-lib.min.js','fontkit.umd.min.js','jszip.min.js','marked.min.js','turndown.js','purify.min.js','mammoth.browser.min.js'];

async function load(opts = {}) {
  const html = read('index.html');
  const m = html.match(/<script>\n([\s\S]*?)<\/script>\s*<\/body>/);
  if (!m) throw new Error('Inline-Skript in index.html nicht gefunden');
  // "outside-only" führt die Skripte der Seite nicht aus, das passiert unten gezielt
  const dom = new JSDOM(html,
    { url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window, ctx = dom.getInternalVMContext();
  const st = { clicks: [], created: [], revoked: [], toBlobCalls: [], ctxs: [], imageSrcs: [], swRegs: [],
    canvasMode: 'ok', weight: 0, imageFail: false, image: { w: 4, h: 3 }, pdfPages: [[{ str: 'Hallo Welt', hasEOL: true }]] };

  // Gleiche Typed-Array-Klassen wie Node, damit instanceof-Prüfungen in den Libs passen.
  for (const k of ['ArrayBuffer','Uint8Array','Uint8ClampedArray','Int8Array','Uint16Array','Int16Array','Uint32Array','Int32Array','Float32Array','Float64Array','DataView','TextEncoder','TextDecoder'])
    Object.defineProperty(win, k, { value: globalThis[k], configurable: true, writable: true });
  win.Blob = NodeBlob; win.File = TestFile;
  win.URL.createObjectURL = b => { const u = 'blob:mock/' + (st.created.length + 1); st.created.push({ u, b }); return u; };
  win.URL.revokeObjectURL = u => st.revoked.push(u);
  win.CompressionStream = CompressionStream; win.Response = Response;
  win.setImmediate = (f, ...a) => setImmediate(f, ...a);
  win.clearImmediate = id => clearImmediate(id);
  // jsdom-FileReader akzeptiert keine Node-Blobs (JSZip nutzt ihn für Blob-Eingaben)
  win.FileReader = class {
    readAsArrayBuffer(b) {
      b.arrayBuffer().then(r => { this.result = r; this.onload && this.onload({ target: this }); },
        e => this.onerror && this.onerror(e));
    }
  };
  win.console.warn = () => {};
  win.fetch = async u => {
    if (!String(u).includes('DejaVuSans')) throw new Error('offline');
    const ab = new Uint8Array(fs.readFileSync(path.join(__dirname, 'lib/DejaVuSans.ttf'))).buffer;
    return { ok: true, arrayBuffer: async () => ab };
  };

  const proto = win.HTMLCanvasElement.prototype;
  proto.getContext = function () {
    if (!this._ctx) {
      this._ctx = { fills: [], draws: [],
        set fillStyle(v) { this.fills.push(['style', v]); },
        fillRect(...a) { this.fills.push(['rect', ...a]); },
        drawImage(...a) { this.draws.push(a); },
        getImageData(x, y, w, h) {
          const d = new Uint8ClampedArray(w * h * 4);
          for (let i = 0; i < d.length; i += 4) { d[i] = 10; d[i + 1] = 20; d[i + 2] = 30; d[i + 3] = 255; }
          if (st.transparent) d[3] = 0;
          return { data: d, width: w, height: h };
        },
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
        putImageData(img) { st.pixels = img.data; } };
      st.ctxs.push(this._ctx);
    }
    return this._ctx;
  };
  proto.toBlob = function (cb, mime = 'image/png', q) {
    st.toBlobCalls.push({ mime, q, w: this.width, h: this.height });
    if (st.canvasMode === 'null') return cb(null);
    // Mit st.weight hängt die Größe wie bei echten Bildern von Pixelzahl und Qualität ab
    const pad = new Uint8Array(Math.round(this.width * this.height * (q ?? 1) * st.weight));
    const body = mime === 'image/webp' && st.weight ? [webpFor(pad)] : [mime === 'image/jpeg' ? jpegFor(this.width, this.height) : PNG, pad];
    cb(new NodeBlob(body, { type: st.canvasMode === 'wrongType' ? 'image/png' : mime }));
  };
  proto.toDataURL = () => 'data:image/png;base64,AAAA';
  win.Image = class {
    set src(v) {
      st.imageSrcs.push(v);
      setTimeout(() => {
        if (st.imageFail) return this.onerror && this.onerror(new win.Event('error'));
        this.naturalWidth = this.width = st.image.w; this.naturalHeight = this.height = st.image.h;
        this.onload && this.onload();
      }, 0);
    }
  };
  win.createImageBitmap = async (blob, o) => {
    (st.bitmaps = st.bitmaps || []).push(o);
    if (st.imageFail) throw new Error('defekt');
    return { width: st.image.w, height: st.image.h };
  };
  win.HTMLAnchorElement.prototype.click = function () { st.clicks.push({ href: this.href, download: this.download }); };
  win.pdfjsLib = { GlobalWorkerOptions: {}, getDocument: o => (st.pdfOptions = o, { promise: Promise.resolve({
    numPages: st.pdfPages.length, destroy: () => { st.pdfDestroyed = (st.pdfDestroyed || 0) + 1; },
    getPage: async i => ({ getTextContent: async () => ({ items: st.pdfPages[i - 1] }),
      getViewport: ({ scale }) => ({ width: 50 * scale, height: 70 * scale }),
      render: () => ({ promise: Promise.resolve() }) }) }) }) };
  if (opts.sw) Object.defineProperty(win.navigator, 'serviceWorker', { configurable: true, value: {
    register: u => { st.swRegs.push(u); return opts.swFail ? Promise.reject(new Error('x')) : Promise.resolve(); } } });

  if (opts.capacitor) win.Capacitor = opts.capacitor;
  LIBS.forEach(f => script(f, read('lib/' + f)).runInContext(ctx));
  const code = m[1];
  script('app' + (COV ? '-cov' : ''), COV ? instrumenter.instrumentSync(code, 'index.html') : code).runInContext(ctx);

  const h = { win, st, doc: win.document,
    el: id => win.document.getElementById(id),
    get: e => vm.runInContext(e, ctx),
    file: (content, name, type = '') => new TestFile([content], name, { type }),
    bytes: async b => Buffer.from(await b.arrayBuffer()),
    plain: x => JSON.parse(JSON.stringify(x)),
    nav: (k, v) => Object.defineProperty(win.navigator, k, { configurable: true, value: v }),
    tick: (ms = 20) => new Promise(r => setTimeout(r, ms)),
    pick: async f => { await win.handleSelectedFile(f); return f; },
    convert: async (f, target) => { await win.handleSelectedFile(f); return win.buildOutputBlob(target); },
    // Öffnet den Reiter, in dem es das Ziel gibt
    tab: target => win.switchMode(['compress', 'zip'].includes(target) ? 'compress' : 'convert'),
    queue: async (files, target) => {
      await win.handleFiles(files); await h.tab(target); h.el('targetFormat').value = target; await win.runConversion(false);
    },
    run: async (f, target, picker = false) => {
      await win.handleSelectedFile(f); await h.tab(target); h.el('targetFormat').value = target; await win.runConversion(picker);
    },
    sample: async kind => {
      const t = { png: [PNG, 'bild.png'], jpg: [JPEG, 'foto.jpg'], gif: [Buffer.from('GIF89a'), 'anim.gif'],
        webp: [Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]), 'b.webp'],
        bmp: [Buffer.concat([Buffer.from('BM'), Buffer.alloc(12), Buffer.from([40, 0, 0, 0])]), 'c.bmp'],
        svg: ['<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"></svg>', 'grafik.svg'],
        pdf: ['%PDF-1.4', 'doc.pdf'], txt: ['Hallo Welt\nZeile 2', 'a.txt'],
        html: ['<h1>Titel</h1><p>Absatz <b>fett</b></p>', 'a.html'], md: ['# Titel\n\nText **fett**', 'a.md'],
        json: ['[{"a":1,"b":"x"},{"a":2,"b":"y"}]', 'a.json'], csv: ['a;b\n1;2\n3;4', 'a.csv'],
        mp4: [Buffer.from('\0\0\0\x18ftypisom' + '\0'.repeat(988), 'latin1'), 'film.mp4'],
        mov: [Buffer.from('\0\0\0\x14ftypqt  ' + '\0'.repeat(988), 'latin1'), 'film.mov'],
        webm: [Buffer.from('\x1a\x45\xdf\xa3' + '\0'.repeat(996), 'latin1'), 'film.webm'],
        mkv: [Buffer.from('\x1a\x45\xdf\xa3' + '\0'.repeat(996), 'latin1'), 'film.mkv'] }[kind];
      if (t) return h.file(t[0], t[1]);
      if (kind === 'docx') return h.file(await h.bytes(await win.textToDocxBlob('Überschrift\nZeile & <x>')), 'a.docx');
      throw new Error('kein Sample für ' + kind);
    },
    // Nachbildung der Video-Bibliothek, der echte Ablauf steht in browser.test.js
    mediabunny(o = {}) {
      const v = h.st.video = { disposed: 0 };
      win.VideoEncoder = class {};
      class Target { }
      const M = {
        ...Object.fromEntries(['Mov', 'WebM', 'Mkv', 'Wav'].map(f => [`${f}OutputFormat`, class { kind = f; }])),
        ALL_FORMATS: [], BlobSource: class {}, BufferTarget: Target, Mp4OutputFormat: class { kind = 'Mp4'; }, Quality: class { constructor(q) { Object.assign(this, q); } },
        Output: class { constructor(x) { this.target = x.target; v.format = x.format.kind; } },
        Input: class {
          canRead = async () => !o.unreadable;
          getPrimaryVideoTrack = async () => o.noVideo ? null : { getCodec: async () => o.videoCodec ?? 'avc', getDisplayWidth: async () => 1920, getDisplayHeight: async () => 1080, computePacketStats: async () => ({ averagePacketRate: o.fps ?? 30 }) };
          getPrimaryAudioTrack = async () => o.silent ? null : { getCodec: async () => o.audioCodec ?? 'aac', computePacketStats: async () => ({ averageBitrate: 160000 }), getNumberOfChannels: async () => 2, getSampleRate: async () => 48000 };
          computeDuration = async () => o.duration ?? 0.01;
          dispose() { v.disposed++; }
        },
        getFirstEncodableAudioCodec: async () => o.noAudioCodec ? null : 'aac',
        Conversion: { init: async x => (v.options = x, v.conversion = {
          isValid: true, discardedTracks: o.discarded ? [{}] : [], cancel() { v.stop?.(new Error('canceled')); },
          async execute() {
            this.onProgress(0.345);
            v.progress = h.el('status').textContent; v.cancelShown = h.el('cancelBtn').style.display;
            if (o.hang) await new Promise((_, reject) => { v.stop = reject; });
            x.output.target.buffer = new ArrayBuffer(400);
          } }) }
      };
      win.Mediabunny = M;
      h.get('mediabunny = null');
      const append = win.Element.prototype.append.bind(h.doc.head);
      h.doc.head.append = s => { append(s); (v.scripts = v.scripts || []).push(s.src); setTimeout(() => o.loadFail ? s.onerror() : s.onload(), 0); };
      return v;
    },
    async finish() {
      // Laufende Vorschauen abwarten, sonst greifen sie auf das geschlossene Fenster zu
      for (let i = 0; i < 200 && /Vorschau wird geladen/.test(win.document.body.textContent); i++) await h.tick(10);
      if (COV) {
        fs.mkdirSync(path.join(__dirname, '.nyc_output'), { recursive: true });
        fs.writeFileSync(path.join(__dirname, '.nyc_output', `${process.pid}-${Date.now()}-${Math.random()}.json`),
          JSON.stringify(win.__coverage__ || {}));
      }
      win.close();
    } };
  return h;
}
module.exports = { load, JPEG, PNG };
