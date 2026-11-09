// electron/tabbar-preload.js
// Draws the tab strip:  [Forge] [connected agents...]      [site picker] [+ Connect agent]
// The main process sends the full state every time something changes; this file
// only draws it and reports clicks back.
const { ipcRenderer } = require('electron');

let pickedProvider = ''; // remembered between redraws

ipcRenderer.on('tabs:state', (_event, state) => {
  const bar = document.getElementById('bar');
  bar.textContent = '';

    // Left: one button per tab (Forge first, then each connected agent).
  const tabs = document.createElement('div');
  tabs.id = 'tabs';
  for (const tab of state.tabs) {
    const button = document.createElement('button');
    if (tab.id === state.active) button.className = 'active';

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

    button.addEventListener('click', () => ipcRenderer.send('tabs:select', tab.id));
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

  connect.appendChild(select);
  connect.appendChild(button);
  bar.appendChild(connect);
});