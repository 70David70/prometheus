//plugins/web-dev/lib/shots.js
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

// Outside the repo. The bridge never serves this folder (any GET with a file extension would be public).
function dir() {
  const base = process.platform === 'win32'
    ? (process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'))
    : path.join(os.homedir(), '.config');
  try { return path.join(require('../../../server/config-home').configDir(), 'web-dev', 'shots'); } catch (e) { return path.join(base, 'qwen-cockpit', 'web-dev', 'shots'); }
}
function prune(d, keep) {
  try {
    const files = fs.readdirSync(d).filter((n) => n.endsWith('.png')).sort();
    for (const n of files.slice(0, Math.max(0, files.length - keep))) fs.unlinkSync(path.join(d, n));
  } catch (e) { }
}
function save(tabId, buf) {
  const d = dir();
  fs.mkdirSync(d, { recursive: true });
  const file = path.join(d, Date.now() + '-tab' + tabId + '.png');
  fs.writeFileSync(file, buf);
  prune(d, 30);
  return file;
}
module.exports = { save, dir };