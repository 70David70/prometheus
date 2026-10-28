// electron/ai-preload-shim.js
// Gives the old extension scripts a fake "chrome.runtime" that talks to the
// Electron main process instead of the browser extension system.
const { ipcRenderer } = require('electron');

const __messageListeners = [];

globalThis.chrome = {
  runtime: {
    id: 'prometheus-electron',
    lastError: null,
    getManifest: () => ({ version: '2.1-electron' }),
    sendMessage: (msg, callback) => {
      ipcRenderer.send('transport:from-view', msg);
      if (typeof callback === 'function') callback({ ok: true });
      return Promise.resolve({ ok: true });
    },
    onMessage: { addListener: (fn) => { __messageListeners.push(fn); } }
  }
};

ipcRenderer.on('transport:to-view', (_event, payload) => {
  const { msg, replyId } = payload;
  let replied = false;
  let willReplyLater = false;
  const sendResponse = (res) => {
    if (replied) return;
    replied = true;
    ipcRenderer.send('transport:view-reply', { replyId, res });
  };
  for (const listener of __messageListeners) {
    try { if (listener(msg, {}, sendResponse) === true) willReplyLater = true; }
    catch (e) { console.warn('[Prometheus Electron] listener error:', e.message); }
  }
  if (!replied && !willReplyLater) {
    sendResponse({ ok: false, error: 'This page has no handler for ' + msg.action + ' (unsupported site?).' });
  }
});