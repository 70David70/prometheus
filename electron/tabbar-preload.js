// electron/tabbar-preload.js
// Draws the tab strip:  [Forge] [connected agents...]      [site picker] [+ Connect agent]
// The main process sends the full state every time something changes; this file
// only draws it and reports clicks back.
const { ipcRenderer } = require('electron');

let pickedProvider = ''; // remembered between redraws

// §22 Phase 5: tab styles (white underline, red/white alert flash)
function ensureTabbarStyles() {
  if (document.getElementById('prometheus-tabbar-css')) return;

  const css = `
    #tabs .tab {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      height: 100%;
      padding: 0 14px;
      background: transparent;
      border: none;
      border-bottom: 2px solid transparent;
      border-radius: 0;
      color: #a3acbf;
    }
    #tabs .tab:hover { background: #171b24; color: #e8ebf2; }
    #tabs .tab.selected { color: #e8ebf2; border-bottom-color: #6b93ff; }

    .tab-dot { width: 8px; height: 8px; border-radius: 50%; background: #7c869b; flex-shrink: 0; }
    .tab-dot.ready { background: #3fcf8e; }
    .tab-dot.busy { background: #f5c451; }
    .tab-dot.needs_input { background: #f59e42; }
    .tab-dot.unavailable { background: #f0616d; }

    #tabs .tab.alert { animation: prometheus-alert-flash 1s steps(1, end) infinite; }
    @keyframes prometheus-alert-flash {
      0%, 100% { border-bottom-color: #f0616d; }
      50% { border-bottom-color: #e8ebf2; }
    }

    #view-switch { margin-left: auto; }

    /* theme colors (set by the 'tabs:theme' message below; the old colors are the fallbacks) */
    #tabs .tab { color: var(--tb-muted, #a3acbf); }
    #tabs .tab:hover { background: var(--tb-card, #171b24); color: var(--tb-text, #e8ebf2); }
    #tabs .tab.selected { color: var(--tb-text, #e8ebf2); border-bottom-color: var(--tb-accent, #6b93ff); }
    .tab-dot { background: var(--tb-muted2, #7c869b); }
    .tab-dot.ready { background: var(--tb-green, #3fcf8e); }
    .tab-dot.busy { background: var(--tb-yellow, #f5c451); }
    .tab-dot.needs_input { background: var(--tb-orange, #f59e42); }
    .tab-dot.unavailable { background: var(--tb-red, #f0616d); }
    @keyframes prometheus-alert-flash {
      0%, 100% { border-bottom-color: var(--tb-red, #f0616d); }
      50% { border-bottom-color: var(--tb-text, #e8ebf2); }
    }
  `;

  const style = document.createElement('style');
  style.id = 'prometheus-tabbar-css';
  style.textContent = css;
  (document.head || document.documentElement).appendChild(style);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', ensureTabbarStyles);
} else {
  ensureTabbarStyles();
}

ipcRenderer.on('tabs:theme', (_event, p) => {
  const root = document.documentElement;
  if (!root || !p) return;
  const map = {
    '--tb-bg': '--bg-secondary', '--tb-border': '--border-color', '--tb-line': '--border-light', '--tb-card': '--bg-card',
    '--tb-hover': '--bg-hover', '--tb-text': '--text-primary', '--tb-muted': '--text-secondary', '--tb-muted2': '--text-muted',
    '--tb-accent': '--accent-blue-light', '--tb-accent-solid': '--accent-blue', '--tb-green': '--accent-green',
    '--tb-yellow': '--accent-yellow', '--tb-orange': '--accent-orange', '--tb-red': '--accent-red',
    '--tb-font': '--font-ui', '--tb-radius': '--radius-md'
  };
  for (const [name, key] of Object.entries(map)) if (p[key]) root.style.setProperty(name, p[key]);
  let st = document.getElementById('theme-tabbar-css');
  if (!st) { st = document.createElement('style'); st.id = 'theme-tabbar-css'; document.head.appendChild(st); }
  st.textContent = String(p.css || '');
});

ipcRenderer.on('tabs:state', (_event, state) => {
  const bar = document.getElementById('bar');
  bar.textContent = '';

    // Left: one button per tab (Forge first, then each connected agent).
  const tabs = document.createElement('div');
  tabs.id = 'tabs';
  for (const tab of state.tabs) {
    const button = document.createElement('button');
    button.className = 'tab';

    // §22 Phase 5.1:
    // Main is the only permanent tab and always carries the underline.
    if (tab.id === 'forge') {
      button.classList.add('active');
      button.classList.add('selected');
    } else if (tab.id === state.selectedAgent) {
      button.classList.add('selected');
    }

    if (tab.alert) button.classList.add('alert');

    const dot = document.createElement('span');
    dot.className = 'tab-dot ' + (tab.state || 'unknown');
    button.appendChild(dot);
    button.title = tab.provider
      ? 'Main agent on ' + tab.provider + ' (' + (tab.state || 'unknown') + '). Click to switch between Prometheus and its AI page.'
      : 'No AI agent connected yet. Use the provider button in the chat box.';
    if (tab.alert) {
      button.title = 'Needs your attention: ' + (tab.reason || tab.state) + '. Click to open the AI page.';
    }

    const label = document.createElement('span');
    label.className = 'tab-label';
    label.textContent = tab.label;
    button.appendChild(label);

    // Only agent tabs (not Forge) get a close button. stopPropagation is
    // essential: otherwise clicking × would also fire the tab-select handler.
    if (tab.id !== 'forge') {
      const close = document.createElement('span');
      close.className = 'tab-close';
      close.textContent = '\u00d7';
      close.title = 'Close this agent';
      close.addEventListener('click', (e) => {
        e.stopPropagation();
        ipcRenderer.send('agents:close', tab.id);
      });
      button.appendChild(close);
    }

    button.addEventListener('click', () => {
      ipcRenderer.send('tabs:select', { id: tab.id, button: 0 });
    });

    button.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      ipcRenderer.send('tabs:select', { id: tab.id, button: 2 });
    });
    tabs.appendChild(button);
  }
  bar.appendChild(tabs);

  // Right: pick a site, then connect an agent on it.
  const providers = state.providers || [];
  if (!providers.some((p) => p.id === pickedProvider) && providers.length) {
    pickedProvider = providers[0].id;
  }

  const connect = document.createElement('div');
  connect.id = 'connect';

  const select = document.createElement('select');
  select.title = 'Which AI site to connect';
  for (const p of providers) {
    const option = document.createElement('option');
    option.value = p.id;
    option.textContent = p.label + (p.note ? ' (' + p.note + ')' : '') + (p.connected ? ' \u2713' : '');
    select.appendChild(option);
  }
  select.value = pickedProvider;

  const button = document.createElement('button');
  button.className = 'connect';
  button.textContent = '+ Connect agent';

  function refreshButton() {
    const current = providers.find((p) => p.id === pickedProvider);
    const already = !!(current && current.connected);
    button.disabled = !current || already;
    button.title = already
      ? 'Already connected. Several agents on one site come in a later step.'
      : 'Open this site as an agent tab';
  }
  select.addEventListener('change', () => { pickedProvider = select.value; refreshButton(); });
  button.addEventListener('click', () => {
    if (pickedProvider) ipcRenderer.send('agents:connect', pickedProvider);
  });
  refreshButton();

  // §22 Phase 4.1: provider connection has moved to the Forge chat input bar.
  connect.style.display = 'none';
  bar.appendChild(connect);
});