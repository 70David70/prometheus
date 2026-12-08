//scripts/make-release.js
'use strict';
// Builds the update bundle for a GitHub release (updater stage B).
//   node scripts/make-release.js                 -> version from package.json
//   node scripts/make-release.js --version 1.0.1 -> stamp a different version (testing)
// Output: installer/dist/prometheus-update-v<version>.json
// Attach that ONE file to a GitHub release tagged v<version>.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'installer', 'dist');

// Same exclusions as build-windows.js, plus dot-entries (.git, .prometheus-release.json, …).
const SKIP_DIRS = new Set(['node_modules', '.git', 'stage', 'dist', '.vscode']);
const SKIP_FILES = new Set(['prometheus.exe', 'token.txt', 'prometheus.log', 'ai-bundle.js']);

const args = process.argv.slice(2);
const vi = args.indexOf('--version');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = vi !== -1 ? String(args[vi + 1] || '') : String(pkg.version || '');
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('[release] Need a plain X.Y.Z version (package.json or --version).');
  process.exit(1);
}

const files = {};
let totalBytes = 0;
function walk(dir, rel) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;                 // dot entries never ship
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), r);
    } else if (e.isFile()) {                              // symlinks are skipped (isFile false)
      if (SKIP_FILES.has(e.name)) continue;
      let bytes = fs.readFileSync(path.join(dir, e.name));
      if (r === 'package.json') {
        // Stamp the release version so an applied update reports it correctly.
        const j = JSON.parse(bytes.toString('utf8'));
        j.version = version;
        bytes = Buffer.from(JSON.stringify(j, null, 2) + '\n', 'utf8');
      }
      const text = bytes.toString('utf8');
      const roundTrip = Buffer.from(text, 'utf8').equals(bytes);
      files[r] = {
        sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
        size: bytes.length,
        encoding: roundTrip ? 'utf8' : 'base64',
        content: roundTrip ? text : bytes.toString('base64')
      };
      totalBytes += bytes.length;
    }
  }
}
walk(ROOT, '');

const bundle = { format: 1, version, generatedAt: new Date().toISOString(), files };
fs.mkdirSync(OUT_DIR, { recursive: true });
const out = path.join(OUT_DIR, 'prometheus-update-v' + version + '.json');
fs.writeFileSync(out, JSON.stringify(bundle));
console.log('[release] ' + Object.keys(files).length + ' files, ' + totalBytes + ' raw bytes');
console.log('[release] wrote ' + out + ' (' + fs.statSync(out).size + ' bytes)');
console.log('[release] next: create GitHub release tag v' + version + ' and attach that file.');