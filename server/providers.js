// server/providers.js
// Dynamically loads provider metadata from the root /providers/*/metadata.js folders.
// This keeps main.js and transport.js completely decoupled from the physical file layout.
const fs = require('fs');
const path = require('path');

const providersDir = path.join(__dirname, '..', 'providers');
const providers = [];

if (fs.existsSync(providersDir)) {
  const dirs = fs.readdirSync(providersDir, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));
  
  for (const dir of dirs) {
    const metaPath = path.join(providersDir, dir.name, 'metadata.js');
    if (fs.existsSync(metaPath)) {
      try {
        const meta = require(metaPath);
        if (!meta || !meta.id || !meta.url) throw new Error('metadata needs id and url');
        if (meta.id === 'forge') throw new Error('id "forge" is reserved');
        if (providers.some(p => p.id === meta.id)) throw new Error('duplicate id ' + meta.id);
        if (meta.enabled === false) continue;   // disabled providers never reach the picker or the driver
        providers.push(meta);
      } catch (e) {
        console.warn(`[Providers] Failed to load metadata for ${dir.name}:`, e.message);
      }
    }
  }
}

module.exports = providers;