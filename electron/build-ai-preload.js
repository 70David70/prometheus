// electron/build-ai-preload.js
// Glues the shim + the provider adapters + the core scripts into ONE generated file.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function buildAiPreload() {
  const aiPageDir = path.join(__dirname, 'ai-page');
  const providersDir = path.join(__dirname, '..', 'providers'); // NEW: Root providers folder
  const read = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');

  // Auto-discover all provider adapters from the root providers/ directory
  let providerScripts = '';
  if (fs.existsSync(providersDir)) {
    const dirs = fs.readdirSync(providersDir, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => d.name)
      .sort(); // Sort alphabetically for deterministic build order
    
    for (const dir of dirs) {
      const dirPath = path.join(providersDir, dir);
      let src = '';
      if (fs.existsSync(path.join(dirPath, 'adapter.js'))) src += read(dirPath, 'adapter.js') + '\n';
      if (fs.existsSync(path.join(dirPath, 'dom-hooks.js'))) src += read(dirPath, 'dom-hooks.js') + '\n';
      if (!src) continue;
      try {
        new vm.Script(src, { filename: 'providers/' + dir }); // syntax check only, does not run it
      } catch (e) {
        console.error('[build-ai-preload] Skipping provider "' + dir + '": ' + e.message);
        continue;
      }
      // Own scope per provider: no clashes between providers.
      providerScripts += '(function () {\n' + src + '\n})();\n';
    }
  }

  const parts = [
    read(__dirname, 'ai-preload-shim.js'),
    'function __prometheusRunContent() {',
    'globalThis.CockpitAdapters = []; // Initialize array for provider auto-discovery',
    providerScripts, // Injects all adapter.js files here dynamically
    read(aiPageDir, 'dom-utils.js'),
    read(aiPageDir, 'content-chat.js'),
    read(aiPageDir, 'dock-manager.js'),
    '}',
    "if (document.readyState === 'loading') { window.addEventListener('DOMContentLoaded', __prometheusRunContent); } else { __prometheusRunContent(); }"
  ];

  const outDir = process.env.PROMETHEUS_GEN_DIR || __dirname;
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'ai-preload.generated.js');
  fs.writeFileSync(outPath, parts.join('\n') + '\n');
  return outPath;
}

module.exports = { buildAiPreload };