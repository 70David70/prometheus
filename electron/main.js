// electron/main.js
// Starts the existing bridge, then opens ONE window that holds:
//   - a tab bar on top (the Forge tab, one tab per connected agent, and the
//     "site picker + Connect agent" controls),
//   - the Forge view,
//   - one view per connected agent (an AI chat site).
const { app, BrowserWindow, WebContentsView, ipcMain, shell, dialog, Menu } = require('electron');
const PROVIDERS = require('./providers');
const { registerTransport } = require('./transport');
const { buildAiPreload } = require('./build-ai-preload');
const path = require('path');

// Anti-throttling switches must be set before app is ready.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const PORT = process.env.QWEN_BRIDGE_PORT || 4321;
const FORGE_URL = `http://127.0.0.1:${PORT}/`;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

function openExternalSafe(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(url);
  } catch (e) { /* bad URL: ignore */ }
}

async function waitForBridge(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/health`);
      if (r.ok) return true;
    } catch (e) { /* not up yet */ }
    await new Promise(r => setTimeout(r, 250));
  }
  return false;
}

async function createWindow() {
  // Remove the native menu bar (File, Edit, View, etc.) — all controls are in the UI.
  Menu.setApplicationMenu(null);

  // If something already answers on the bridge port (for example the old systemd
  // service), starting a second bridge would crash. Say so clearly instead.
  try {
    const existing = await fetch(`http://127.0.0.1:${PORT}/health`);
    if (existing.ok) {
      dialog.showErrorBox(
        'Prometheus',
        'Another bridge is already running on port ' + PORT + '.\n\nStop it, then start Prometheus again:\n\nsystemctl --user disable --now qwen-bridge'
      );
      app.quit();
      return;
    }
  } catch (e) { /* nothing is listening on the port: good */ }

  // bridge.js starts itself on require (async IIFE) and calls process.exit(1) on failure.
  require(path.join(__dirname, '..', 'bridge-server', 'bridge.js'));

  if (!(await waitForBridge())) {
    console.error('[Electron] Bridge did not become healthy in time.');
    app.quit();
    return;
  }

  const TABBAR_HEIGHT = 40;
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    webPreferences: { backgroundThrottling: false }
  });

  // Every view (Forge, tab bar, AI sites) is created with these safe settings.
  function makeView(extra) {
    return new WebContentsView({
      webPreferences: Object.assign({
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false
      }, extra || {})
    });
  }

  // --- Tab bar (top strip) ---
  const tabbar = makeView({ preload: path.join(__dirname, 'tabbar-preload.js') });
  win.contentView.addChildView(tabbar);
  tabbar.webContents.loadFile(path.join(__dirname, 'tabbar.html'));

  // --- Forge tab ---
  // bodyViews: 'forge' or an agent id -> the view shown under the tab bar.
  // agentInfo: agent id -> what the tab bar needs to draw it.
  const bodyViews = new Map();
  const agentInfo = new Map();
  const forge = makeView({ preload: path.join(__dirname, 'preload.js') });
  bodyViews.set('forge', forge);
  win.contentView.addChildView(forge);

  // The native menu was removed, so its DevTools accelerator is gone.
  // Restore DevTools manually while the Forge view has focus.
  forge.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;

    const key = String(input.key || '').toLowerCase();

    // Ctrl+Shift+I or Cmd+Shift+I
    if ((input.control || input.meta) && input.shift && key === 'i') {
      if (forge.webContents.isDevToolsOpened()) {
        forge.webContents.closeDevTools();
      } else {
        forge.webContents.openDevTools({ mode: 'detach' });
      }
      event.preventDefault();
      return;
    }

    // F12
    if (key === 'f12') {
      if (forge.webContents.isDevToolsOpened()) {
        forge.webContents.closeDevTools();
      } else {
        forge.webContents.openDevTools({ mode: 'detach' });
      }
      event.preventDefault();
      return;
    }
  });

  // Keep the Forge view on Forge only; send other links to the system browser.
  forge.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  forge.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(FORGE_URL)) { e.preventDefault(); shell.openExternal(url); }
  });

  if (app.isPackaged) process.env.PROMETHEUS_GEN_DIR = app.getPath('userData');
  const AI_PRELOAD = buildAiPreload();
  const transport = registerTransport({
    forgeContents: forge.webContents,
    providers: PROVIDERS,
    connectProvider: switchToProvider,
    closeAgent: (id) => closeAgent(id),
    onTargetChanged: () => sendTabState()
  });
  forge.webContents.loadURL(FORGE_URL);

  // --- Showing tabs ---
  let activeId = 'forge';

  function layout() {
    const { width, height } = win.getContentBounds();
    tabbar.setBounds({ x: 0, y: 0, width, height: TABBAR_HEIGHT });
    const body = { x: 0, y: TABBAR_HEIGHT, width, height: Math.max(0, height - TABBAR_HEIGHT) };
    for (const [id, view] of bodyViews) {
      view.setBounds(body);
      view.setVisible(id === activeId);
    }
  }

  // Alert = the selected agent needs a human. "needs_input" flashes at once;
  // "unavailable" must last ATTENTION_DELAY_MS so page loads do not flicker.
  const ATTENTION_DELAY_MS = 4000;
  let attentionKey = '';
  let attentionOn = false;
  let attentionTimer = null;

  function computeAlert(state, reason) {
    const bad = state === 'needs_input' || state === 'unavailable';
    if (!bad) {
      clearTimeout(attentionTimer);
      attentionKey = '';
      attentionOn = false;
      return false;
    }
    const key = state + '|' + reason;
    if (key !== attentionKey) {
      attentionKey = key;
      attentionOn = false;
      clearTimeout(attentionTimer);
      if (state === 'needs_input') {
        attentionOn = true;
      } else {
        attentionTimer = setTimeout(() => { attentionOn = true; sendTabState(); }, ATTENTION_DELAY_MS);
      }
    }
    return attentionOn;
  }

  function sendTabState() {
    if (!tabbar || tabbar.webContents.isDestroyed()) return;

    const transportTabs = (transport && typeof transport.describeTabs === 'function')
      ? transport.describeTabs()
      : [];

    const selectedAgent = (transport && typeof transport.getSelectedAgentId === 'function')
      ? transport.getSelectedAgentId()
      : null;

    const selectedTransport = transportTabs.find((x) => x.tabId === selectedAgent);
    const sessionState = selectedTransport ? selectedTransport.state : 'unknown';
    const alert = computeAlert(sessionState, selectedTransport ? selectedTransport.reason : '');

    // §22 Phase 5.1:
    // One permanent Main tab only. The provider page lives "under" Main.
    // It is opened by left-clicking Main and closed/returned by right-clicking Main.
    const tabs = [{
      id: 'forge',
      label: 'Main',
      state: sessionState,
      alert,
      reason: selectedTransport ? selectedTransport.reason : '',
      provider: selectedTransport ? selectedTransport.provider : ''
    }];

    const connected = new Set(Array.from(agentInfo.values()).map((info) => info.providerId));
    const providers = PROVIDERS.map((p) => ({
      id: p.id,
      label: p.label,
      note: p.note || '',
      connected: connected.has(p.id)
    }));

    tabbar.webContents.send('tabs:state', {
      tabs,
      active: 'forge',
      selectedAgent: null,
      showingProvider: activeId !== 'forge',
      providers
    });
  }

  function showTab(id) {
    if (!bodyViews.has(id)) return;
    activeId = id;
    layout();
    sendTabState();
  }

  // DEV DIAGNOSTIC (kept on purpose): measures timer gaps inside AI views.
  // Only runs when started with PROMETHEUS_THROTTLE_TEST=1. Used in step 5.4 and for the 5.9 long run.
  function attachThrottleTest(id, view) {
    const injected = `if (!window.__gapTest) { window.__gapTest = true; window.__gaps = []; window.__last = performance.now();
      setInterval(() => { const n = performance.now(), gap = n - window.__last;
        if (gap > 300) window.__gaps.push({ gapMs: Math.round(gap), vis: document.visibilityState });
        window.__last = n; }, 100); }`;
    view.webContents.on('did-finish-load', () => {
      view.webContents.executeJavaScript(injected).catch(() => {});
    });
    setInterval(async () => {
      if (view.webContents.isDestroyed()) return;
      const result = await Promise.race([
        view.webContents
          .executeJavaScript('JSON.stringify(window.__gaps ? window.__gaps.splice(0) : "no logger")')
          .catch(e => 'error ' + e.message),
        new Promise(r => setTimeout(() => r('NO REPLY IN 3s'), 3000))
      ]);
      console.log(`[throttle-test] ${new Date().toLocaleTimeString()} view=${id} active=${activeId} gaps=${result}`);
    }, 5000);
  }

  // Read Forge's current workspace name. Returns '' if it cannot be read.
  // Only used by the auto-dock on connect (see connectAgent below); the
  // normal Dock & Sync path still goes through Forge's own button.
  async function getForgeProject() {
    try {
      return await forge.webContents.executeJavaScript(
        '(document.getElementById("projectSelect") || {}).value || ""'
      );
    } catch (e) {
      console.warn('[Electron] Could not read Forge project:', e.message);
      return '';
    }
  }

  // §22 Phase 4.1: switch the active provider.
  // Enforces one active AI provider at a time: if another provider is open,
  // close it before opening the selected one.
  function switchToProvider(providerId) {
    const provider = PROVIDERS.find((p) => p.id === providerId);
    if (!provider) {
      return { ok: false, error: 'Unknown provider: ' + providerId };
    }

    // If this provider is already connected, show/select it.
    for (const [agentId, info] of agentInfo) {
      if (info.providerId === provider.id) {
        selectAgentInForge(agentId); // stay in Forge chat; right-click tab to inspect
        return { ok: true, agentId, reused: true };
      }
    }

    // Close existing agent views so only one provider is connected at a time.
    const existingAgentIds = Array.from(agentInfo.keys());
    for (const agentId of existingAgentIds) {
      closeAgent(agentId);
    }

    const agentId = connectAgent(provider.id);
    if (agentId == null) {
      return { ok: false, error: 'Could not connect ' + provider.label };
    }

    return { ok: true, agentId, created: true };
  }

  // §22 Phase 5: select an agent while keeping the Forge view visible.
  function selectAgentInForge(agentId) {
    if (!agentInfo.has(agentId)) return;

    if (activeId !== 'forge') {
      showTab('forge');
    } else {
      sendTabState();
    }

    if (transport && typeof transport.selectAgent === 'function') {
      transport.selectAgent(agentId);
    }
  }

  // --- Connecting an agent ---
  // Opens the chosen site as a new tab. For now there is one agent per site:
  // asking for a site that is already connected just shows its tab.
  function connectAgent(providerId) {
    const provider = PROVIDERS.find((p) => p.id === providerId);
    if (!provider) return;

    for (const [agentId, info] of agentInfo) {
      if (info.providerId === provider.id) { showTab(agentId); return; }
    }

    const agentId = transport.createAgent(provider.id);
    if (agentId == null) return;

    // Each site keeps its own saved login in its own partition.
    const view = makeView({ partition: 'persist:' + provider.id, preload: AI_PRELOAD });
    transport.attachView(agentId, view.webContents);
    view.webContents.setWindowOpenHandler(({ url }) => {
      console.log('[Electron] AI view tried to open a window:', url);
      shell.openExternal(url);
      return { action: 'deny' };
    });

    agentInfo.set(agentId, { providerId: provider.id, label: provider.label });
    bodyViews.set(agentId, view);
    win.contentView.addChildView(view);
    if (process.env.PROMETHEUS_THROTTLE_TEST) attachThrottleTest(provider.id, view);

    // Step 4: auto-dock. When the site supports projects, once the page has
    // finished loading we ask Forge for the current workspace name and dock
    // to it. The listener is registered BEFORE loadURL so a fast load cannot
    // miss it. If the agent is closed before the page loads, this is a no-op.
    if (provider.capabilities && provider.capabilities.projects) {
      view.webContents.once('did-finish-load', async () => {
        if (!bodyViews.has(agentId)) return;
        const projectName = await getForgeProject();
        if (!projectName) {
          console.log('[Electron] Auto-dock skipped for', provider.id,
            '- no project selected in Forge');
          return;
        }
        console.log('[Electron] Auto-docking', provider.id, 'agent to project:', projectName);
        const result = transport.dockEnsure(agentId, projectName);
        if (!result.ok) {
          console.warn('[Electron] Auto-dock failed:', result.error);
        }
      });
    }

    // Sites without a project dock: check right after the page loads whether the chat is new.
    if (!(provider.capabilities && provider.capabilities.projects)) {
      view.webContents.once('did-finish-load', () => {
        if (bodyViews.has(agentId)) transport.probeSession(agentId, '');
      });
    }

    view.webContents.loadURL(provider.url);
    selectAgentInForge(agentId); // §22 Phase 5: stay in Forge chat; right-click tab to inspect provider page
    return agentId;
  }

  // Step 4: close an agent. Destroys its view, agent record, and tab.
  // The persist:<site> login is preserved; reconnecting logs straight back in.
  function closeAgent(agentId) {
    if (!agentInfo.has(agentId)) return;
    const view = bodyViews.get(agentId);
    bodyViews.delete(agentId);
    agentInfo.delete(agentId);
    transport.removeAgent(agentId);
    if (view) {
      try { win.contentView.removeChildView(view); } catch (e) { /* already removed */ }
      try { view.webContents.close(); } catch (e) { /* already destroyed */ }
    }
    if (activeId === agentId) showTab('forge');
    else sendTabState();
  }

  // Only the tab bar may switch tabs or connect agents.
  ipcMain.on('tabs:select', (event, payload) => {
    if (event.sender !== tabbar.webContents) return;

    // Compatibility: older tab bar sent a plain id.
    const id = (payload && typeof payload === 'object') ? payload.id : payload;
    const mouseButton = (payload && typeof payload === 'object') ? (payload.button || 0) : 0;

    // Safe fallback in case an old/hidden agent tab id ever arrives.
    if (id !== 'forge') {
      const agentId = Number(id);
      if (!agentInfo.has(agentId)) return;

      if (mouseButton === 2) {
        showTab('forge');
      } else {
        showTab(agentId);
      }
      return;
    }

    // §22 Phase 5.1:
    // Right-click Main: always return to Forge/chat.
    if (mouseButton === 2) {
      showTab('forge');
      return;
    }

    // Left-click Main:
    // - if Forge/chat is visible, open the selected provider page
    // - if provider page is already visible, do nothing
    const selectedAgent = (transport && typeof transport.getSelectedAgentId === 'function')
      ? transport.getSelectedAgentId()
      : null;

    if (activeId !== 'forge') {
      showTab('forge');
    } else if (selectedAgent != null && agentInfo.has(selectedAgent)) {
      showTab(selectedAgent);
    }
  });
  ipcMain.on('agents:connect', (event, providerId) => {
    if (event.sender !== tabbar.webContents) return;
    connectAgent(String(providerId));
  });
  ipcMain.on('agents:close', (event, agentId) => {
    if (event.sender !== tabbar.webContents) return;
    closeAgent(Number(agentId));
  });

  tabbar.webContents.once('did-finish-load', sendTabState);
  win.on('resize', layout);
  layout();
}

if (gotLock) app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());