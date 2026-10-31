// electron/build-ai-preload.js
// Glues the shim + the existing extension scripts into ONE generated file,
// because a sandboxed preload cannot load several local files itself.
// The generated file is rebuilt on every app start. Do not edit it by hand.
const fs = require('fs');
const path = require('path');

function buildAiPreload() {
  const aiPageDir = path.join(__dirname, 'ai-page');
  const providersDir = path.join(aiPageDir, 'providers');
  const read = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');

  // Auto-discover all provider files from the providers/ directory
  let providerScripts = '';
  if (fs.existsSync(providersDir)) {
    const providerFiles = fs.readdirSync(providersDir)
      .filter(f => f.endsWith('.js'))
      .sort(); // Sort alphabetically for deterministic build order
    
    for (const file of providerFiles) {
      providerScripts += read(providersDir, file) + '\n';
    }
  }

  const parts = [
    read(__dirname, 'ai-preload-shim.js'),
    'function __prometheusRunContent() {',
    'globalThis.CockpitAdapters = []; // Initialize array for provider auto-discovery',
    providerScripts, // Injects all provider files here dynamically
    read(aiPageDir, 'dom-utils.js'),
    read(aiPageDir, 'content-chat.js'),
    read(aiPageDir, 'dock-manager.js'),
    '}',
    "if (document.readyState === 'loading') { window.addEventListener('DOMContentLoaded', __prometheusRunContent); } else { __prometheusRunContent(); }"
  ];

  const outPath = path.join(__dirname, 'ai-preload.generated.js');
  fs.writeFileSync(outPath, parts.join('\n') + '\n');
  return outPath;
}

module.exports = { buildAiPreload };