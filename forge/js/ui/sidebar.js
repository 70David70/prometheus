// forge/js/ui/sidebar.js — the left sidebar: a Projects page, and a Project page (its chats and files).
// Owns project and chat creation, renaming and deletion. main.js only reacts to the events it fires:
//   project-switched (state.js) and chat-switched (here).
import { $, toast, askUser } from './dom.js';
import { workspaceStore, loadChatHistoryFromIDB, saveLargeFieldsToIDB, renameProjectInIDB, deleteChatHistoryFromIDB } from '../core/store.js';
import { getGlobalData, saveGlobal, switchProject, deleteProject, defaultProjectState, getCurrentState } from '../core/state.js';
import { selectProjectDirectory, getProjectDirHandle, renameDirHandle, restoreDirectoryHandle } from '../core/filesystem.js';
import { autoSetProjectPath } from '../agent/bridge.js';
import { listChats, getActiveChatId, createChat, setCurrentChat, renameChat, removeChat, touchChatFromHistory } from '../core/chats.js';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const base = (p) => String(p || '').split(/[\\/]+/).filter(Boolean).pop() || '';
const GROUPS = ['Today', 'Yesterday', 'Previous 7 days', 'Older'];

function bucket(ts) {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const day = 86400000, t = d.getTime();
  if (ts >= t) return 0;
  if (ts >= t - day) return 1;
  if (ts >= t - 7 * day) return 2;
  return 3;
}
function ago(ts) {
  const s = Math.max(0, (Date.now() - (ts || 0)) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return Math.floor(s / 86400) + 'd';
}

let opts = { canSwitch: () => true, isBusy: () => false };
let page = 'project';            // 'projects' | 'project'
let qProj = '', qChat = '';
let lastSig = '';
let raf = 0;

const currentProject = () => getGlobalData().currentProject;
const folderOf = (name) => String((getGlobalData().projects[name] || {}).projectPath || '').trim();
const countChats = (name) => listChats(name).filter((c) => c.n !== 0).length;

function guard() {
  if (opts.canSwitch()) return true;
  toast('Wait for the AI to finish, or press Stop first.');
  return false;
}

// ---------- small context menu ----------
let menuEl = null;
function closeMenu() {
  if (menuEl) { menuEl.remove(); menuEl = null; }
  document.removeEventListener('click', onDocClick, true);
  document.removeEventListener('keydown', onMenuKey, true);
}
function onDocClick(e) { if (menuEl && menuEl.contains(e.target)) return; closeMenu(); }
function onMenuKey(e) { if (e.key === 'Escape') closeMenu(); }
function showMenu(anchor, items) {
  closeMenu();
  const menu = el('div', 'context-menu');
  for (const it of items) {
    const b = el('button', 'context-menu-item' + (it.danger ? ' danger' : ''), it.label);
    b.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); it.run(); });
    menu.appendChild(b);
  }
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8)) + 'px';
  menuEl = menu;
  setTimeout(() => {
    document.addEventListener('click', onDocClick, true);
    document.addEventListener('keydown', onMenuKey, true);
  }, 0);
}

// ---------- rendering ----------
export function refreshSidebar() {
  if (raf) return;
  raf = requestAnimationFrame(() => { raf = 0; render(); });
}

function render() {
  const pagesEl = $('sbPages');
  if (!pagesEl) return;
  const data = getGlobalData();
  const cur = data.currentProject;
  const names = Object.keys(data.projects || {}).sort((a, b) => a.localeCompare(b));
  const chats = listChats(cur);
  const activeId = getActiveChatId(cur);
  const busy = !!opts.isBusy();
  const sig = JSON.stringify([page, cur, activeId, busy, qProj, qChat,
    names.map((n) => [n, base(folderOf(n)), countChats(n)]),
    chats.map((c) => [c.id, c.title, ago(c.updatedAt), c.n])]);
  if (sig === lastSig) return;
  lastSig = sig;

  pagesEl.classList.toggle('show-project', page === 'project');
  $('sbProjects').inert = page === 'project';
  $('sbProject').inert = page !== 'project';
  renderProjects(names, cur);
  renderProject(cur, chats, activeId, busy);
}

function menuButton(title, onClick) {
  const b = el('button', 'sb-item-menu', '⋯');
  b.title = title;
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick(b); });
  return b;
}

function row(active, onOpen) {
  const r = el('div', 'sb-item' + (active ? ' active' : ''));
  r.tabIndex = 0;
  r.setAttribute('role', 'button');
  r.addEventListener('click', onOpen);
  r.addEventListener('keydown', (e) => { if (e.target === r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onOpen(); } });
  return r;
}

