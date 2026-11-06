// forge/js/themes.js
// A theme = colors (CSS variables) + message style + input box style + optional extra CSS.
// Add one with registerTheme({ id, label, scheme, vars, messageStyle, inputStyle, css }).
const KEY = 'prometheus-theme';
const themes = new Map();
let appliedVars = [];
let extraStyle = null;

export function registerTheme(t) { if (t && t.id) themes.set(t.id, t); }
export function listThemes() { return Array.from(themes.values()); }
export function currentThemeId() {
  try { return localStorage.getItem(KEY) || 'midnight'; } catch (e) { return 'midnight'; }
}

export function applyTheme(id) {
  const t = themes.get(id) || themes.get('midnight');
  if (!t) return;
  const root = document.documentElement;
  for (const k of appliedVars) root.style.removeProperty(k);
  appliedVars = [];
  for (const [k, v] of Object.entries(t.vars || {})) { root.style.setProperty(k, v); appliedVars.push(k); }
  root.dataset.theme = t.id;
  root.dataset.msg = t.messageStyle || 'plain';      // plain | terminal (add your own, style it in CSS)
  root.dataset.input = t.inputStyle || 'soft';       // soft | flat | glow
  root.style.colorScheme = t.scheme || 'dark';
  if (!extraStyle) { extraStyle = document.createElement('style'); extraStyle.id = 'themeExtraCss'; document.head.appendChild(extraStyle); }
  extraStyle.textContent = t.css || '';
  try { localStorage.setItem(KEY, t.id); } catch (e) { }
}

registerTheme({
  id: 'midnight', label: 'Midnight (default)', scheme: 'dark',
  vars: {}, // the defaults in style.css / codex.css
  messageStyle: 'plain', inputStyle: 'soft',
  css: `:root{--bg-primary:#121315;--bg-secondary:#17181b;--bg-card:#1c1d21;--bg-input:#141517;--bg-hover:#26272c;
  --border-color:#2a2b30;--border-light:#34353b;--border-accent:#464851;--text-primary:#ececf1;--text-secondary:#a1a3ad;
  --text-muted:#75777f;--text-label:#c9cad2;--accent-blue:#5b8cff;--accent-blue-light:#8aa9ff;--accent-green:#4cd38f;
  --accent-red:#ef6a76;--accent-yellow:#f2c75c;--accent-orange:#f4a24a;--bg-code:#0d0e10}`
});

registerTheme({
  id: 'light', label: 'Daylight', scheme: 'light',
  vars: {
    '--bg-primary': '#ffffff', '--bg-secondary': '#f6f6f7', '--bg-card': '#ffffff', '--bg-input': '#ffffff',
    '--bg-hover': '#ececee', '--border-color': '#e3e3e6', '--border-light': '#d5d5da', '--border-accent': '#b9b9c1',
    '--text-primary': '#1a1a1c', '--text-secondary': '#55565d', '--text-muted': '#85868e', '--text-label': '#2c2c30',
    '--accent-blue': '#2f5bea', '--accent-blue-light': '#4f78f5', '--accent-green': '#1f9d62', '--accent-red': '#d6404c',
    '--accent-yellow': '#b78a12', '--accent-orange': '#d9731c', '--bg-code': '#f3f3f5',
    '--msg-user-bg': '#efeff2', '--input-shadow': '0 6px 24px rgba(20,20,40,.08)'
  },
  messageStyle: 'plain', inputStyle: 'soft'
});

