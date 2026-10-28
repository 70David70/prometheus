// electron/preload.js
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('prometheusElectron', { isElectron: true });

// Replaces extension/content-cockpit.js. Forge still talks with window.postMessage;
// this file relays those messages to the main process and posts the replies back.
const post = (payload) =>
  window.postMessage(Object.assign({ type: 'TO_COCKPIT' }, payload), '*');

let forgeHasSpoken = false;

// Messages the main process pushes to Forge (session state, captured replies).
ipcRenderer.on('transport:to-forge', (_event, payload) => post(payload));

window.addEventListener('message', async (event) => {
  if (event.source !== window) return;
  const d = event.data;
  if (!d || d.type !== 'FROM_COCKPIT') return;
  forgeHasSpoken = true;
  try {
    const replies = await ipcRenderer.invoke('transport:request', d);
    for (const reply of (replies || [])) post(reply);
  } catch (e) {
    console.warn('[Prometheus Electron] transport request failed:', e.message);
  }
});

// Forge may finish loading after this script, so keep announcing until it answers.
const announce = () => {
  if (!forgeHasSpoken) post({ action: 'TRANSPORT_READY', version: '2.1-electron' });
};
window.addEventListener('load', () => {
  console.log('[Prometheus Electron] transport shim attached');
  announce();
  [500, 1500, 3000, 6000].forEach((ms) => setTimeout(announce, ms));
});