// server/config-home.js
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const brand = require('./brand.js');
const LEGACY = 'qwen-cockpit';
function configDir() {
  const name = brand.configDirName || LEGACY;
  const neu = path.join(os.homedir(), '.config', name);
  const old = path.join(os.homedir(), '.config', LEGACY);
  if (name !== LEGACY && !fs.existsSync(neu) && fs.existsSync(old)) {
    try { fs.cpSync(old, neu, { recursive: true }); } catch (e) { return old; }  // non-destructive copy
  }
  return fs.existsSync(neu) ? neu : old;
}
module.exports = { configDir, LEGACY };