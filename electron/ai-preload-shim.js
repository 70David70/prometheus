// electron/ai-preload-shim.js
// Bridge between the AI page's isolated preload world and Electron main.
// No fingerprint spoofing here on purpose: identity comes from trusted-input.js.
const { ipcRenderer } = require('electron');

const __messageListeners = [];

globalThis.chrome = {
  runtime: {
    id: 'prometheus-electron',
    sendMessage: (msg, callback) => {
      // Trusted input (click / type / key) runs in the main process and answers.
      if (msg && msg.action === 'TRUSTED_INPUT') {
        const p = ipcRenderer.invoke('transport:input', msg)
          .catch((e) => ({ ok: false, error: e.message }));
        if (typeof callback === 'function') p.then(callback);
        return p;
      }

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