registerTheme({
  id: 'terminal', label: 'Terminal', scheme: 'dark',
  vars: {
    '--font-ui': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    '--bg-primary': '#050805', '--bg-secondary': '#080d08', '--bg-card': '#0b110b', '--bg-input': '#060a06',
    '--bg-hover': '#12200f', '--border-color': '#14301a', '--border-light': '#1c4a26', '--border-accent': '#2b7a3d',
    '--text-primary': '#c8f7d4', '--text-secondary': '#7fcf95', '--text-muted': '#4d8a5e', '--text-label': '#a5ecb8',
    '--accent-blue': '#1fbf6a', '--accent-blue-light': '#39ff88', '--accent-green': '#39ff88', '--accent-red': '#ff5c5c',
    '--accent-yellow': '#e6e65c', '--bg-code': '#030603',
    '--msg-user-bg': 'transparent', '--msg-user-radius': '0px', '--input-radius': '4px', '--radius-md': '4px', '--radius-lg': '4px'
  },
  messageStyle: 'terminal', inputStyle: 'flat'
});

registerTheme({
  id: 'aurora', label: 'Aurora', scheme: 'dark',
  vars: {
    '--bg-primary': '#0e0b1a', '--bg-secondary': '#130f24', '--bg-card': '#191330', '--bg-input': '#120e22',
    '--bg-hover': '#261d47', '--border-color': '#2b2250', '--border-light': '#3a2d6b', '--border-accent': '#5640a0',
    '--text-primary': '#efeaff', '--text-secondary': '#b5a9e0', '--text-muted': '#8174b8', '--text-label': '#d6ccf7',
    '--accent-blue': '#8b5cf6', '--accent-blue-light': '#b18cff', '--accent-green': '#5ee3b0', '--accent-red': '#ff6b8b',
    '--accent-yellow': '#ffd166', '--bg-code': '#0a0814',
    '--msg-user-bg': 'linear-gradient(135deg,#7c4dff,#4f7cff)', '--msg-user-color': '#ffffff', '--msg-user-radius': '20px',
    '--msg-ai-bg': '#191330', '--msg-ai-border': '#3a2d6b', '--msg-ai-radius': '16px', '--msg-ai-pad': '12px 16px',
    '--input-radius': '24px'
  },
  messageStyle: 'plain', inputStyle: 'glow'
});

registerTheme({
  id: 'ember', label: 'Ember', scheme: 'dark',
  vars: {
    '--bg-primary': '#161210', '--bg-secondary': '#1c1714', '--bg-card': '#231d19', '--bg-input': '#1a1512',
    '--bg-hover': '#32271f', '--border-color': '#302620', '--border-light': '#3d3028', '--border-accent': '#5a4637',
    '--text-primary': '#f3e9e0', '--text-secondary': '#bba998', '--text-muted': '#8d7b6b', '--text-label': '#e0d0c2',
    '--accent-blue': '#e8833a', '--accent-blue-light': '#ffa45c', '--accent-green': '#8fd694', '--accent-red': '#f0616d',
    '--accent-yellow': '#f5c451', '--bg-code': '#110d0b',
    '--msg-user-bg': '#3a2b20', '--msg-user-radius': '16px'
  },
  messageStyle: 'plain', inputStyle: 'glow'
});

registerTheme({
  id: 'nord', label: 'Nord', scheme: 'dark',
  vars: {
    '--bg-primary': '#2e3440', '--bg-secondary': '#2b303b', '--bg-card': '#3b4252', '--bg-input': '#2e3440',
    '--bg-hover': '#434c5e', '--border-color': '#3b4252', '--border-light': '#4c566a', '--border-accent': '#616e88',
    '--text-primary': '#eceff4', '--text-secondary': '#d8dee9', '--text-muted': '#9aa5b8', '--text-label': '#e5e9f0',
    '--accent-blue': '#5e81ac', '--accent-blue-light': '#88c0d0', '--accent-green': '#a3be8c', '--accent-red': '#bf616a',
    '--accent-yellow': '#ebcb8b', '--bg-code': '#272c36',
    '--msg-user-bg': '#434c5e', '--msg-user-radius': '14px'
  },
  messageStyle: 'plain', inputStyle: 'soft'
});

applyTheme(currentThemeId());   // runs on import, before the first paint of Forge's content