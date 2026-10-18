// extension/background.js
// Service worker: tab registry, explicit target selection, request correlation,
// and per-tab session state.
//
// Two rules drive this design:
//  1. Never infer the target tab. "Most recently accessed" is ambiguous when
//     several chat tabs (including incognito ones) are open. The user selects.
//  2. Every response is correlated to the request that produced it, so a stray
//     or late capture cannot drive the wrong loop iteration.

try { importScripts('adapters.js'); } catch (e) { console.warn('[Prometheus] adapters import failed', e); }

const ADAPTERS = globalThis.CockpitAdapters || [];
const ACTIVATE_AI_TAB = false;

// selection survives service-worker restarts, but not browser restarts
let selectedTabId = null;
let requestSeq = 0;
const sessionStates = new Map();   // tabId -> { tabId, tabUrl, provider, state, reason, phase, at }
const pendingRequests = new Map(); // requestId -> { tabId, sentAt }

try {
  chrome.storage.session.get(['selectedTabId'], (r) => {
    if (r && typeof r.selectedTabId === 'number') selectedTabId = r.selectedTabId;
  });
} catch (e) { /* storage unavailable */ }

function persistSelection() {
  try { chrome.storage.session.set({ selectedTabId: selectedTabId }); } catch (e) {}
}

function hostOf(u) { try { return new URL(u).hostname; } catch (e) { return ''; } }

function providerOf(u) {
  const h = hostOf(u);
  const a = ADAPTERS.find(x => x.hostTest && x.hostTest.test(h));
  return a ? a.id : null;
}

function isAiTab(t) { return !!providerOf(t.url || ''); }

// Exact hostname/protocol match, not a string prefix: 'http://localhost.evil'
// must not be treated as a local Forge tab.
function isCockpitTab(t) {
  try {
    const u = new URL(t.url || '');
    if (u.protocol === 'file:') return true;
    if (u.protocol !== 'http:') return false;
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  } catch (e) { return false; }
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
        if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
        else resolve(res || { ok: true });
      });
    } catch (e) { resolve({ ok: false, error: e.message }); }
  });
}

function broadcastToCockpits(payload) {
  return getCockpitTabs().then(tabs => Promise.all(tabs.map(t => send(t.id, payload))));
}

async function describeTabs() {
  const ai = await getAiTabs();
  return ai.map(t => {
    const st = sessionStates.get(t.id);
    const stateLabel = st ? (st.state !== 'unknown' ? ' [' + st.state + ']' : '') : '';
    // Extract a short identifier from the URL
    const urlPath = (() => {
      try {
        const u = new URL(t.url);
        return u.pathname.slice(0, 30) || '/';
      } catch (e) { return '/'; }
    })();
    const shortUrl = urlPath + (urlPath.length === 30 ? '…' : '');
    
    return {
      tabId: t.id,
      url: t.url,
      title: (t.title || 'Chat').slice(0, 50),
      provider: providerOf(t.url),
      state: st ? st.state : 'unknown',
      reason: st ? st.reason : '',
      phase: st ? st.phase : '',
      lastAccessed: t.lastAccessed || 0,
      selected: t.id === selectedTabId,
      displayLabel: (t.title || 'Chat').slice(0, 30) + stateLabel + ' (' + shortUrl + ')'
    };
  });
}

