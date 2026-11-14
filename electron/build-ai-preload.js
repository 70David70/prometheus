// Glues the provider adapters + core scripts into ONE generated file.
// Two outputs:
//   buildAiPreload()      -> Electron preload (WITH the chrome.runtime shim)
//   buildExtensionBundle()-> real-Chrome content script (NO shim; real chrome.runtime)
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const aiPageDir = path.join(__dirname, 'ai-page');
const providersDir = path.join(__dirname, '..', 'providers');
const read = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');

function providerScripts() {
  let out = '';
  if (!fs.existsSync(providersDir)) return out;
  const dirs = fs.readdirSync(providersDir, { withFileTypes: true })
    .filter(d => d.isDirectory()).map(d => d.name).sort();
  for (const dir of dirs) {
    const dirPath = path.join(providersDir, dir);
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

function coreParts() {
  return [
    'function __prometheusRunContent() {',
    'globalThis.CockpitAdapters = [];',
    providerScripts(),
    read(aiPageDir, 'dom-utils.js'),
    read(aiPageDir, 'content-chat.js'),
    read(aiPageDir, 'dock-manager.js'),
    '}',
    "if (document.readyState === 'loading') { window.addEventListener('DOMContentLoaded', __prometheusRunContent); } else { __prometheusRunContent(); }"
  ];
}

function buildAiPreload() {
  const parts = [read(__dirname, 'ai-preload-shim.js'), ...coreParts()];
  const outDir = process.env.PROMETHEUS_GEN_DIR || __dirname;
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'ai-preload.generated.js');
  fs.writeFileSync(outPath, parts.join('\n') + '\n');
  return outPath;
}

function buildExtensionBundle() {
  const outDir = path.join(__dirname, '..', 'chrome-extension');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'ai-bundle.js');
  fs.writeFileSync(outPath, coreParts().join('\n') + '\n');
  return outPath;
}

module.exports = { buildAiPreload, buildExtensionBundle };