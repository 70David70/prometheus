// server/chrome-driver.js
'use strict';
// Chrome driver: same message contract as server/chrome-driver.js, but the
// "view" is a real Chrome tab driven by the extension over the WS hub.
// One active provider at a time; multi-agent swarm plugs in here later.
//
// Every command sent to a tab is tracked with a kind + a timeout. CMD_RESULT is
// routed by that kind, so a dock sync or a cancel can never be mistaken for a
// prompt send (that used to push a phantom SEND_RESULT into Forge's chat).
const CMD_TIMEOUT_MS = 20000;
const PROBE_TIMEOUT_MS = 4000;

module.exports = function createChromeDriver({ providers, pushToForge, sendToExt, hasExt }) {
  const DOCK = new Set(providers.filter(p => p.capabilities && p.capabilities.projects).map(p => p.id));
  const agents = new Map(); const tabToAgent = new Map(); const pendingCmd = new Map();
  let nextId = 1, selected = null, cmdSeq = 0;

  const prov = (id) => providers.find(p => p.id === id);
  const tabs = () => [...agents.values()].map(a => ({
    tabId: a.id, url: a.url, title: a.label, provider: a.providerId,
    state: a.session ? a.session.state : 'unknown',
    reason: a.session ? a.session.reason : (a.tabId == null ? 'not opened yet' : ''),
    phase: a.session ? a.session.phase : '',
    selected: a.id === selected,
    displayLabel: a.label + (a.tabId == null ? ' (not opened yet)' : '')
  }));
  const pub = (d) => { const c = Object.assign({}, d); delete c.requestedProject; return c; };
  const docks = () => [...agents.values()].filter(a => a.dock).map(a => pub(a.dock));
  const targetChanged = () => pushToForge({ action: 'TARGET_CHANGED', selectedTabId: selected, tabs: tabs() });

  function setDock(a, patch) {
    if (!agents.has(a.id)) return;
    a.dock = Object.assign({ stage: 'none', detail: '', project: '', provider: a.providerId, tabId: a.id }, a.dock, patch);
    pushToForge(Object.assign({ action: 'DOCK_STATE' }, pub(a.dock)));
  }

  // ---------- command tracking (kind + timeout) ----------
  function trackCmd(kind, agentId, requestId, timeoutMs, extra) {
    const rid = requestId || ('cmd_' + (++cmdSeq) + '_' + Date.now());
    const entry = Object.assign({ kind, agentId, project: '', done: null }, extra || {});
    entry.timer = setTimeout(() => {
      if (!pendingCmd.has(rid)) return;
      pendingCmd.delete(rid);
      cmdTimedOut(entry, rid);
    }, timeoutMs || CMD_TIMEOUT_MS);
    pendingCmd.set(rid, entry);
    return rid;
  }

  function cmdTimedOut(entry, rid) {
    const a = agents.get(entry.agentId);
    const err = 'The AI page did not answer in time. Reload that tab and retry.';
    console.warn('[chrome-driver] command timed out:', entry.kind, 'agent', entry.agentId);
    if (entry.kind === 'SEND') pushToForge({ action: 'SEND_RESULT', ok: false, error: err, tabId: entry.agentId, requestId: rid });
    else if (entry.kind === 'NEWCHAT') pushToForge({ action: 'NEW_CHAT_RESULT', ok: false, error: err, tabId: entry.agentId });
    else if (entry.kind === 'CANCEL') pushToForge({ action: 'CANCEL_RESULT', ok: false, error: err });
    else if (entry.kind === 'SELECTCHAT') pushToForge({ action: 'SELECT_CHAT_RESULT', ok: false, error: err, tabId: entry.agentId });
    else if (entry.kind === 'MODEL') pushToForge({ action: 'SELECT_MODEL_RESULT', ok: false, error: err, tabId: entry.agentId });
    else if (entry.kind === 'DOCK') { if (a) setDock(a, { stage: 'failed', detail: err }); }
    else if (entry.kind === 'PROBE') {
      if (a) pushToForge({ action: 'SESSION_INFO', tabId: a.id, newSession: false, supported: false, detail: err });
    }
    if (typeof entry.done === 'function') { try { entry.done(); } catch (e) { } }
  }

  function dropCmds(agentId) {
    for (const [rid, e] of [...pendingCmd]) {
      if (e.agentId === agentId) { clearTimeout(e.timer); pendingCmd.delete(rid); }
    }
  }

  // Ask the page (its provider hook decides) whether the chat is brand new.
  function probeSession(agentId, project, done) {
    const a = agents.get(agentId);
    if (!a || a.tabId == null) { if (typeof done === 'function') done(); return; }
    const rid = trackCmd('PROBE', a.id, null, PROBE_TIMEOUT_MS, { project: String(project || ''), done });
    sendToExt({ action: 'SESSION_PROBE', tabId: a.tabId, project: String(project || ''), requestId: rid });
  }

  function removeAgent(id) {
    const a = agents.get(id); if (!a) return;
    dropCmds(id);
    agents.delete(id);
    if (a.tabId != null) tabToAgent.delete(a.tabId);
    if (selected === id) selected = agents.size ? [...agents.keys()][0] : null;
    if (a.dock) pushToForge({ action: 'DOCK_STATE', stage: 'none', detail: '', project: '', provider: a.providerId, tabId: a.id, removed: true });
    targetChanged();
  }

  function closeAll() {
    for (const a of [...agents.values()]) {
      if (a.tabId != null) sendToExt({ action: 'CLOSE_TAB', tabId: a.tabId });
      removeAgent(a.id);
    }
  }

  function handleForge(d) {
    switch (d.action) {
      case 'PING': return [{
        action: 'PING_RESULT', ok: true, aiTabs: agents.size, tabs: tabs(), selectedTabId: selected,
        urls: [...agents.values()].map(a => a.url), docks: docks(),
        providers: providers.map(p => ({
          id: p.id, label: p.label, note: p.note || '', capabilities: p.capabilities || {},
          models: Array.isArray(p.models) ? p.models : [],
          connected: [...agents.values()].some(a => a.providerId === p.id && a.tabId != null)
        }))
      }];

      case 'SELECT_TARGET': {
        const id = Number(d.tabId);
        if (!agents.has(id)) return [{ action: 'SELECT_RESULT', ok: false, error: 'That tab is not available.' }];
        selected = id; targetChanged();
        return [{ action: 'SELECT_RESULT', ok: true, selectedTabId: id, tabs: tabs() }, { action: 'TARGET_CHANGED', selectedTabId: id, tabs: tabs() }];
      }

      case 'CONNECT_PROVIDER': {
        const p = prov(String(d.providerId || ''));
        if (!p) return [{ action: 'CONNECT_PROVIDER_RESULT', ok: false, error: 'Unknown provider' }];
        if (typeof hasExt === 'function' && !hasExt()) return [{ action: 'CONNECT_PROVIDER_RESULT', ok: false, error: 'The Chrome extension is not connected. Open chrome://extensions, press Reload on Prometheus, then try again.' }];
        const ex = [...agents.values()].find(a => a.providerId === p.id && (a.tabId != null || Date.now() - (a.createdAt || 0) < 15000));
        if (ex) { selected = ex.id; targetChanged(); return [{ action: 'CONNECT_PROVIDER_RESULT', ok: true, agentId: ex.id, reused: true }]; }
        closeAll();
        const id = nextId++;
        agents.set(id, { id, providerId: p.id, label: p.label, url: p.url, tabId: null, session: null, dock: null, probed: false, createdAt: Date.now() });
        selected = id;
        sendToExt({ action: 'OPEN_TAB', agentId: id, url: p.url });
        targetChanged();
        return [{ action: 'CONNECT_PROVIDER_RESULT', ok: true, agentId: id }];
      }

      case 'CLOSE_AGENT': {
        const id = Number(d.tabId != null ? d.tabId : selected);
        const a = agents.get(id);
        if (a && a.tabId != null) sendToExt({ action: 'CLOSE_TAB', tabId: a.tabId });
        removeAgent(id);
        return [];
      }

      case 'SEND_PROMPT': {
        const a = agents.get(selected);
        if (!a || a.tabId == null) return [{ action: 'SEND_RESULT', ok: false, error: 'No AI tab open', requestId: d.requestId }];
        const st = a.session;
        if (st && st.state !== 'ready' && st.state !== 'unknown') {
          return [{ action: 'SEND_RESULT', ok: false, error: 'Target tab is ' + st.state + (st.reason ? ': ' + st.reason : '') + '.', requestId: d.requestId }];
        }
        trackCmd('SEND', a.id, d.requestId);
        sendToExt({ action: 'INJECT_PROMPT', tabId: a.tabId, prompt: d.prompt, requestId: d.requestId });
        return [];
      }

      case 'CANCEL_CAPTURE': {
        const a = agents.get(selected);
        if (!a || a.tabId == null) return [{ action: 'CANCEL_RESULT', ok: false, error: 'No AI tab open' }];
        const rid = trackCmd('CANCEL', a.id);
        sendToExt({ action: 'CANCEL_CAPTURE', tabId: a.tabId, requestId: rid, noStop: d.noStop === true });
        return [];
      }

      case 'SELECT_MODEL': {
        const a = agents.get(d.tabId != null ? Number(d.tabId) : selected);
        const fail = (error) => [{ action: 'SELECT_MODEL_RESULT', ok: false, error, tabId: a ? a.id : null }];
        if (!a || a.tabId == null) return fail('No AI tab open');
        const p = prov(a.providerId);
        const model = String(d.model || '').slice(0, 100);   // only ever compared with the page's option names, never used as a selector
        if (!model) return fail('No model was named.');
        if (!p || !p.modelSelect) return fail('This provider cannot switch models.');
        const rid = trackCmd('MODEL', a.id, null, 30000);
        sendToExt({ action: 'SELECT_MODEL', tabId: a.tabId, model, select: p.modelSelect, requestId: rid });
        return [];
      }

      case 'SELECT_CHAT': {
        const a = agents.get(d.tabId != null ? Number(d.tabId) : selected);
        const fail = (error) => [{ action: 'SELECT_CHAT_RESULT', ok: false, error, tabId: a ? a.id : null }];
        if (!a || a.tabId == null) return fail('No AI tab open');
        const p = prov(a.providerId);
        let allowed = false;
        try { const u = new URL(String(d.url)); const o = new URL(p.url); allowed = u.protocol === 'https:' && u.origin === o.origin; } catch (e) { }
        if (!allowed) return fail('That chat address does not belong to ' + a.label + '.');
        const rid = trackCmd('SELECTCHAT', a.id, null, 40000);
        sendToExt({ action: 'NAVIGATE_TAB', tabId: a.tabId, url: String(d.url), requestId: rid });
        return [];
      }

      case 'NEW_CHAT': {
        const a = agents.get(selected);
        if (!a || a.tabId == null) return [{ action: 'NEW_CHAT_RESULT', ok: false, error: 'No AI tab' }];
        const rid = 'newchat_' + a.id + '_' + Date.now();
        trackCmd('NEWCHAT', a.id, rid);
        sendToExt({ action: 'NEW_CHAT', tabId: a.tabId, requestId: rid });
        return [];
      }

      case 'DOCK_ENSURE': case 'DOCK_ENSURE_AND_SYNC': {
        const id = d.tabId != null ? Number(d.tabId) : selected;
        const a = agents.get(id);
        const hard = d.action === 'DOCK_ENSURE_AND_SYNC';
        if (!a) return [{ action: 'DOCK_RESULT', ok: !hard, error: hard ? 'No agent' : '' }];
        if (!DOCK.has(a.providerId)) return [{ action: 'DOCK_RESULT', ok: !hard, skipped: !hard, error: hard ? a.label + ' has no project sync' : '' }];
        if (a.tabId == null) return [{ action: 'DOCK_RESULT', ok: !hard }];
        const project = String(d.projectName || '');
        const cur = a.dock || {};
        if (!hard && d.force !== true && cur.stage === 'ready' && cur.project === project) return [{ action: 'DOCK_RESULT', ok: true }];
        a.dockWant = { project, retries: 0 };
        setDock(a, { stage: 'selecting', detail: 'Syncing project "' + project + '"', project: '', requestedProject: project });
        const rid = trackCmd('DOCK', a.id);
        sendToExt({ action: 'DOCK_SETUP', tabId: a.tabId, project, force: hard || d.force === true, requestId: rid });
        return [{ action: 'DOCK_RESULT', ok: true }];
      }

      default: return [];
    }
  }

  function handleExt(m) {
    if (!m || typeof m.action !== 'string') return;

    if (m.action === 'EXT_HELLO') {
      const live = new Set((m.tabs || []).map(t => t.tabId));
      for (const a of [...agents.values()]) { if (a.tabId != null && !live.has(a.tabId)) removeAgent(a.id); }
      return;
    }

    if (m.action === 'TAB_OPENED') {
      const a = agents.get(m.agentId); if (!a) return;
      a.tabId = m.tabId; a.url = m.url || a.url; a.probed = false;
      tabToAgent.set(m.tabId, a);
      if (DOCK.has(a.providerId)) setDock(a, { stage: 'none', tabId: a.id });
      targetChanged();
      return;
    }

    if (m.action === 'TAB_OPEN_FAILED') {
      const a = agents.get(m.agentId); if (a) removeAgent(a.id);
      pushToForge({ action: 'CONNECT_PROVIDER_RESULT', ok: false, error: m.error || 'Could not open the AI tab' });
      return;
    }

    if (m.action === 'TAB_CLOSED') { const a = tabToAgent.get(m.tabId); if (a) removeAgent(a.id); return; }

    // Route ONLY by a tracked entry. An unknown/late answer is ignored, so a
    // dock sync or a cancel can never turn into a phantom prompt-send.
    if (m.action === 'CMD_RESULT') {
      const entry = pendingCmd.get(m.requestId);
      if (!entry) return;
      clearTimeout(entry.timer);
      pendingCmd.delete(m.requestId);
      const a = agents.get(entry.agentId);

      if (entry.kind === 'NEWCHAT') { pushToForge({ action: 'NEW_CHAT_RESULT', ok: !!m.ok, error: m.error, tabId: entry.agentId }); return; }
      if (entry.kind === 'CANCEL') { pushToForge({ action: 'CANCEL_RESULT', ok: !!m.ok, error: m.error }); return; }
      if (entry.kind === 'MODEL') { pushToForge({ action: 'SELECT_MODEL_RESULT', ok: !!m.ok, error: m.error, model: m.model || '', tabId: entry.agentId }); return; }
      if (entry.kind === 'SELECTCHAT') { pushToForge({ action: 'SELECT_CHAT_RESULT', ok: !!m.ok, error: m.error, finalUrl: m.finalUrl || '', tabId: entry.agentId }); return; }
      if (entry.kind === 'DOCK') {
        if (a && !m.ok) {
          const w = a.dockWant;
          if (w && (w.sendRetries || 0) < 6 && /receiving end|could not establish|no tab/i.test(String(m.error || ''))) {
            // The page has not loaded its scripts yet (or is navigating): wait and send again.
            w.sendRetries = (w.sendRetries || 0) + 1;
            setDock(a, { stage: 'loading', detail: 'Waiting for the AI page to finish loading' });
            setTimeout(() => {
              if (!agents.has(a.id) || a.dockWant !== w || a.tabId == null) return;
              const rid2 = trackCmd('DOCK', a.id);
              sendToExt({ action: 'DOCK_SETUP', tabId: a.tabId, project: w.project, requestId: rid2 });
            }, 2500);
          } else {
            setDock(a, { stage: 'failed', detail: m.error || 'Dock setup could not be delivered' });
          }
        }
        return;
      }
      if (entry.kind === 'PROBE') {
        if (a) {
          a.newSession = !!(m.ok && m.newSession);
          console.log('[chrome-driver] session probe', a.providerId, JSON.stringify({ ok: m.ok, supported: m.supported, newSession: m.newSession, detail: m.detail || m.error || '' }));
          pushToForge({ action: 'SESSION_INFO', tabId: a.id, newSession: a.newSession, supported: !!m.supported, detail: m.detail || m.error || '' });
        }
        if (typeof entry.done === 'function') { try { entry.done(); } catch (e) { } }
        return;
      }
      pushToForge({ action: 'SEND_RESULT', ok: !!m.ok, error: m.error, tabId: entry.agentId, requestId: m.requestId });
      return;
    }

    const a = tabToAgent.get(m.tabId); if (!a) return;

    if (m.action === 'SESSION_STATE_CHANGED') {
      a.session = { state: m.state, reason: m.reason || '', phase: m.phase || '' };
      pushToForge({ action: 'SESSION_STATE_CHANGED', tabId: a.id, tabUrl: a.url, provider: a.providerId, state: m.state, reason: m.reason || '', phase: m.phase || '' });
      // First report = the content script is alive. For sites without a project
      // dock this is the moment to ask whether the chat is brand new.
      if (!a.probed && !DOCK.has(a.providerId)) { a.probed = true; probeSession(a.id, ''); }
      return;
    }

    if (m.action === 'PAGE_INFO') {
      pushToForge({
        action: 'PAGE_INFO', tabId: a.id,
        title: String(m.title || '').slice(0, 120), model: String(m.model || '').slice(0, 80),
        url: typeof m.url === 'string' ? m.url.slice(0, 500) : ''
      });
      return;
    }

    if (m.action === 'RESPONSE_PROGRESS') {
      pushToForge({ action: 'RESPONSE_PROGRESS', tabId: a.id, requestId: m.requestId || null, text: m.text || '' });
      return;
    }

    if (m.action === 'RESPONSE_SCRAPED') {
      const st = ['complete', 'partial', 'failed', 'length-limit'].includes(m.captureStatus) ? m.captureStatus : 'unknown';
      pushToForge({
        action: 'RECEIVE_RESPONSE', text: m.text || '', source: m.source || '', captureStatus: st,
        captureReason: m.captureReason || '', captureHow: m.captureHow || '',
        partialAnswer: m.partialAnswer || '', thinkingTail: m.thinkingTail || '',
        pageUrl: typeof m.pageUrl === 'string' ? m.pageUrl.slice(0, 500) : '',
        requestId: m.requestId || null, tabId: a.id, fromSelectedTab: a.id === selected
      });
      return;
    }

    if (m.action === 'DOCK_PROGRESS') {
      if (!DOCK.has(a.providerId)) return;
      const prev = a.dock || {};
      if (m.stage === 'ready') {
        const mm = /Project "([^"]+)"/.exec(m.detail || '');
        const project = (mm && mm[1]) || prev.requestedProject || '';
        // Probe FIRST so Forge already knows the chat is new by the time it
        // sees the dock is ready (same ordering as server/chrome-driver.js).
        a.probed = true;
        probeSession(a.id, project, () => {
          if (agents.has(a.id)) setDock(a, { stage: 'ready', detail: m.detail || '', project });
        });
        return;
      }
      setDock(a, { stage: m.stage || 'none', detail: m.detail || '', project: '' });
      return;
    }

    if (m.action === 'DOCK_HELLO') {
      const w = a.dockWant; const s = (a.dock || {}).stage;
      if (w && (s === 'loading' || s === 'selecting' || s === 'creating') && w.retries < 3) {
        w.retries++;
        const rid = trackCmd('DOCK', a.id);
        sendToExt({ action: 'DOCK_SETUP', tabId: a.tabId, project: w.project, requestId: rid });
      }
      return;
    }
  }

  return { handleForge, handleExt, probeSession };
};