// Resolve the tab to send to. Explicit selection wins; otherwise fall back to
// most-recent and record it so the UI can show what was chosen.
async function resolveTarget() {
  const ai = await getAiTabs();
  if (!ai.length) return { ok: false, error: 'No supported AI chat tab is open.' };

  if (selectedTabId != null) {
    const chosen = ai.find(t => t.id === selectedTabId);
    if (chosen) return { ok: true, tab: chosen, explicit: true };
    selectedTabId = null; // stale selection (tab closed / not visible here)
    persistSelection();
  }

  const fallback = ai[0];
  selectedTabId = fallback.id;
  persistSelection();
  return { ok: true, tab: fallback, explicit: false };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      // ---- discovery ----
      if (msg.action === 'PING' || msg.action === 'LIST_AI_TABS') {
        const tabs = await describeTabs();
        sendResponse({
          ok: true,
          aiTabs: tabs.length,
          tabs: tabs,
          selectedTabId: selectedTabId,
          urls: tabs.map(t => t.url) // legacy shape
        });
        return;
      }

      if (msg.action === 'SELECT_TARGET') {
        const id = Number(msg.tabId);
        const ai = await getAiTabs();
        if (!ai.some(t => t.id === id)) {
          sendResponse({ ok: false, error: 'That tab is not an available AI chat tab.' });
          return;
        }
        selectedTabId = id;
        persistSelection();
        const tabs = await describeTabs();
        broadcastToCockpits({ action: 'TARGET_CHANGED', selectedTabId: id, tabs: tabs });
        sendResponse({ ok: true, selectedTabId: id, tabs: tabs });
        return;
      }

      // ---- send a prompt ----
      if (msg.action === 'PROMPT_READY') {
        const target = await resolveTarget();
        if (!target.ok) { sendResponse({ ok: false, error: target.error }); return; }

        const tab = target.tab;
        const st = sessionStates.get(tab.id);

        // 'unknown' is allowed: the tab may simply not have reported yet.
        if (st && st.state !== 'ready' && st.state !== 'unknown') {
          sendResponse({
            ok: false,
            error: 'Target tab is ' + st.state + (st.reason ? ': ' + st.reason : '') + '.',
            tabUrl: tab.url, tabId: tab.id, state: st.state
          });
          return;
        }

        if (ACTIVATE_AI_TAB) {
          try {
            await chrome.tabs.update(tab.id, { active: true });
            await chrome.windows.update(tab.windowId, { focused: true });
          } catch (e) {}
        }

        const requestId = msg.requestId || ('req_' + Date.now() + '_' + (++requestSeq));
        pendingRequests.set(requestId, { tabId: tab.id, sentAt: Date.now() });

        sessionStates.set(tab.id, Object.assign({}, st || {}, {
          tabId: tab.id, tabUrl: tab.url, provider: providerOf(tab.url),
          state: 'busy', reason: 'Sending prompt', phase: 'sending', at: Date.now()
        }));

        const res = await send(tab.id, {
          action: 'INJECT_PROMPT', prompt: msg.prompt, requestId: requestId
        });

        if (res && res.ok === false &&
            /Receiving end does not exist|message port closed/i.test(res.error || '')) {
          sessionStates.set(tab.id, Object.assign({}, st || {}, {
            tabId: tab.id, tabUrl: tab.url, state: 'unavailable',
            reason: 'Content script not attached', phase: 'failed', at: Date.now()
          }));
          sendResponse({
            ok: false,
            error: 'Extension is not attached to that tab. Reload the chat tab (F5) and retry.',
            tabUrl: tab.url, tabId: tab.id, requestId: requestId
          });
          return;
        }

        sendResponse(Object.assign({ tabUrl: tab.url, tabId: tab.id, requestId: requestId,
                                     explicitTarget: target.explicit }, res || {}));
        return;
      }

      // ---- response relayed from a chat tab ----
      if (msg.action === 'RESPONSE_SCRAPED') {
        const fromTab = sender.tab ? sender.tab.id : null;
        let requestId = msg.requestId || null;
        if (!requestId && fromTab != null) {
          for (const [rid, rec] of pendingRequests) {
            if (rec.tabId === fromTab) { requestId = rid; break; }
          }
        }
        if (requestId) pendingRequests.delete(requestId);

        const captureStatus = ['complete', 'partial', 'failed'].includes(msg.captureStatus)
          ? msg.captureStatus : 'unknown';

        await broadcastToCockpits({
          action: 'INJECT_RESPONSE',
          text: typeof msg.text === 'string' ? msg.text : '',
          source: msg.source || '',
          captureStatus: captureStatus,
          captureReason: msg.captureReason || '',
          captureHow: msg.captureHow || '',
          requestId: requestId,
          tabId: fromTab,
          fromSelectedTab: fromTab != null && fromTab === selectedTabId
        });

        sendResponse({ ok: true, captureStatus: captureStatus, requestId: requestId });
        return;
      }

      // ---- session state ----
      if (msg.action === 'SESSION_STATE_CHANGED') {
        if (!sender.tab || sender.tab.id == null) {
          sendResponse({ ok: false, error: 'no sender tab' });
          return;
        }
        const rec = {
          tabId: sender.tab.id,
          tabUrl: sender.tab.url,
          provider: providerOf(sender.tab.url),
          state: msg.state,
          reason: msg.reason || '',
          phase: msg.phase || '',
          at: Date.now()
        };
        sessionStates.set(rec.tabId, rec);
        await broadcastToCockpits({ action: 'SESSION_STATE_CHANGED', ...rec });
        sendResponse({ ok: true });
        return;
      }

      if (msg.action === 'GET_SESSION_STATES') {
        sendResponse({ ok: true, states: Array.from(sessionStates.values()), selectedTabId: selectedTabId });
        return;
      }

      // ---- diagnostics ----
      if (msg.action === 'PROBE_REQUEST') {
        const target = await resolveTarget();
        if (!target.ok) { sendResponse({ ok: false, error: target.error }); return; }
        const res = await send(target.tab.id, { action: 'PROBE_DOM' });
        sendResponse(Object.assign({ tabId: target.tab.id, tabUrl: target.tab.url }, res || {}));
        return;
      }

      if (msg.action === 'CANCEL_CAPTURE') {
        const target = await resolveTarget();
        if (!target.ok) { sendResponse({ ok: false, error: target.error }); return; }
        const res = await send(target.tab.id, { action: 'CANCEL_CAPTURE' });
        sendResponse(res || { ok: true });
        return;
      }

      sendResponse({ ok: false, error: 'Unknown action: ' + msg.action });
    } catch (e) {
      sendResponse({ ok: false, error: 'Background error: ' + e.message });
    }
  })();

  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  sessionStates.delete(tabId);
  for (const [rid, rec] of pendingRequests) if (rec.tabId === tabId) pendingRequests.delete(rid);
  if (selectedTabId === tabId) { selectedTabId = null; persistSelection(); }
});

// A navigation invalidates any capture in flight.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'loading' && sessionStates.has(tabId)) {
    sessionStates.delete(tabId);
    broadcastToCockpits({ action: 'SESSION_STATE_CHANGED', tabId: tabId, state: 'unknown', reason: 'Tab reloaded', phase: '' });
  }
});