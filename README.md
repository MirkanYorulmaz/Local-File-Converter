# Local File Converter (PWA)
Alles läuft lokal im Browser, alle Bibliotheken liegen in `lib/` (auch offline nutzbar).

## Start
`python3 -m http.server 8080` im Ordner, dann http://localhost:8080 öffnen (für PWA/Service Worker per HTTPS oder localhost).

## Dateien
`index.html`, `manifest.json`, `sw.js`, Icons (`icon*.png`, `icon.svg`), `lib/` (pdf-lib, fontkit, pdf.js, mammoth, JSZip, marked, turndown, DOMPurify, DejaVuSans).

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

## Vorschau
Vor dem Konvertieren erscheint die Quelldatei, danach das Ergebnis (`showPreview` in `index.html`). Dateiinhalte sind nicht vertrauenswürdig: HTML und DOCX laufen in einem `iframe` mit leerer `sandbox`, alles andere wird als Text, Tabelle, Bild oder Canvas eingefügt. Große Dateien werden nur angeschnitten. „Zurück“ schließt in der App zuerst die Großansicht (`android-src/MainActivity.java`).

## Tests
```
npm install      # einmalig (jsdom, Istanbul, playwright-core)
npm test         # alle Tests (node --test)
npm run cov      # Tests + Coverage, schlägt unter 95 % fehl
```
- `harness.js` lädt `index.html` in jsdom und ersetzt Canvas, Image, Blob-URLs, pdf.js, Downloads, Teilen und den Dateidialog. Die echten Bibliotheken aus `lib/` (pdf-lib, JSZip, mammoth, marked, turndown, fontkit) laufen echt.
- Testdateien: `pure` (Helfer), `detect` (Formaterkennung, Auswahl, Drag & Drop), `text` (Text/Markdown/HTML/CSV/JSON/DOCX/PDF), `image` (Bild-Konvertierungen, BMP/ICO-Header), `pdf`, `ui` (Download, Teilen, Speichern unter), `preview` (Vorschau vorher/nachher, Großansicht), `project` (Offline-Dateien, Manifest, Service Worker, App-Paket, Matrix aller Konvertierungen), `browser` (echter Chrome).
- `browser.test.js` startet einen installierten Chrome und prüft, was `harness.js` nur nachbildet: Bildausgabe, pdf.js, CSP, Offline-Betrieb und Downloads. Ohne Chrome werden diese Tests lokal übersprungen, in der CI schlagen sie fehl. Anderer Pfad: `CHROME_PATH=...`. Sie zählen nicht zur Coverage.
- CI: `.github/workflows/tests.yml` läuft bei jedem Push.
- Nicht automatisch getestet: echtes Aussehen, Touch-Gesten, die Android-WebView und der Android-Code – das bitte von Hand auf dem Handy prüfen.
