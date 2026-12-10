'use strict';
// One-command rebrand. Reads forge/brand.json (the single source of truth) and
// stamps the name into the static artifacts that cannot read it at runtime.
// Usage: node scripts/rebrand.js [--name Prometheus] [--repo owner/repo] [--config prometheus]
// Safe to re-run: every stamp is idempotent.
const fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..');
const BRAND = path.join(ROOT, 'forge', 'brand.json');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i !== -1 ? process.argv[i + 1] : d; };

const b = JSON.parse(fs.readFileSync(BRAND, 'utf8'));
const oldCfg = b.configDirName, oldRepo = b.repo;
b.appName = arg('name', b.appName);
b.configDirName = arg('config', 'prometheus');
b.repo = arg('repo', '70David70/prometheus');
fs.writeFileSync(BRAND, JSON.stringify(b, null, 2) + '\n');
const N = b.appName;

// 1. Migrate the config dir (copy; the old one is kept as a backup).
const base = path.join(os.homedir(), '.config');
const oldDir = path.join(base, oldCfg), newDir = path.join(base, b.configDirName);
if (oldCfg !== b.configDirName && fs.existsSync(oldDir) && !fs.existsSync(newDir)) {
  fs.cpSync(oldDir, newDir, { recursive: true });
  console.log('[rebrand] config copied', oldDir, '->', newDir, '(old kept as backup)');
}
const uc = path.join(newDir, 'update-config.json');
if (fs.existsSync(uc)) {
  const c = JSON.parse(fs.readFileSync(uc, 'utf8'));
  if (c.repo === oldRepo) { c.repo = b.repo; c.lastCheck = null; fs.writeFileSync(uc, JSON.stringify(c, null, 2)); }
}

// 2. Extension manifest: name + toolbar title.
const manPath = path.join(ROOT, 'extension', 'manifest.json');
const man = JSON.parse(fs.readFileSync(manPath, 'utf8'));
man.name = N + ' Agent';
if (man.action && man.action.default_title) man.action.default_title = N + ' — Throttle Diagnostics';
fs.writeFileSync(manPath, JSON.stringify(man, null, 2) + '\n');

// 3. Windows installer: the single AppName define (everything else uses {#AppName}).
const issPath = path.join(ROOT, 'installer', 'setup.iss');
let iss = fs.readFileSync(issPath, 'utf8');
iss = iss.replace(/(#define\s+AppName\s+)[^\r\n]*/, '$1"' + N + '"');
fs.writeFileSync(issPath, iss);

// 4. README: stamp the top-level title only. The body is maintained separately.
const rdPath = path.join(ROOT, 'README.md');
if (fs.existsSync(rdPath)) {
  let rd = fs.readFileSync(rdPath, 'utf8');
  rd = rd.replace(/^#\s+[^\r\n]*/, '# ' + N);
  fs.writeFileSync(rdPath, rd);
}

// 5. Windows launcher (FROZEN — needs a Windows rebuild to take effect).
const lcPath = path.join(ROOT, 'installer', 'launcher.cs');
let lc = fs.readFileSync(lcPath, 'utf8');
lc = lc.replace(/Path\.Combine\(cfgBase, "[^"]*", "bridge-token"\)/, 'Path.Combine(cfgBase, "' + b.configDirName + '", "bridge-token")');
lc = lc.replace(/"Prometheus(?=[ "])/g, '"' + N);
fs.writeFileSync(lcPath, lc);

console.log('[rebrand] brand.json ->', b);
console.log('[rebrand] stamped: extension/manifest.json, installer/setup.iss, README.md title, installer/launcher.cs');
console.log('[rebrand] NEXT STEPS:');
console.log('  1. Rename the GitHub repo to', b.repo, '(github.com -> Settings -> Rename).');
console.log('  2. Windows: npm run build:windows, then reinstall (launcher.cs is compiled into prometheus.exe).');
console.log('  3. Restart the app; reload the extension at chrome://extensions.');
console.log('  4. README body is outdated — rewrite it separately (the title is stamped, the content is not).');