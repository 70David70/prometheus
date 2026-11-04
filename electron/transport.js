// electron/transport.js
// Replaces extension/background.js for Electron.
// 5.5(a) tab list + target choice, 5.5(b)(c) send prompt + receive reply,
// 5.5(e) project sync ("dock"), and the agent registry (this refactor).
//
// AGENT REGISTRY: everything this file knows about ONE chat tab (its page, the
// last state the page reported, its dock state) lives in ONE record in `agents`.
// There are no agents at start. main.js calls createAgent() when the user
// clicks "Connect agent", then attachView() once that agent's page exists.
// Agent ids (1, 2, ...) are the numeric tab ids Forge uses. For now there is at
// most one agent per site; several agents on one site come in a later step.
const { ipcMain } = require('electron');

const VIEW_REPLY_TIMEOUT_MS = 20000;

function registerTransport({ forgeContents, providers, connectProvider, closeAgent, onTargetChanged }) {
  // Sites whose page exposes a "dock" (project selection). Derived from
  // providers.js so there is one source of truth for capabilities.
  const DOCK_PROVIDERS = new Set(
    providers
      .filter((p) => p.capabilities && p.capabilities.projects)
      .map((p) => p.id)
  );
  // ---------- agent registry ----------
  const agents = new Map();         // agent id -> agent record
  const senderToAgent = new Map();  // webContents.id -> agent record
  const pendingReplies = new Map(); // replyId -> { resolve, timer }
  let nextAgentId = 1;
  let replySeq = 0;

  // One record per chat tab:
  //   id          numeric id Forge uses as "tabId"
  //   providerId  which site this agent talks to ('qwen', 'deepseek', ...)
  //   view        the page's webContents once the tab exists, else null
  //   session     last state the page reported (SESSION_STATE_CHANGED), else null
  //   dock        project-sync state (see getDockState), else null
  function addAgent(provider) {
    const agent = {
      id: nextAgentId++,
      providerId: provider.id,
      label: provider.label,
      url: provider.url,
      view: null,
      session: null,
      dock: null
    };
    agents.set(agent.id, agent);
    return agent;
  }
  function agentForProvider(providerId) {
    for (const a of agents.values()) {
      if (a.providerId === providerId) return a;
    }
    return null;
  }

  // The agent Forge sends prompts to. The first agent that connects becomes the
  // target; after that only Forge's "Target AI tab" dropdown changes it.
  let selectedAgentId = null;

  function notifyTargetChanged() {
    if (typeof onTargetChanged === 'function') {
      try {
        onTargetChanged();
      } catch (e) {
        console.warn('[transport] onTargetChanged failed:', e.message);
      }
    }
  }

  // ---------- dock (project sync) state, one per agent ----------
  // Public shape sent to Forge: { stage, detail, project, provider, tabId }.
  // `requestedProject` is internal: on `ready` it is used only if the report
  // detail did not include a parseable project name.
  function getDockState(agent) {
    return agent.dock || {
      stage: 'none', detail: '', project: '',
      provider: agent.providerId, tabId: null, requestedProject: ''
    };
  }

  function publicDock(dock) {
    const pub = Object.assign({}, dock);
    delete pub.requestedProject;
    return pub;
  }

  function setDockState(agent, patch) {
    // If the agent was closed while a dock was in flight, drop the update:
    // pushing DOCK_STATE for a nonexistent agent would leave Forge's UI stale.
    if (!agents.has(agent.id)) return null;
    agent.dock = Object.assign({}, getDockState(agent), patch);
    pushToForge(Object.assign({ action: 'DOCK_STATE' }, publicDock(agent.dock)));
    return agent.dock;
  }

  function pushToForge(payload) {
    if (!forgeContents.isDestroyed()) forgeContents.send('transport:to-forge', payload);
  }

  function describeTabs() {
    return Array.from(agents.values()).map((a) => {
      const opened = a.view != null;
      const st = a.session;
      return {
        tabId: a.id,
        url: a.url,
        title: a.label,
        provider: a.providerId,
        state: st ? st.state : 'unknown',
        reason: st ? st.reason : (opened ? '' : 'not opened yet'),
        phase: st ? st.phase : '',
        selected: a.id === selectedAgentId,
        displayLabel: a.label + (opened ? '' : ' (not opened yet)') +
          (st && st.state !== 'unknown' ? ' [' + st.state + ']' : '')
      };
    });
  }

  // Forge expects a single `dock` object in PING_RESULT. We expose the first
  // dock-capable agent that has been registered (dock.tabId != null); otherwise
  // the "not open" snapshot. windowId is omitted because Forge's dockState does
  // not contain that field and never read it.
  function currentDocks() {
    return Array.from(agents.values())
      .filter((a) => a.dock && a.dock.tabId != null)
      .map((a) => publicDock(a.dock));
  }

  // Ask the script inside an agent's page to do something, and wait for its answer.
  function askView(agent, msg, timeoutMs) {
    const wc = agent && agent.view;
    if (!wc || wc.isDestroyed()) {
      return Promise.resolve({ ok: false, error: 'That AI tab is not open yet. Click its tab once and let the page load.' });
    }
    const replyId = ++replySeq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingReplies.delete(replyId);
        resolve({ ok: false, error: 'The AI page did not answer in time. Reload that tab and retry.' });
      }, timeoutMs || VIEW_REPLY_TIMEOUT_MS);
      pendingReplies.set(replyId, { resolve, timer });
      wc.send('transport:to-view', { msg, replyId });
    });
  }

  // Called by main.js when the user connects an agent. Returns the agent id, or
  // null for an unknown site. Connecting a site that already has an agent
  // returns the existing agent instead of making a second one.
  function createAgent(providerId, opts) {
    const existing = (opts && opts.allowDuplicate) ? null : agentForProvider(providerId);
    if (existing) return existing.id;
    const provider = providers.find((p) => p.id === providerId);
    if (!provider) return null;
    const agent = addAgent(provider);
    if (selectedAgentId == null) selectedAgentId = agent.id;
    // The list of tabs changed, so tell Forge (it refreshes its dropdown).
    pushToForge({ action: 'TARGET_CHANGED', selectedTabId: selectedAgentId, tabs: describeTabs() });
    return agent.id;
  }

  // Called by main.js once the agent's page (webContents) exists.
  function attachView(agentId, webContents) {
    const agent = agents.get(agentId);
    if (!agent) return;
    const providerId = agent.providerId;
    agent.view = webContents;
    senderToAgent.set(webContents.id, agent);

    // For dock providers, publish the dock tab id immediately. This is what
    // activates Forge's `selectedTabId === dockState.tabId` guard so the next
    // send triggers DOCK_ENSURE_AND_SYNC instead of going to whatever project
    // the Qwen sidebar happens to have open.
    if (DOCK_PROVIDERS.has(providerId)) {
      setDockState(agent, {
        stage: 'none', detail: '', project: '',
        provider: providerId, tabId: agent.id, requestedProject: ''
      });
    }

    // A reload invalidates the session state, but not the dock tab id (it is
    // still the same dock). dock-manager will re-report once the page settles.
    webContents.on('did-start-loading', () => {
      agent.session = null;
      pushToForge({ action: 'SESSION_STATE_CHANGED', tabId: agent.id, state: 'unknown', reason: 'Tab reloaded', phase: '' });
    });
  }

  // ---------- messages from AI pages ----------
  ipcMain.on('transport:from-view', (event, msg) => {
    const agent = senderToAgent.get(event.sender.id);
    if (!agent || !msg || typeof msg.action !== 'string') return;
    const tabId = agent.id;

    if (msg.action === 'SESSION_STATE_CHANGED') {
      const rec = {
        tabId,
        tabUrl: event.sender.getURL(),
        provider: agent.providerId,
        state: msg.state,
        reason: msg.reason || '',
        phase: msg.phase || ''
      };
      const changed = !agent.session ||
        agent.session.state !== rec.state || agent.session.reason !== rec.reason;
      agent.session = rec;
      pushToForge(Object.assign({ action: 'SESSION_STATE_CHANGED' }, rec));
      if (changed) notifyTargetChanged();   // redraw the tab bar (alert flash)
      return;
    }

    // §22 Step 1: Pass streaming progress straight through to Forge
    if (msg.action === 'RESPONSE_PROGRESS') {
      pushToForge({
        action: 'RESPONSE_PROGRESS',
        tabId,
        requestId: msg.requestId || null,
        text: typeof msg.text === 'string' ? msg.text : ''
      });
      return;
    }

    if (msg.action === 'RESPONSE_SCRAPED') {
      const captureStatus = ['complete', 'partial', 'failed', 'length-limit'].includes(msg.captureStatus)
        ? msg.captureStatus : 'unknown';
      pushToForge({
        action: 'RECEIVE_RESPONSE',
        text: typeof msg.text === 'string' ? msg.text : '',
        source: msg.source || '',
        captureStatus,
        captureReason: msg.captureReason || '',
        captureHow: msg.captureHow || '',
        partialAnswer: typeof msg.partialAnswer === 'string' ? msg.partialAnswer : '',
        thinkingTail: typeof msg.thinkingTail === 'string' ? msg.thinkingTail : '',
        requestId: msg.requestId || null,
        tabId,
        fromSelectedTab: tabId === selectedAgentId
      });
      return;
    }

    // Dock-manager's progress channel (Qwen only). Only the `ready` message
    // names a project (`Project "X"`); intermediate stages use lowercase
    // `project "X"` and must not overwrite the currently-verified project.
    // Using the reported name (not the requested name) keeps the guard
    // correct even when dock-manager's internal queue reorders calls.
    if (msg.action === 'DOCK_PROGRESS') {
      if (!DOCK_PROVIDERS.has(agent.providerId)) return;
      const prev = getDockState(agent);
      let project = '';
      if (msg.stage === 'ready') {
        const m = /Project "([^"]+)"/.exec(msg.detail || '');
        project = (m && m[1]) || prev.requestedProject || '';
      }
      const applyDock = () => setDockState(agent, {
        stage: msg.stage || 'none',
        detail: msg.detail || '',
        project,
        provider: agent.providerId,
        tabId
      });
      // On "ready", find out first whether the chat is new, so Forge already
      // knows it by the time it sees the dock is ready.
      if (msg.stage === 'ready') probeSession(agent.id, project).then(applyDock, applyDock);
      else applyDock();
      return;
    }

    // dock-manager's "I'm here" ping. No state change needed: attachView
    // has already published dock.tabId for this agent.
    // A new document with a dock-manager has just loaded. If a dock was in
    // progress, the old document (and its setup run) is gone: ask the new one.
    if (msg.action === 'DOCK_HELLO') {
      const want = agent.dockWant;
      const stage = getDockState(agent).stage;
      const inProgress = stage === 'loading' || stage === 'selecting' || stage === 'creating';
      if (want && inProgress && want.retries < 3) {
        want.retries++;
        console.log('[transport] page replaced while docking; re-sending dock request (' + want.retries + '/3)');
        askView(agent, { action: 'DOCK_SETUP', project: want.project });
      }
      return;
    }
  });

  // Answers from AI pages to our questions.
  ipcMain.on('transport:view-reply', (event, payload) => {
    if (!senderToAgent.has(event.sender.id) || !payload) return;
    const entry = pendingReplies.get(payload.replyId);
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingReplies.delete(payload.replyId);
    entry.resolve(payload.res || { ok: false, error: 'Empty answer from the AI page.' });
  });

  // ---------- dock request logic (shared by Forge's IPC and main.js's auto-dock) ----------
  // Project sync. The two actions differ:
  //   soft  (isHard=false)  - automatic (startup, project-switched). Skipped
  //                           if already ready, unless force: true was set.
  //   hard  (isHard=true)   - manual button, ensureDockReady, and auto-dock on
  //                           connect. Always re-runs the sync.
  // Returns a { ok, error?, skipped?, deferred? } object; the caller wraps
  // it with action: 'DOCK_RESULT'. Real progress arrives via DOCK_STATE.
  function handleDockRequest(agentId, projectName, isHard, force) {
    force = force || isHard;

    const agent = agentId == null ? null : agents.get(Number(agentId));
    if (!agent) {
      if (!isHard && !force) return { ok: true, deferred: true };
      return { ok: false, error: 'No AI tab is selected. Connect an agent first, then try Dock & Sync again.' };
    }
    const providerId = agent.providerId;

    if (!DOCK_PROVIDERS.has(providerId)) {
      if (!isHard) return { ok: true, skipped: true };
      return { ok: false, error: agent.label + ' has no project sync.' };
    }

    const wc = agent.view;
    if (!wc || wc.isDestroyed()) {
      if (!isHard && !force) return { ok: true, deferred: true };
      return {
        ok: false,
        error: 'Open the ' + agent.label + ' tab once and let it load, then try Dock & Sync again.'
      };
    }

    const cur = getDockState(agent);
    if (!force && cur.stage === 'ready' && cur.project === projectName) {
      return { ok: true };
    }

    agent.dockWant = { project: projectName, retries: 0 };   // remembered so a page reload mid-dock can resume
    setDockState(agent, {
      stage: 'selecting',
      detail: 'Syncing project "' + projectName + '"',
      project: '',
      provider: providerId,
      tabId: agent.id,
      requestedProject: projectName
    });

    askView(agent, { action: 'DOCK_SETUP', project: projectName })
      .then((res) => {
        // Drop the completion if the agent was closed while the sync ran.
        if (!agents.has(agent.id)) return;
        if (!res || !res.ok) {
          setDockState(agent, {
            stage: 'failed',
            detail: (res && res.error) || 'Dock setup could not be delivered',
            requestedProject: projectName
          });
        }
      });

    return { ok: true };
  }

  // ---------- messages from Forge ----------
  // Forge sends a message; we return a list of replies for Forge to receive.
  ipcMain.handle('transport:request', async (event, d) => {
    if (event.sender !== forgeContents) return []; // only the Forge view may talk to us
    if (!d || typeof d.action !== 'string') return [];

    switch (d.action) {
      case 'PING': {
        const tabs = describeTabs();
        const providerList = providers.map((p) => ({
          id: p.id,
          label: p.label,
          note: p.note || '',
          capabilities: p.capabilities || {},
          connected: !!agentForProvider(p.id)
        }));

        return [{
          action: 'PING_RESULT',
          ok: true,
          aiTabs: tabs.length,
          tabs,
          selectedTabId: selectedAgentId,
          urls: tabs.map((t) => t.url),
          docks: currentDocks(),
          providers: providerList
        }];
      }

      case 'SELECT_TARGET': {
        const id = Number(d.tabId);
        if (!agents.has(id)) {
          return [{ action: 'SELECT_RESULT', ok: false, error: 'That tab is not an available AI chat tab.' }];
        }
        selectedAgentId = id;
        const tabs = describeTabs();
        notifyTargetChanged();
        return [
          { action: 'SELECT_RESULT', ok: true, selectedTabId: id, tabs },
          { action: 'TARGET_CHANGED', selectedTabId: id, tabs }
        ];
      }

      case 'SEND_PROMPT': {
        const fail = (error) => [{ action: 'SEND_RESULT', ok: false, error, requestId: d.requestId }];
        const agent = agents.get(selectedAgentId);
        if (!agent) return fail('No AI tab is selected.');
        if (!agent.view) {
          return fail('Click the ' + agent.label + ' tab once, log in, and wait for the chat page to load. Then try again.');
        }
        const st = agent.session;
        if (st && st.state !== 'ready' && st.state !== 'unknown') {
          return fail('Target tab is ' + st.state + (st.reason ? ': ' + st.reason : '') + '.');
        }
        const res = await askView(agent, { action: 'INJECT_PROMPT', prompt: d.prompt, requestId: d.requestId });
        return [{
          action: 'SEND_RESULT', ok: !!(res && res.ok), error: res && res.error,
          tabId: selectedAgentId, requestId: d.requestId
        }];
      }

      case 'CANCEL_CAPTURE': {
        const agent = agents.get(selectedAgentId);
        if (!agent) return [{ action: 'CANCEL_RESULT', ok: false, error: 'No AI tab is selected.' }];
        const res = await askView(agent, { action: 'CANCEL_CAPTURE' });
        return [{ action: 'CANCEL_RESULT', ok: !!(res && res.ok), error: res && res.error }];
      }

      // Length-limit recovery: ask the AI page to click its own "New chat" button.
      case 'NEW_CHAT': {
        const agent = agents.get(selectedAgentId);
        if (!agent) return [{ action: 'NEW_CHAT_RESULT', ok: false, error: 'No AI tab is selected.' }];
        const res = await askView(agent, { action: 'NEW_CHAT' });
        return [{
          action: 'NEW_CHAT_RESULT', ok: !!(res && res.ok), error: res && res.error,
          tabId: selectedAgentId
        }];
      }

      case 'DOCK_ENSURE':
      case 'DOCK_ENSURE_AND_SYNC': {
        let target = selectedAgentId;
        if (d.tabId != null) target = Number(d.tabId);
        else if (d.provider) { const a = agentForProvider(d.provider); target = a ? a.id : null; }
        const result = handleDockRequest(
          target,
          String(d.projectName || ''),
          d.action === 'DOCK_ENSURE_AND_SYNC',
          d.force === true
        );
        return [Object.assign({ action: 'DOCK_RESULT' }, result)];
      }

      case 'CLOSE_AGENT': {
        const id = Number(d.tabId != null ? d.tabId : selectedAgentId);
        if (typeof closeAgent === 'function' && agents.has(id)) closeAgent(id);
        return [];
      }

      case 'CONNECT_PROVIDER': {
        if (typeof connectProvider !== 'function') {
          return [{
            action: 'CONNECT_PROVIDER_RESULT',
            ok: false,
            error: 'Provider connection is not available.'
          }];
        }

        const providerId = String(d.providerId || '');
        if (!providers.some((p) => p.id === providerId)) {
          return [{
            action: 'CONNECT_PROVIDER_RESULT',
            ok: false,
            error: 'Unknown provider: ' + providerId
          }];
        }

        try {
          const result = await connectProvider(providerId);
          return [{
            action: 'CONNECT_PROVIDER_RESULT',
            ...(result || { ok: false, error: 'No result from provider connect.' })
          }];
        } catch (e) {
          return [{
            action: 'CONNECT_PROVIDER_RESULT',
            ok: false,
            error: e.message
          }];
        }
      }

      default:
        return [];
    }
  });

  // Called by main.js when the user clicks the × on an agent tab. Destroys
  // the agent record and notifies Forge. Login (the persist:<id> partition)
  // is untouched, so reconnecting the same site keeps the user signed in.
  function removeAgent(agentId) {
    const agent = agents.get(agentId);
    if (!agent) return false;

    agents.delete(agentId);
    if (agent.view) senderToAgent.delete(agent.view.id);

    // If the removed agent was the target, fall back to the first remaining
    // agent, or to "no target" if that was the last one.
    if (selectedAgentId === agentId) {
      const remaining = Array.from(agents.keys());
      selectedAgentId = remaining.length ? remaining[0] : null;
    }

    // If the removed agent was the last dock-capable one, tell Forge the dock
    // is gone so its "Dock: ready · project" label does not linger.
    if (agent.dock) {
      pushToForge({
        action: 'DOCK_STATE',
        stage: 'none', detail: '', project: '',
        provider: agent.providerId, tabId: agent.id, removed: true
      });
    }

    pushToForge({
      action: 'TARGET_CHANGED',
      selectedTabId: selectedAgentId,
      tabs: describeTabs()
    });

    notifyTargetChanged();

    return true;
  }

  // Called by main.js after a new dock-capable agent's page finishes loading.
  // Same effect as Forge pressing Dock & Sync, but triggered from the connect
  // path so the user does not have to click twice.
  function dockEnsure(agentId, projectName) {
    const agent = agents.get(agentId);
    if (!agent) return { ok: false, error: 'Unknown agent id: ' + agentId };
    return handleDockRequest(agent.id, projectName, true, true);
  }


    // Ask the page (its provider hook decides) whether the chat is brand new.
  async function probeSession(agentId, project) {
    const agent = agents.get(agentId);
    if (!agent || !agent.view) return;
    const res = await askView(agent, { action: 'SESSION_PROBE', project: project || '' }, 3000);
    if (!agents.has(agent.id)) return;
    agent.newSession = !!(res && res.ok && res.newSession);
    console.log('[transport] session probe', agent.providerId, JSON.stringify(res));
    pushToForge({
      action: 'SESSION_INFO', tabId: agent.id, newSession: agent.newSession,
      supported: !!(res && res.supported), detail: (res && (res.detail || res.error)) || ''
    });
  }

  // §22 Phase 5: allow main.js to select an agent without Forge initiating it.
  function selectAgent(agentId) {
    if (!agents.has(agentId)) return false;
    selectedAgentId = agentId;
    const tabs = describeTabs();
    pushToForge({
      action: 'TARGET_CHANGED',
      selectedTabId: selectedAgentId,
      tabs
    });
    notifyTargetChanged();
    return true;
  }

  return {
    createAgent,
    attachView,
    removeAgent,
    dockEnsure,
    probeSession,
    selectAgent,
    describeTabs,
    getSelectedAgentId: () => selectedAgentId
  };
}

module.exports = { registerTransport };