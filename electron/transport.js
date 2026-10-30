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

// Providers whose page exposes a "dock" (project selection) via extension/adapters.js.
// Only Qwen has adapter.dock.project today, so only Qwen is listed here.
const DOCK_PROVIDERS = new Set(['qwen']);

function registerTransport({ forgeContents, providers }) {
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
        isDock: false,
        displayLabel: a.label + (opened ? '' : ' (not opened yet)') +
          (st && st.state !== 'unknown' ? ' [' + st.state + ']' : '')
      };
    });
  }

  // Forge expects a single `dock` object in PING_RESULT. We expose the first
  // dock-capable agent that has been registered (dock.tabId != null); otherwise
  // the "not open" snapshot. windowId is omitted because Forge's dockState does
  // not contain that field and never read it.
  function currentDockSnapshot() {
    for (const a of agents.values()) {
      if (!DOCK_PROVIDERS.has(a.providerId)) continue;
      if (a.dock && a.dock.tabId != null) return publicDock(a.dock);
    }
    return { stage: 'none', detail: '', provider: null, project: '', tabId: null };
  }

  // Ask the script inside an agent's page to do something, and wait for its answer.
  function askView(agent, msg) {
    const wc = agent && agent.view;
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

  // Called by main.js when the user connects an agent. Returns the agent id, or
  // null for an unknown site. Connecting a site that already has an agent
  // returns the existing agent instead of making a second one.
  function createAgent(providerId) {
    const existing = agentForProvider(providerId);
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
      agent.session = rec;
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
      setDockState(agent, {
        stage: msg.stage || 'none',
        detail: msg.detail || '',
        project,
        provider: agent.providerId,
        tabId
      });
      return;
    }

    // dock-manager's "I'm here" ping. No state change needed: attachView
    // has already published dock.tabId for this agent.
    if (msg.action === 'DOCK_HELLO') return;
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

  // ---------- messages from Forge ----------
  // Forge sends a message; we return a list of replies for Forge to receive.
  ipcMain.handle('transport:request', async (event, d) => {
    if (event.sender !== forgeContents) return []; // only the Forge view may talk to us
    if (!d || typeof d.action !== 'string') return [];

    switch (d.action) {
      case 'PING': {
        const tabs = describeTabs();
        return [{
          action: 'PING_RESULT', ok: true, aiTabs: tabs.length, tabs,
          selectedTabId: selectedAgentId, urls: tabs.map((t) => t.url), dock: currentDockSnapshot()
        }];
      }

      case 'SELECT_TARGET': {
        const id = Number(d.tabId);
        if (!agents.has(id)) {
          return [{ action: 'SELECT_RESULT', ok: false, error: 'That tab is not an available AI chat tab.' }];
        }
        selectedAgentId = id;
        const tabs = describeTabs();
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

      // Project sync. The two actions differ:
      //   DOCK_ENSURE          - soft. Automatic (init, project-switched).
      //                          Skipped if already ready on the same project,
      //                          unless the caller explicitly set force: true.
      //   DOCK_ENSURE_AND_SYNC - hard. Manual button and ensureDockReady();
      //                          always re-runs the sync.
      // Both return immediately; real progress arrives via DOCK_STATE.
      case 'DOCK_ENSURE':
      case 'DOCK_ENSURE_AND_SYNC': {
        const isHard = d.action === 'DOCK_ENSURE_AND_SYNC';
        const force = isHard || d.force === true;
        const providerId = d.provider || null;
        const projectName = String(d.projectName || '');

        if (!providerId) {
          return [{ action: 'DOCK_RESULT', ok: false, error: 'No provider specified for dock sync.' }];
        }

        const agent = agentForProvider(providerId);

        if (!DOCK_PROVIDERS.has(providerId)) {
          // Soft ensure on a provider with no dock: silent no-op, because
          // requestDock(false) fires automatically and must not spam a toast.
          if (!isHard) return [{ action: 'DOCK_RESULT', ok: true, skipped: true }];
          const label = agent ? agent.label : providerId;
          return [{ action: 'DOCK_RESULT', ok: false, error: label + ' has no project sync.' }];
        }

        if (!agent) {
          // Nobody has connected this site yet. Automatic (soft) requests, like
          // the one Forge sends at start-up, stay silent; a manual request
          // explains what to do.
          if (!isHard && !d.force) return [{ action: 'DOCK_RESULT', ok: true, deferred: true }];
          const known = providers.find((p) => p.id === providerId);
          return [{
            action: 'DOCK_RESULT', ok: false,
            error: known
              ? 'Connect a ' + known.label + ' agent first, then try Dock & Sync again.'
              : 'Unknown provider: ' + providerId
          }];
        }

        const wc = agent.view;
        if (!wc || wc.isDestroyed()) {
          // Soft ensure before the view exists (e.g. on startup, before the
          // user has clicked the Qwen tab) is deferred silently. The guard
          // will fire a hard sync on the next send once the view exists.
          if (!isHard && !d.force) return [{ action: 'DOCK_RESULT', ok: true, deferred: true }];
          return [{
            action: 'DOCK_RESULT', ok: false,
            error: 'Open the ' + agent.label + ' tab once and let it load, then try Dock & Sync again.'
          }];
        }

        const cur = getDockState(agent);
        if (!force && cur.stage === 'ready' && cur.project === projectName) {
          return [{ action: 'DOCK_RESULT', ok: true }];
        }

        // Mark in-progress immediately so Forge's ensureDockReady() wait-loop
        // keeps polling rather than firing a second hard sync (and so the
        // dock indicator shows "syncing" rather than the previous project).
        setDockState(agent, {
          stage: 'selecting',
          detail: 'Syncing project "' + projectName + '"',
          project: '',
          provider: providerId,
          tabId: agent.id,
          requestedProject: projectName
        });

        // Fire-and-forget. dock-manager's runSetup() serialises concurrent
        // calls and its setupOnce() short-circuits to 'ready' if the project
        // is already selected, so overlapping requests are safe. Its
        // synchronous reply here means "call received", not "sync finished";
        // a non-ok reply means the message could not be delivered at all.
        askView(agent, { action: 'DOCK_SETUP', project: projectName })
          .then((res) => {
            if (!res || !res.ok) {
              setDockState(agent, {
                stage: 'failed',
                detail: (res && res.error) || 'Dock setup could not be delivered',
                requestedProject: projectName
              });
            }
          });

        return [{ action: 'DOCK_RESULT', ok: true }];
      }

      default:
        return [];
    }
  });

  return { createAgent, attachView };
}

module.exports = { registerTransport };