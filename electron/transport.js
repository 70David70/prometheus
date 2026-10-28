// electron/transport.js
// Replaces extension/background.js for Electron.
// Step 5.5(a): tab list + target choice.  5.5(b)(c): send prompt + receive reply.
const { ipcMain } = require('electron');

const VIEW_REPLY_TIMEOUT_MS = 20000;

// Providers whose page exposes a "dock" (project selection) via extension/adapters.js.
// Only Qwen has adapter.dock.project today, so only Qwen is listed here.
const DOCK_PROVIDERS = new Set(['qwen']);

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

  // Per-provider dock state. Only DOCK_PROVIDERS entries are ever populated.
  // Public shape sent to Forge: { stage, detail, project, provider, tabId }.
  // `requestedProject` is internal: on `ready` it is used only if the report
  // detail did not include a parseable project name.
  const dockStates = new Map();

  function getDockState(providerId) {
    return dockStates.get(providerId) || {
      stage: 'none', detail: '', project: '',
      provider: providerId, tabId: null, requestedProject: ''
    };
  }

  function setDockState(providerId, patch) {
    const next = Object.assign({}, getDockState(providerId), patch);
    dockStates.set(providerId, next);
    const pub = Object.assign({}, next);
    delete pub.requestedProject;
    pushToForge(Object.assign({ action: 'DOCK_STATE' }, pub));
    return next;
  }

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

    // Forge expects a single `dock` object in PING_RESULT. We expose the Qwen
  // dock if it has ever been registered (dock.tabId != null); otherwise the
  // "not open" snapshot. windowId is omitted because Forge's dockState does
  // not contain that field and never read it.
  function currentDockSnapshot() {
    for (const pid of DOCK_PROVIDERS) {
      const st = dockStates.get(pid);
      if (st && st.tabId != null) {
        const pub = Object.assign({}, st);
        delete pub.requestedProject;
        return pub;
      }
    }
    return { stage: 'none', detail: '', provider: null, project: '', tabId: null };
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

    // For dock providers, publish the dock tab id immediately. This is what
    // activates Forge's `selectedTabId === dockState.tabId` guard so the next
    // send triggers DOCK_ENSURE_AND_SYNC instead of going to whatever project
    // the Qwen sidebar happens to have open.
    if (DOCK_PROVIDERS.has(providerId)) {
      setDockState(providerId, {
        stage: 'none', detail: '', project: '',
        provider: providerId, tabId: id, requestedProject: ''
      });
    }

    // A reload invalidates the session state, but not the dock tab id (it is
    // still the same dock). dock-manager will re-report once the page settles.
        // DIAGNOSTIC (temporary): shows how this site changes its URL.
    webContents.on('did-start-loading', () => console.log('[nav-test]', new Date().toLocaleTimeString(), 'did-start-loading'));
    webContents.on('did-navigate', (_e, url) => console.log('[nav-test]', new Date().toLocaleTimeString(), 'FULL page load:', url));
    webContents.on('did-navigate-in-page', (_e, url) => console.log('[nav-test]', new Date().toLocaleTimeString(), 'in-page change (no reload):', url));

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
      return;
    }

    // Dock-manager's progress channel (Qwen only). Only the `ready` message
    // names a project (`Project "X"`); intermediate stages use lowercase
    // `project "X"` and must not overwrite the currently-verified project.
    // Using the reported name (not the requested name) keeps the guard
    // correct even when dock-manager's internal queue reorders calls.
    if (msg.action === 'DOCK_PROGRESS') {
      if (!DOCK_PROVIDERS.has(provider.id)) return;
      const prev = getDockState(provider.id);
      let project = '';
      if (msg.stage === 'ready') {
        const m = /Project "([^"]+)"/.exec(msg.detail || '');
        project = (m && m[1]) || prev.requestedProject || '';
      }
      setDockState(provider.id, {
        stage: msg.stage || 'none',
        detail: msg.detail || '',
        project,
        provider: provider.id,
        tabId
      });
      return;
    }

    // dock-manager's "I'm here" ping. No state change needed — registerView
    // has already published dock.tabId for this provider.
    if (msg.action === 'DOCK_HELLO') return;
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
        selectedTabId, urls: tabs.map((t) => t.url), dock: currentDockSnapshot()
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
        console.log('[nav-test]', new Date().toLocaleTimeString(), 'SEND_PROMPT answer:', JSON.stringify(res));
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

            // Step 5.5(e): project sync. The two actions differ:
      //   DOCK_ENSURE         - soft. Automatic (init, project-switched).
      //                         Skipped if already ready on the same project,
      //                         unless the caller explicitly set force: true.
      //   DOCK_ENSURE_AND_SYNC - hard. Manual button and ensureDockReady();
      //                         always re-runs the sync.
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

        if (!DOCK_PROVIDERS.has(providerId)) {
          // Soft ensure on a provider with no dock: silent no-op, because
          // requestDock(false) fires automatically and must not spam a toast.
          if (!isHard) return [{ action: 'DOCK_RESULT', ok: true, skipped: true }];
          const unknownProv = providers.find((p) => p.id === providerId);
          const label = unknownProv ? unknownProv.label : providerId;
          return [{ action: 'DOCK_RESULT', ok: false, error: label + ' has no project sync.' }];
        }

        const prov = providers.find((p) => p.id === providerId);
        if (!prov) {
          return [{ action: 'DOCK_RESULT', ok: false, error: 'Unknown provider: ' + providerId }];
        }

        const wc = viewContents.get(providerId);
        if (!wc || wc.isDestroyed()) {
          // Soft ensure before the view exists (e.g. on startup, before the
          // user has clicked the Qwen tab) is deferred silently. The guard
          // will fire a hard sync on the next send once the view exists.
          if (!isHard && !d.force) return [{ action: 'DOCK_RESULT', ok: true, deferred: true }];
          return [{
            action: 'DOCK_RESULT', ok: false,
            error: 'Open the ' + prov.label + ' tab once and let it load, then try Dock & Sync again.'
          }];
        }

        const cur = getDockState(providerId);
        if (!force && cur.stage === 'ready' && cur.project === projectName) {
          return [{ action: 'DOCK_RESULT', ok: true }];
        }

        // Mark in-progress immediately so Forge's ensureDockReady() wait-loop
        // keeps polling rather than firing a second hard sync (and so the
        // dock indicator shows "syncing" rather than the previous project).
        setDockState(providerId, {
          stage: 'selecting',
          detail: 'Syncing project "' + projectName + '"',
          project: '',
          provider: providerId,
          tabId: tabIdOf(prov),
          requestedProject: projectName
        });

        // Fire-and-forget. dock-manager's runSetup() serialises concurrent
        // calls and its setupOnce() short-circuits to 'ready' if the project
        // is already selected, so overlapping requests are safe. Its
        // synchronous reply here means "call received", not "sync finished";
        // a non-ok reply means the message could not be delivered at all.
        askView(providerId, { action: 'DOCK_SETUP', project: projectName })
          .then((res) => {
            if (!res || !res.ok) {
              setDockState(providerId, {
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

  return { registerView };
}

module.exports = { registerTransport };