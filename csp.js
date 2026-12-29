'use strict';
// Trägt den Hash des Skripts in die Content-Security-Policy ein. Nach jeder Änderung am Skript in index.html nötig: npm run csp
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const file = path.join(__dirname, 'index.html');

function withHash(html) {
  const code = html.replace(/\r\n?/g, '\n').match(/<script>([\s\S]*?)<\/script>/)[1]; // der Browser rechnet immer mit \n
  const hash = `'sha256-${createHash('sha256').update(code).digest('base64')}'`;
  return html.replace(/(script-src 'self') '[^']+'/, (all, start) => `${start} ${hash}`);
}
module.exports = { withHash };
if (require.main === module) {
  fs.writeFileSync(file, withHash(fs.readFileSync(file, 'utf8')));
  console.log('Hash in index.html eingetragen');
}
