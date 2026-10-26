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

// Dock state (declared before the restore below, which fills it in).
let dockWindowId = null;
let dockTabId = null;
let dockProvider = null;
let dockProject = '';
let dockStatus = { stage: 'none', detail: '' };
let dockBusy = null;
let dockWanted = null;
let pendingSyncProject = null; // Queue for sync requests that arrive before the tab is fully loaded

// Everything that must survive a service-worker restart. Handlers await this first.
const stateReady = (async () => {
  try {
    const r = await chrome.storage.session.get([
      'selectedTabId', 'dockWindowId', 'dockTabId', 'dockProvider', 'dockProject', 'dockStage', 'dockDetail'
    ]);
    if (typeof r.selectedTabId === 'number') selectedTabId = r.selectedTabId;
    if (typeof r.dockWindowId === 'number') dockWindowId = r.dockWindowId;
    if (typeof r.dockTabId === 'number') dockTabId = r.dockTabId;
    if (typeof r.dockProvider === 'string') dockProvider = r.dockProvider;
    if (typeof r.dockProject === 'string') dockProject = r.dockProject;
    if (typeof r.dockStage === 'string') dockStatus = { stage: r.dockStage, detail: r.dockDetail || '' };
  } catch (e) { /* storage unavailable */ }
})();

function persistSelection() {
  try { chrome.storage.session.set({ selectedTabId: selectedTabId }); } catch (e) { }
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
      isDock: t.id === dockTabId,
      displayLabel: (t.id === dockTabId ? 'DOCK · ' : '') + (t.title || 'Chat').slice(0, 30) + stateLabel + ' (' + shortUrl + ')'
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

// ================= DOCK: one dedicated, visible AI window =================
// ensureDock() is single-flight (one window, ever) and idempotent: it never navigates a dock
// tab that is already on the right provider. Only explicit requests from Forge reach it.
// Project selection runs inside the dock page (dock-manager.js) and reports via DOCK_PROGRESS.
// The dock becomes the send/receive target only when it reports 'ready'.

function dockSnapshot() {
  return {
    stage: dockStatus.stage, detail: dockStatus.detail,
    provider: dockProvider, project: dockProject,
    tabId: dockTabId, windowId: dockWindowId
  };
}

function persistDock() {
  try {
    chrome.storage.session.set({
      dockWindowId, dockTabId, dockProvider, dockProject,
      dockStage: dockStatus.stage, dockDetail: dockStatus.detail
    });
  } catch (e) { }
}

function setDockStatus(stage, detail) {
  dockStatus = { stage: stage, detail: detail || '' };
  persistDock();
  broadcastToCockpits(Object.assign({ action: 'DOCK_STATE' }, dockSnapshot()));
}

async function reconcileDock() {
  await stateReady;
  if (dockTabId == null) return;
  try { await chrome.tabs.get(dockTabId); }
  catch (e) {
    dockTabId = null; dockWindowId = null;
    dockStatus = { stage: 'none', detail: 'Dock window is gone' };
    persistDock();
  }
}

async function doEnsureDock(w) {
  const adapter = ADAPTERS.find(a => a.id === w.provider);
  if (!adapter || !adapter.dock || !adapter.dock.homeUrl) {
    setDockStatus('failed', 'Dock is not supported for "' + w.provider + '".');
    return { ok: false, error: 'Dock is not supported for provider: ' + w.provider };
  }
  const project = String(w.projectName || '').trim();

  let tab = null;
  if (dockTabId != null) {
    try { tab = await chrome.tabs.get(dockTabId); } catch (e) { tab = null; }
  }

  // --- no dock yet: open one. dock-manager.js takes over via DOCK_HELLO once the page loads ---
  if (!tab) {
    dockProvider = w.provider;
    dockProject = project;
    setDockStatus('opening', 'Opening ' + adapter.name + ' window');
    const dw = adapter.dock.window || {};
    const win = await chrome.windows.create({
      url: adapter.dock.homeUrl, type: 'popup',
      width: dw.width || 520, height: dw.height || 780, left: 60, top: 60, focused: false
    });
    dockWindowId = win.id;
    let t = win.tabs && win.tabs[0];
    if (!t) { const ts = await chrome.tabs.query({ windowId: win.id }); t = ts[0]; }
    dockTabId = t ? t.id : null;
    persistDock();
    if (dockTabId != null) {
      try { await chrome.tabs.update(dockTabId, { autoDiscardable: false }); } catch (e) { }
    }
    setDockStatus('loading', 'Waiting for ' + adapter.name + ' to load');
    return { ok: true, created: true };
  }

  // --- dock exists but on another provider: navigate it once ---
  if (providerOf(tab.url) !== w.provider) {
    dockProvider = w.provider;
    dockProject = project;
    setDockStatus('loading', 'Switching dock to ' + adapter.name);
    await chrome.tabs.update(tab.id, { url: adapter.dock.homeUrl });
    return { ok: true, navigated: true };
  }

  // --- dock exists on the right provider: never navigate; just ensure it's open ---
  dockProvider = w.provider;
  dockProject = project;
  persistDock();

  if (dockTabId != null) {
    // Bring window to focus if requested
    if (w.force) {
      try { await chrome.windows.update(dockWindowId, { focused: true }); } catch (e) { }
    }
    setDockStatus('loaded', 'Dock window is open. Click "Sync Project" to load workspace.');
    return { ok: true, reused: true };
  }
}

function ensureDock(provider, projectName, force) {
  dockWanted = { provider: provider, projectName: projectName, force: !!force };
  if (dockBusy) return dockBusy;
  dockBusy = (async () => {
    let result = { ok: false, error: 'No dock request' };
    try {
      while (dockWanted) {
        const w = dockWanted;
        dockWanted = null;
        result = await doEnsureDock(w);
      }
    } catch (e) {
      dockWanted = null;
      setDockStatus('failed', e.message);
      result = { ok: false, error: e.message };
    } finally {
      dockBusy = null;
    }
    return result;
  })();
  return dockBusy;
}

// --- ANTI-THROTTLING: KEEP-ALIVE PING (guarded) ---
// Never let a missing API/permission kill service-worker initialization.
function ensureKeepAliveAlarm() {
  if (!chrome.alarms) return;
  try {
    chrome.alarms.create('prometheus-keepalive', { periodInMinutes: 0.5 });
  } catch (e) {
    console.warn('[Prometheus] keep-alive alarm unavailable:', e.message);
  }
}
ensureKeepAliveAlarm();

if (chrome.alarms) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== 'prometheus-keepalive') return;

    // Use the adapter registry, not hardcoded URL patterns.
    // This also respects which tabs this profile can actually see.
    chrome.tabs.query({}, (tabs) => {
      for (const t of tabs) {
        if (t.id == null || !isAiTab(t)) continue;
        try {
          const p = chrome.tabs.sendMessage(t.id, { action: 'WAKE_UP' });
          if (p && typeof p.catch === 'function') p.catch(() => { });
        } catch (e) {
          // Tab may be closed, suspended, or have no content script yet.
        }
      }
    });
  });
}
// ------------------------------------------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      await stateReady;
      // ---- discovery ----
      if (msg.action === 'PING' || msg.action === 'LIST_AI_TABS') {
        await reconcileDock();
        const tabs = await describeTabs();
        sendResponse({
          ok: true,
          aiTabs: tabs.length,
          dock: dockSnapshot(),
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
          } catch (e) { }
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

        sendResponse(Object.assign({
          tabUrl: tab.url, tabId: tab.id, requestId: requestId,
          explicitTarget: target.explicit
        }, res || {}));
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

          if (msg.action === 'DOCK_ENSURE' || msg.action === 'DOCK_ENSURE_AND_SYNC') {
      const provider = msg.provider || dockProvider || 'qwen';
      const projectName = msg.projectName || '';
      const res = await ensureDock(provider, projectName, msg.force);
      
      if (res && res.ok && msg.action === 'DOCK_ENSURE_AND_SYNC' && dockTabId != null) {
          dockProject = projectName;
          persistDock();
          
          // Queue the sync. If the tab is already loaded, we try to send it now.
          // If the tab is brand new, the DOCK_HELLO handler will catch this flag and send it later.
          pendingSyncProject = projectName;
          setDockStatus('syncing', 'Syncing project "' + projectName + '"...');
          
          const setupRes = await send(dockTabId, { action: 'DOCK_SETUP', project: projectName });
          if (!setupRes || setupRes.ok === false) {
              // Only force a reload if it's an OLD tab that lost its context. 
              // New tabs will naturally send DOCK_HELLO when they finish loading.
              if (!res.created && !res.navigated) {
                  setDockStatus('loading', 'Reloading dock page to attach content script');
                  await chrome.tabs.reload(dockTabId);
              }
          }
      }
      
      sendResponse({ ok: !!(res && res.ok), error: res && res.error, dock: dockSnapshot() });
      return;
    }

      if (msg.action === 'DOCK_SYNC_PROJECT') {
        if (dockTabId == null) {
          sendResponse({ ok: false, error: 'Dock window is not open. Click 🪟 Dock first.' });
          return;
        }
        const project = msg.projectName || dockProject || '';
        dockProject = project;
        persistDock();
        setDockStatus('syncing', 'Syncing project "' + project + '"...');
        const res = await send(dockTabId, { action: 'DOCK_SETUP', project: project });
        sendResponse({ ok: !!(res && res.ok), error: res && res.error });
        return;
      }

          // The dock page announces itself on every load. Only the tab we opened counts as the dock.
    if (msg.action === 'DOCK_HELLO') {
      if (dockBusy) { try { await dockBusy; } catch (e) { } }
      const isDock = !!(sender.tab && sender.tab.id === dockTabId);
      sendResponse({ ok: true, isDock: isDock, project: isDock ? dockProject : '' });
      
      if (isDock) {
          setDockStatus('loading', 'Dock page loaded');
          // CRITICAL: If the user clicked "Sync" while the tab was still loading, trigger the setup NOW.
          if (pendingSyncProject) {
              const projectToSync = pendingSyncProject;
              pendingSyncProject = null; // Clear the queue
              setDockStatus('syncing', 'Syncing project "' + projectToSync + '"...');
              // Small delay to ensure all content script listeners are fully attached
              setTimeout(() => {
                  send(dockTabId, { action: 'DOCK_SETUP', project: projectToSync });
              }, 800);
          }
      }
      return;
    }

      // Progress from dock-manager.js inside the dock tab.
      if (msg.action === 'DOCK_PROGRESS') {
        if (!sender.tab || sender.tab.id !== dockTabId) {
          sendResponse({ ok: false, error: 'not the dock tab' });
          return;
        }
        setDockStatus(String(msg.stage || 'loading'), String(msg.detail || ''));
        if (msg.stage === 'ready') {
          selectedTabId = dockTabId;
          persistSelection();
          const tabs = await describeTabs();
          broadcastToCockpits({ action: 'TARGET_CHANGED', selectedTabId: selectedTabId, tabs: tabs });
        }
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

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await stateReady;
  sessionStates.delete(tabId);
  for (const [rid, rec] of pendingRequests) if (rec.tabId === tabId) pendingRequests.delete(rid);
  if (selectedTabId === tabId) { selectedTabId = null; persistSelection(); }
  if (tabId === dockTabId) {
    dockTabId = null; dockWindowId = null;
    setDockStatus('none', 'Dock window was closed');
  }
});

// A navigation invalidates any capture in flight.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'loading' && sessionStates.has(tabId)) {
    sessionStates.delete(tabId);
    broadcastToCockpits({ action: 'SESSION_STATE_CHANGED', tabId: tabId, state: 'unknown', reason: 'Tab reloaded', phase: '' });
  }
});