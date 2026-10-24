// extension/content-cockpit.js
// Bridge between the Forge page (window.postMessage) and the extension runtime.
// Pure relay: no provider knowledge, no business logic.

(() => {
  if (globalThis.__cockpitCockpitLoaded) return;
  globalThis.__cockpitCockpitLoaded = true;

  const post = (payload) =>
    window.postMessage(Object.assign({ type: 'TO_COCKPIT' }, payload), '*');

  console.log('[Prometheus Transport] Attached to Forge page.');
  post({ action: 'TRANSPORT_READY', version: chrome.runtime.getManifest().version });

  const safeSend = (msg, cb) => {
    try {
      // Catch zombie content scripts after extension reloads
      if (!chrome.runtime || !chrome.runtime.id) {
        cb({ ok: false, error: 'Extension context invalidated. Please reload this Forge page.' });
        return;
      }
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) { 
          cb({ ok: false, error: chrome.runtime.lastError.message }); 
          return; 
        }
        cb(res || { ok: false, error: 'no response from background' });
      });
    } catch (e) { 
      cb({ ok: false, error: e.message + '. Please reload this Forge page.' }); 
    }
  };

  // Refresh the tab list on attach so the target dropdown is populated.
  safeSend({ action: 'PING' }, (res) => {
    if (res && res.ok) post({ action: 'PING_RESULT', ok: true, aiTabs: res.aiTabs || 0, tabs: res.tabs || [], selectedTabId: res.selectedTabId, urls: res.urls || [], dock: res.dock || null });
    else post({ action: 'PING_RESULT', ok: false, error: (res && res.error) || 'ping failed' });
  });

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const d = event.data;
    if (!d || d.type !== 'FROM_COCKPIT') return;

    if (d.action === 'PING') {
      safeSend({ action: 'PING' }, (res) => {
        post({
          action: 'PING_RESULT',
          ok: !!(res && res.ok),
          error: res && res.error,
          aiTabs: (res && res.aiTabs) || 0,
          tabs: (res && res.tabs) || [],
          selectedTabId: res && res.selectedTabId,
          urls: (res && res.urls) || [],
          dock: (res && res.dock) || null
        });
      });
    }

    if (d.action === 'DOCK_ENSURE') {
      safeSend({ action: 'DOCK_ENSURE', provider: d.provider, projectName: d.projectName, force: !!d.force }, (res) => {
        post({ action: 'DOCK_RESULT', ok: !!(res && res.ok), error: res && res.error });
      });
    }
    if (d.action === 'DOCK_ENSURE_AND_SYNC') {
      safeSend({ action: 'DOCK_ENSURE_AND_SYNC', provider: d.provider, projectName: d.projectName, force: !!d.force }, (res) => {
        post({ action: 'DOCK_RESULT', ok: !!(res && res.ok), error: res && res.error });
      });
    }
    if (d.action === 'SELECT_TARGET') {
      safeSend({ action: 'SELECT_TARGET', tabId: d.tabId }, (res) => {
        post({
          action: 'SELECT_RESULT', ok: !!(res && res.ok), error: res && res.error,
          selectedTabId: res && res.selectedTabId, tabs: (res && res.tabs) || []
        });
      });
    }

    if (d.action === 'SEND_PROMPT') {
      safeSend({ action: 'PROMPT_READY', prompt: d.prompt, requestId: d.requestId }, (res) => {
        post({
          action: 'SEND_RESULT',
          ok: !!(res && res.ok),
          error: res && res.error,
          tabUrl: res && res.tabUrl,
          tabId: res && res.tabId,
          requestId: res && res.requestId
        });
      });
    }

    if (d.action === 'PROBE_REQUEST') {
      safeSend({ action: 'PROBE_REQUEST' }, (res) => {
        post({
          action: 'PROBE_RESULT', ok: !!(res && res.ok), error: res && res.error,
          report: res && res.report, tabUrl: res && res.tabUrl
        });
      });
    }

    if (d.action === 'CANCEL_CAPTURE') {
      safeSend({ action: 'CANCEL_CAPTURE' }, (res) => {
        post({ action: 'CANCEL_RESULT', ok: !!(res && res.ok), error: res && res.error });
      });
    }
  });

    chrome.runtime.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.action === 'INJECT_RESPONSE') {
      post({
        action: 'RECEIVE_RESPONSE',
        text: msg.text, source: msg.source,
        captureStatus: msg.captureStatus || 'unknown',
        captureReason: msg.captureReason || '',
        captureHow: msg.captureHow || '',
        requestId: msg.requestId || null,
        tabId: msg.tabId,
        fromSelectedTab: msg.fromSelectedTab !== false
      });
    } else if (msg.action === 'SESSION_STATE_CHANGED') {
      post({
        action: 'SESSION_STATE_CHANGED', tabId: msg.tabId, tabUrl: msg.tabUrl,
        provider: msg.provider, state: msg.state, reason: msg.reason, phase: msg.phase
      });
    } else if (msg.action === 'SESSION_STATES') {
      post({ action: 'SESSION_STATES', states: msg.states, selectedTabId: msg.selectedTabId });
    } else if (msg.action === 'DOCK_STATE') {
      post({
        action: 'DOCK_STATE', stage: msg.stage, detail: msg.detail,
        provider: msg.provider, project: msg.project, tabId: msg.tabId
      });
    } else if (msg.action === 'TARGET_CHANGED') {
      post({ action: 'TARGET_CHANGED', selectedTabId: msg.selectedTabId, tabs: msg.tabs || [] });
    }
  });
})();