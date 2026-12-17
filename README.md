# Local File Converter (PWA)
Alles läuft lokal im Browser, alle Bibliotheken liegen in `lib/` (auch offline nutzbar).

## Start
`python3 -m http.server 8080` im Ordner, dann http://localhost:8080 öffnen (für PWA/Service Worker per HTTPS oder localhost).

## Dateien
`index.html`, `manifest.json`, `sw.js`, Icons (`icon*.png`, `icon.svg`), `lib/` (pdf-lib, fontkit, pdf.js, mammoth, JSZip, marked, turndown, DejaVuSans).

## Android-APK (Capacitor)
Alles in `www/` kopieren. Dort fehlen `showSaveFilePicker` und Blob-Downloads: Plugins `@capacitor/filesystem` und `@capacitor/share` einbinden.

## Tests
```
npm install      # einmalig (jsdom, Istanbul)
npm test         # alle Tests (node --test)
npm run cov      # Tests + Coverage, schlägt unter 95 % fehl
```
- `harness.js` lädt `index.html` in jsdom und ersetzt Canvas, Image, Blob-URLs, pdf.js, Downloads, Teilen und den Dateidialog. Die echten Bibliotheken aus `lib/` (pdf-lib, JSZip, mammoth, marked, turndown, fontkit) laufen echt.
- Testdateien: `pure` (Helfer), `detect` (Formaterkennung, Auswahl, Drag & Drop), `text` (Text/Markdown/HTML/CSV/JSON/DOCX/PDF), `image` (Bild-Konvertierungen, BMP/ICO-Header), `pdf`, `ui` (Download, Teilen, Speichern unter), `project` (Offline-Dateien, Manifest, Service Worker, Matrix aller Konvertierungen).
- CI: `.github/workflows/tests.yml` läuft bei jedem Push.
- Nicht automatisch getestet: echtes Aussehen, Touch-Gesten, echte Browser-Canvas-Ausgabe und pdf.js – das bitte von Hand auf dem Handy prüfen.
