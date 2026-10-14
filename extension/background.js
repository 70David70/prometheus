const AI_HOSTS = ['qwen.ai', 'qwenlm.ai', 'claude.ai', 'chatgpt.com'];
const ACTIVATE_AI_TAB = false; // flip to true if you want to watch it type

function hostOf(u) { try { return new URL(u).hostname; } catch (e) { return ''; } }

function isAiTab(t) {
  const h = hostOf(t.url || '');
  return AI_HOSTS.some(d => h === d || h.endsWith('.' + d));
}

function isCockpitTab(t) {
  const u = t.url || '';
  return u.startsWith('file://') || u.startsWith('http://localhost') || u.startsWith('http://127.0.0.1');
}

async function getAiTabs() {
  const tabs = await chrome.tabs.query({});
  return tabs
    .filter(t => isAiTab(t) && t.id != null)
    .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
}

async function getCockpitTabs() {
  const tabs = await chrome.tabs.query({});
  return tabs.filter(t => isCockpitTab(t) && t.id != null);
}

function send(tabId, payload) {
  return new Promise(resolve => {
    try {
      chrome.tabs.sendMessage(tabId, payload, res => {
        const err = chrome.runtime.lastError;
        if (err) resolve({ ok: false, error: err.message });
        else resolve(res || { ok: true });
      });
    } catch (e) {
      resolve({ ok: false, error: e.message });
    }
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg.action === 'PING') {
        const ai = await getAiTabs();
        sendResponse({ ok: true, aiTabs: ai.length, urls: ai.map(t => t.url) });
        return;
      }

      if (msg.action === 'PROMPT_READY') {
        const ai = await getAiTabs();
        if (!ai.length) {
          sendResponse({ ok: false, error: 'No AI tab found. Open chat.qwen.ai.' });
          return;
        }

        const target = ai[0];

        if (ACTIVATE_AI_TAB) {
          try {
            await chrome.tabs.update(target.id, { active: true });
            await chrome.windows.update(target.windowId, { focused: true });
          } catch (e) {}
        }

        const res = await send(target.id, { action: 'INJECT_PROMPT', prompt: msg.prompt });

        if (res && res.ok === false && /Receiving end does not exist|message port closed/i.test(res.error || '')) {
          sendResponse({
            ok: false,
            error: 'Extension not attached to the AI tab. Press F5 on the Qwen tab, then retry.',
            tabUrl: target.url
          });
          return;
        }

        sendResponse(Object.assign({ tabUrl: target.url }, res || {}));
        return;
      }

      if (msg.action === 'RESPONSE_SCRAPED') {
        const cockpits = await getCockpitTabs();
        for (const t of cockpits) {
          send(t.id, { action: 'INJECT_RESPONSE', text: msg.text, source: msg.source || '' });
        }
        sendResponse({ ok: true, delivered: cockpits.length });
        return;
      }

      sendResponse({ ok: false, error: 'Unknown action: ' + msg.action });
    } catch (e) {
      sendResponse({ ok: false, error: 'Background error: ' + e.message });
    }
  })();

  return true; // keep the channel open for the async response
});