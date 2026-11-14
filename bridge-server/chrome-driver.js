'use strict';
// Chrome driver: same message contract as electron/transport.js, but the
// "view" is a real Chrome tab driven by the extension over the WS hub.
// One active provider at a time; multi-agent swarm plugs in here later.
module.exports = function createChromeDriver({ providers, pushToForge, sendToExt, hasExt }) {
  const DOCK = new Set(providers.filter(p => p.capabilities && p.capabilities.projects).map(p => p.id));
  const agents = new Map(); const tabToAgent = new Map(); const pendingCmd = new Map();
  let nextId = 1, selected = null;
  const prov = (id) => providers.find(p => p.id === id);
  const tabs = () => [...agents.values()].map(a => ({ tabId: a.id, url: a.url, title: a.label, provider: a.providerId, state: a.session ? a.session.state : 'unknown', reason: a.session ? a.session.reason : '', phase: a.session ? a.session.phase : '', selected: a.id === selected, displayLabel: a.label }));
  const docks = () => [...agents.values()].filter(a => a.dock).map(a => a.dock);
  const targetChanged = () => pushToForge({ action: 'TARGET_CHANGED', selectedTabId: selected, tabs: tabs() });
  function setDock(a, patch) { a.dock = Object.assign({ stage: 'none', detail: '', project: '', provider: a.providerId, tabId: a.id }, a.dock, patch); pushToForge(Object.assign({ action: 'DOCK_STATE' }, a.dock)); }
  function removeAgent(id) { const a = agents.get(id); if (!a) return; agents.delete(id); if (a.tabId != null) tabToAgent.delete(a.tabId); if (selected === id) selected = agents.size ? [...agents.keys()][0] : null; if (a.dock) pushToForge({ action: 'DOCK_STATE', stage: 'none', detail: '', project: '', provider: a.providerId, tabId: a.id, removed: true }); targetChanged(); }
  function closeAll() { for (const a of [...agents.values()]) { if (a.tabId != null) sendToExt({ action: 'CLOSE_TAB', tabId: a.tabId }); removeAgent(a.id); } }

  function handleForge(d) {
    switch (d.action) {
      case 'PING': return [{ action: 'PING_RESULT', ok: true, aiTabs: agents.size, tabs: tabs(), selectedTabId: selected, urls: [...agents.values()].map(a => a.url), docks: docks(), providers: providers.map(p => ({ id: p.id, label: p.label, note: p.note || '', capabilities: p.capabilities || {}, connected: [...agents.values()].some(a => a.providerId === p.id && a.tabId != null) })) }];
      case 'SELECT_TARGET': { const id = Number(d.tabId); if (!agents.has(id)) return [{ action: 'SELECT_RESULT', ok: false, error: 'That tab is not available.' }]; selected = id; targetChanged(); return [{ action: 'SELECT_RESULT', ok: true, selectedTabId: id, tabs: tabs() }, { action: 'TARGET_CHANGED', selectedTabId: id, tabs: tabs() }]; }
      case 'CONNECT_PROVIDER': {
        const p = prov(String(d.providerId || ''));
        if (!p) return [{ action: 'CONNECT_PROVIDER_RESULT', ok: false, error: 'Unknown provider' }];
        if (typeof hasExt === 'function' && !hasExt()) return [{ action: 'CONNECT_PROVIDER_RESULT', ok: false, error: 'The Chrome extension is not connected. Open chrome://extensions, press Reload on Prometheus, then try again.' }];
        const ex = [...agents.values()].find(a => a.providerId === p.id && a.tabId != null);
        if (ex) { selected = ex.id; targetChanged(); return [{ action: 'CONNECT_PROVIDER_RESULT', ok: true, agentId: ex.id, reused: true }]; }
        closeAll();
        const id = nextId++; agents.set(id, { id, providerId: p.id, label: p.label, url: p.url, tabId: null, session: null, dock: null }); selected = id;
        sendToExt({ action: 'OPEN_TAB', agentId: id, url: p.url }); targetChanged();
        return [{ action: 'CONNECT_PROVIDER_RESULT', ok: true, agentId: id }];
      }
      case 'CLOSE_AGENT': { const id = Number(d.tabId != null ? d.tabId : selected); const a = agents.get(id); if (a && a.tabId != null) sendToExt({ action: 'CLOSE_TAB', tabId: a.tabId }); removeAgent(id); return []; }
      case 'SEND_PROMPT': { const a = agents.get(selected); if (!a || a.tabId == null) return [{ action: 'SEND_RESULT', ok: false, error: 'No AI tab open', requestId: d.requestId }]; pendingCmd.set(d.requestId, 'SEND'); sendToExt({ action: 'INJECT_PROMPT', tabId: a.tabId, prompt: d.prompt, requestId: d.requestId }); return []; }
      case 'CANCEL_CAPTURE': { const a = agents.get(selected); if (a && a.tabId != null) sendToExt({ action: 'CANCEL_CAPTURE', tabId: a.tabId, requestId: d.requestId }); return []; }
      case 'NEW_CHAT': { const a = agents.get(selected); if (!a || a.tabId == null) return [{ action: 'NEW_CHAT_RESULT', ok: false, error: 'No AI tab' }]; const rid = 'newchat_' + a.id; pendingCmd.set(rid, 'NEWCHAT'); sendToExt({ action: 'NEW_CHAT', tabId: a.tabId, requestId: rid }); return []; }
      case 'DOCK_ENSURE': case 'DOCK_ENSURE_AND_SYNC': { const id = d.tabId != null ? Number(d.tabId) : selected; const a = agents.get(id); const hard = d.action === 'DOCK_ENSURE_AND_SYNC';
        if (!a) return [{ action: 'DOCK_RESULT', ok: !hard, error: hard ? 'No agent' : '' }];
        if (!DOCK.has(a.providerId)) return [{ action: 'DOCK_RESULT', ok: !hard, skipped: !hard, error: hard ? a.label + ' has no project sync' : '' }];
        if (a.tabId == null) return [{ action: 'DOCK_RESULT', ok: !hard }];
        a.dockWant = { project: String(d.projectName || ''), retries: 0 }; setDock(a, { stage: 'selecting', detail: 'Syncing project "' + d.projectName + '"', project: '', requestedProject: String(d.projectName || '') });
        sendToExt({ action: 'DOCK_SETUP', tabId: a.tabId, project: String(d.projectName || '') }); return [{ action: 'DOCK_RESULT', ok: true }]; }
      default: return [];
    }
  }

  function handleExt(m) {
    if (!m || typeof m.action !== 'string') return;
    if (m.action === 'EXT_HELLO') { const live = new Set((m.tabs || []).map(t => t.tabId)); for (const a of [...agents.values()]) { if (a.tabId != null && !live.has(a.tabId)) removeAgent(a.id); } return; }
    if (m.action === 'TAB_OPENED') { const a = agents.get(m.agentId); if (!a) return; a.tabId = m.tabId; a.url = m.url || a.url; tabToAgent.set(m.tabId, a); if (DOCK.has(a.providerId)) setDock(a, { stage: 'none', tabId: a.id }); targetChanged(); return; }
    if (m.action === 'TAB_OPEN_FAILED') { const a = agents.get(m.agentId); if (a) removeAgent(a.id); pushToForge({ action: 'CONNECT_PROVIDER_RESULT', ok: false, error: m.error || 'Could not open the AI tab' }); return; }
    if (m.action === 'TAB_CLOSED') { const a = tabToAgent.get(m.tabId); if (a) removeAgent(a.id); return; }
    if (m.action === 'CMD_RESULT') { const kind = pendingCmd.get(m.requestId) || 'SEND'; pendingCmd.delete(m.requestId);
      if (kind === 'NEWCHAT') { pushToForge({ action: 'NEW_CHAT_RESULT', ok: !!m.ok, error: m.error, tabId: m.tabId }); return; }
      pushToForge({ action: 'SEND_RESULT', ok: !!m.ok, error: m.error, tabId: m.tabId, requestId: m.requestId }); return; }
    const a = tabToAgent.get(m.tabId); if (!a) return;
    if (m.action === 'SESSION_STATE_CHANGED') { a.session = { state: m.state, reason: m.reason || '', phase: m.phase || '' }; pushToForge({ action: 'SESSION_STATE_CHANGED', tabId: a.id, tabUrl: a.url, provider: a.providerId, state: m.state, reason: m.reason || '', phase: m.phase || '' }); return; }
    if (m.action === 'RESPONSE_PROGRESS') { pushToForge({ action: 'RESPONSE_PROGRESS', tabId: a.id, requestId: m.requestId || null, text: m.text || '' }); return; }
    if (m.action === 'RESPONSE_SCRAPED') { const st = ['complete', 'partial', 'failed', 'length-limit'].includes(m.captureStatus) ? m.captureStatus : 'unknown'; pushToForge({ action: 'RECEIVE_RESPONSE', text: m.text || '', source: m.source || '', captureStatus: st, captureReason: m.captureReason || '', captureHow: m.captureHow || '', partialAnswer: m.partialAnswer || '', thinkingTail: m.thinkingTail || '', requestId: m.requestId || null, tabId: a.id, fromSelectedTab: a.id === selected }); return; }
    if (m.action === 'DOCK_PROGRESS') { if (!DOCK.has(a.providerId)) return; const prev = a.dock || {}; let project = ''; if (m.stage === 'ready') { const mm = /Project "([^"]+)"/.exec(m.detail || ''); project = (mm && mm[1]) || prev.requestedProject || ''; } setDock(a, { stage: m.stage || 'none', detail: m.detail || '', project }); return; }
    if (m.action === 'DOCK_HELLO') { const w = a.dockWant; const s = (a.dock || {}).stage; if (w && (s === 'loading' || s === 'selecting' || s === 'creating') && w.retries < 3) { w.retries++; sendToExt({ action: 'DOCK_SETUP', tabId: a.tabId, project: w.project }); } return; }
  }
  return { handleForge, handleExt };
};