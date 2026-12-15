// forge/js/ui/model-picker.js — the "Model" button under the composer and its menu.
// Ready for real models: an adapter may list them in providers/<id>/metadata.js as
//   models: [{ id, label, note }]
// Without a list, the provider itself is the single choice. The pick is remembered and its model id is
// sent along with CONNECT_PROVIDER, so selecting the model on the site only needs the adapter side.
import { $ } from './dom.js';

const KEY = 'prometheus-model';
let providers = [], tabs = [], selectedTabId = null;
let hooks = { onPick() { }, onDisconnect() { } };
let choice = readChoice();
let inited = false;
let btn = null, menu = null;

function readChoice() {
  try { const c = JSON.parse(localStorage.getItem(KEY) || 'null'); return c && c.provider ? c : null; } catch (e) { return null; }
}

export function modelsOf(p) {
  const list = Array.isArray(p && p.models) ? p.models.filter((m) => m && m.id) : [];
  return list.length ? list : [{ id: 'default', label: (p && (p.label || p.id)) || 'Model', note: (p && p.note) || '' }];
}

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

// "Model" until something is picked; then the name of what was picked.
function label() {
  const p = choice && providers.find((x) => x.id === choice.provider);
  if (p) {
    const ms = modelsOf(p);
    const m = ms.find((x) => x.id === choice.model) || ms[0];
    return ms.length > 1 ? m.label : (p.label || p.id);
  }
  const live = tabs.find((t) => t.tabId === selectedTabId);
  if (live) { const lp = providers.find((x) => x.id === live.provider); return lp ? (lp.label || lp.id) : (live.provider || 'Model'); }
  return 'Model';
}

function renderButton() {
  if (!btn) return;
  btn.textContent = label();
  btn.title = 'Choose which AI model receives your prompts';
}

export function chooseModel(providerId, modelId) {
  choice = { provider: providerId, model: modelId || 'default' };
  try { localStorage.setItem(KEY, JSON.stringify(choice)); } catch (e) { }
  renderButton();
}

function setOpen(v) {
  if (!menu || !btn) return;
  menu.classList.toggle('open', v);
  btn.setAttribute('aria-expanded', v ? 'true' : 'false');
  if (v) {
    renderMenu();
    setTimeout(() => { const f = menu.querySelector('.mp-item[aria-checked="true"]') || menu.querySelector('.mp-item'); if (f) f.focus(); }, 0);
  }
}
export function openModelMenu() { setOpen(true); }

function dot(live) { return el('span', 'status-dot' + (live ? ' green' : '')); }

function renderMenu() {
  menu.textContent = '';
  menu.append(el('div', 'mp-head', 'Choose a model'));
  if (!providers.length) {
    menu.append(el('div', 'mp-empty', 'Waiting for the browser extension. Reload Forge if this stays empty.'));
    return;
  }
  const liveSel = tabs.find((t) => t.tabId === selectedTabId);
  for (const p of providers) {
    const ms = modelsOf(p);
    const multi = ms.length > 1;
    const live = tabs.some((t) => t.provider === p.id);
    if (multi) { const g = el('div', 'mp-group'); g.append(dot(live), el('span', '', p.label || p.id)); menu.append(g); }
    for (const m of ms) {
      const picked = choice
        ? (choice.provider === p.id && (choice.model === m.id || !multi))
        : (!!liveSel && liveSel.provider === p.id && (!multi || m === ms[0]));
      const b = el('button', 'mp-item' + (multi ? ' indent' : ''));
      b.type = 'button';
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', picked ? 'true' : 'false');
      const main = el('span', 'mp-main');
      main.append(el('span', 'mp-name', multi ? m.label : (p.label || p.id)));
      const note = live ? (multi ? (m.note || '') : 'Connected') : (m.note || 'Click to connect');
      if (note) main.append(el('span', 'mp-note' + (live && !multi ? ' live' : ''), note));
      b.append(main, el('span', 'mp-check', picked ? '✓' : ''));
      b.addEventListener('click', () => { setOpen(false); hooks.onPick(p.id, m.id); });
      menu.append(b);
    }
  }
  if (selectedTabId != null) {
    const foot = el('div', 'mp-foot');
    const off = el('button', 'mp-link', 'Close the current AI page');
    off.type = 'button';
    off.addEventListener('click', () => { setOpen(false); hooks.onDisconnect(); });
    foot.append(off);
    menu.append(foot);
  }
}

export function updateModelPicker(state) {
  providers = Array.isArray(state.providers) ? state.providers : [];
  tabs = Array.isArray(state.tabs) ? state.tabs : [];
  selectedTabId = state.selectedTabId;
  renderButton();
  if (menu && menu.classList.contains('open')) renderMenu();
}

export function initModelPicker(h) {
  if (inited) return;
  btn = $('providerPickerBtn');
  menu = $('providerMenu');
  if (!btn || !menu) return;
  inited = true;
  hooks = { ...hooks, ...h };
  btn.setAttribute('aria-haspopup', 'menu');
  btn.setAttribute('aria-expanded', 'false');
  btn.addEventListener('click', (e) => { e.stopPropagation(); setOpen(!menu.classList.contains('open')); });
  btn.addEventListener('keydown', (e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); } });
  menu.addEventListener('keydown', (e) => {
    const items = Array.from(menu.querySelectorAll('.mp-item, .mp-link'));
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); if (items.length) items[(i + 1) % items.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (items.length) items[(i - 1 + items.length) % items.length].focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); setOpen(false); btn.focus(); }
  });
  document.addEventListener('click', (e) => {
    if (menu.classList.contains('open') && !e.target.closest('.provider-picker')) setOpen(false);
  });
  renderButton();
}