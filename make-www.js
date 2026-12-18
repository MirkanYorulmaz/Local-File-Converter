'use strict';
const fs = require('fs');
fs.rmSync('www', { recursive: true, force: true });
fs.mkdirSync('www', { recursive: true });
for (const f of ['index.html', 'manifest.json', 'sw.js', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'])
  fs.copyFileSync(f, 'www/' + f);
fs.cpSync('lib', 'www/lib', { recursive: true });
console.log('www/ erstellt');
