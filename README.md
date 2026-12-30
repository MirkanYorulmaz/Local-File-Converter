# Local File Converter (PWA)
Alles läuft lokal im Browser, alle Bibliotheken liegen in `lib/` (auch offline nutzbar).

## Start
`python3 -m http.server 8080` im Ordner, dann http://localhost:8080 öffnen (für PWA/Service Worker per HTTPS oder localhost).

## Dateien
`index.html`, `manifest.json`, `sw.js`, Icons (`icon*.png`, `icon.svg`), `lib/` (pdf-lib, fontkit, pdf.js, mammoth, JSZip, marked, turndown, DOMPurify, Mediabunny, DejaVuSans, `cmaps.zip` mit den Zeichentabellen aus pdfjs-dist 4.10.38 für asiatische PDFs, `webp/` mit libwebp für Safari).

## Android-APK (Capacitor)
Die fertige APK liegt unter [Releases](https://github.com/MirkanYorulmaz/Local-File-Converter/releases/latest). `.github/workflows/build-apk.yml` baut sie bei jedem Push auf `main`: Tests, `www/` erzeugen, Android-Projekt anlegen, Icons erzeugen, Version setzen, bauen. Ein zweiter Job signiert die APK und erstellt das Release. Nur er bekommt den Signaturschlüssel und Schreibrechte.

- **Version:** `1.0.<Nummer des Workflow-Laufs>`, wird automatisch gesetzt.
- **Signatur:** Die GitHub-Secrets `ANDROID_KEYSTORE_BASE64` (PKCS12, Alias `release`) und `ANDROID_KEYSTORE_PASSWORD` müssen hinterlegt sein. Ohne Schlüssel und auf anderen Branches entsteht nur eine Test-APK als Workflow-Artefakt, kein Release.
- **Speichern und Teilen:** In der WebView fehlen `showSaveFilePicker` und Blob-Downloads. „Speicherort wählen“ öffnet deshalb über `android-src/SaveAsPlugin.java` den Android-Dialog, Teilen läuft über `@capacitor/share`. Beide nutzen `@capacitor/filesystem` für die Zwischendatei.
- **Icons:** `@capacitor/assets` liegt mit eigener Lock-Datei in `tools/icons/`, getrennt von den Paketen der App.
- **Eigener Android-Code:** Änderungen gehören nach `android-src/`. Der Ordner `android/` wird bei jedem Bau neu erzeugt, `install.js` kopiert den Code nach `cap sync` hinein.

Lokal vorbereiten (zum Bauen sind Java 21 und das Android SDK nötig):
```
npm ci
npm run www
npx cap add android
npx cap sync android
```

## iPhone, iPad und Mac (Web-App)
Auf Apple-Geräten läuft die App als Web-App über GitHub Pages: https://mirkanyorulmaz.github.io/Local-File-Converter/

- **Einrichten (einmalig):** Settings → Pages → „Deploy from a branch“ → `main`, Ordner `/ (root)`. Danach ist jeder Stand von `main` automatisch online. `.nojekyll` sorgt dafür, dass GitHub die Dateien unverändert ausliefert.
- **Installieren:** iPhone und iPad: Safari → Teilen → „Zum Home-Bildschirm“. Mac: Safari → Ablage → „Zum Dock hinzufügen“. In Safari zeigt die App dazu einen Hinweis (`showInstallHint`).
- **Speichern:** Auf iPhone und iPad über das Teilen-Menü („In Dateien sichern“), siehe `savesByShare`. Eine Ordnerauswahl gibt es in Safari nicht.
- **WEBP:** Safari kann kein WEBP erzeugen. Dann übernimmt libwebp als WebAssembly in einem Worker (`lib/webp/`, aus [@jsquash/webp](https://github.com/jamsinclair/jSquash) 1.5.0, ab iOS 16.4).
- **Grenzen:** Die App muss geöffnet bleiben. Animierte GIFs verlieren beim Komprimieren die Animation, wenn `ImageDecoder` fehlt. Ton in Videos neu kodieren geht ab iOS 26.

## Reiter
Oben wählt man, was mit den Dateien passieren soll. Die Dateiliste gilt für alle drei Reiter, Ergebnisse merkt sich jeder Reiter selbst (`switchMode` in `index.html`).

- **Konvertierung** (`TARGET_MAP`): Bilder, Dokumente und Texte wie bisher. Videos (MP4, MOV, WEBM, MKV) lassen sich untereinander umwandeln oder als reiner Ton speichern (M4A, WAV). Passt der Inhalt ins neue Format, wird er ohne Qualitätsverlust übernommen (`convertVideo`).
- **Komprimierung**: kleiner machen oder verlustfrei als ZIP packen.
- **Zusammenschneiden** (`MERGE_MAP`, `runMerge`): macht aus mehreren Dateien eine, in der Reihenfolge der Liste.

| Ergebnis | Aus | Was passiert |
| --- | --- | --- |
| PDF | allem außer Videos | PDF-Seiten bleiben unverändert, Bilder bekommen je eine Seite, von Word, HTML und Markdown bleibt nur der Text |
| JPG, PNG | Bildern | ein großes Bild, untereinander oder nebeneinander (höchstens 50 Megapixel) |
| CSV, JSON | CSV, JSON | eine Tabelle, Spalten werden nach Namen zugeordnet |
| TXT, DOCX, MD | Texten und PDFs (MD nur aus MD) | nur der Text |

Videos lassen sich noch nicht zusammenschneiden.

## Komprimieren
Der Reiter „Komprimierung“ verkleinert Dateien per Regler von 0 bis 99 %. Die Prozentzahl ist das Ziel: 70 % heißt, die Datei soll etwa 70 % kleiner werden. Qualität, Auflösung und Bitrate richten sich danach (`fitSize` und `planVideo` in `index.html`).

| Quelle | Ergebnis | Was passiert |
| --- | --- | --- |
| JPG, WEBP | gleiches Format | Qualität, bei starker Komprimierung auch Auflösung |
| PNG, GIF / BMP | WEBP / JPG | wie oben, Transparenz und Animation bleiben |
| PDF, DOCX | gleiches Format | nur eingebettete Bilder, Text und Schriften bleiben |
| SVG | SVG | Skripte (DOMPurify, `cleanSvg`) und Leerraum weg, Pfade gerundet, eingebettete Bilder kleiner |
| MP4, MOV, WEBM, MKV | MP4 (H.264) | WebCodecs des Geräts über [Mediabunny](https://github.com/Vanilagy/mediabunny) 1.66.8 (MPL-2.0, `mediabunny.min.cjs` aus dem npm-Paket) |

Textformate (TXT, HTML, MD, JSON, CSV) lassen sich nur verlustfrei als ZIP komprimieren. `lib/` überwacht Dependabot nicht, Updates bitte von Hand prüfen.

## Mehrere Dateien
Ab zwei Dateien entsteht eine Warteschlange (`runQueue` in `index.html`). Sie arbeitet eine Datei nach der anderen ab. Was das Zielformat nicht kann, wird übersprungen, Fehler stoppen den Rest nicht. Während des Laufs hinzugefügte Dateien kommen mit dran. Danach gibt es drei Wege:

- **Alle als ZIP:** `buildZip` schreibt das ZIP selbst, weil JSZip alle Dateien gleichzeitig im Arbeitsspeicher hält. Grenze: 4 GB.
- **Alle einzeln in einen Ordner:** `showDirectoryPicker` im Browser, `SaveAsPlugin.java` in der App. Vorhandene Dateien werden nicht überschrieben. Browser ohne Ordnerauswahl laden die Dateien einzeln herunter.
- **Alle teilen**, wenn das Gerät es kann.

**Im Hintergrund (nur Android-App):** `WorkService.java` hält die App mit einem Vordergrunddienst (`dataSync`) samt Benachrichtigung wach, auch minimiert oder bei ausgeschaltetem Bildschirm. Android erlaubt das höchstens 6 Stunden am Stück, danach geht es beim Öffnen der App weiter. Wird die App weggewischt, ist die Warteschlange weg. `install.js` trägt Dienst und Rechte ins Manifest ein. Im Browser muss die Seite geöffnet bleiben.

## Vorschau
Vor dem Konvertieren erscheint die Quelldatei, danach das Ergebnis (`showPreview` in `index.html`). Dateiinhalte sind nicht vertrauenswürdig: HTML und DOCX laufen in einem `iframe` mit leerer `sandbox`, alles andere wird als Text, Tabelle, Bild oder Canvas eingefügt. Große Dateien werden nur angeschnitten. „Zurück“ schließt in der App zuerst die Großansicht (`android-src/MainActivity.java`).

## Änderungen am Skript
Die Content-Security-Policy erlaubt in der Seite nur das eigene Skript, erkannt am Hash. Nach jeder Änderung am Skript in `index.html`:
```
npm run csp
```
Ohne diesen Schritt startet die App nicht. `npm test` prüft, ob der Hash stimmt.

## Tests
```
npm install      # einmalig (jsdom, Istanbul, playwright-core)
npm test         # alle Tests (node --test)
npm run cov      # Tests + Coverage, schlägt unter 95 % fehl
```
- `harness.js` lädt `index.html` in jsdom und ersetzt Canvas, Image, Blob-URLs, pdf.js, Downloads, Teilen und den Dateidialog. Die echten Bibliotheken aus `lib/` (pdf-lib, JSZip, mammoth, marked, turndown, fontkit) laufen echt.
- Testdateien: `pure` (Helfer), `detect` (Formaterkennung, Auswahl, Drag & Drop), `text` (Text/Markdown/HTML/CSV/JSON/DOCX/PDF), `image` (Bild-Konvertierungen, BMP/ICO-Header), `pdf`, `ui` (Download, Teilen, Speichern unter), `preview` (Vorschau vorher/nachher, Großansicht), `compress` (Komprimieren), `queue` (mehrere Dateien), `tabs` (Reiter, Zusammenschneiden, Videos umwandeln), `apple` (iPhone, iPad, Mac), `regression` (behobene Fehler mit Issue-Nummer), `project` (Offline-Dateien, Manifest, Service Worker, App-Paket, Matrix aller Konvertierungen), `browser` (echter Chrome).
- `browser.test.js` startet einen installierten Chrome und prüft, was `harness.js` nur nachbildet: Bildausgabe, pdf.js, CSP, Offline-Betrieb, Downloads und Komprimieren samt Video. Ohne Chrome werden diese Tests lokal übersprungen, in der CI schlagen sie fehl. Anderer Pfad: `CHROME_PATH=...`. Sie zählen nicht zur Coverage.
- CI: `.github/workflows/tests.yml` läuft bei jedem Pull Request, auf `main` laufen die Tests vor dem Bau der APK.
- Nicht automatisch getestet: echtes Aussehen, Touch-Gesten, die Android-WebView und der Android-Code, echtes Safari – das bitte von Hand auf dem Handy prüfen.
