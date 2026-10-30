// electron/build-ai-preload.js
// Glues the shim + the existing extension scripts into ONE generated file,
// because a sandboxed preload cannot load several local files itself.
// The generated file is rebuilt on every app start. Do not edit it by hand.
const fs = require('fs');
const path = require('path');

function buildAiPreload() {
  const aiPageDir = path.join(__dirname, 'ai-page');
  const read = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');

  const parts = [
    read(__dirname, 'ai-preload-shim.js'),
    'function __prometheusRunContent() {',
    read(aiPageDir, 'adapters.js'),
    read(aiPageDir, 'dom-utils.js'),
    read(aiPageDir, 'content-chat.js'),
    read(aiPageDir, 'dock-manager.js'),  // 5.5(e): port project sync into the Qwen view
    '}',
    "if (document.readyState === 'loading') { window.addEventListener('DOMContentLoaded', __prometheusRunContent); } else { __prometheusRunContent(); }"
  ];

  const outPath = path.join(__dirname, 'ai-preload.generated.js');
  fs.writeFileSync(outPath, parts.join('\n') + '\n');
  return outPath;
}

module.exports = { buildAiPreload };