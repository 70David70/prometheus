// forge/js/ui/model-picker.js — the "Model" button under the composer and its menu.
// A provider may list models in providers/<id>/metadata.js as models: [{ id, label, note, more? }].
// Without a list the provider itself is the single choice. The button shows "Model" while no AI page is open;
// while one is open it shows what the page itself says it is using (pageModel), or the pick.
import { $ } from './dom.js';

const KEY = 'prometheus-model';
let providers = [], tabs = [], selectedTabId = null, pageModel = '';
let hooks = { onPick() { }, onDisconnect() { } };
let choice = readChoice();
let inited = false;
let btn = null, menu = null;
let menuProvider = null;   // null = provider list; a provider id = that provider's models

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
const norm = (s) => String(s || '').trim().toLowerCase();
const liveTab = () => tabs.find((t) => t.tabId === selectedTabId) || null;

// The model name Forge should make the AI page use ('' = leave the page alone).
export function wantedModel() {
  if (!choice || choice.model === 'default') return '';
  const live = liveTab();
  const p = providers.find((x) => x.id === choice.provider);
  if (!p || !live || live.provider !== p.id) return '';
  const ms = modelsOf(p);
  const m = ms.length > 1 ? ms.find((x) => x.id === choice.model) : null;
  return m ? m.label : '';
}

function label() {
  const live = liveTab();
  if (!live) return 'Model';                     // no AI page open: nothing to show
  if (pageModel) return pageModel;               // what the page itself is using
  const w = wantedModel();
  if (w) return w;
  const p = providers.find((x) => x.id === live.provider);
  return p ? (p.label || p.id) : (live.provider || 'Model');
}

function renderButton() {
  if (!btn) return;
  btn.textContent = label();
  btn.title = liveTab() ? 'Choose which AI model receives your prompts' : 'Connect an AI model';
}

export function chooseModel(providerId, modelId) {
  choice = { provider: providerId, model: modelId || 'default' };
  try { localStorage.setItem(KEY, JSON.stringify(choice)); } catch (e) { }
  renderButton();
}

function focusFirst() {
  setTimeout(() => { const f = menu.querySelector('.mp-item[aria-checked="true"]') || menu.querySelector('.mp-item'); if (f) f.focus(); }, 0);
}

function setOpen(v) {
  if (!menu || !btn) return;
  menuProvider = null;   // every open starts at the provider list
  menu.classList.toggle('open', v);
  btn.setAttribute('aria-expanded', v ? 'true' : 'false');
  if (v) { renderMenu(); focusFirst(); }
}
export function openModelMenu() { setOpen(true); }

function dot(live) { return el('span', 'status-dot' + (live ? ' green' : '')); }

function renderMenu() {
  menu.textContent = '';
  if (!providers.length) {
    menuProvider = null;
    menu.append(el('div', 'mp-head', 'Choose a model'));
    menu.append(el('div', 'mp-empty', 'Waiting for the browser extension. Reload Forge if this stays empty.'));
    return;
  }
  const live = liveTab();
  const drilled = menuProvider != null ? providers.find((p) => p.id === menuProvider) : null;
  if (menuProvider != null && !drilled) menuProvider = null;   // provider vanished while open

  if (!drilled) {
    // Level 1: providers only. A provider with a model list opens its own page.
    menu.append(el('div', 'mp-head', 'Choose a model'));
    for (const p of providers) {
      const ms = modelsOf(p);
      const multi = ms.length > 1;
      const connected = tabs.some((t) => t.provider === p.id);
      const isLive = !!live && live.provider === p.id;
      const b = el('button', 'mp-item');
      b.type = 'button';
      b.setAttribute('role', multi ? 'menuitem' : 'menuitemradio');
      if (multi) b.setAttribute('aria-haspopup', 'menu');
      else b.setAttribute('aria-checked', isLive ? 'true' : 'false');
      const main = el('span', 'mp-main');
      const name = el('span', 'mp-name');
      name.append(dot(connected), document.createTextNode(' ' + (p.label || p.id)));
      main.append(name);
      const note = connected ? 'Connected' : (multi ? ms.length + ' models' : (p.note || 'Click to connect'));
      main.append(el('span', 'mp-note' + (connected ? ' live' : ''), note));
      b.append(main, el('span', 'mp-check', multi ? '›' : (isLive ? '✓' : '')));
      b.addEventListener('click', () => {
        if (multi) { menuProvider = p.id; renderMenu(); focusFirst(); }
        else { setOpen(false); hooks.onPick(p.id, 'default'); }
      });
      menu.append(b);
    }
  } else {
    // Level 2: the chosen provider's models.
    const p = drilled;
    const head = el('div', 'mp-head');
    const back = el('button', 'mp-link', '‹ All models');
    back.type = 'button';
    back.addEventListener('click', () => { menuProvider = null; renderMenu(); focusFirst(); });
    head.append(back);
    menu.append(head);
    const g = el('div', 'mp-group');
    g.append(dot(tabs.some((t) => t.provider === p.id)), el('span', '', p.label || p.id));
    menu.append(g);
    const current = norm(pageModel);
    const isLive = !!live && live.provider === p.id;
    let moreShown = false;
    for (const m of modelsOf(p)) {
      if (m.more && !moreShown) { menu.append(el('div', 'mp-sub', 'More models')); moreShown = true; }
      const picked = isLive && !!current && norm(m.label) === current;
      const b = el('button', 'mp-item');
      b.type = 'button';
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', picked ? 'true' : 'false');
      const main = el('span', 'mp-main');
      main.append(el('span', 'mp-name', m.label));
      if (m.note) main.append(el('span', 'mp-note', m.note));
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
  pageModel = typeof state.pageModel === 'string' ? state.pageModel : '';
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
    else if (e.key === 'Escape') {
      e.preventDefault();
      if (menuProvider != null) { menuProvider = null; renderMenu(); focusFirst(); }
      else { setOpen(false); btn.focus(); }
    }
  });
  document.addEventListener('click', (e) => {
    // composedPath() is the click's original route, captured before any re-render
    // detached the clicked row. e.target.closest() would miss the picker after a drill-in.
    if (menu.classList.contains('open') && !e.composedPath().includes(menu.parentElement)) setOpen(false);
  });
  renderButton();
}