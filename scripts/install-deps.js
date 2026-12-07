// scrupts/install-deps.js
'use strict';
// Installs dependencies wherever a package.json exists: root, server/, plugins/*/.
// Run: node scripts/install-deps.js
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const hasPkg = (d) => { try { return fs.existsSync(path.join(d, 'package.json')); } catch (e) { return false; } };

const targets = [];
if (hasPkg(ROOT)) targets.push([ROOT, 'root']);
const serverDir = path.join(ROOT, 'server');
if (hasPkg(serverDir)) targets.push([serverDir, 'server']);
const pluginsDir = path.join(ROOT, 'plugins');
if (fs.existsSync(pluginsDir)) {
  for (const name of fs.readdirSync(pluginsDir)) {
    const d = path.join(pluginsDir, name);
    try { if (fs.statSync(d).isDirectory() && hasPkg(d)) targets.push([d, 'plugins/' + name]); } catch (e) { }
  }
}

const failed = [];
for (const [dir, label] of targets) {
  console.log('\n[deps] ' + label + ' — npm install');
  // shell:true so npm resolves on Windows (npm.cmd) and Linux alike.
  const r = spawnSync('npm install --no-audit --no-fund', { cwd: dir, stdio: 'inherit', shell: true });
  if (r.error || r.status !== 0) {
    console.error('[deps] FAILED ' + label + (r.error ? ': ' + r.error.message : ' (exit ' + r.status + ')'));
    failed.push(label);
  } else {
    console.log('[deps] ok ' + label);
  }
}

console.log('');
if (failed.length) {
  console.error('[deps] ' + failed.length + ' folder(s) failed: ' + failed.join(', '));
  process.exit(1);
}
console.log('[deps] all ' + targets.length + ' folder(s) installed.');