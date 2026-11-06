// forge/themes/index.js  —  theme engine.
// A theme is a folder: forge/themes/<id>/theme.js (+ optional theme.css and assets).
// To add one: copy themes/_template, rename it, and add its id to THEME_IDS.
const KEY = 'prometheus-theme';
export const THEME_IDS = ['midnight', 'light', 'terminal', 'aurora', 'ember', 'nord', 'sakura'];

const themes = new Map();
const bus = new Map();
let active = null;
let generating = false;
let defaultPlaceholder = null;
let layerEl = null;

export function on(evt, cb) {
  if (!bus.has(evt)) bus.set(evt, new Set());
  bus.get(evt).add(cb);
  return () => bus.get(evt).delete(cb);
}
export function emit(evt, data) {
  for (const cb of Array.from(bus.get(evt) || [])) {
    try { cb(data); } catch (e) { console.warn('[theme] listener failed for', evt, e); }
  }
}

export function listThemes() { return THEME_IDS.map((id) => themes.get(id)).filter(Boolean); }
export function currentThemeId() {
  try { return localStorage.getItem(KEY) || 'midnight'; } catch (e) { return 'midnight'; }
}
export function themeString(key, fallback) {
  const s = active && active.theme.strings;
  return (s && s[key]) || fallback;
}
export function setGenerating(v) {
  v = !!v;
  if (v === generating) return;
  generating = v;
  document.documentElement.dataset.generating = v ? '1' : '0';
  emit('generating', v);
}

function layer() {
  if (!layerEl) {
    layerEl = document.createElement('div');
    layerEl.id = 'themeLayer';
    layerEl.setAttribute('aria-hidden', 'true');
    document.body.appendChild(layerEl);
  }
  return layerEl;
}

function decorate(row) {
  if (!active || typeof active.theme.decorate !== 'function' || row.dataset.decorated === active.theme.id) return;
  row.dataset.decorated = active.theme.id;
  const role = row.classList.contains('user') ? 'user' : row.classList.contains('event') ? 'event' : 'assistant';
  const bubble = row.querySelector('.chat-bubble');
  try {
    active.theme.decorate(row, { role, streaming: !!(bubble && bubble.classList.contains('streaming')) }, active.ctx);
  } catch (e) { console.warn('[theme] decorate failed:', e); }
}

function teardown() {
  if (!active) return;
  const root = document.documentElement;
  for (const c of active.cleanups) { try { c(); } catch (e) { } }
  for (const off of active.offs) off();
  for (const k of active.vars) root.style.removeProperty(k);
  if (active.link) active.link.remove();
  document.querySelectorAll('[data-theme-deco]').forEach((n) => n.remove());
  document.querySelectorAll('#chatMessagesPanel > .chat-row[data-decorated]').forEach((r) => r.removeAttribute('data-decorated'));
  if (layerEl) layerEl.textContent = '';
  active = null;
}

const PALETTE_KEYS = ['--bg-primary', '--bg-secondary', '--bg-card', '--bg-hover', '--border-color', '--border-light', '--border-accent',
  '--text-primary', '--text-secondary', '--text-muted', '--accent-blue', '--accent-blue-light', '--accent-green', '--accent-red',
  '--accent-yellow', '--accent-orange', '--font-ui', '--radius-md'];

// The Electron tab bar is a separate page. Print the palette; electron/main.js picks it up and forwards it.
function publishPalette(t) {
  setTimeout(() => {
    const cs = getComputedStyle(document.documentElement);
    const p = { css: t.tabbarCss || '' };      // a theme may add its own tab bar CSS: tabbarCss: '#tabs .tab{...}'
    for (const k of PALETTE_KEYS) p[k] = cs.getPropertyValue(k).trim();
    console.log('__PROMETHEUS_THEME__' + JSON.stringify(p));
  }, 250);
}

export function applyTheme(id) {
  const t = themes.get(id) || themes.get('midnight');
  if (!t) return;
  teardown();
  const root = document.documentElement;
  const base = new URL('./' + t.id + '/', import.meta.url).href;
  const st = { theme: t, vars: [], offs: [], cleanups: [], link: null, ctx: null };

  for (const [k, v] of Object.entries(t.vars || {})) { root.style.setProperty(k, v); st.vars.push(k); }
  root.dataset.theme = t.id;
  root.dataset.msg = (t.attrs && t.attrs.msg) || 'plain';       // plain | terminal (or your own: style it in theme.css)
  root.dataset.input = (t.attrs && t.attrs.input) || 'soft';     // soft | flat | glow
  root.style.colorScheme = t.scheme || 'dark';

  if (t.css) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = base + t.css;
    document.head.appendChild(link);
    st.link = link;
  }

  st.ctx = {
    id: t.id, base, root,
    get generating() { return generating; },
    asset: (p) => new URL(p, base).href,
    emit,
    layer: (el) => { layer().appendChild(el); return el; },
    on: (evt, cb) => { const off = on(evt, cb); st.offs.push(off); return off; }
  };
  active = st;

  const input = document.getElementById('chatInput');
  if (input) {
    if (defaultPlaceholder === null) defaultPlaceholder = input.placeholder;
    input.placeholder = (t.strings && t.strings.placeholder) || defaultPlaceholder;
  }

  if (typeof t.mount === 'function') {
    try { const c = t.mount(st.ctx); if (typeof c === 'function') st.cleanups.push(c); }
    catch (e) { console.warn('[theme] mount failed:', e); }
  }
  document.querySelectorAll('#chatMessagesPanel > .chat-row').forEach(decorate);
  try { localStorage.setItem(KEY, t.id); } catch (e) { }
  emit('theme', t.id);
  publishPalette(t);
}

// ---- load every theme folder, then apply the saved one ----
await Promise.all(THEME_IDS.map(async (id) => {
  try {
    const m = await import('./' + id + '/theme.js');
    if (m.default && m.default.id) themes.set(m.default.id, m.default);
  } catch (e) { console.warn('[themes] could not load "' + id + '":', e.message); }
}));

const chatPanel = document.getElementById('chatMessagesPanel');
if (chatPanel) {
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n.nodeType === 1 && n.classList.contains('chat-row')) decorate(n);
    }
  }).observe(chatPanel, { childList: true });
}
applyTheme(currentThemeId());