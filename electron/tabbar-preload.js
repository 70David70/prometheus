// electron/tabbar-preload.js
const { ipcRenderer } = require('electron');

ipcRenderer.on('tabs:state', (_event, state) => {
  const root = document.getElementById('tabs');
  root.textContent = '';
  for (const tab of state.tabs) {
    const button = document.createElement('button');
    button.textContent = tab.label;
    if (tab.id === state.active) button.className = 'active';
    button.addEventListener('click', () => ipcRenderer.send('tabs:select', tab.id));
    root.appendChild(button);
  }
});