function renderProjects(names, cur) {
  const host = $('projectListPanel');
  const wrap = $('sbProjectFilterWrap');
  host.textContent = '';
  wrap.hidden = names.length <= 6;
  if (wrap.hidden) qProj = '';
  const q = qProj.trim().toLowerCase();
  const shown = names.filter((n) => !q || n.toLowerCase().includes(q));
  if (!shown.length) { host.append(el('div', 'sb-empty', q ? 'No project matches.' : 'No projects yet.')); return; }
  for (const n of shown) {
    const r = row(n === cur, () => openProject(n));
    const main = el('div', 'sb-item-main');
    const chatsN = countChats(n);
    main.append(el('span', 'sb-item-title', n),
      el('span', 'sb-item-sub', (base(folderOf(n)) || 'No folder') + ' · ' + chatsN + (chatsN === 1 ? ' chat' : ' chats')));
    r.append(main, menuButton('Project options', (b) => showMenu(b, projectMenuItems(n))));
    host.append(r);
  }
}

function renderProject(cur, chats, activeId, busy) {
  $('sbProjectName').textContent = cur;
  const folder = folderOf(cur);
  const chip = $('btnSelectFolder');
  chip.classList.toggle('empty', !folder);
  chip.title = folder ? folder + ' — click to change the folder' : 'Choose the project folder. Prometheus links it and sets where commands run.';
  $('sbFolderName').textContent = folder ? base(folder) : 'Choose a folder…';

  const host = $('sbChatList');
  const wrap = $('sbChatFilterWrap');
  host.textContent = '';
  wrap.hidden = chats.length <= 7;
  if (wrap.hidden) qChat = '';
  const q = qChat.trim().toLowerCase();
  const shown = chats
    .filter((c) => c.n !== 0 || c.id === activeId)
    .filter((c) => !q || (c.title || 'New chat').toLowerCase().includes(q));
  if (!shown.length) { host.append(el('div', 'sb-empty', 'No chats yet. Start one with “New chat”.')); return; }

  let last = -1;
  for (const c of shown) {
    const b = bucket(c.updatedAt || 0);
    if (b !== last) { host.append(el('div', 'sb-group', GROUPS[b])); last = b; }
    const isActive = c.id === activeId;
    const r = row(isActive, () => switchChat(c.id));
    const main = el('div', 'sb-item-main');
    main.append(el('span', 'sb-item-title', c.title || 'New chat'), el('span', 'sb-item-sub', ago(c.updatedAt)));
    r.append(main);
    if (isActive && busy) { const d = el('span', 'sb-dot run'); d.title = 'Working…'; r.append(d); }
    r.append(menuButton('Chat options', (btn) => showMenu(btn, [
      { label: 'Rename', run: () => renameChatFlow(c) },
      { label: 'Delete', danger: true, run: () => deleteChatFlow(c) }
    ])));
    host.append(r);
  }
}

// ---------- pages ----------
export function showProjectsPage() { page = 'projects'; refreshSidebar(); }
export function showProjectPage() { page = 'project'; refreshSidebar(); }

export async function openProject(name) {
  const data = getGlobalData();
  if (!data.projects[name]) return;
  if (name !== data.currentProject) {
    if (!guard()) return;
    await switchProject(name);
  }
  page = 'project';
  refreshSidebar();
}

// ---------- chats ----------
function switchChat(id) {
  const project = currentProject();
  if (id === getActiveChatId(project)) return;
  if (!guard()) return;
  setCurrentChat(project, id);
  window.dispatchEvent(new CustomEvent('chat-switched', { detail: { project, chatId: id } }));
  refreshSidebar();
}

export function newChat() {
  if (!guard()) return;
  const project = currentProject();
  const before = getActiveChatId(project);
  const id = createChat(project);
  page = 'project';
  if (id !== before) window.dispatchEvent(new CustomEvent('chat-switched', { detail: { project, chatId: id } }));
  refreshSidebar();
  const input = $('chatInput');
  if (input) input.focus();
}

async function renameChatFlow(c) {
  const next = await askUser('Rename chat:', c.title || '');
  if (next === null) return;
  renameChat(currentProject(), c.id, next);
}

async function deleteChatFlow(c) {
  const project = currentProject();
  const wasActive = c.id === getActiveChatId(project);
  if (wasActive && !guard()) return;
  if (!confirm('Delete this chat? Project memory is not affected.')) return;
  const nextId = removeChat(project, c.id);
  await deleteChatHistoryFromIDB(project, c.id);
  if (wasActive) window.dispatchEvent(new CustomEvent('chat-switched', { detail: { project, chatId: nextId } }));
  refreshSidebar();
}

