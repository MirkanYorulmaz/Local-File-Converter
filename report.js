'use strict';
// node report.js --run  -> Tests mit Coverage ausführen, zusammenfassen, bei zu wenig Coverage Exit 1
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const cov = require('istanbul-lib-coverage');
const dir = path.join(__dirname, '.nyc_output');
const MIN = Number(process.env.COVERAGE_MIN || 95);

if (process.argv.includes('--run')) {
  fs.rmSync(dir, { recursive: true, force: true });
  const r = spawnSync(process.execPath, ['--test'], { stdio: 'inherit', env: { ...process.env, COVERAGE: '1' } });
  if (r.status) process.exit(r.status);
}
const map = cov.createCoverageMap({});
for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) map.merge(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
const s = map.getCoverageSummary().toJSON();
console.log('\nCoverage index.html');
let ok = true;
for (const k of ['statements', 'branches', 'functions', 'lines']) {
  console.log(`  ${k.padEnd(11)} ${String(s[k].pct).padStart(6)} %  (${s[k].covered}/${s[k].total})`);
  if (k !== 'functions' && s[k].pct < MIN) ok = false;
}
fs.mkdirSync(path.join(__dirname, 'coverage'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'coverage', 'summary.json'), JSON.stringify(s, null, 2));
if (!ok) { console.error(`\nCoverage unter ${MIN} % – Build schlägt fehl.`); process.exit(1); }
