// forge/js/core/chats.js — which chats each project has, and which one is open.
// Transcripts live in IndexedDB (core/store.js); this file only knows ids, titles and times.
// The chat with id "main" owns the transcript key that existed before chats did, so nothing is migrated.

const KEY = 'prometheus-chats-v1';
export const LEGACY_CHAT_ID = 'main';
let index = null;

const newId = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const byRecent = (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0);

function load() {
  if (index) return index;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { saved = null; }
  index = (saved && saved.v === 1 && saved.projects && typeof saved.projects === 'object') ? saved : { v: 1, projects: {} };
  return index;
}

function persist(notify = true) {
  try { localStorage.setItem(KEY, JSON.stringify(load())); } catch (e) { }
  if (notify) { try { window.dispatchEvent(new Event('chats-changed')); } catch (e) { } }
}

export function reloadChatIndex() { index = null; load(); }

function entry(project) {
  const idx = load();
  let p = idx.projects[project];
  if (!p || !Array.isArray(p.chats) || !p.chats.length) {
    const now = Date.now();
    p = idx.projects[project] = { current: LEGACY_CHAT_ID, chats: [{ id: LEGACY_CHAT_ID, title: '', createdAt: now, updatedAt: now }] };
    persist(false);
  }
  if (!p.chats.some((c) => c.id === p.current)) p.current = p.chats[0].id;
  return p;
}

// The first thing the user typed, shortened. Machine-made user rows are skipped.
function titleFrom(history) {
  for (const m of history) {
    if (!m || m.role !== 'user' || m.hidden) continue;
    const t = String(m.text || '').replace(/\s+/g, ' ').trim();
    if (!t || t === 'Generated prompt' || /^(Action report|Saving project memory)/.test(t)) continue;
    return t.length > 48 ? t.slice(0, 47).trimEnd() + '…' : t;
  }
  return '';
}

export const getActiveChatId = (project) => entry(project).current;
export const listChats = (project) => entry(project).chats.slice().sort(byRecent);
export const chatIdsOf = (project) => entry(project).chats.map((c) => c.id);

// An empty chat is reused instead of piling up empty ones.
export function createChat(project) {
  const p = entry(project);
  const cur = p.chats.find((c) => c.id === p.current);
  if (cur && cur.n === 0) return cur.id;
  const now = Date.now();
  const id = newId();
  p.chats.push({ id, title: '', createdAt: now, updatedAt: now, n: 0 });
  p.current = id;
  persist();
  return id;
}

export function setCurrentChat(project, id) {
  const p = entry(project);
  if (!p.chats.some((c) => c.id === id)) return;
  p.current = id;
  persist();
}

export function renameChat(project, id, title) {
  const c = entry(project).chats.find((x) => x.id === id);
  if (!c) return;
  c.title = String(title || '').trim().slice(0, 80);
  c.custom = !!c.title;
  persist();
}

// Returns the id of the chat that is open afterwards (a fresh one if the last chat was removed).
export function removeChat(project, id) {
  const p = entry(project);
  p.chats = p.chats.filter((c) => c.id !== id);
  if (!p.chats.length) {
    const now = Date.now();
    const fresh = newId();
    p.chats.push({ id: fresh, title: '', createdAt: now, updatedAt: now, n: 0 });
    p.current = fresh;
  } else if (!p.chats.some((c) => c.id === p.current)) {
    p.current = p.chats.slice().sort(byRecent)[0].id;
  }
  persist();
  return p.current;
}

// Called on every transcript save: keeps the message count, the title and the "last active" time true.
export function touchChatFromHistory(project, id, history) {
  const c = entry(project).chats.find((x) => x.id === id);
  if (!c) return;
  const h = Array.isArray(history) ? history : [];
  const n = h.filter((m) => m && !m.hidden && (m.role === 'user' || m.role === 'assistant')).length;
  const title = c.custom ? c.title : (n ? (c.title || titleFrom(h)) : '');
  let at = c.updatedAt;
  for (let i = h.length - 1; i >= 0; i--) { if (h[i] && h[i].timestamp) { at = h[i].timestamp; break; } }
  if (c.n === n && c.title === title && c.updatedAt === at) return;
  c.n = n; c.title = title; c.updatedAt = at;
  persist();
}

export function renameProjectChats(oldName, newName) {
  const idx = load();
  if (!idx.projects[oldName]) return;
  idx.projects[newName] = idx.projects[oldName];
  delete idx.projects[oldName];
  persist();
}

export function dropProjectChats(project) {
  const idx = load();
  if (idx.projects[project]) { delete idx.projects[project]; persist(); }
}

export function clearAllChats() {
  index = { v: 1, projects: {} };
  try { localStorage.removeItem(KEY); } catch (e) { }
}


// ---- the AI page's own address for this chat (so a later click can reopen that exact conversation) ----
export function setChatAiUrl(project, id, url) {
  const c = entry(project).chats.find((x) => x.id === id);
  if (!c) return;
  let clean = '';
  try { const u = new URL(String(url)); if (u.protocol === 'https:') { u.hash = ''; clean = u.href; } } catch (e) { }
  if (!clean || clean.length > 500 || c.aiUrl === clean) return;   // untrusted: https only, bounded
  c.aiUrl = clean;
  persist(false);
}

export function getChatAiUrl(project, id) {
  const c = entry(project).chats.find((x) => x.id === id);
  return (c && c.aiUrl) || '';
}

// Same page = same origin and path; the query string, hash and a trailing slash do not matter.
export function sameAiPage(a, b) {
  try {
    const x = new URL(String(a)), y = new URL(String(b));
    return x.origin === y.origin && x.pathname.replace(/\/+$/, '') === y.pathname.replace(/\/+$/, '');
  } catch (e) { return false; }
}


// The chat's title as the AI site shows it. A title the user typed in Forge (custom) is never overwritten.
export function setChatAiTitle(project, id, title) {
  const c = entry(project).chats.find((x) => x.id === id);
  if (!c || c.custom) return;
  const t = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 80);   // untrusted text from the page
  if (!t || c.title === t) return;
  c.title = t;
  c.aiTitled = true;
  persist();
}