// ---------- projects ----------
// One pick links the folder AND sets where commands run.
export async function chooseProjectFolder() {
  const before = getProjectDirHandle();
  await selectProjectDirectory();
  const h = getProjectDirHandle();
  if (!h) return { ok: false, msg: 'No folder linked (cancelled or permission refused)' };
  if (h === before && String(workspaceStore.get().projectPath || '').trim()) {
    refreshSidebar();
    return { ok: null, msg: 'Folder unchanged' };
  }
  const r = await autoSetProjectPath(h.name);
  refreshSidebar();
  return { ok: r.ok, msg: 'Linked: ' + h.name + '. ' + r.msg };
}

export async function createProjectFlow() {
  if (!guard()) return;
  const raw = await askUser('Name your new project:');
  const name = raw && raw.trim();
  if (!name) return;
  const data = getGlobalData();
  if (data.projects[name]) { toast('A project named "' + name + '" already exists.'); return; }
  data.projects[name] = { ...defaultProjectState };
  await switchProject(name);
  page = 'project';
  refreshSidebar();
  toast('Created "' + name + '". Now pick its folder.');
  const r = await chooseProjectFolder();
  if (r && r.msg) toast(r.msg);
}

async function renameProject(oldName) {
  const next = await askUser('Rename "' + oldName + '" to:', oldName);
  const trimmed = next && next.trim();
  if (!trimmed || trimmed === oldName) return;
  const data = getGlobalData();
  if (data.projects[trimmed]) { toast('A project with that name already exists.'); return; }
  if (!guard()) return;
  // Put the current big fields on disk first, then move everything with the name.
  if (data.currentProject === oldName) await saveLargeFieldsToIDB(oldName, getCurrentState());
  await renameProjectInIDB(oldName, trimmed);
  data.projects[trimmed] = data.projects[oldName];
  delete data.projects[oldName];
  if (data.currentProject === oldName) data.currentProject = trimmed;
  saveGlobal(data);
  await renameDirHandle(oldName, trimmed);
  await restoreDirectoryHandle();
  refreshSidebar();
  toast('Renamed to "' + trimmed + '"');
}

async function removeProject(name) {
  const data = getGlobalData();
  if (Object.keys(data.projects).length <= 1) { toast('You need at least one project.'); return; }
  if (!guard()) return;
  if (!confirm('Delete project "' + name + '" and all its chats? This cannot be undone.')) return;
  const wasCurrent = name === data.currentProject;
  await deleteProject(name);
  if (wasCurrent) page = 'projects';
  refreshSidebar();
  toast('Deleted "' + name + '"');
}

function projectMenuItems(name) {
  return [
    { label: 'Rename', run: () => renameProject(name) },
    {
      label: 'Set folder…', run: async () => {
        if (name !== currentProject()) { await openProject(name); if (name !== currentProject()) return; }
        const r = await chooseProjectFolder();
        if (r && r.msg) toast(r.msg);
      }
    },
    { label: 'Delete', danger: true, run: () => removeProject(name) }
  ];
}

// Chats from before this feature have no title yet: read their transcript once.
async function hydrateTitles() {
  const data = getGlobalData();
  for (const project of Object.keys(data.projects || {})) {
    for (const c of listChats(project)) {
      if (c.title || c.n !== undefined) continue;
      const h = await loadChatHistoryFromIDB(project, c.id);
      touchChatFromHistory(project, c.id, h);
    }
  }
}

export function setupSidebar(o) {
  opts = { ...opts, ...o };
  if (!$('sbPages')) return;
  $('btnNewProject').addEventListener('click', createProjectFlow);
  $('btnNewChat').addEventListener('click', newChat);
  $('btnSidebarBack').addEventListener('click', showProjectsPage);
  $('btnSelectFolder').addEventListener('click', async () => {
    const r = await chooseProjectFolder();
    if (r && r.msg) toast(r.msg);
  });
  $('sbProjectMenuBtn').addEventListener('click', (e) => showMenu(e.currentTarget, projectMenuItems(currentProject())));
  $('sbProjectFilter').addEventListener('input', (e) => { qProj = e.target.value; render(); });
  $('sbChatFilter').addEventListener('input', (e) => { qChat = e.target.value; render(); });
  for (const ev of ['chats-changed', 'project-switched', 'prometheus-busy']) window.addEventListener(ev, refreshSidebar);
  hydrateTitles().then(refreshSidebar).catch(() => { });
  render();
}