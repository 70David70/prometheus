// scripts/build-extension.js
'use strict';
// Builds extension/ai-bundle.js from agent-page/ + providers/.
// No Electron shim: inside a real Chrome extension, chrome.runtime IS the real API.
//
// Run directly:  node scripts/build-extension.js
// Or require it: const { buildExtensionBundle } = require('./build-extension');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const PAGE_DIR = path.join(ROOT, 'agent-page');
const PROVIDERS_DIR = path.join(ROOT, 'providers');
const OUT_DIR = path.join(ROOT, 'extension');

const read = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');

// Each provider gets its own function scope, so one broken provider (or a
// clashing top-level const) cannot break another. Syntax is checked first.
function providerScripts() {
  let out = '';
  if (!fs.existsSync(PROVIDERS_DIR)) return out;
  const dirs = fs.readdirSync(PROVIDERS_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory()).map(d => d.name).sort();
  for (const dir of dirs) {
    const dirPath = path.join(PROVIDERS_DIR, dir);
    let src = '';
    if (fs.existsSync(path.join(dirPath, 'adapter.js'))) src += read(dirPath, 'adapter.js') + '\n';
    if (fs.existsSync(path.join(dirPath, 'dom-hooks.js'))) src += read(dirPath, 'dom-hooks.js') + '\n';
    if (!src) continue;
    try { new vm.Script(src, { filename: 'providers/' + dir }); }
    catch (e) { console.error('[build] Skipping provider "' + dir + '": ' + e.message); continue; }
    out += '(function () {\n' + src + '\n})();\n';
  }
  return out;
}

function buildExtensionBundle() {
  const parts = [
    'function __prometheusRunContent() {',
    'globalThis.CockpitAdapters = [];',
    providerScripts(),
    read(PAGE_DIR, 'dom-utils.js'),
    read(PAGE_DIR, 'content-chat.js'),
    read(PAGE_DIR, 'dock-manager.js'),
    '}',
    "if (document.readyState === 'loading') { window.addEventListener('DOMContentLoaded', __prometheusRunContent); } else { __prometheusRunContent(); }"
  ];
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const outPath = path.join(OUT_DIR, 'ai-bundle.js');
  fs.writeFileSync(outPath, parts.join('\n') + '\n');
  return outPath;
}

module.exports = { buildExtensionBundle };
if (require.main === module) console.log('Wrote', buildExtensionBundle());