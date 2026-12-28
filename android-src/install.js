'use strict';
// Läuft automatisch nach „cap sync“, kopiert den eigenen Android-Code ins erzeugte Projekt
// und trägt den Hintergrunddienst samt Rechten ins Manifest ein.
const fs = require('fs');
const path = require('path');
const main = path.join(__dirname, '../android/app/src/main');
const target = path.join(main, 'java/app/localfileconverter');
fs.mkdirSync(target, { recursive: true });
for (const f of fs.readdirSync(__dirname).filter(f => f.endsWith('.java'))) fs.copyFileSync(path.join(__dirname, f), path.join(target, f));

const manifest = path.join(main, 'AndroidManifest.xml');
let xml = fs.readFileSync(manifest, 'utf8');
if (!xml.includes('.WorkService')) {
  const permissions = ['FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_DATA_SYNC', 'POST_NOTIFICATIONS', 'WAKE_LOCK']
    .map(p => `    <uses-permission android:name="android.permission.${p}" />\n`).join('');
  xml = xml.replace('</application>', '    <service android:name=".WorkService" android:exported="false" android:foregroundServiceType="dataSync" />\n    </application>')
    .replace('</manifest>', `${permissions}</manifest>`);
  if (!xml.includes('.WorkService') || !xml.includes('WAKE_LOCK')) throw new Error('AndroidManifest.xml hat einen unerwarteten Aufbau');
  fs.writeFileSync(manifest, xml);
}
console.log('Android-Code kopiert');
