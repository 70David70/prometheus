// electron/transport.js
// Replaces extension/background.js for Electron.
// Step 5.5(a): tab list + target choice.  5.5(b)(c): send prompt + receive reply.
const { ipcMain } = require('electron');

const VIEW_REPLY_TIMEOUT_MS = 20000;

function registerTransport({ forgeContents, providers, hasView }) {
  // Forge expects numeric tab ids. We use the position in providers.js, starting at 1.
  const tabIdOf = (provider) => providers.indexOf(provider) + 1;
  const providerByTab = (id) => providers.find((p) => tabIdOf(p) === id);
  let selectedTabId = providers.length ? 1 : null;

  const viewContents = new Map();      // provider id -> webContents of that AI view
  const senderToProvider = new Map();  // webContents.id -> provider
  const sessionStates = new Map();     // tab id -> latest state reported by that page
  const pendingReplies = new Map();    // replyId -> { resolve, timer }
  let replySeq = 0;

  function pushToForge(payload) {
    if (!forgeContents.isDestroyed()) forgeContents.send('transport:to-forge', payload);
  }

  function describeTabs() {
    return providers.map((p) => {
      const id = tabIdOf(p);
      const opened = hasView(p.id);
      const st = sessionStates.get(id);
      return {
        tabId: id,
        url: p.url,
        title: p.label,
        provider: p.id,
        state: st ? st.state : 'unknown',
        reason: st ? st.reason : (opened ? '' : 'not opened yet'),
        phase: st ? st.phase : '',
        selected: id === selectedTabId,
        isDock: false,
        displayLabel: p.label + (opened ? '' : ' (not opened yet)') +
          (st && st.state !== 'unknown' ? ' [' + st.state + ']' : '')
      };
    });
  }

  function dockSnapshot() {
    return { stage: 'none', detail: '', provider: null, project: '', tabId: null, windowId: null };
  }

  // Ask the script inside an AI page to do something, and wait for its answer.
  function askView(providerId, msg) {
    const wc = viewContents.get(providerId);
    if (!wc || wc.isDestroyed()) {
      return Promise.resolve({ ok: false, error: 'That AI tab is not open yet. Click its tab once and let the page load.' });
    }
    const replyId = ++replySeq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingReplies.delete(replyId);
        resolve({ ok: false, error: 'The AI page did not answer in time. Reload that tab and retry.' });
      }, VIEW_REPLY_TIMEOUT_MS);
      pendingReplies.set(replyId, { resolve, timer });
      wc.send('transport:to-view', { msg, replyId });
    });
  }

  // Called by main.js each time an AI view is created.
  function registerView(providerId, webContents) {
    const provider = providers.find((p) => p.id === providerId);
    if (!provider) return;
    const id = tabIdOf(provider);
    viewContents.set(providerId, webContents);
    senderToProvider.set(webContents.id, provider);

    // A reload invalidates whatever the page told us before.
    webContents.on('did-start-loading', () => {
      sessionStates.delete(id);
      pushToForge({ action: 'SESSION_STATE_CHANGED', tabId: id, state: 'unknown', reason: 'Tab reloaded', phase: '' });
    });
  }

  // Messages that AI pages send to us (state changes and captured replies).
  ipcMain.on('transport:from-view', (event, msg) => {
    const provider = senderToProvider.get(event.sender.id);
    if (!provider || !msg || typeof msg.action !== 'string') return;
    const tabId = tabIdOf(provider);

    if (msg.action === 'SESSION_STATE_CHANGED') {
      const rec = {
        tabId,
        tabUrl: event.sender.getURL(),
        provider: provider.id,
        state: msg.state,
        reason: msg.reason || '',
        phase: msg.phase || ''
      };
      sessionStates.set(tabId, rec);
      pushToForge(Object.assign({ action: 'SESSION_STATE_CHANGED' }, rec));
      return;
    }

    if (msg.action === 'RESPONSE_SCRAPED') {
      const captureStatus = ['complete', 'partial', 'failed'].includes(msg.captureStatus)
        ? msg.captureStatus : 'unknown';
      pushToForge({
        action: 'RECEIVE_RESPONSE',
        text: typeof msg.text === 'string' ? msg.text : '',
        source: msg.source || '',
        captureStatus,
        captureReason: msg.captureReason || '',
        captureHow: msg.captureHow || '',
        requestId: msg.requestId || null,
        tabId,
        fromSelectedTab: tabId === selectedTabId
      });
    }
  });

  // Answers from AI pages to our questions.
  ipcMain.on('transport:view-reply', (event, payload) => {
    if (!senderToProvider.has(event.sender.id) || !payload) return;
    const entry = pendingReplies.get(payload.replyId);
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingReplies.delete(payload.replyId);
    entry.resolve(payload.res || { ok: false, error: 'Empty answer from the AI page.' });
  });

  // Forge sends a message; we return a list of replies for Forge to receive.
  ipcMain.handle('transport:request', async (event, d) => {
    if (event.sender !== forgeContents) return []; // only the Forge view may talk to us
    if (!d || typeof d.action !== 'string') return [];

    switch (d.action) {
      case 'PING': {
        const tabs = describeTabs();
        return [{
          action: 'PING_RESULT', ok: true, aiTabs: tabs.length, tabs,
          selectedTabId, urls: tabs.map((t) => t.url), dock: dockSnapshot()
        }];
      }

      case 'SELECT_TARGET': {
        const id = Number(d.tabId);
        if (!providerByTab(id)) {
          return [{ action: 'SELECT_RESULT', ok: false, error: 'That tab is not an available AI chat tab.' }];
        }
        selectedTabId = id;
        const tabs = describeTabs();
        return [
          { action: 'SELECT_RESULT', ok: true, selectedTabId: id, tabs },
          { action: 'TARGET_CHANGED', selectedTabId: id, tabs }
        ];
      }

      case 'SEND_PROMPT': {
        const fail = (error) => [{ action: 'SEND_RESULT', ok: false, error, requestId: d.requestId }];
        const provider = providerByTab(selectedTabId);
        if (!provider) return fail('No AI tab is selected.');
        if (!hasView(provider.id)) {
          return fail('Click the ' + provider.label + ' tab once, log in, and wait for the chat page to load. Then try again.');
        }
        const st = sessionStates.get(selectedTabId);
        if (st && st.state !== 'ready' && st.state !== 'unknown') {
          return fail('Target tab is ' + st.state + (st.reason ? ': ' + st.reason : '') + '.');
        }
        const res = await askView(provider.id, { action: 'INJECT_PROMPT', prompt: d.prompt, requestId: d.requestId });
        return [{
          action: 'SEND_RESULT', ok: !!(res && res.ok), error: res && res.error,
          tabId: selectedTabId, requestId: d.requestId
        }];
      }

      case 'CANCEL_CAPTURE': {
        const provider = providerByTab(selectedTabId);
        if (!provider) return [{ action: 'CANCEL_RESULT', ok: false, error: 'No AI tab is selected.' }];
        const res = await askView(provider.id, { action: 'CANCEL_CAPTURE' });
        return [{ action: 'CANCEL_RESULT', ok: !!(res && res.ok), error: res && res.error }];
      }

      // The separate dock window no longer exists in Electron.
      case 'DOCK_ENSURE':
        return [{ action: 'DOCK_RESULT', ok: true }];
      case 'DOCK_ENSURE_AND_SYNC':
        return [{ action: 'DOCK_RESULT', ok: false, error: 'Project sync is not built in Electron yet (step 5.5e).' }];

      default:
        return [];
    }
  });

  return { registerView };
}

module.exports = { registerTransport };