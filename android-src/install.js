'use strict';
// Läuft automatisch nach „cap sync“ und kopiert den eigenen Android-Code ins erzeugte Projekt.
const fs = require('fs');
const path = require('path');
const target = path.join(__dirname, '../android/app/src/main/java/app/localfileconverter');
fs.mkdirSync(target, { recursive: true });
for (const f of ['MainActivity.java', 'SaveAsPlugin.java']) fs.copyFileSync(path.join(__dirname, f), path.join(target, f));
console.log('Android-Code kopiert');
