(() => {
  if (window.__cockpitCockpitLoaded) return;
  window.__cockpitCockpitLoaded = true;

  const post = (payload) =>
    window.postMessage(Object.assign({ type: 'TO_COCKPIT' }, payload), '*');

  console.log('[Cockpit Transport] Attached to Cockpit page.');
  post({ action: 'TRANSPORT_READY', version: chrome.runtime.getManifest().version });

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const d = event.data;
    if (!d || d.type !== 'FROM_COCKPIT') return;

    if (d.action === 'PING') {
      chrome.runtime.sendMessage({ action: 'PING' }, (res) => {
        if (chrome.runtime.lastError) {
          post({ action: 'PING_RESULT', ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        post({ action: 'PING_RESULT', ok: true, aiTabs: (res && res.aiTabs) || 0, urls: (res && res.urls) || [] });
      });
    }

    if (d.action === 'SEND_PROMPT') {
      chrome.runtime.sendMessage({ action: 'PROMPT_READY', prompt: d.prompt }, (res) => {
        if (chrome.runtime.lastError) {
          post({ action: 'SEND_RESULT', ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        post({
          action: 'SEND_RESULT',
          ok: !!(res && res.ok),
          error: res && res.error,
          tabUrl: res && res.tabUrl
        });
      });
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.action === 'INJECT_RESPONSE') {
      post({ action: 'RECEIVE_RESPONSE', text: msg.text, source: msg.source });
    }
  });
})();